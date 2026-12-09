import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountRepo, EventRepo, reposLayer, runMigrations, TaskRepo } from '@calendar/db';
import {
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleOAuthConfig,
  GoogleTasksClient,
  TokenManager,
  TokenStore,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Clock, Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from '../appleCalendarEvents.ts';
import { SyncEngine } from '../engine.ts';
import { EventMutations } from '../mutations.ts';
import { type GoogleFixture, googleFixtureLayer, seedFixtureAccounts } from './googleFixture.ts';

const fixture: GoogleFixture = {
  accounts: [
    { email: 'fixture@solunivo.test', id: 'fixture-google', tasksEnabled: true },
    { email: 'imported@example.com', id: 'signed-out', signedOut: true, tasksEnabled: true },
  ],
  taskLists: [{ id: 'mock-list', title: 'Mock Tasks' }],
  tasks: {
    'mock-list': [
      {
        due: '2030-01-02T00:00:00.000Z',
        id: 'task-seeded',
        status: 'needsAction',
        title: 'Seeded task',
        updated: '2030-01-01T00:00:00.000Z',
      },
    ],
  },
};

/**
 * The app's composition, with the fixture where the platform layer goes.
 * Each one built is a launch: a new fake from the fixture, over the
 * database at `filename`.
 */
const launchLayer = (launched: GoogleFixture, filename: string) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(TokenManager.layer),
    Layer.provideMerge(googleFixtureLayer(launched)),
    Layer.provideMerge(GoogleOAuthConfig.layer({ clientId: 'unconfigured' })),
  );

const appLayer = launchLayer(fixture, ':memory:');

/**
 * A fixture as the iOS one builds itself at each launch: a weekly series
 * anchored to the day the app started on.
 */
const seriesFixture = (day: string): GoogleFixture => ({
  accounts: [{ email: 'fixture@solunivo.test', id: 'fixture-google', tasksEnabled: false }],
  calendars: [
    { accessRole: 'owner', id: 'mock-calendar', primary: true, summary: 'Mock Calendar' },
  ],
  events: {
    'mock-calendar': [
      {
        end: { dateTime: `${day}T12:30:00Z` },
        id: 'fixture-series',
        recurrence: ['RRULE:FREQ=WEEKLY'],
        start: { dateTime: `${day}T12:00:00Z` },
        status: 'confirmed',
        summary: 'Weekly series',
      },
    ],
  },
});

const startOf = (eventId: string) =>
  Effect.gen(function* () {
    const event = yield* (yield* EventRepo).getById('fixture-google', 'mock-calendar', eventId);
    return event?.startUtc;
  });

