/**
 * One week of the iPhone's month view, where a cell is too narrow to list
 * its own chips: an item on several days of the week is one chip across
 * their columns, and the chips of a week share lanes, so a span keeps one
 * line from its first day to its last.
 */

/** An item and the columns (0 Monday … 6 Sunday) it covers in a week. */
export interface MonthWeekSpan<T> {
  readonly first: number;
  readonly item: T;
  readonly last: number;
}

/** A span in its lane, counted from the top. */
export interface MonthWeekChip<T> extends MonthWeekSpan<T> {
  readonly lane: number;
}

export interface MonthWeekLayout<T> {
  /** The chips drawn, in the order they were placed. */
  readonly chips: ReadonlyArray<MonthWeekChip<T>>;
  /** Per column, the items not drawn: its last lane says "+N" instead. */
  readonly more: ReadonlyArray<number>;
}

const COLUMNS = 7;

/**
 * A week's items as spans, from each day's list (the cell's order: events
 * with the all-day ones first, then birthdays, then tasks). An item listed
 * on consecutive days, by `keyOf`, is one span. The spans over several
 * days come first, the earlier and then the longer leading, so they take
 * the top lanes and a day's own items line up under them; the rest follow
 * day by day in the cell's order.
 */
export const monthWeekSpans = <T>(
  days: ReadonlyArray<ReadonlyArray<T>>,
  keyOf: (item: T) => string,
): ReadonlyArray<MonthWeekSpan<T>> => {
  const spans: Array<{ first: number; readonly item: T; last: number }> = [];
  // The span each key last ended in: an item that leaves and comes back
  // (two occurrences sharing a key) starts a new one.
  const open = new Map<string, { first: number; readonly item: T; last: number }>();
  days.slice(0, COLUMNS).forEach((items, column) => {
    for (const item of items) {
      const key = keyOf(item);
      const running = open.get(key);
      if (running?.last === column - 1) {
        running.last = column;
        continue;
      }
      // Listed twice on one day: one chip.
      if (running?.last === column) {
        continue;
      }
      const span = { first: column, item, last: column };
      open.set(key, span);
      spans.push(span);
    }
  });
  // `filter` already copied the list: Hermes has no `toSorted`.
  const long = spans
    .filter((span) => span.last > span.first)
    .sort((a, b) => a.first - b.first || b.last - b.first - (a.last - a.first));
  return [...long, ...spans.filter((span) => span.last === span.first)];
};

/**
 * Where a week's spans go, in the order given: each takes the first lane
 * free on all its columns. A column whose items need more than `lanes`
 * gives its last lane to "+N", which counts what it does not draw; a span
 * is drawn whole or not at all, so one that loses its line on any column
 * is counted on every column it covers, also one with lanes to spare.
 * A column says "+N" only for items it does not draw.
 */
export const monthWeekLayout = <T>(
  spans: ReadonlyArray<MonthWeekSpan<T>>,
  lanes: number,
): MonthWeekLayout<T> => {
  // Only the lanes drawn are searched: a day with thousands of items
  // (a backlog on today) would else take a lane, and a search, for each.
  const taken = Array.from({ length: Math.max(lanes, 0) }, () =>
    Array.from({ length: COLUMNS }, () => false),
  );
  const columnsOf = (span: MonthWeekSpan<T>) =>
    Array.from({ length: span.last - span.first + 1 }, (_, index) => span.first + index);
  const chips: Array<MonthWeekChip<T>> = [];
  // Per column, the items not drawn.
  const more = Array.from({ length: COLUMNS }, () => 0);
  const hide = (span: MonthWeekSpan<T>) => {
    for (const column of columnsOf(span)) {
      more[column] = (more[column] ?? 0) + 1;
    }
  };
  for (const span of spans) {
    const columns = columnsOf(span);
    const lane = taken.findIndex((row) => columns.every((column) => row[column] !== true));
    const row = taken[lane];
    if (row === undefined) {
      hide(span);
      continue;
    }
    for (const column of columns) {
      row[column] = true;
    }
    chips.push({ ...span, lane });
  }

  // A hidden span makes each of its columns one that says "+N", which
  // takes that column's last lane from the chip there: until nothing moves.
  const hidden = new Set<MonthWeekChip<T>>();
  for (let changed = true; changed;) {
    changed = false;
    for (const chip of chips) {
      if (hidden.has(chip) || chip.lane !== lanes - 1) {
        continue;
      }
      if (columnsOf(chip).some((column) => (more[column] ?? 0) > 0)) {
        hidden.add(chip);
        hide(chip);
        changed = true;
      }
    }
  }
  return { chips: chips.filter((chip) => !hidden.has(chip)), more };
};
