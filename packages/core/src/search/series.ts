import {
  type EventInstance,
  expandRecurringEvent,
  occurrenceStartNear,
} from '../recurrence/expand.ts';
import { occurrenceRecord, recurrenceMasterOf } from '../recurrence/window.ts';
import { toZonedDateTime } from '../time/convert.ts';
import type { EventRecord } from '../types.ts';
import { isNotOver } from './results.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The least a span of a walk covers: a week and a day at a walk's near
 * end hold the occurrences around now that cannot be picked and, of a
 * daily or weekly series, the first that can.
 */
const LEAST_SPAN_MS = 8 * DAY_MS;

/** The least is this many times as long after a span without the answer; a refused span is retried at one part in as many. */
const SPAN_STEP = 4;

type Span = ReadonlyArray<EventInstance>;

/** A series as a walk reads it. */
interface Walked {
  /** The occurrences overlapping [startUtc, endUtc), the slots overrides took over left out. */
  readonly expand: (startUtc: number, endUtc: number) => Span;
  /** Where the rule's occurrence nearest an instant starts (`occurrenceStartNear`). */
  readonly startNear: (atUtc: number, side: 'next' | 'previous') => number | undefined;
}

/**
 * Expands from `fromUtc` to `toUtc`, `forward` or `back`, span by span
 * until `pick` finds the answer in one; nothing when `toUtc` does not lie
 * that way. A walk costs what lies between its start and the answer, not
 * the whole stretch, in one of three paces:
 *
 * - `guided`, as it starts: each span reaches as far as the next
 *   occurrence the rule names that way — to the far end when it names
 *   none, where one expansion confirms it — and LEAST_SPAN_MS at least, a
 *   least that is SPAN_STEP times as long after every span that held no
 *   answer (a run of slots that overrides took over). A stretch no
 *   longer than the least is one span, and the rule is not asked.
 * - `growing`, once the rule cannot name its next occurrence (past
 *   EXPANSION_MAX_ITERATIONS): the growing least alone.
 * - `steady`, once the expander refuses a span (the same cap): that span
 *   is retried a quarter as long, down to an hour, where the error is the
 *   rule's own, and the spans stay that long.
 *
 * Every span after the first reaches a millisecond into the one before:
 * the expander leaves out an occurrence without a length that starts
 * exactly where a span starts or ends, and one on a seam would be met by
 * neither side.
 */
const walk = (
  series: Walked,
  direction: 'back' | 'forward',
  fromUtc: number,
  toUtc: number,
  pick: (span: Span) => EventRecord | undefined,
): EventRecord | undefined => {
  const forward = direction === 'forward';
  let pace: 'growing' | 'guided' | 'steady' = 'guided';
  let least = LEAST_SPAN_MS;
  let at = fromUtc;
  while (forward ? at < toUtc : at > toUtc) {
    // Where this span begins: on the seam, a millisecond inside the last one.
    const edge = at === fromUtc ? at : forward ? at - 1 : at + 1;
    let reach = least;
    // What is left fits the least span: nothing to ask the rule.
    if (pace === 'guided' && Math.abs(toUtc - at) > least) {
      try {
        const named = series.startNear(edge, forward ? 'next' : 'previous');
        reach =
          named === undefined
            ? Number.POSITIVE_INFINITY
            : Math.max(least, (forward ? named - at : at - named) + 1);
      } catch {
        pace = 'growing';
      }
    }
    const next = forward ? Math.min(toUtc, at + reach) : Math.max(toUtc, at - reach);
    let span: Span;
    try {
      span = forward ? series.expand(edge, next) : series.expand(next, edge);
    } catch (error) {
      const tried = Math.abs(next - at);
      if (tried <= HOUR_MS) {
        throw error;
      }
      pace = 'steady';
      least = Math.ceil(tried / SPAN_STEP);
      continue;
    }
    const found = pick(span);
    if (found) {
      return found;
    }
    at = next;
    if (pace !== 'steady') {
      least *= SPAN_STEP;
    }
  }
  return undefined;
};

const YEAR_MS = 366 * DAY_MS;

/**
 * Every occurrence of a series overlapping [rangeStartUtc, rangeEndUtc),
 * slots an override took over (`slots`) left out: what a question counts
 * or lists. Expanded a year at a time, a span the expander refuses retried
 * a quarter as long down to an hour, and every span after the first begun
 * a millisecond inside the one before, as `walk` does; an occurrence two
 * spans overlap is kept once. A rule that fails even for an hour throws.
 */
