import { plainDateToUtcMs, utcMsToPlainDate } from '../time/convert.ts';
import { Temporal } from '../time/temporal.ts';
import { endOfDayUtc } from './build.ts';
import { parseRuleParts, rewriteRule } from './editing.ts';
import { DAY_MS } from '../time/units.ts';

/** Rule parts that name times of day: an all-day series has none. */
const TIME_PARTS = ['BYHOUR', 'BYMINUTE', 'BYSECOND'];
const SUB_DAILY = new Set(['HOURLY', 'MINUTELY', 'SECONDLY']);

/**
 * Whether a series' rule can switch between timed and all-day as a
 * whole: RRULE lines only, by days. RDATE and EXDATE values are typed
 * like the start, and no provider was seen to retype them
 * (`kindSwitchedRecurrence`); hours, or a rule more often than daily,
 * would draw one all-day day several times.
 */
export const switchesKindAsWhole = (lines: ReadonlyArray<string>): boolean =>
  lines.every((line) => {
    if (!line.toUpperCase().startsWith('RRULE:')) {
      return false;
    }
    const parts = parseRuleParts(line);
    return (
      !SUB_DAILY.has(parts.get('FREQ')?.toUpperCase() ?? '') &&
      TIME_PARTS.every((part) => !parts.has(part))
    );
  });

/**
 * The last day a timed series starting at `startTime` occurs on by the
 * bound `untilUtc`, in `timeZone`: the bound's day, or the day before
 * when that day's start lies past it. To the second (`lastDayOf` reads
 * minutes): a split bounds a series a second before the cut slot.
 */
const lastDayOn = (untilUtc: number, startTime: string, timeZone: string): string => {
  const until = Temporal.Instant.fromEpochMilliseconds(untilUtc).toZonedDateTimeISO(timeZone);
  const day = until.toPlainDate();
  const start = day.toZonedDateTime({ plainTime: Temporal.PlainTime.from(startTime), timeZone });
  return (
    Temporal.ZonedDateTime.compare(start, until) > 0 ? day.subtract({ days: 1 }) : day
  ).toString();
};

/**
 * A series' rule lines for the other kind (timed ↔ all-day), or undefined
 * when they cannot switch as a whole (`switchesKindAsWhole`). RFC 5545 types UNTIL like the
 * start, and Google rewrites nothing on a kind switch (verified live): a
 * date UNTIL left on a timed series ends at that day's midnight UTC, so
 * the last day's occurrence is dropped. A timed series' UNTIL becomes the
 * last day it occurs on (`lastDayOn`, in its zone); an all-day series'
 * becomes the last second of that day in the timed series' zone (as the
 * repeat picker writes it). COUNT, BYDAY and the rest carry over.
 *
 * RDATE and EXDATE values are typed like the start too, and moving them
 * to the other kind's slots is not something any provider was seen to
 * do: such a series is refused (undefined) rather than redrawn.
 */
export const kindSwitchedRecurrence = (
  lines: ReadonlyArray<string>,
  {
    startTime,
    timeZone,
    toAllDay,
  }: {
    /** The timed side's wall-clock start in `timeZone` ('HH:MM', seconds too when it has them). */
    readonly startTime: string;
    /** The timed side's zone. */
    readonly timeZone: string;
    readonly toAllDay: boolean;
  },
): Array<string> | undefined => {
  if (!switchesKindAsWhole(lines)) {
    return undefined;
  }
  return lines.map((line) => {
    const parts = parseRuleParts(line);
    const until = parts.get('UNTIL');
    if (until === undefined) {
      return line;
    }
    const dateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(until);
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(until);
    let next: string | undefined;
    if (toAllDay && dateTime) {
      const instant = Date.parse(
        `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${dateTime[4]}:${dateTime[5]}:${dateTime[6]}Z`,
      );
      next = lastDayOn(instant, startTime, timeZone).replaceAll('-', '');
    } else if (!toAllDay && date) {
      next = endOfDayUtc(`${date[1]}-${date[2]}-${date[3]}`, timeZone);
    }
    if (next === undefined) {
      // Already the other kind's form (or one we do not read): as it is.
      return line;
    }
    return rewriteRule(line, (rule) => {
      rule.set('UNTIL', next);
    });
  });
};

