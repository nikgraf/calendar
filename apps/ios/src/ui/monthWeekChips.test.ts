import {
  BirthdayOccurrence,
  BirthdayRecord,
  EventRecord,
  groupByDate,
  groupEventsByDay,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { weekChips, type WeekSource } from './monthWeekChips.ts';

const ZONE = 'Europe/Vienna';
// A Monday, and the weeks around it the month list has loaded.
const MONDAY = Temporal.PlainDate.from('2026-07-06');
const LOADED = Array.from({ length: 21 }, (_, index) => MONDAY.add({ days: index - 7 }));

/** Epoch ms of a wall-clock time on a day of the week (0 = Monday). */
const at = (day: number, time: string): number =>
  MONDAY.add({ days: day }).toZonedDateTime({ plainTime: time, timeZone: ZONE }).toInstant()
    .epochMilliseconds;

const timed = (id: string, day: number, start: string, endDay: number, end: string): EventRecord =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: at(endDay, end),
    etag: null,
    id,
    isAllDay: false,
    startUtc: at(day, start),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
  });

/** An all-day event from `day` for `days` days. */
const allDay = (id: string, day: number, days: number): EventRecord =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endDate: MONDAY.add({ days: day + days }).toString(),
    endUtc: at(day + days, '00:00'),
    etag: null,
    id,
    isAllDay: true,
    startDate: MONDAY.add({ days: day }).toString(),
    startUtc: at(day, '00:00'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
  });

const task = (id: string, day: number): TaskRecord =>
  TaskRecord.make({
    accountId: 'acc',
    dueDate: MONDAY.add({ days: day }).toString(),
    id,
    listId: 'list',
    provider: 'google',
    status: 'needsAction',
    title: id,
    updatedAt: 0,
  });

const birthday = (id: string, day: number): BirthdayOccurrence => {
  const date = MONDAY.add({ days: day });
  return BirthdayOccurrence.make({
    date: date.toString(),
    record: BirthdayRecord.make({
      day: date.day,
      displayName: id,
      id,
      month: date.month,
      sources: [],
    }),
  });
};

const source = (parts: {
  readonly birthdays?: ReadonlyArray<BirthdayOccurrence>;
  readonly events?: ReadonlyArray<EventRecord>;
  readonly tasks?: ReadonlyArray<TaskRecord>;
  readonly today?: number;
  readonly todayTasks?: ReadonlyArray<TaskRecord>;
}): WeekSource => ({
  birthdaysByDay: groupByDate(parts.birthdays ?? [], (entry) => entry.date),
  eventsByDay: groupEventsByDay(parts.events ?? [], LOADED, ZONE),
  tasksByDay: groupByDate(parts.tasks ?? [], (entry) => entry.dueDate),
  today: MONDAY.add({ days: parts.today ?? 30 }).toString(),
  todayTasks: parts.todayTasks ?? [],
});

/** The chips as "title first–last @lane", with ■ for a filled one and ‹ › for a square end. */
const drawn = (week: ReturnType<typeof weekChips>): Array<string> =>
  week.chips.map((chip) => {
    const { item } = chip;
    const title =
      item.kind === 'event'
        ? item.event.title
        : item.kind === 'task'
          ? item.task.title
          : item.birthday.record.displayName;
    return `${chip.fromBefore ? '‹' : ''}${chip.filled ? '■' : ''}${title}${chip.intoNext ? '›' : ''} ${String(chip.first)}–${String(chip.last)} @${String(chip.lane)}`;
  });

