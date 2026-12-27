import { describe, expect, it } from 'vite-plus/test';
import { plainDateToUtcMs } from '../time/convert.ts';
import { weekStart } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import { EventRecord } from '../types.ts';
import {
  allDayEventSpan,
  capAllDayLane,
  freeLaneRow,
  laneRowsByDay,
  layoutAllDayLane,
} from './allDayLane.ts';
import { bufferedDays } from './dayStrip.ts';

const monday = weekStart(Temporal.PlainDate.from('2026-07-08'));
// Saturday to the Tuesday after next Sunday: 11 columns.
const strip = bufferedDays(monday, 7, 2);
const iso = (days: number) => monday.add({ days }).toString();
const event = (start: number, end: number, dates = true) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    ...(dates ? { endDate: iso(end), startDate: iso(start) } : {}),
    endUtc: plainDateToUtcMs(iso(end)),
    etag: '"1"',
    id: 'evt',
    isAllDay: true,
    startUtc: plainDateToUtcMs(iso(start)),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: 'Fair',
    updatedAt: 1,
  });

const columns = (start: number, end: number, dates = true) => {
  const span = allDayEventSpan(event(start, end, dates), strip);
  return span && [span.startDayIndex, span.endDayIndex];
};

describe('allDayEventSpan', () => {
  it('is the event’s own days, clipped to the strip', () => {
    expect(columns(0, 1)).toEqual([2, 3]);
    expect(columns(1, 4)).toEqual([3, 6]);
    expect(columns(-9, -1)).toEqual([0, 1]);
    expect(columns(8, 20)).toEqual([10, 11]);
    expect(columns(-9, 20)).toEqual([0, 11]);
  });

  it('is nothing for an event before or after the strip', () => {
    // The day after the last one drawn, and one of the next week.
    expect(columns(9, 10)).toBeNull();
    expect(columns(12, 15)).toBeNull();
    expect(columns(-3, -2)).toBeNull();
    expect(allDayEventSpan(event(0, 1), [])).toBeNull();
  });

  it('gives a day whose end is its start that one day', () => {
    expect(columns(0, 0)).toEqual([2, 3]);
    expect(columns(-2, -2)).toEqual([0, 1]);
    expect(columns(-3, -3)).toBeNull();
  });

  it('reads the days off the instants when the dates are missing', () => {
    expect(columns(1, 3, false)).toEqual([3, 5]);
  });
});

describe('layoutAllDayLane', () => {
  it('packs non-overlapping chips into one row and overlapping ones below', () => {
    const { placed } = layoutAllDayLane(
      [
        { endDayIndex: 2, id: 'a', startDayIndex: 0 },
        { endDayIndex: 4, id: 'b', startDayIndex: 2 },
        { endDayIndex: 3, id: 'c', startDayIndex: 1 },
      ],
      7,
    );
    const rowOf = Object.fromEntries(placed.map((span) => [span.id, span.row]));
    expect(rowOf).toEqual({ a: 0, b: 0, c: 1 });
    expect(laneRowsByDay(placed, 7)).toEqual([1, 2, 2, 1, 0, 0, 0]);
  });

  it('gives longer spans the first rows when they start on the same day', () => {
    const { placed } = layoutAllDayLane(
      [
        { endDayIndex: 1, id: 'short', startDayIndex: 0 },
        { endDayIndex: 5, id: 'long', startDayIndex: 0 },
      ],
      7,
    );
    expect(placed.map((span) => span.id)).toEqual(['long', 'short']);
    expect(placed.find((span) => span.id === 'long')?.row).toBe(0);
    expect(placed.find((span) => span.id === 'short')?.row).toBe(1);
  });

  it('clips spans to the strip and drops those entirely outside it', () => {
    const { placed } = layoutAllDayLane(
      [
        { endDayIndex: 10, id: 'runs-past', startDayIndex: 5 },
        { endDayIndex: 2, id: 'starts-before', startDayIndex: -3 },
        { endDayIndex: 9, id: 'outside', startDayIndex: 8 },
      ],
      7,
    );
    expect(placed.map((span) => [span.id, span.startDayIndex, span.endDayIndex])).toEqual([
      ['starts-before', 0, 2],
      ['runs-past', 5, 7],
    ]);
  });

  it('is empty for no spans', () => {
    expect(layoutAllDayLane([], 7)).toEqual({ placed: [] });
  });
});

const oneDay = (id: string, day: number, row: number) => ({
  endDayIndex: day + 1,
  id,
  row,
  startDayIndex: day,
});

