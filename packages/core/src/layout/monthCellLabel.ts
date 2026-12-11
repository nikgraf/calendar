import type { Temporal } from '../time/temporal.ts';

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// One formatter for every cell: Temporal's toLocaleString builds a new
// one per call, which a scrolling month on Hermes pays for each cell.
const LONG_DAY = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
  weekday: 'long',
});

/**
 * Accessible name of a month cell, the same on both platforms: the long
 * date, then the non-zero counts in the cell's display order (events,
 * birthdays, tasks) — "Tuesday, September 15, 2 events, 1 task" — or
 * "nothing scheduled".
 */
export const monthCellLabel = (
  date: Temporal.PlainDate,
  counts: { readonly birthdays: number; readonly events: number; readonly tasks: number },
): string => {
  const parts = [
    counts.events > 0 ? plural(counts.events, 'event') : null,
    counts.birthdays > 0 ? plural(counts.birthdays, 'birthday') : null,
    counts.tasks > 0 ? plural(counts.tasks, 'task') : null,
  ].filter((part) => part !== null);
  const day = LONG_DAY.format(Date.UTC(date.year, date.month - 1, date.day));
  return `${day}, ${parts.length > 0 ? parts.join(', ') : 'nothing scheduled'}`;
};
