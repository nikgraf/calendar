import { describe, expect, it, vi } from 'vite-plus/test';
import { Temporal } from '../time/temporal.ts';
import { EventRecord } from '../types.ts';
import { groupByDate, groupEventsByDay } from './dayGrouping.ts';
import { eventsOnDay } from './dayMembership.ts';

const instant = (iso: string): number => Temporal.Instant.from(iso).epochMilliseconds;

const record = (overrides: Partial<EventRecord>): EventRecord =>
  EventRecord.make({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    endUtc: instant('2026-07-07T10:00:00Z'),
    etag: null,
    id: 'evt',
    isAllDay: false,
    startUtc: instant('2026-07-07T09:00:00Z'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'x',
    updatedAt: 0,
    ...overrides,
  });

const days = Array.from({ length: 7 }, (_, index) =>
  Temporal.PlainDate.from('2026-07-06').add({ days: index }),
);

describe('groupEventsByDay', () => {
  it('groups anything with an event’s timing, keeping its own shape (a draft occurrence)', () => {
    const drafts = [
      {
        endUtc: instant('2026-07-08T11:00:00Z'),
        isAllDay: false,
        key: 'd1',
        startUtc: instant('2026-07-08T10:00:00Z'),
      },
      {
        endDate: '2026-07-11',
        endUtc: instant('2026-07-11T00:00:00Z'),
        isAllDay: true,
        key: 'd2',
        startDate: '2026-07-09',
        startUtc: instant('2026-07-09T00:00:00Z'),
      },
    ];
    const byDay = groupEventsByDay(drafts, days, 'UTC');
    expect(byDay.get('2026-07-08')?.map((draft) => draft.key)).toEqual(['d1']);
    expect(byDay.get('2026-07-09')?.map((draft) => draft.key)).toEqual(['d2']);
    expect(byDay.get('2026-07-10')?.map((draft) => draft.key)).toEqual(['d2']);
    expect(byDay.get('2026-07-11')).toEqual([]);
  });

  const events = [
    record({ id: 'timed' }),
    // Crosses local midnight in Vienna: 23:30–00:30 local.
    record({
      endUtc: instant('2026-07-08T22:30:00Z'),
      id: 'overnight',
      startUtc: instant('2026-07-08T21:30:00Z'),
    }),
    record({ endDate: '2026-07-10', id: 'multi-day', isAllDay: true, startDate: '2026-07-08' }),
    record({
      endDate: '2026-07-11',
      id: 'single-all-day',
      isAllDay: true,
      startDate: '2026-07-11',
    }),
    // Starts before the grid and runs into it.
    record({ endDate: '2026-07-07', id: 'from-before', isAllDay: true, startDate: '2026-07-01' }),
    record({
      endUtc: instant('2026-08-01T10:00:00Z'),
      id: 'outside',
      startUtc: instant('2026-08-01T09:00:00Z'),
    }),
  ];

  it('matches eventsOnDay for every day of the grid, in the same order', () => {
    const grouped = groupEventsByDay(events, days, 'Europe/Vienna');
    for (const day of days) {
      expect(grouped.get(day.toString())?.map((event) => event.id)).toEqual(
        eventsOnDay(events, day, 'Europe/Vienna').map((event) => event.id),
      );
    }
  });

  it('spans all-day events across their days and clips to the grid', () => {
    const grouped = groupEventsByDay(events, days, 'UTC');
    expect(grouped.get('2026-07-06')?.map((event) => event.id)).toEqual(['from-before']);
    expect(grouped.get('2026-07-08')?.map((event) => event.id)).toContain('multi-day');
    expect(grouped.get('2026-07-09')?.map((event) => event.id)).toEqual(['multi-day']);
    expect(grouped.get('2026-07-10')?.map((event) => event.id)).toEqual([]);
    expect(grouped.get('2026-07-11')?.map((event) => event.id)).toEqual(['single-all-day']);
  });

  it('asks the zone once per offset, not once per event and day', () => {
    // A busy month: 150 timed events over six weeks crossing Vienna's
    // autumn change. A conversion per event and day was 12,600 of them,
    // seconds on Hermes.
    const month = Array.from({ length: 42 }, (_, index) =>
      Temporal.PlainDate.from('2026-10-05').add({ days: index }),
    );
    const busy = Array.from({ length: 150 }, (_, index) =>
      record({
        endUtc: instant('2026-10-05T08:00:00Z') + index * 6.5 * 3_600_000 + 3_600_000,
        id: `busy-${String(index)}`,
        startUtc: instant('2026-10-05T08:00:00Z') + index * 6.5 * 3_600_000,
      }),
    );
    const conversions = vi.spyOn(Temporal.PlainDate.prototype, 'toZonedDateTime');
    try {
      const grouped = groupEventsByDay(busy, month, 'Europe/Vienna');
      expect(conversions.mock.calls.length).toBeLessThanOrEqual(3);
      for (const day of [month[0], month[20], month[41]]) {
        expect(grouped.get(day?.toString() ?? '')?.map((event) => event.id)).toEqual(
          day ? eventsOnDay(busy, day, 'Europe/Vienna').map((event) => event.id) : [],
        );
      }
    } finally {
      conversions.mockRestore();
    }
  });
});

describe('groupByDate', () => {
  it('buckets by the ISO date, keeps input order, skips undated items', () => {
    const tasks = [
      { dueDate: '2026-07-07', title: 'second on the 7th' },
      { dueDate: undefined, title: 'undated' },
      { dueDate: '2026-07-06', title: 'the 6th' },
      { dueDate: '2026-07-07', title: 'third on the 7th' },
    ];
    // Listed before "second" so order within a day is provably input order.
    const grouped = groupByDate(
      [{ dueDate: '2026-07-07', title: 'first on the 7th' }, ...tasks],
      (task) => task.dueDate,
    );
    expect([...grouped.keys()]).toEqual(['2026-07-07', '2026-07-06']);
    expect(grouped.get('2026-07-07')?.map((task) => task.title)).toEqual([
      'first on the 7th',
      'second on the 7th',
      'third on the 7th',
    ]);
    expect(grouped.get('2026-07-06')?.map((task) => task.title)).toEqual(['the 6th']);
    expect(grouped.has('undefined')).toBe(false);
  });

  it('returns an empty map for no items', () => {
    expect(groupByDate([], () => '2026-01-01').size).toBe(0);
  });
});
