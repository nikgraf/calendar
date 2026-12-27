import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { Account, CalendarInfo } from '@calendar/core';
import { AccountRepo, CalendarRepo, PendingOpRepo, reposLayer, runMigrations } from '@calendar/db';
import {
  GoogleCalendarClient,
  type GoogleCalendarClientShape,
  GoogleTasksClient,
  type GoogleTasksClientShape,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Scheduler } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { CALENDAR_COLOR_EVENT_ID, EventMutations } from './mutations.ts';

const stubTasksClient: GoogleTasksClientShape = {
  deleteTask: () => Effect.die('tasks not used in this test'),
  insertTask: () => Effect.die('tasks not used in this test'),
  listTaskLists: () => Effect.die('tasks not used in this test'),
  listTasks: () => Effect.die('tasks not used in this test'),
  moveTask: () => Effect.die('tasks not used in this test'),
  patchTask: () => Effect.die('tasks not used in this test'),
};

/** Mirror rows are only written while their account exists — seed the ones tests use. */
const seedAccounts = Effect.gen(function* () {
  const accounts = yield* AccountRepo;
  for (const id of ['acc-1', 'acc-2']) {
    yield* accounts.upsert(
      Account.make({
        contactsEnabled: false,
        createdAt: 1,
        email: `${id}@example.com`,
        id,
        provider: 'google',
        status: 'ok',
        tasksEnabled: true,
      }),
    );
  }
});

const makeLayer = (overrides: Partial<GoogleCalendarClientShape>) =>
  EventMutations.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(Layer.effectDiscard(seedAccounts)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(
      Layer.succeed(GoogleCalendarClient, {
        deleteCalendar: () => Effect.die('not used'),
        deleteEvent: () => Effect.void,
        getColors: () => Effect.succeed({ calendar: {} }),
        getEvent: () => Effect.die('unexpected get'),
        insertCalendar: () => Effect.die('not used'),
        insertEvent: () => Effect.die('unexpected insert'),
        listCalendars: () => Effect.succeed({ items: [] }),
        listEvents: () => Effect.succeed({ items: [] }),
        moveEvent: () => Effect.die('unexpected move'),
        patchCalendar: () => Effect.die('not used'),
        patchCalendarListEntry: () => Effect.die('unexpected calendarList patch'),
        patchEvent: () => Effect.die('unexpected patch'),
        replaceEvent: () => Effect.die('not used'),
        unsubscribeCalendar: () => Effect.die('not used'),
        ...overrides,
      }),
    ),
    Layer.provideMerge(Layer.succeed(GoogleTasksClient, stubTasksClient)),
  );

const workCalendar = (accountId: string) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId,
    colorHex: '#3b82f6',
    id: 'cal-1',
    isPrimary: true,
    isVisible: false,
    provider: 'google',
    summary: 'Work',
    timeZone: 'UTC',
  });

const seed = Effect.gen(function* () {
  const calendars = yield* CalendarRepo;
  yield* calendars.upsertMany([workCalendar('acc-1'), workCalendar('acc-2')]);
});

const colorOf = (accountId: string) =>
  Effect.gen(function* () {
    const calendars = yield* (yield* CalendarRepo).list(accountId);
    return calendars[0]!.colorHex;
  });

/**
 * The mutation kicks the queue drain right after its transaction
 * commits; a fiber yield there would let the push land before this test's
 * "pull while queued" step. Pin the yield cadence (see tasks.test.ts).
 */
const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

