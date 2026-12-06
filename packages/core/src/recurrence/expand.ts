import { RRuleTemporal } from 'rrule-temporal';
import {
  addDaysToPlainDate,
  daysBetweenPlainDates,
  plainDateToUtcMs,
  toZonedDateTime,
  type EpochMs,
} from '../time/convert.ts';
import { Temporal } from '../time/temporal.ts';

/**
 * The slice of a recurring master event the expansion needs. Google stores the
 * recurrence as raw RFC 5545 lines (RRULE/EXRULE/RDATE/EXDATE) without DTSTART;
 * DTSTART is derived from the event start.
 */
export interface RecurrenceMaster {
  readonly endDate?: string | undefined;
  readonly endUtc: EpochMs;
  readonly id: string;
  readonly isAllDay: boolean;
  readonly recurrence: ReadonlyArray<string>;
  readonly startDate?: string | undefined;
  /** IANA zone the rule's wall-clock times are anchored to. */
  readonly startTimeZone: string;
  readonly startUtc: EpochMs;
}

export interface EventInstance {
  readonly endDate?: string | undefined;
  readonly endUtc: EpochMs;
  readonly masterId: string;
  /**
   * The occurrence's original start — identifies the instance within its
   * series and matches Google's originalStartTime on override events.
   */
  readonly originalStartUtc: EpochMs;
  readonly startDate?: string | undefined;
  readonly startUtc: EpochMs;
}

const icsWallTime = (zonedDateTime: Temporal.ZonedDateTime): string =>
  zonedDateTime.toPlainDateTime().toString({ fractionalSecondDigits: 0 }).replaceAll(/[:-]/g, '');

/**
 * rrule-temporal throws past this many iterations. Rules without COUNT
 * fast-forward to the window, and most COUNT shapes jump straight to it
 * through the library's COUNT query plan; the shapes without a plan
 * (plain MONTHLY, BYSETPOS, …) walk from DTSTART, so only very long such
 * series and pathological rules ever approach it. assembleWindow skips
 * such a master rather than failing the whole window.
 */
export const EXPANSION_MAX_ITERATIONS = 10_000;

/**
 * A set of only RDATE lines has no rule, and rrule-temporal will not build
 * one without FREQ. This rule yields exactly DTSTART — the first instance
 * of every recurrence set (RFC 5545) — and the library adds the RDATEs and
 * takes the EXDATEs away as it does for any rule.
 */
export const DTSTART_ONLY_RULE = 'RRULE:FREQ=DAILY;COUNT=1';

const dtstartLine = (master: RecurrenceMaster): string =>
  master.isAllDay
    ? `DTSTART;VALUE=DATE:${(master.startDate ?? '').replaceAll('-', '')}`
    : `DTSTART;TZID=${master.startTimeZone}:${icsWallTime(
        toZonedDateTime(master.startUtc, master.startTimeZone),
      )}`;

/**
 * The master as rrule-temporal reads it. DTSTART is listed as an RDATE as
 * well: Google draws an event's start as its first occurrence even on a
 * day its rule skips, without counting it toward COUNT (verified live
 * 2026-10-04), while rrule-temporal drops a DTSTART the rule does not
 * generate. The RDATE adds exactly that — on a day the rule generates, the
 * library dedupes it — and an EXDATE still takes it away.
 */
export const buildRuleString = (master: RecurrenceMaster): string => {
  const dtstart = dtstartLine(master);
  // Google never includes DTSTART in recurrence[], but guard against it anyway.
  const lines = master.recurrence.filter((line) => !line.startsWith('DTSTART'));
  const hasRule = lines.some((line) => line.toUpperCase().startsWith('RRULE:'));
  return [
    dtstart,
    ...(hasRule ? [] : [DTSTART_ONLY_RULE]),
    ...lines,
    `RDATE${dtstart.slice('DTSTART'.length)}`,
  ].join('\n');
};

/**
 * How many occurrences one RRULE line generates before `beforeUtc`, DTSTART
 * included only where the rule generates it — COUNT's own arithmetic, with
 * none of the set's RDATE/EXDATE lines.
 */
export const ruleOccurrencesBefore = (
  master: RecurrenceMaster,
  ruleLine: string,
  beforeUtc: EpochMs,
): number =>
  new RRuleTemporal({
    maxIterations: EXPANSION_MAX_ITERATIONS,
    rruleString: `${dtstartLine(master)}\n${ruleLine}`,
    temporal: Temporal,
  })
    .between(
      toZonedDateTime(master.startUtc, master.startTimeZone),
      toZonedDateTime(beforeUtc, master.startTimeZone),
      true,
    )
    .filter(
      (occurrence) =>
        (master.isAllDay
          ? plainDateToUtcMs(occurrence.toPlainDate().toString())
          : occurrence.toInstant().epochMilliseconds) < beforeUtc,
    ).length;

/**
 * One RRULE line's occurrence nearest `atUtc` on one side — `previous`, at
 * or before it; `next`, strictly after — with DTSTART only where the rule
 * generates it and none of the set's RDATE/EXDATE lines. Timed series.
 * Undefined when there is none, or when the rule cannot be read or runs
 * past the expansion's limit: the caller then leaves the rule as it is.
 */
