import { isNonEmpty, lastOf } from '../guards.ts';
import { utcMsToPlainDate } from '../time/convert.ts';
import { dayStarts } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import type { EventRecord } from '../types.ts';

/**
 * Events keyed by the ISO dates they occupy within `days`, each list
 * ordered like `eventsOnDay` (all-day first, then by start). One pass over
 * the events instead of one `eventsOnDay` filter + sort per cell — the
 * month views called that 42 times per render. Anything with an event's
 * timing groups the same way (the editor's draft occurrences too).
 */
export const groupEventsByDay = <
  T extends Pick<EventRecord, 'endDate' | 'endUtc' | 'isAllDay' | 'startDate' | 'startUtc'>,
>(
  events: ReadonlyArray<T>,
  days: ReadonlyArray<Temporal.PlainDate>,
  timeZone: string,
): ReadonlyMap<string, ReadonlyArray<T>> => {
  if (!isNonEmpty(days)) {
    return new Map();
  }
  const [first] = days;
  const last = lastOf(days);
  const buckets = new Map<string, Array<T>>(days.map((day) => [day.toString(), []]));
  const push = (iso: string, event: T) => {
    buckets.get(iso)?.push(event);
  };
  // Each day's bounds once, not once per event and cell: a zone
  // conversion is the costly step, and Hermes spent seconds on a month.
  const starts = dayStarts(first, first.until(last).days + 1, timeZone);
  const dayRanges = days.map((day) => {
    const index = first.until(day).days;
    return { endUtc: starts[index + 1] ?? 0, iso: day.toString(), startUtc: starts[index] ?? 0 };
  });

  for (const event of events) {
    if (event.isAllDay) {
      const startIso = event.startDate ?? utcMsToPlainDate(event.startUtc);
      const endIso = event.endDate ?? utcMsToPlainDate(event.endUtc);
      // Single-day events can arrive with end === start rather than the next day.
      const endExclusive =
        startIso === endIso
          ? Temporal.PlainDate.from(startIso).add({ days: 1 })
          : Temporal.PlainDate.from(endIso);
      let day = Temporal.PlainDate.from(startIso);
      if (Temporal.PlainDate.compare(day, first) < 0) {
        day = first;
      }
      while (
        Temporal.PlainDate.compare(day, endExclusive) < 0 &&
        Temporal.PlainDate.compare(day, last) <= 0
      ) {
        push(day.toString(), event);
        day = day.add({ days: 1 });
      }
      continue;
    }
    // Timed: every local day the [start, end) span touches.
    for (const range of dayRanges) {
      if (event.startUtc < range.endUtc && event.endUtc > range.startUtc) {
        push(range.iso, event);
      }
    }
  }

  for (const list of buckets.values()) {
    list.sort((a, b) => Number(b.isAllDay) - Number(a.isAllDay) || a.startUtc - b.startUtc);
  }
  return buckets;
};

/**
 * Date-keyed records (tasks by `dueDate`, birthday occurrences by `date`)
 * bucketed by their ISO day, input order kept within a day. Items without
 * a date (undated tasks) are skipped. Shared by the iOS all-day lane and
 * both month views, which draw each kind on exactly one day.
 */
export const groupByDate = <T>(
  items: ReadonlyArray<T>,
  dateOf: (item: T) => string | undefined,
): ReadonlyMap<string, ReadonlyArray<T>> => {
  const buckets = new Map<string, Array<T>>();
  for (const item of items) {
    const iso = dateOf(item);
    if (iso === undefined) {
      continue;
    }
    const bucket = buckets.get(iso);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(iso, [item]);
    }
  }
  return buckets;
};