/** What a series (or the half a split starts) is drawn from, as the switch reads it. */
export interface KindSwitchSource {
  readonly endDate?: string | undefined;
  readonly endUtc: number;
  readonly isAllDay: boolean;
  readonly recurrence: ReadonlyArray<string>;
  readonly startDate?: string | undefined;
  readonly startTimeZone?: string | undefined;
  readonly startUtc: number;
}

/** The edit's new times: an all-day span by its dates, a timed one by its instants and zone. */
export interface KindSwitchTimes {
  readonly endDate?: string | undefined;
  readonly endUtc?: number | undefined;
  readonly startDate?: string | undefined;
  readonly startTimeZone?: string | undefined;
  readonly startUtc?: number | undefined;
}

export interface KindSwitched {
  readonly endDate: string | undefined;
  readonly endUtc: number;
  readonly isAllDay: boolean;
  readonly recurrence: Array<string>;
  readonly startDate: string | undefined;
  readonly startTimeZone: string | undefined;
  readonly startUtc: number;
}

const wallTime = (epochMs: number, timeZone: string): Temporal.PlainTime =>
  Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(timeZone).toPlainTime();

/**
 * A series switched to the other kind as a whole, or undefined when its
 * rule cannot be (`kindSwitchedRecurrence`). It keeps its days: each
 * occurrence stays on the day it fell on in the series' own zone, and the
 * edit gives the new length (an all-day span in days, a timed one in
 * time) and, turning timed, the time of day in its zone. The editor and
 * the agent gateway refuse a new date with the switch: moving the days of
 * a series would leave its by-day rule behind.
 */
export const kindSwitchedSeries = (
  source: KindSwitchSource,
  times: KindSwitchTimes,
): KindSwitched | undefined => {
  if (!source.isAllDay) {
    const zone = source.startTimeZone ?? 'UTC';
    const start = Temporal.Instant.fromEpochMilliseconds(source.startUtc).toZonedDateTimeISO(zone);
    const recurrence = kindSwitchedRecurrence(source.recurrence, {
      startTime: start.toPlainTime().toString(),
      timeZone: zone,
      toAllDay: true,
    });
    if (recurrence === undefined) {
      return undefined;
    }
    const days =
      times.startDate !== undefined && times.endDate !== undefined
        ? Math.max(1, Temporal.PlainDate.from(times.startDate).until(times.endDate).days)
        : 1;
    const startDate = start.toPlainDate();
    const endDate = startDate.add({ days });
    return {
      endDate: endDate.toString(),
      endUtc: plainDateToUtcMs(endDate.toString()),
      isAllDay: true,
      recurrence,
      startDate: startDate.toString(),
      startTimeZone: undefined,
      startUtc: plainDateToUtcMs(startDate.toString()),
    };
  }
  const zone = times.startTimeZone ?? source.startTimeZone ?? 'UTC';
  const pickedStart = times.startUtc ?? source.startUtc;
  const time = wallTime(pickedStart, zone);
  const recurrence = kindSwitchedRecurrence(source.recurrence, {
    startTime: time.toString(),
    timeZone: zone,
    toAllDay: false,
  });
  if (recurrence === undefined) {
    return undefined;
  }
  const day = source.startDate ?? utcMsToPlainDate(source.startUtc);
  const startUtc = Temporal.PlainDate.from(day).toZonedDateTime({
    plainTime: time,
    timeZone: zone,
  }).epochMilliseconds;
  const duration =
    times.startUtc !== undefined && times.endUtc !== undefined && times.endUtc > times.startUtc
      ? times.endUtc - times.startUtc
      : DAY_MS / 24;
  return {
    endDate: undefined,
    endUtc: startUtc + duration,
    isAllDay: false,
    recurrence,
    startDate: undefined,
    startTimeZone: zone,
    startUtc,
  };
};