export const ruleOccurrenceNear = (
  master: RecurrenceMaster,
  ruleLine: string,
  atUtc: EpochMs,
  side: 'next' | 'previous',
): EpochMs | undefined => {
  try {
    const rule = new RRuleTemporal({
      maxIterations: EXPANSION_MAX_ITERATIONS,
      rruleString: `${dtstartLine(master)}\n${ruleLine}`,
      temporal: Temporal,
    });
    const at = toZonedDateTime(atUtc, master.startTimeZone);
    return (side === 'next' ? rule.next(at, false) : rule.previous(at, true))?.toInstant()
      .epochMilliseconds;
  } catch {
    // An unreadable rule, or one past the expansion's limit.
    return undefined;
  }
};

/** The days an all-day occurrence covers; 0 for a timed series. */
const allDayLength = (master: RecurrenceMaster): number =>
  master.isAllDay && master.startDate && master.endDate
    ? daysBetweenPlainDates(master.startDate, master.endDate)
    : 0;

/** How long before an instant an occurrence that reaches past it can start. */
const lookBehindOf = (master: RecurrenceMaster): number =>
  master.isAllDay ? allDayLength(master) * 24 * 60 * 60 * 1000 : master.endUtc - master.startUtc;

/**
 * Where the series' occurrence nearest `atUtc` on one side starts, the
 * set's RDATE and EXDATE lines counted: `next`, the first that ends after
 * `atUtc` (one under way then is that one); `previous`, the last that
 * starts before it. Undefined when the series has none that way.
 *
 * It says where to look, not what is there: the slots overrides took over
 * are not known here, and `expandRecurringEvent` stays the judge of what
 * a window holds. Throws as the expander does, for a rule that cannot be
 * read or one past the iteration cap.
 */
export const occurrenceStartNear = (
  master: RecurrenceMaster,
  atUtc: EpochMs,
  side: 'next' | 'previous',
): EpochMs | undefined => {
  const rule = new RRuleTemporal({
    maxIterations: EXPANSION_MAX_ITERATIONS,
    rruleString: buildRuleString(master),
    temporal: Temporal,
  });
  const zoned = (utc: EpochMs) =>
    Temporal.Instant.fromEpochMilliseconds(utc).toZonedDateTimeISO(master.startTimeZone);
  const found =
    side === 'next'
      ? rule.next(zoned(atUtc - lookBehindOf(master)), false)
      : rule.previous(zoned(atUtc), false);
  if (!found) {
    return undefined;
  }
  return master.isAllDay
    ? plainDateToUtcMs(found.toPlainDate().toString())
    : found.toInstant().epochMilliseconds;
};

/**
 * Expands a recurring master into concrete instances overlapping
 * [rangeStartUtc, rangeEndUtc). Occurrences whose original start is in
 * `excludeOriginalStarts` are dropped — pass the originalStartUtc of every
 * override row (including cancelled ones) so overrides shadow their generated
 * instance.
 */
export const expandRecurringEvent = (
  master: RecurrenceMaster,
  rangeStartUtc: EpochMs,
  rangeEndUtc: EpochMs,
  excludeOriginalStarts?: ReadonlySet<EpochMs>,
): Array<EventInstance> => {
  const rule = new RRuleTemporal({
    maxIterations: EXPANSION_MAX_ITERATIONS,
    rruleString: buildRuleString(master),
    temporal: Temporal,
  });

  const durationMs = master.isAllDay ? 0 : master.endUtc - master.startUtc;
  const durationDays = allDayLength(master);

  // Widen the query window backwards so occurrences that start before the
  // range but overlap into it are still found.
  const windowStart = Temporal.Instant.fromEpochMilliseconds(
    rangeStartUtc - lookBehindOf(master),
  ).toZonedDateTimeISO(master.startTimeZone);
  const windowEnd = Temporal.Instant.fromEpochMilliseconds(rangeEndUtc).toZonedDateTimeISO(
    master.startTimeZone,
  );

  const instances: Array<EventInstance> = [];
  for (const occurrence of rule.between(windowStart, windowEnd, true)) {
    const startUtc = occurrence.toInstant().epochMilliseconds;
    if (excludeOriginalStarts?.has(startUtc)) {
      continue;
    }

    if (master.isAllDay) {
      const startDate = occurrence.toPlainDate().toString();
      const endDate = addDaysToPlainDate(startDate, durationDays);
      const startDayUtc = plainDateToUtcMs(startDate);
      const endDayUtc = plainDateToUtcMs(endDate);
      if (startDayUtc < rangeEndUtc && endDayUtc > rangeStartUtc) {
        instances.push({
          endDate,
          endUtc: endDayUtc,
          masterId: master.id,
          originalStartUtc: startDayUtc,
          startDate,
          startUtc: startDayUtc,
        });
      }
      continue;
    }

    const endUtc = startUtc + durationMs;
    if (startUtc < rangeEndUtc && endUtc > rangeStartUtc) {
      instances.push({
        endUtc,
        masterId: master.id,
        originalStartUtc: startUtc,
        startUtc,
      });
    }
  }
  return instances;
};
