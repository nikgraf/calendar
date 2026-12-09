import { makeFakeAppleCalendarClient } from '@calendar/apple-calendar';
import {
  Account,
  type AskAnswer,
  askAnswerSentence,
  type AskResult,
  CalendarInfo,
  EventRecord,
  type SearchBestHit,
  type SearchQuery,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  EventRepo,
  reposLayer,
  runMigrations,
  TaskRepo,
} from '@calendar/db';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { commonBackendHandlers } from './backendHandlers.ts';
import { SearchIndex } from './searchIndex.ts';

const VIENNA = 'Europe/Vienna';
const HOUR = 3_600_000;
const TODAY = '2026-12-04';

const at = (wall: string): number =>
  Temporal.PlainDateTime.from(wall).toZonedDateTime(VIENNA).epochMilliseconds;

// A Friday afternoon.
const NOW = at(`${TODAY}T15:00`);

const ask = (answer: AskAnswer, query: SearchQuery) =>
  commonBackendHandlers.ask({ answer, query, timeZone: VIENNA }) as Effect.Effect<
    AskResult,
    unknown,
    SearchIndex
  >;

const event = (id: string, start: number, overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'work',
    endUtc: start + HOUR,
    etag: null,
    id,
    isAllDay: false,
    startTimeZone: VIENNA,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: id,
    updatedAt: 1,
    ...overrides,
  });

const calendar = (overrides: Partial<CalendarInfo>) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#4285f4',
    id: 'work',
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: 'Work',
    timeZone: VIENNA,
    ...overrides,
  });

const task = (id: string, overrides: Partial<TaskRecord> = {}) =>
  TaskRecord.make({
    accountId: 'acc',
    id,
    listId: 'inbox',
    provider: 'google',
    status: 'needsAction',
    title: id,
    updatedAt: 1,
    ...overrides,
  });

const seed = Effect.gen(function* () {
  yield* (yield* AccountRepo).upsert(
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'acc@example.com',
      id: 'acc',
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
  );
  yield* (yield* CalendarRepo).upsertMany([
    calendar({}),
    calendar({ id: 'hidden', isVisible: false, summary: 'Hidden' }),
  ]);
  const tasks = yield* TaskRepo;
  yield* tasks.upsertLists(
    [
      TaskListInfo.make({
        accountId: 'acc',
        id: 'inbox',
        isVisible: true,
        provider: 'google',
        title: 'Inbox',
      }),
    ],
    1,
  );
  yield* (yield* EventRepo).upsertMany([
    event('Lunch with Sarah', at('2026-11-12T12:30')),
    event('Lunch with Sarah again', at('2026-10-02T12:30')),
    event('Lunch with Sarah ahead', at('2026-12-18T12:30')),
    event('Lunch with Sarah, hidden', at('2026-11-30T12:30'), { calendarId: 'hidden' }),
    // Yoga every Tuesday from 3 November: 5 before today, more to come.
    event('yoga', at('2026-11-03T07:00'), {
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU'],
      title: 'Yoga',
    }),
  ]);
  yield* tasks.upsertTasks(
    [
      task('Pay the rent', { dueDate: '2026-12-01' }),
      task('Pay the gym', { dueDate: '2026-12-09' }),
    ],
    1,
  );
});

const testLayer = () =>
  SearchIndex.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(makeFakeAppleCalendarClient({}).client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const titleOf = (row: SearchBestHit): string =>
  row.kind === 'event' ? row.hit.event.title : row.task.title;

describe('ask handler', () => {
  it.effect('finds the latest and the next, never in a hidden calendar', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const query = { terms: ['lunch', 'sarah'] };
      const latest = yield* ask('latest', query);
      expect(latest.rows.map(titleOf)).toEqual(['Lunch with Sarah']);
      expect(
        askAnswerSentence({
          answer: 'latest',
          query,
          result: latest,
          timeZone: VIENNA,
          today: TODAY,
        }),
      ).toBe('Last: Lunch with Sarah, Thu, Nov 12 · 12:30 – 1:30 PM (3 weeks ago).');
      const next = yield* ask('next', query);
      expect(next.rows.map(titleOf)).toEqual(['Lunch with Sarah ahead']);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('counts a series as its times in the days asked about', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const november = { from: '2026-11-01', terms: ['yoga'], to: '2026-11-30' };
      const found = yield* ask('count', november);
      expect(found).toMatchObject({ past: 4, upcoming: 0 });
      expect(found.rows).toHaveLength(4);
      expect(
        askAnswerSentence({
          answer: 'count',
          query: november,
          result: found,
          timeZone: VIENNA,
          today: TODAY,
        }),
      ).toBe('4 matches (Nov 1 – Nov 30).');

      // No days: from the series' start to the end of the search window, split at now.
      const all = yield* ask('count', { terms: ['yoga'] });
      expect(all.past).toBe(5);
      expect(all.upcoming).toBeGreaterThan(100);
      // The latest is the last one over: Tuesday's.
      const latest = yield* ask('latest', { terms: ['yoga'] });
      expect(latest.rows.map((row) => row.kind === 'event' && row.hit.event.startUtc)).toEqual([
        at('2026-12-01T07:00'),
      ]);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('lists what is still to come first, and counts tasks by their due day', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const found = yield* ask('list', { terms: ['pay'] });
      expect(found.rows.map(titleOf)).toEqual(['Pay the gym', 'Pay the rent']);
      expect(found).toMatchObject({ past: 1, upcoming: 1 });
      expect(
        askAnswerSentence({
          answer: 'list',
          query: { terms: ['pay'] },
          result: found,
          timeZone: VIENNA,
          today: TODAY,
        }),
      ).toBe('2 matches — 1 before today, 1 still to come.');
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('says when a word was read as a near spelling, not as the one asked', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const query = { terms: ['lunch', 'sarha'] };
      const latest = yield* ask('latest', query);
      expect(latest.near).toEqual([{ read: 'sarah', typed: 'sarha' }]);
      expect(
        askAnswerSentence({
          answer: 'latest',
          query,
          result: latest,
          timeZone: VIENNA,
          today: TODAY,
        }),
      ).toBe(
        'No “sarha”, so for “sarah”: Last: Lunch with Sarah, Thu, Nov 12 · 12:30 – 1:30 PM (3 weeks ago).',
      );
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('answers about the word asked, not every word that holds it', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      yield* (yield* EventRepo).upsertMany([
        event('Lunch with Ann', at('2026-11-20T12:30')),
        event('Annual review', at('2026-12-02T10:00')),
        event('Sprint planning', at('2026-12-03T09:00')),
      ]);
      const latest = yield* ask('latest', { terms: ['ann'] });
      expect(latest.rows.map(titleOf)).toEqual(['Lunch with Ann']);
      expect((yield* ask('count', { terms: ['ann'] })).past).toBe(1);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('says when nothing matches', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const query = { from: '2026-12-07', terms: ['dentist'], to: '2026-12-13' };
      const found = yield* ask('next', query);
      expect(found).toEqual({ near: [], past: 0, rows: [], upcoming: 0 });
      expect(
        askAnswerSentence({ answer: 'next', query, result: found, timeZone: VIENNA, today: TODAY }),
      ).toBe('Nothing coming up (Dec 7 – Dec 13).');
    }).pipe(Effect.provide(testLayer())),
  );
});