describe('capAllDayLane', () => {
  it('hides nothing when the lane fits the cap', () => {
    const placed = [oneDay('a', 0, 0), oneDay('b', 0, 1), oneDay('c', 0, 2), oneDay('d', 3, 0)];
    expect(capAllDayLane(placed, 7, 3)).toEqual({
      moreByDay: [0, 0, 0, 0, 0, 0, 0],
      visible: placed,
    });
  });

  it('gives an overflowing column its last row to the "+N more" chip', () => {
    const placed = [
      oneDay('a', 2, 0),
      oneDay('b', 2, 1),
      oneDay('c', 2, 2),
      oneDay('d', 2, 3),
      oneDay('e', 2, 4),
      oneDay('f', 4, 2),
    ];
    const capped = capAllDayLane(placed, 7, 3);
    expect(capped.visible.map((span) => span.id)).toEqual(['a', 'b', 'f']);
    expect(capped.moreByDay).toEqual([0, 0, 3, 0, 0, 0, 0]);
  });

  it('hides a multi-day chip on the cap row once any covered column overflows, counting it in each', () => {
    const placed = [
      { endDayIndex: 5, id: 'long', row: 2, startDayIndex: 1 },
      oneDay('a', 3, 0),
      oneDay('b', 3, 1),
      oneDay('c', 3, 3),
    ];
    const capped = capAllDayLane(placed, 7, 3);
    expect(capped.visible.map((span) => span.id)).toEqual(['a', 'b']);
    expect(capped.moreByDay).toEqual([0, 1, 1, 2, 1, 0, 0]);
  });

  it('always hides a chip packed below the cap, even where no column is over it', () => {
    // Greedy packing can leave a chip on row 3 whose columns hold three
    // chips each; the "+N more" it needs still evicts the row-2 chip there.
    const placed = [oneDay('a', 0, 0), oneDay('b', 0, 1), oneDay('c', 0, 2), oneDay('d', 0, 3)];
    const capped = capAllDayLane(placed, 7, 3);
    expect(capped.visible.map((span) => span.id)).toEqual(['a', 'b']);
    expect(capped.moreByDay[0]).toBe(2);
  });

  it('is empty for an empty lane', () => {
    expect(capAllDayLane([], 3, 3)).toEqual({ moreByDay: [0, 0, 0], visible: [] });
  });
});

describe('laneRowsByDay', () => {
  it('counts one past the lowest chip covering each day, multi-day chips in every day they cover', () => {
    const { placed } = layoutAllDayLane(
      [
        { endDayIndex: 4, id: 'trip', startDayIndex: 1 },
        { endDayIndex: 3, id: 'task', startDayIndex: 2 },
        { endDayIndex: 3, id: 'birthday', startDayIndex: 2 },
      ],
      5,
    );
    expect(laneRowsByDay(placed, 5)).toEqual([0, 1, 3, 1, 0]);
  });

  it('counts the rows above a chip packed lower, also on a day nothing else covers', () => {
    // "late" lands on row 1 under "long", so day 3 draws two rows for one chip.
    const { placed } = layoutAllDayLane(
      [
        { endDayIndex: 3, id: 'long', startDayIndex: 0 },
        { endDayIndex: 2, id: 'early', startDayIndex: 1 },
        { endDayIndex: 4, id: 'late', startDayIndex: 2 },
      ],
      4,
    );
    expect(placed.find((span) => span.id === 'late')?.row).toBe(1);
    expect(laneRowsByDay(placed, 4)).toEqual([1, 2, 2, 2]);
  });

  it('gives a capped day its "+N more" row', () => {
    const spans = Array.from({ length: 5 }, (_, index) => ({
      endDayIndex: 2,
      id: `chore-${String(index)}`,
      startDayIndex: 1,
    }));
    const { placed } = layoutAllDayLane(spans, 3);
    const capped = capAllDayLane(placed, 3, 3);
    expect(capped.visible).toHaveLength(2);
    expect(laneRowsByDay(capped.visible, 3, { maxRows: 3, moreByDay: capped.moreByDay })).toEqual([
      0, 3, 0,
    ]);
  });

  it('clips a span to the drawn days', () => {
    expect(laneRowsByDay([{ endDayIndex: 9, id: 'long', row: 1, startDayIndex: -2 }], 3)).toEqual([
      2, 2, 2,
    ]);
  });
});

describe('freeLaneRow', () => {
  const placed = [
    { endDayIndex: 2, id: 'a', row: 0, startDayIndex: 0 },
    { endDayIndex: 4, id: 'b', row: 1, startDayIndex: 1 },
    { endDayIndex: 4, id: 'c', row: 0, startDayIndex: 3 },
  ];

  it('is the first one no chip of the same days is in', () => {
    expect(freeLaneRow(placed, { endDayIndex: 5, startDayIndex: 4 })).toBe(0);
    expect(freeLaneRow(placed, { endDayIndex: 3, startDayIndex: 2 })).toBe(0);
    expect(freeLaneRow(placed, { endDayIndex: 1, startDayIndex: 0 })).toBe(1);
    expect(freeLaneRow(placed, { endDayIndex: 4, startDayIndex: 2 })).toBe(2);
  });
});
