import { Temporal } from './temporal.ts';
import { type EpochMs } from './convert.ts';

export interface UtcRange {
  readonly endUtc: EpochMs;
  readonly startUtc: EpochMs;
}

const startOfDayMs = (date: Temporal.PlainDate, timeZone: string): EpochMs =>
  date.toZonedDateTime({ timeZone }).startOfDay().toInstant().epochMilliseconds;

const DAY_MS = 86_400_000;

/**
 * Where stepping by 24 hours from a day's start stops holding: its zone's
 * next transition — or at once, from a day a transition starts after
 * midnight (at 01:00), which is no step to the next one.
 */
const stepsUntil = (anchor: Temporal.ZonedDateTime): EpochMs | undefined =>
  anchor.hour === 0 && anchor.minute === 0
    ? anchor.getTimeZoneTransition('next')?.epochMilliseconds
    : anchor.epochMilliseconds;

/**
 * The starts of `count` consecutive days from `first` and of the day after
 * them, as epoch ms: day i is [starts[i], starts[i + 1]). The zone is asked
 * once per offset change instead of once per day, as a conversion is the
 * costly step (on Hermes, a month of them took seconds): a day starts 24
 * hours after the one before until a transition passes.
 */
export const dayStarts = (
  first: Temporal.PlainDate,
  count: number,
  timeZone: string,
): Array<EpochMs> => {
  const starts: Array<EpochMs> = [];
  let anchor = first.toZonedDateTime({ timeZone });
  let anchorIndex = 0;
  let limit = stepsUntil(anchor);
  for (let index = 0; index <= count; index += 1) {
    const guess = anchor.epochMilliseconds + (index - anchorIndex) * DAY_MS;
    if (limit !== undefined && guess >= limit) {
      anchor = first.add({ days: index }).toZonedDateTime({ timeZone });
      anchorIndex = index;
      limit = stepsUntil(anchor);
      starts.push(anchor.epochMilliseconds);
    } else {
      starts.push(guess);
    }
  }
  return starts;
};

/** [start of day, start of next day) in the given zone. */
export const dayRange = (date: Temporal.PlainDate, timeZone: string): UtcRange => ({
  endUtc: startOfDayMs(date.add({ days: 1 }), timeZone),
  startUtc: startOfDayMs(date, timeZone),
});

/** [start of `start`, start of `start + dayCount` days) — a rolling multi-day window. */
export const daySpanRange = (
  start: Temporal.PlainDate,
  dayCount: number,
  timeZone: string,
): UtcRange => ({
  endUtc: startOfDayMs(start.add({ days: dayCount }), timeZone),
  startUtc: startOfDayMs(start, timeZone),
});

/** Monday-based week containing `date`. */
export const weekStart = (date: Temporal.PlainDate): Temporal.PlainDate =>
  date.subtract({ days: date.dayOfWeek - 1 });

export interface MonthGridDay {
  readonly date: Temporal.PlainDate;
  readonly inMonth: boolean;
  readonly isToday: boolean;
}

/**
 * The 5–6 Monday-based weeks covering a month, padded with the neighbouring
 * months' days.
 */
export const buildMonthGrid = (
  yearMonth: Temporal.PlainYearMonth,
  today: Temporal.PlainDate,
): Array<Array<MonthGridDay>> => {
  const firstOfMonth = yearMonth.toPlainDate({ day: 1 });
  let cursor = weekStart(firstOfMonth);
  const weeks: Array<Array<MonthGridDay>> = [];

  while (
    Temporal.PlainDate.compare(cursor, yearMonth.toPlainDate({ day: yearMonth.daysInMonth })) <= 0
  ) {
    const week: Array<MonthGridDay> = [];
    for (let index = 0; index < 7; index += 1) {
      week.push({
        date: cursor,
        inMonth: cursor.month === yearMonth.month && cursor.year === yearMonth.year,
        isToday: Temporal.PlainDate.compare(cursor, today) === 0,
      });
      cursor = cursor.add({ days: 1 });
    }
    weeks.push(week);
  }
  return weeks;
};

/**
 * The columns of `week` (0–6) that fall within [start, end], as one run:
 * a window of consecutive days crosses a week row once. Null when none do.
 */
export const weekRun = (
  week: ReadonlyArray<{ readonly date: Temporal.PlainDate }>,
  start: Temporal.PlainDate,
  end: Temporal.PlainDate,
): { readonly from: number; readonly to: number } | null => {
  const inside = week.map(
    ({ date }) =>
      Temporal.PlainDate.compare(date, start) >= 0 && Temporal.PlainDate.compare(date, end) <= 0,
  );
  const from = inside.indexOf(true);
  return from === -1 ? null : { from, to: inside.lastIndexOf(true) };
};

export const monthGridRange = (
  yearMonth: Temporal.PlainYearMonth,
  today: Temporal.PlainDate,
  timeZone: string,
): UtcRange => {
  const weeks = buildMonthGrid(yearMonth, today);
  const first = weeks[0]?.[0]?.date;
  const last = weeks.at(-1)?.[6]?.date;
  if (!first || !last) {
    // buildMonthGrid always emits full 7-day weeks; make the assumption loud.
    throw new Error(`month grid for ${yearMonth.toString()} has no full week`);
  }
  return {
    endUtc: startOfDayMs(last.add({ days: 1 }), timeZone),
    startUtc: startOfDayMs(first, timeZone),
  };
};