export const seriesOccurrencesIn = (
  master: EventRecord,
  slots: ReadonlySet<number> | undefined,
  { rangeEndUtc, rangeStartUtc }: { readonly rangeEndUtc: number; readonly rangeStartUtc: number },
): ReadonlyArray<EventRecord> => {
  if (!master.recurrence || master.recurrence.length === 0) {
    return [];
  }
  const rule = recurrenceMasterOf(master);
  const found = new Map<number, EventRecord>();
  let size = YEAR_MS;
  let at = rangeStartUtc;
  while (at < rangeEndUtc) {
    const next = Math.min(rangeEndUtc, at + size);
    let span;
    try {
      span = expandRecurringEvent(rule, at === rangeStartUtc ? at : at - 1, next, slots);
    } catch (error) {
      if (size <= HOUR_MS) {
        throw error;
      }
      size = Math.ceil(size / 4);
      continue;
    }
    for (const instance of span) {
      found.set(instance.originalStartUtc, occurrenceRecord(master, instance));
    }
    at = next;
  }
  return [...found.values()];
};

/**
 * What a matching series offers search inside [rangeStartUtc,
 * rangeEndUtc): its first occurrence that is not over, else its latest
 * one — the occurrence `buildSearchResults` would pick of all of them.
 * Slots an override took over (`slots`) are left out: the override rows
 * are matched on their own text.
 *
 * The series is not expanded over the whole range at once, which an
 * hourly series' thousands of occurrences would take past the expander's
 * iteration cap (`assembleWindow` then drops the series), and which would
 * draw years of occurrences to pick one. It is walked (`walk`) from where
 * the answer is nearest: forward from now for the first one not over,
 * then, only when there is none, back from now for the latest one. A
 * range that ended more than a day before now is walked from its own
 * end, one that starts after now from its own start: what lies between
 * now and the range is never expanded, so days years away cost what
 * today's do. An empty range leaves neither walk a stretch. A rule that
 * fails even for an hour throws; the caller skips that series, as the
 * views do.
 */
export const seriesSearchOccurrences = (
  master: EventRecord,
  slots: ReadonlySet<number> | undefined,
  {
    accept = () => true,
    nowMs,
    rangeEndUtc,
    rangeStartUtc,
    timeZone,
  }: {
    /**
     * Occurrences that may stand for the series (a search's filters, its
     * days): the walk picks among these only, so an occurrence the span
     * merely touches — an all-day one ending as a zone's day begins —
     * never hides the one the query asked for.
     */
    readonly accept?: ((occurrence: EventRecord) => boolean) | undefined;
    readonly nowMs: number;
    readonly rangeEndUtc: number;
    readonly rangeStartUtc: number;
    readonly timeZone: string;
  },
): ReadonlyArray<EventRecord> => {
  if (!master.recurrence || master.recurrence.length === 0) {
    return [];
  }
  const rule = recurrenceMasterOf(master);
  const today = toZonedDateTime(nowMs, timeZone).toPlainDate().toString();
  const notOver = (occurrence: EventRecord) => isNotOver(occurrence, nowMs, today);
  const series: Walked = {
    expand: (startUtc, endUtc) => expandRecurringEvent(rule, startUtc, endUtc, slots),
    startNear: (atUtc, side) => occurrenceStartNear(rule, atUtc, side),
  };
  // A record is built only for the occurrences a pick looks at: the first
  // few of a span, or its last few.
  const firstThat = (span: Span, fits: (occurrence: EventRecord) => boolean) => {
    for (const instance of span) {
      const occurrence = occurrenceRecord(master, instance);
      if (fits(occurrence) && accept(occurrence)) {
        return occurrence;
      }
    }
    return undefined;
  };
  // An occurrence that is not over ends, in UTC, later than a day before
  // now (today's all-day one ends there before the evening in a zone
  // behind UTC), so the first of them overlaps the stretch from a day
  // before now to the range's end. In a range that ended earlier, only an
  // occurrence still under way is not over, and it is under way at the
  // range's last instant.
  const next = walk(
    series,
    'forward',
    Math.max(rangeStartUtc, Math.min(nowMs - DAY_MS, rangeEndUtc - 1)),
    rangeEndUtc,
    (span) => firstThat(span, notOver),
  );
  if (next) {
    return [next];
  }
  // One that is over ended, in UTC, less than a day after now (an all-day
  // one's last midnight, in a zone ahead of UTC): none of them lies in a
  // range that starts later, which leaves this walk no stretch.
  const latest = walk(
    series,
    'back',
    Math.min(rangeEndUtc, nowMs + DAY_MS),
    rangeStartUtc,
    (span) => firstThat([...span].reverse(), (occurrence) => !notOver(occurrence)),
  );
  return latest ? [latest] : [];
};