describe('googleFixtureLayer', () => {
  it.effect('seeds the accounts, hands out a token, and syncs lists and tasks from the fake', () =>
    Effect.gen(function* () {
      yield* seedFixtureAccounts(fixture);
      yield* seedFixtureAccounts(fixture); // idempotent
      const accounts = yield* (yield* AccountRepo).list;
      // In the fixture's order, stamped apart rather than tied on one
      // millisecond; the signed-out one waits for a sign-in.
      expect(accounts.map((account) => [account.id, account.status])).toEqual([
        ['fixture-google', 'ok'],
        ['signed-out', 'reauth_required'],
      ]);
      expect(accounts[1]!.createdAt).toBeGreaterThan(accounts[0]!.createdAt);
      expect(yield* (yield* TokenStore).get('fixture-google')).not.toBeNull();
      expect(yield* (yield* TokenStore).get('signed-out')).toBeNull();
      yield* (yield* SyncEngine).syncAll;
      const repo = yield* TaskRepo;
      expect((yield* repo.listLists('fixture-google')).map((list) => list.title)).toEqual([
        'Mock Tasks',
      ]);
      expect((yield* repo.getWindow('2030-01-01', '2030-01-03')).map((task) => task.id)).toEqual([
        'task-seeded',
      ]);
      // Still 'ok': the token was accepted, no reauth flip.
      expect((yield* (yield* AccountRepo).get('fixture-google'))?.status).toBe('ok');
      // Nothing synced for the signed-out account, still waiting for a sign-in.
      expect(yield* repo.listLists('signed-out')).toEqual([]);
      expect((yield* (yield* AccountRepo).get('signed-out'))?.status).toBe('reauth_required');
    }).pipe(Effect.provide(appLayer)),
  );

  // Live: the fake stamps by the wall clock, and so must the check.
  it.live('a created task pushes and comes back with a server id stamped now', () =>
    Effect.gen(function* () {
      yield* seedFixtureAccounts(fixture);
      yield* (yield* SyncEngine).syncAll;
      const mutations = yield* EventMutations;
      const local = yield* mutations.createTask({
        accountId: 'fixture-google',
        dueDate: '2030-01-02',
        taskListId: 'mock-list',
        title: 'Pushed task',
      });
      expect(local.id.startsWith('local-')).toBe(true);
      yield* mutations.processPendingOps;
      const repo = yield* TaskRepo;
      const pushed = (yield* repo.getWindow('2030-01-01', '2030-01-03')).find(
        (task) => task.title === 'Pushed task',
      );
      expect(pushed?.id.startsWith('local-')).toBe(false);
      // Live stamps: the fake's `updated` is wall-clock, so an incremental
      // pull with a device-time watermark still sees it.
      expect(pushed?.updatedAt).toBeGreaterThan((yield* Clock.currentTimeMillis) - 60_000);
    }).pipe(Effect.provide(appLayer)),
  );

  it.live('a completion comes back stamped with when it was done, as from Google', () =>
    Effect.gen(function* () {
      yield* seedFixtureAccounts(fixture);
      yield* (yield* SyncEngine).syncAll;
      const mutations = yield* EventMutations;
      yield* mutations.completeTask({
        accountId: 'fixture-google',
        status: 'completed',
        taskId: 'task-seeded',
        taskListId: 'mock-list',
      });
      yield* mutations.processPendingOps;
      yield* (yield* SyncEngine).syncAll;
      const done = yield* (yield* TaskRepo).get('fixture-google', 'mock-list', 'task-seeded');
      // Without it a late completion has no day to sit on and drops off the calendar.
      expect(done?.status).toBe('completed');
      expect(done?.completedAt).toBeGreaterThan((yield* Clock.currentTimeMillis) - 60_000);
    }).pipe(Effect.provide(appLayer)),
  );

  // The iOS flows share one calendar.db across launches, and a shard that
  // starts before midnight ends on the next day: flow 24 then looked for
  // its series on a weekday the stored one does not repeat on.
  it.effect("a later launch's fixture replaces the events an earlier launch synced", () => {
    const directory = mkdtempSync(join(tmpdir(), 'google-fixture-'));
    /** One launch on `day`: the accounts, a sync pass, then `visit`. */
    const launch = <A, E>(day: string, visit: Effect.Effect<A, E, EventMutations | EventRepo>) =>
      Effect.gen(function* () {
        yield* seedFixtureAccounts(seriesFixture(day));
        yield* (yield* SyncEngine).syncAll;
        return yield* visit;
      }).pipe(Effect.provide(launchLayer(seriesFixture(day), join(directory, 'calendar.db'))));
    return Effect.gen(function* () {
      const madeId = yield* launch(
        '2030-01-03',
        Effect.gen(function* () {
          expect(yield* startOf('fixture-series')).toBe(Date.parse('2030-01-03T12:00:00Z'));
          const mutations = yield* EventMutations;
          const made = yield* mutations.createEvent({
            accountId: 'fixture-google',
            calendarId: 'mock-calendar',
            endUtc: Date.parse('2030-01-03T16:00:00Z'),
            isAllDay: false,
            startTimeZone: 'UTC',
            startUtc: Date.parse('2030-01-03T15:00:00Z'),
            title: 'Made in the app',
          });
          yield* mutations.processPendingOps;
          return made.id;
        }),
      );
      // The same day again: nothing to move.
      yield* launch(
        '2030-01-03',
        Effect.gen(function* () {
          expect(yield* startOf('fixture-series')).toBe(Date.parse('2030-01-03T12:00:00Z'));
        }),
      );
      // The next day, on the engine's clock too: a full pass drops the
      // rows no pass has touched since it began, and on a clock that
      // stands still that is none of them.
      yield* TestClock.adjust('1 day');
      yield* launch(
        '2030-01-04',
        Effect.gen(function* () {
          expect(yield* startOf('fixture-series')).toBe(Date.parse('2030-01-04T12:00:00Z'));
          // Unknown to this launch's fake, and kept: its answer to the
          // stored token is no full list, which would drop the event.
          expect(yield* startOf(madeId)).toBe(Date.parse('2030-01-03T15:00:00Z'));
        }),
      );
    }).pipe(
      Effect.ensuring(Effect.sync(() => rmSync(directory, { force: true, recursive: true }))),
    );
  });
});