describe('a month week’s chips', () => {
  it('lists a day’s events, then its birthdays, then its tasks, each in its own lane', () => {
    const week = weekChips(
      MONDAY,
      source({
        birthdays: [birthday('Mia', 2)],
        events: [timed('Lunch', 2, '12:00', 2, '13:00'), allDay('Holiday', 2, 1)],
        tasks: [task('Passport', 2)],
      }),
      5,
    );
    expect(drawn(week)).toEqual([
      '■Holiday 2–2 @0',
      'Lunch 2–2 @1',
      'Mia 2–2 @2',
      'Passport 2–2 @3',
    ]);
    expect(week.days[2]).toMatchObject({ iso: '2026-07-08', isToday: false });
    expect(week.days.map((day) => day.events.length)).toEqual([0, 0, 2, 0, 0, 0, 0]);
  });

  it('draws an event over several days as one filled chip across them, above the days’ own', () => {
    const week = weekChips(
      MONDAY,
      source({
        events: [timed('Yoga', 1, '18:00', 1, '19:00'), allDay('Offsite', 1, 3)],
      }),
      5,
    );
    expect(drawn(week)).toEqual(['■Offsite 1–3 @0', 'Yoga 1–1 @1']);
  });

  it('fills a timed event that runs past midnight, which is on both days', () => {
    const week = weekChips(MONDAY, source({ events: [timed('Party', 3, '20:00', 4, '02:00')] }), 5);
    expect(drawn(week)).toEqual(['■Party 3–4 @0']);
  });

  it('keeps a timed event that ends at midnight on its own day, as a dot and a title', () => {
    const week = weekChips(
      MONDAY,
      source({ events: [timed('Concert', 3, '20:00', 4, '00:00')] }),
      5,
    );
    expect(drawn(week)).toEqual(['Concert 3–3 @0']);
  });

  it('leaves a span’s end square where the week before or after carries it on', () => {
    const events = [allDay('Trip', 5, 4), timed('Night shift', -1, '22:00', 0, '06:00')];
    expect(drawn(weekChips(MONDAY, source({ events }), 5))).toEqual([
      '■Trip› 5–6 @0',
      // On one day of this week, but a span all the same: filled.
      '‹■Night shift 0–0 @0',
    ]);
    expect(drawn(weekChips(MONDAY.add({ days: 7 }), source({ events }), 5))).toEqual([
      '‹■Trip 0–1 @0',
    ]);
    expect(drawn(weekChips(MONDAY.subtract({ days: 7 }), source({ events }), 5))).toEqual([
      '■Night shift› 6–6 @0',
    ]);
  });

  it('puts the overdue and undated tasks on today, before the tasks due today', () => {
    const late = task('Late', -3);
    const week = weekChips(
      MONDAY,
      source({ tasks: [task('Due', 4)], today: 4, todayTasks: [late] }),
      5,
    );
    expect(drawn(week)).toEqual(['Late 4–4 @0', 'Due 4–4 @1']);
    expect(week.days[4]?.isToday).toBe(true);
    expect(week.days[4]?.tasks.map((entry) => entry.title)).toEqual(['Late', 'Due']);
    // The same week on another day: the backlog is not there.
    expect(
      drawn(
        weekChips(MONDAY, source({ tasks: [task('Due', 4)], today: 12, todayTasks: [late] }), 5),
      ),
    ).toEqual(['Due 4–4 @0']);
  });

  it('counts what a day’s lanes do not hold in its "+N", tasks before events', () => {
    const week = weekChips(
      MONDAY,
      source({
        events: [
          timed('A', 2, '09:00', 2, '10:00'),
          timed('B', 2, '11:00', 2, '12:00'),
          timed('C', 2, '13:00', 2, '14:00'),
        ],
        tasks: [task('T', 2)],
      }),
      3,
    );
    expect(drawn(week)).toEqual(['A 2–2 @0', 'B 2–2 @1']);
    expect(week.more).toEqual([0, 0, 2, 0, 0, 0, 0]);
  });

  it('keeps a birthday on its day only and gives every chip of a week its own key', () => {
    const week = weekChips(
      MONDAY,
      source({
        birthdays: [birthday('Mia', 1), birthday('Mia', 2)],
        events: [timed('Yoga', 1, '18:00', 1, '19:00'), timed('Yoga', 3, '18:00', 3, '19:00')],
      }),
      5,
    );
    expect(drawn(week)).toEqual(['Yoga 1–1 @0', 'Mia 1–1 @1', 'Mia 2–2 @0', 'Yoga 3–3 @0']);
    expect(new Set(week.chips.map((chip) => chip.key)).size).toBe(4);
  });
});
