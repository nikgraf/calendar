import { describe, expect, it } from 'vite-plus/test';
import { monthWeekLayout, monthWeekSpans, type MonthWeekSpan } from './monthWeek.ts';

const same = (item: string) => item;
const span = (item: string, first: number, last = first): MonthWeekSpan<string> => ({
  first,
  item,
  last,
});
/** The chips as "item@lane", in the order placed. */
const drawn = (spans: ReadonlyArray<MonthWeekSpan<string>>, lanes: number) =>
  monthWeekLayout(spans, lanes).chips.map((chip) => `${chip.item}@${String(chip.lane)}`);

describe('month week spans', () => {
  it('makes one span of an item listed on consecutive days', () => {
    const spans = monthWeekSpans(
      [[], ['yoga'], ['trip', 'dentist'], ['trip'], ['trip', 'lunch'], [], []],
      same,
    );
    expect(spans).toEqual([
      span('trip', 2, 4),
      span('yoga', 1),
      span('dentist', 2),
      span('lunch', 4),
    ]);
  });

  it('puts the spans over several days first, the earlier and then the longer leading', () => {
    const spans = monthWeekSpans(
      [['a'], ['short', 'long', 'b'], ['short', 'long'], ['long', 'late'], ['late'], [], []],
      same,
    );
    expect(spans.map((entry) => entry.item)).toEqual(['long', 'short', 'late', 'a', 'b']);
  });

  it('starts a new span when an item comes back after a day off', () => {
    const spans = monthWeekSpans([['run'], [], ['run'], ['run'], [], [], []], same);
    expect(spans).toEqual([span('run', 2, 3), span('run', 0)]);
  });

  it('draws an item listed twice on a day once', () => {
    expect(monthWeekSpans([['a', 'a'], ['a'], [], [], [], [], []], same)).toEqual([
      span('a', 0, 1),
    ]);
  });

  it('reads a week of seven days and no more', () => {
    const spans = monthWeekSpans([['a'], [], [], [], [], [], ['b'], ['b', 'c']], same);
    expect(spans).toEqual([span('a', 0), span('b', 6)]);
  });
});

describe('month week layout', () => {
  it('gives each span the first lane free on all its columns', () => {
    expect(
      drawn([span('trip', 2, 4), span('visit', 4, 6), span('yoga', 1), span('lunch', 4)], 5),
    ).toEqual(['trip@0', 'visit@1', 'yoga@0', 'lunch@2']);
  });

  it('draws every chip of a column that fits, with no "+N"', () => {
    const layout = monthWeekLayout([span('a', 3), span('b', 3), span('c', 3)], 3);
    expect(layout.chips.map((chip) => chip.lane)).toEqual([0, 1, 2]);
    expect(layout.more).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('gives the last lane of a column that overflows to "+N"', () => {
    const layout = monthWeekLayout(
      [span('a', 3), span('b', 3), span('c', 3), span('d', 3), span('other', 5)],
      3,
    );
    // c would fit, but its lane now says "+2": it is counted with d.
    expect(layout.chips.map((chip) => chip.item)).toEqual(['a', 'b', 'other']);
    expect(layout.more).toEqual([0, 0, 0, 2, 0, 0, 0]);
  });

  it('counts a span that lost its line on every column it covers', () => {
    const layout = monthWeekLayout(
      [span('a', 1), span('b', 1), span('wide', 1, 3), span('c', 1), span('d', 3)],
      3,
    );
    // Column 1 overflows (a, b, wide, c): wide sits in its last lane there,
    // so it goes, and columns 2 and 3 say "+1" for it. d keeps lane 0.
    expect(layout.chips.map((chip) => chip.item)).toEqual(['a', 'b', 'd']);
    expect(layout.more).toEqual([0, 2, 1, 1, 0, 0, 0]);
  });

  it('carries on: a "+N" a hidden span brings takes the last lane of its other columns', () => {
    const layout = monthWeekLayout(
      [
        span('top', 0, 2),
        span('mid', 0, 2),
        span('wide', 0, 2),
        span('over', 0),
        span('x', 4),
        span('y', 4),
        span('z', 4),
      ],
      3,
    );
    // over has no lane, so column 0 says "+N" and wide loses its lane on
    // all three columns; column 4 fits and keeps its three chips.
    expect(layout.chips.map((chip) => chip.item)).toEqual(['top', 'mid', 'x', 'y', 'z']);
    expect(layout.more).toEqual([2, 1, 1, 0, 0, 0, 0]);
  });

  it('draws nothing without a lane and counts everything', () => {
    const layout = monthWeekLayout([span('a', 0, 1), span('b', 1)], 0);
    expect(layout.chips).toEqual([]);
    expect(layout.more).toEqual([1, 2, 0, 0, 0, 0, 0]);
  });

  it('shows a lone lane as the chip when it fits and as "+N" when it does not', () => {
    expect(drawn([span('a', 2)], 1)).toEqual(['a@0']);
    const layout = monthWeekLayout([span('a', 2), span('b', 2)], 1);
    expect(layout.chips).toEqual([]);
    expect(layout.more[2]).toBe(2);
  });

  it('lays out a backlog of thousands on one day without searching a lane for each', () => {
    // Today's cell lists every overdue and undated task: only the lanes
    // drawn are searched, the rest is counted.
    const backlog = Array.from({ length: 30_000 }, (_, index) => ({
      first: 4,
      item: `task ${String(index)}`,
      last: 4,
    }));
    const started = performance.now();
    const layout = monthWeekLayout(backlog, 5);
    const took = performance.now() - started;
    expect(layout.chips.map((chip) => chip.item)).toEqual(['task 0', 'task 1', 'task 2', 'task 3']);
    expect(layout.more).toEqual([0, 0, 0, 0, 29_996, 0, 0]);
    // A lane per item took seconds here; this takes a few milliseconds.
    expect(took).toBeLessThan(400);
  });
});