describe('EventMutations.setCalendarColor', () => {
  it.effect('updates locally, patches Google, and self-heals from the response', () => {
    const patches: Array<{ backgroundColor: string; calendarId: string; foregroundColor: string }> =
      [];
    const layer = makeLayer({
      patchCalendarListEntry: ({ backgroundColor, calendarId, foregroundColor }) => {
        patches.push({ backgroundColor, calendarId, foregroundColor });
        return Effect.succeed({
          accessRole: 'owner',
          backgroundColor,
          id: calendarId,
          summary: 'Work',
        });
      },
    });
    return Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      yield* mutations.setCalendarColor({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        colorHex: '#16A765',
      });
      // Optimistic + normalized to lowercase.
      expect(yield* colorOf('acc-1')).toBe('#16a765');
      expect(yield* colorOf('acc-2')).toBe('#3b82f6');

      // Simulate a pull overwriting the color while the op is queued.
      const calendars = yield* CalendarRepo;
      yield* calendars.upsertMany([workCalendar('acc-1')]);
      expect(yield* colorOf('acc-1')).toBe('#3b82f6');

      yield* mutations.processPendingOps;
      expect(patches).toEqual([
        { backgroundColor: '#16a765', calendarId: 'cal-1', foregroundColor: '#ffffff' },
      ]);
      // The response upsert restored the chosen color...
      expect(yield* colorOf('acc-1')).toBe('#16a765');
      // ...without resurrecting visibility (upsert must not touch it).
      const [calendar] = yield* calendars.list('acc-1');
      expect(calendar!.isVisible).toBe(false);

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(0);
    }).pipe(noYield, Effect.provide(layer));
  });

  it.effect('coalesces per account: only the latest color op survives', () =>
    Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      yield* mutations.setCalendarColor({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        colorHex: '#f83a22',
      });
      yield* mutations.setCalendarColor({
        accountId: 'acc-2',
        calendarId: 'cal-1',
        colorHex: '#7bd148',
      });
      yield* mutations.setCalendarColor({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        colorHex: '#4986e7',
      });

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(2);
      expect(ops.every((op) => op.eventId === CALENDAR_COLOR_EVENT_ID)).toBe(true);
      const byAccount = new Map(ops.map((op) => [op.accountId, op.colorHex]));
      expect(byAccount.get('acc-1')).toBe('#4986e7');
      // The other account's queued color is untouched by acc-1's coalescing.
      expect(byAccount.get('acc-2')).toBe('#7bd148');
    }).pipe(Effect.provide(makeLayer({}))),
  );

  it.effect('rejects invalid hex instead of queueing a doomed op', () =>
    Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const exit = yield* Effect.exit(
        mutations.setCalendarColor({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          colorHex: 'tomato',
        }),
      );
      expect(exit._tag).toBe('Failure');
      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(0);
      expect(yield* colorOf('acc-1')).toBe('#3b82f6');
    }).pipe(Effect.provide(makeLayer({}))),
  );
});

describe('discarding a color change', () => {
  it.effect('puts the color back that the first queued change replaced', () =>
    Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const paint = (colorHex: string) =>
        mutations.setCalendarColor({ accountId: 'acc-1', calendarId: 'cal-1', colorHex });
      yield* paint('#16a765');
      yield* paint('#4986e7');
      const queue = yield* PendingOpRepo;
      const [op] = yield* queue.listAll;
      expect(op?.beforeColorHex).toBe('#3b82f6');
      expect(yield* colorOf('acc-1')).toBe('#4986e7');

      yield* mutations.discardPendingOp(op!.id);
      expect(yield* colorOf('acc-1')).toBe('#3b82f6');
      expect(yield* queue.listAll).toEqual([]);
    }).pipe(noYield, Effect.provide(makeLayer({}))),
  );
});

describe('discarding a color change after a pull changed the color', () => {
  it.effect('keeps the color another device chose meanwhile', () =>
    Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      yield* mutations.setCalendarColor({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        colorHex: '#16a765',
      });
      // A calendar-list pull: no pending flag keeps it off a calendar.
      yield* (yield* CalendarRepo).upsertMany([
        CalendarInfo.make({ ...workCalendar('acc-1'), colorHex: '#7bd148' }),
      ]);
      const [op] = yield* (yield* PendingOpRepo).listAll;
      yield* mutations.discardPendingOp(op!.id);
      expect(yield* colorOf('acc-1')).toBe('#7bd148');
    }).pipe(noYield, Effect.provide(makeLayer({}))),
  );
});

describe('a color change queued over a pulled color', () => {
  it.effect('takes the pulled color as its baseline, not the replaced change’s', () =>
    Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const paint = (colorHex: string) =>
        mutations.setCalendarColor({ accountId: 'acc-1', calendarId: 'cal-1', colorHex });
      yield* paint('#16a765');
      // Another device chose a color; the calendar-list pull installed it.
      yield* (yield* CalendarRepo).upsertMany([
        CalendarInfo.make({ ...workCalendar('acc-1'), colorHex: '#7bd148' }),
      ]);
      yield* paint('#4986e7');
      const [op] = yield* (yield* PendingOpRepo).listAll;
      expect(op?.beforeColorHex).toBe('#7bd148');
      yield* mutations.discardPendingOp(op!.id);
      expect(yield* colorOf('acc-1')).toBe('#7bd148');
    }).pipe(noYield, Effect.provide(makeLayer({}))),
  );
});
