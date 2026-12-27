import { eventIdentity } from '../eventIdentity.ts';
import { utcMsToPlainDate } from '../time/convert.ts';
import { Temporal } from '../time/temporal.ts';
import type { EventRecord } from '../types.ts';

/**
 * All-day lane packing: multi-day chips span day columns; each chip takes the
 * first row where its day span is free (greedy interval packing).
 */

export interface AllDaySpan {
  /** Exclusive. */
  readonly endDayIndex: number;
  readonly id: string;
  readonly startDayIndex: number;
}

export interface PlacedSpan extends AllDaySpan {
  readonly row: number;
}

/**
 * The columns an all-day event takes in a strip of days, clipped to it;
 * `null` when it is on none of them. A strip is handed such events too:
 * while its own are read, those of the strip shown before, from either side
 * of it; and, in a zone behind UTC, those of the day after it (all-day events
 * are stored at UTC midnight, which is still the strip's last evening there).
 * Dates are read as `isEventOnDay` reads them.
 */
export const allDayEventSpan = (
  event: EventRecord,
  strip: ReadonlyArray<Temporal.PlainDate>,
): AllDaySpan | null => {
  const [first] = strip;
  if (first === undefined) {
    return null;
  }
  const indexOf = (isoDate: string): number => first.until(Temporal.PlainDate.from(isoDate)).days;
  const start = indexOf(event.startDate ?? utcMsToPlainDate(event.startUtc));
  // A single day can arrive with its end on the day itself, not the next.
  const end = Math.max(indexOf(event.endDate ?? utcMsToPlainDate(event.endUtc)), start + 1);
  return start < strip.length && end > 0
    ? {
        endDayIndex: Math.min(end, strip.length),
        id: eventIdentity(event),
        startDayIndex: Math.max(start, 0),
      }
    : null;
};

export const layoutAllDayLane = (
  spans: ReadonlyArray<AllDaySpan>,
  dayCount: number,
): { placed: Array<PlacedSpan> } => {
  const sorted = [...spans]
    .map((span) => ({
      ...span,
      endDayIndex: Math.min(span.endDayIndex, dayCount),
      startDayIndex: Math.max(span.startDayIndex, 0),
    }))
    .filter((span) => span.endDayIndex > span.startDayIndex)
    .sort((a, b) => a.startDayIndex - b.startDayIndex || b.endDayIndex - a.endDayIndex);

  const rows: Array<Array<PlacedSpan>> = [];
  const placed: Array<PlacedSpan> = [];

  for (const span of sorted) {
    let row = 0;
    while (
      rows[row]?.some(
        (existing) =>
          existing.startDayIndex < span.endDayIndex && existing.endDayIndex > span.startDayIndex,
      )
    ) {
      row += 1;
    }
    const entry: PlacedSpan = { ...span, row };
    (rows[row] ??= []).push(entry);
    placed.push(entry);
  }

  return { placed };
};

/** The first row with room for a span beside chips that stay where they are. */
export const freeLaneRow = (
  placed: ReadonlyArray<PlacedSpan>,
  span: Pick<AllDaySpan, 'endDayIndex' | 'startDayIndex'>,
): number => {
  const taken = new Set(
    placed
      .filter(
        (chip) => chip.startDayIndex < span.endDayIndex && chip.endDayIndex > span.startDayIndex,
      )
      .map((chip) => chip.row),
  );
  let row = 0;
  while (taken.has(row)) {
    row += 1;
  }
  return row;
};

export interface CappedAllDayLane {
  /** Hidden chips per day column; a count above zero draws a "+N more" chip at row maxRows - 1. */
  readonly moreByDay: ReadonlyArray<number>;
  readonly visible: ReadonlyArray<PlacedSpan>;
}

/**
 * Caps a packed lane at `maxRows`. A column overflows when more than
 * `maxRows` chips cover it (or a chip packed below the cap does): there the
 * last row gives way to a "+N more" chip, so every chip at row `maxRows - 1`
 * covering an overflowing column hides too — a multi-day chip counts in
 * each column it covers. A lane that fits loses nothing, so collapsing an
 * ordinary week changes no geometry.
 */
export const capAllDayLane = (
  placed: ReadonlyArray<PlacedSpan>,
  dayCount: number,
  maxRows: number,
): CappedAllDayLane => {
  const covering = Array.from({ length: dayCount }, () => 0);
  const overflowing = Array.from({ length: dayCount }, () => false);
  for (const span of placed) {
    for (let day = span.startDayIndex; day < span.endDayIndex; day += 1) {
      covering[day] = (covering[day] ?? 0) + 1;
      if (span.row >= maxRows) {
        overflowing[day] = true;
      }
    }
  }
  for (let day = 0; day < dayCount; day += 1) {
    if ((covering[day] ?? 0) > maxRows) {
      overflowing[day] = true;
    }
  }
  const moreByDay = Array.from({ length: dayCount }, () => 0);
  const visible: Array<PlacedSpan> = [];
  for (const span of placed) {
    const coversOverflow = overflowing.slice(span.startDayIndex, span.endDayIndex).some(Boolean);
    const hidden = span.row >= maxRows || (span.row === maxRows - 1 && coversOverflow);
    if (!hidden) {
      visible.push(span);
      continue;
    }
    for (let day = span.startDayIndex; day < span.endDayIndex; day += 1) {
      moreByDay[day] = (moreByDay[day] ?? 0) + 1;
    }
  }
  return { moreByDay, visible };
};

/**
 * Rows each day column of a packed lane draws: one past the lowest chip
 * covering it, 0 where none does. A capped lane passes its `moreByDay`,
 * whose "+N more" chip sits on the last row (`maxRows`). Fed to
 * `pageMaxima`, it sizes the lane to the days on screen rather than to
 * every drawn day, so paging past a busy day does not keep its rows.
 */
export const laneRowsByDay = (
  placed: ReadonlyArray<PlacedSpan>,
  dayCount: number,
  capped?: { readonly maxRows: number; readonly moreByDay: ReadonlyArray<number> },
): Array<number> => {
  const rows = Array.from({ length: dayCount }, (_, day) =>
    capped !== undefined && (capped.moreByDay[day] ?? 0) > 0 ? capped.maxRows : 0,
  );
  for (const span of placed) {
    for (
      let day = Math.max(span.startDayIndex, 0);
      day < Math.min(span.endDayIndex, dayCount);
      day += 1
    ) {
      rows[day] = Math.max(rows[day] ?? 0, span.row + 1);
    }
  }
  return rows;
};
