import { daySpanRange, type UtcRange, weekStart } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';

/**
 * The month view is one list of weeks that scrolls up and down, the same
 * on both platforms: row 0 is a Monday ten years before the week the list
 * opened on, and every row after it the next week. A jump past either end
 * rebuilds the list around the day it jumps to.
 */
const REACH_WEEKS = 522;

/** Rows in the month view's list. */
export const MONTH_SCROLL_ROWS = 2 * REACH_WEEKS + 1;

/** Row 0's Monday, for a list built around `date`. */
export const monthScrollBase = (date: Temporal.PlainDate): Temporal.PlainDate =>
  weekStart(date).subtract({ weeks: REACH_WEEKS });

/** The Monday of a row. */
export const monthScrollWeek = (base: Temporal.PlainDate, row: number): Temporal.PlainDate =>
  base.add({ weeks: row });

/** The row a month starts on: the week holding its first day (outside the list when far). */
export const monthScrollRow = (
  base: Temporal.PlainDate,
  yearMonth: Temporal.PlainYearMonth,
): number => Math.floor(base.until(yearMonth.toPlainDate({ day: 1 })).days / 7);

/** Whether a month can lead the list: its row and the `rowsInView` after it all exist. */
export const monthScrollFits = (
  base: Temporal.PlainDate,
  yearMonth: Temporal.PlainYearMonth,
  rowsInView: number,
): boolean => {
  const row = monthScrollRow(base, yearMonth);
  return row >= 0 && row + rowsInView <= MONTH_SCROLL_ROWS;
};

/**
 * The month the title names for a list scrolled `rows` rows down
 * (fractional while it moves): the month of the Thursday of the third row
 * in view. A month leading the list holds its third row whole, so it keeps
 * the title however tall the screen; the next month takes it over once it
 * reaches that row.
 */
export const monthAtScroll = (base: Temporal.PlainDate, rows: number): Temporal.PlainYearMonth =>
  Temporal.PlainYearMonth.from(monthScrollWeek(base, Math.floor(rows + 2.5)).add({ days: 3 }));

/**
 * The days the month view loads while `yearMonth` has the title: whole
 * weeks from the month before it to the second month after, which is what
 * a tall list shows while that month leads it, and what it scrolls into
 * before the title (and so this window) moves on.
 */
export const monthScrollWindow = (
  yearMonth: Temporal.PlainYearMonth,
): { readonly days: number; readonly first: Temporal.PlainDate } => {
  const first = weekStart(yearMonth.subtract({ months: 1 }).toPlainDate({ day: 1 }));
  const lastMonth = yearMonth.add({ months: 2 });
  const last = weekStart(lastMonth.toPlainDate({ day: lastMonth.daysInMonth })).add({ days: 6 });
  return { days: first.until(last).days + 1, first };
};

/** `monthScrollWindow` as the range the month view fetches. */
export const monthScrollRange = (
  yearMonth: Temporal.PlainYearMonth,
  timeZone: string,
): UtcRange => {
  const { days, first } = monthScrollWindow(yearMonth);
  return daySpanRange(first, days, timeZone);
};

/**
 * What a month cell shows of `count` items: every one when they fit
 * (`fits` chips), else as many as fit beside the "+N more" line
 * (`fitsWithMore`), the rest counted in it. Never a "+N more" while every
 * chip would fit.
 */
export const monthCellChips = (
  count: number,
  room: { readonly fits: number; readonly fitsWithMore: number },
): { readonly more: number; readonly shown: number } => {
  if (count <= room.fits) {
    return { more: 0, shown: count };
  }
  const shown = Math.max(Math.min(room.fitsWithMore, room.fits), 0);
  return { more: count - shown, shown };
};

/** Rows a jump glides across at most; a farther one lands at once. */
const GLIDE_ROWS = 12;

/**
 * How the view was sent to a day: `align` (the arrows) puts its month's
 * first week on top; `alignDay` (Today, the day the view opens on) does
 * too, but on a screen too short for the month it goes as far down as
 * keeps the day's week in view while the month keeps the title; `reveal` (a picked day, a new item, a
 * draft) moves the list only when that day's week is not on screen.
 */
export type MonthJumpKind = 'align' | 'alignDay' | 'reveal';

/**
 * How the list goes to a day the view was sent to: it stays when a
 * `reveal`'s day is on screen already, glides to the month's first row
 * (or, on a short screen for all but `align`, the row that keeps the day
 * in view) when that is near, lands there at once when it is far, and is rebuilt
 * around the month when the list does not reach it.
 */
export type MonthScrollJump =
  | { readonly base: Temporal.PlainDate; readonly kind: 'rebuild'; readonly row: number }
  | { readonly kind: 'glide' | 'land'; readonly row: number }
  | { readonly kind: 'stay' };

export const monthScrollJump = (
  base: Temporal.PlainDate,
  day: Temporal.PlainDate,
  how: MonthJumpKind,
  /** Where the list is, in rows from the top (fractional while it moves). */
  fromRows: number,
  /** The rows the screen shows whole. */
  rowsInView: number,
): MonthScrollJump => {
  const dayRow = Math.floor(base.until(day).days / 7);
  const top = Math.round(fromRows);
  if (how === 'reveal' && dayRow >= top && dayRow < top + rowsInView) {
    return { kind: 'stay' };
  }
  // On a screen too short for the whole month, a day the view was sent to
  // stays in view: the list goes as far as the month's first row allows.
  // The arrows name a month, not a day: they keep its first week on top.
  const yearMonth = Temporal.PlainYearMonth.from(day);
  const rowFor = (listBase: Temporal.PlainDate): number => {
    const monthRow = monthScrollRow(listBase, yearMonth);
    if (how === 'align') {
      return monthRow;
    }
    const weekRow = Math.floor(listBase.until(day).days / 7);
    let row = Math.max(monthRow, weekRow - rowsInView + 1);
    // Never past where the month keeps the title (three rows, a last week
    // whose Thursday is the next month's): the list would rest under the
    // day's month with the next one in view and never retitle on a scroll.
    while (row > monthRow && !monthAtScroll(listBase, row).equals(yearMonth)) {
      row -= 1;
    }
    return row;
  };
  if (!monthScrollFits(base, yearMonth, rowsInView)) {
    const rebuilt = monthScrollBase(yearMonth.toPlainDate({ day: 1 }));
    return { base: rebuilt, kind: 'rebuild', row: rowFor(rebuilt) };
  }
  const row = rowFor(base);
  return { kind: Math.abs(row - fromRows) > GLIDE_ROWS ? 'land' : 'glide', row };
};
