import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { Account } from '@calendar/core';
import { AccountRepo, reposLayer, runMigrations } from '@calendar/db';
import { GoogleCalendarClient, GooglePeopleClient, GoogleTasksClient } from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import { googleRequestCountsLayer, loadGoogleRequestCounts } from './googleRequestCounts.ts';
import { EventMutations } from './mutations.ts';
import { FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * The engine and the real Google clients against the in-process fake API,
 * wired as the apps wire them: the counter above the database, below the
 * clients. What the diagnostics read is held against the fake's own log.
 */
const appLayer = (google: FakeGoogle) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(googleRequestCountsLayer),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(google.layer),
  );

const newFake = () =>
  new FakeGoogle({
    calendars: [
      { accessRole: 'owner', id: 'cal-1', primary: true, summary: 'Personal' },
      { accessRole: 'owner', id: 'cal-2', summary: 'Work' },
    ],
    taskLists: [{ id: 'list-1', title: 'My Tasks' }],
  });

const seedAccount = Effect.gen(function* () {
  yield* (yield* AccountRepo).upsert(
    Account.make({
      contactsEnabled: true,
      createdAt: 1,
      email: 'nik@example.com',
      id: 'acc-1',
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
  );
});

/** The fake's own log, by the API each request went to. */
const asked = (google: FakeGoogle) => {
  const to = (start: string) => google.requests.filter((call) => call.url.startsWith(start)).length;
  return {
    calendar: to('https://www.googleapis.com/calendar/'),
    people: to('https://people.googleapis.com/'),
    tasks: to('https://tasks.googleapis.com/'),
  };
};

/** A moment on 2026-12-28 as Google counts days. */
const NOON = Date.parse('2026-12-28T20:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

describe('the Google request counts', () => {
  it.effect('show the running day at zero before anything was asked', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      expect(yield* loadGoogleRequestCounts).toEqual([
        { calendar: 0, day: '2026-12-28', people: 0, tasks: 0 },
      ]);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('hold every request of a sync pass, under the API it went to', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      yield* seedAccount;
      yield* (yield* SyncEngine).syncAll;

      const sent = asked(google);
      // The pass read calendars, tasks and contacts: none of the three is a 0 = 0.
      expect(sent.calendar).toBeGreaterThan(0);
      expect(sent.tasks).toBeGreaterThan(0);
      expect(sent.people).toBeGreaterThan(0);
      expect(google.requests).toHaveLength(sent.calendar + sent.tasks + sent.people);
      expect(yield* loadGoogleRequestCounts).toEqual([{ ...sent, day: '2026-12-28' }]);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('count a refusal, and not a request whose answer never came', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      const tasks = yield* GoogleTasksClient;
      const ask = Effect.exit(tasks.listTaskLists({ accountId: 'acc-1' }));
      const counted = Effect.map(loadGoogleRequestCounts, ([today]) => today?.tasks);

      google.fault = () => 'refused';
      expect((yield* ask)._tag).toBe('Failure');
      expect(yield* counted).toBe(1);

      // Google answered, and the answer never arrived.
      google.fault = () => 'lost';
      expect((yield* ask)._tag).toBe('Failure');
      expect(google.requests).toHaveLength(2);
      expect(yield* counted).toBe(1);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('start a new day at midnight Pacific Time and keep the day before', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      yield* seedAccount;
      const engine = yield* SyncEngine;
      yield* engine.syncAll;
      const first = asked(google);

      yield* TestClock.setTime(NOON + DAY);
      yield* engine.syncAll;
      const both = asked(google);
      expect(yield* loadGoogleRequestCounts).toEqual([
        {
          calendar: both.calendar - first.calendar,
          day: '2026-12-29',
          people: both.people - first.people,
          tasks: both.tasks - first.tasks,
        },
        { ...first, day: '2026-12-28' },
      ]);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('forget a day once it is a week old', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      yield* seedAccount;
      const engine = yield* SyncEngine;
      yield* engine.syncAll;

      yield* TestClock.setTime(NOON + 6 * DAY);
      yield* engine.syncAll;
      expect((yield* loadGoogleRequestCounts).map((entry) => entry.day)).toEqual([
        '2027-01-03',
        '2026-12-28',
      ]);

      yield* TestClock.setTime(NOON + 7 * DAY);
      yield* engine.syncAll;
      const sql = yield* SqlClient;
      const kept = yield* sql`SELECT DISTINCT day FROM google_request_counts ORDER BY day`;
      expect(kept).toEqual([{ day: '2027-01-03' }, { day: '2027-01-04' }]);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('count on the day the clock says once a clock that ran ahead is set back', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON + DAY);
      const tasks = yield* GoogleTasksClient;
      yield* tasks.listTaskLists({ accountId: 'acc-1' });
      expect((yield* loadGoogleRequestCounts)[0]).toMatchObject({ day: '2026-12-29', tasks: 1 });

      // The day the clock was ahead on is after today now: it goes.
      yield* TestClock.setTime(NOON);
      yield* tasks.listTaskLists({ accountId: 'acc-1' });
      expect(yield* loadGoogleRequestCounts).toEqual([
        { calendar: 0, day: '2026-12-28', people: 0, tasks: 1 },
      ]);
      const sql = yield* SqlClient;
      expect(yield* sql`SELECT day FROM google_request_counts`).toEqual([{ day: '2026-12-28' }]);
    }).pipe(Effect.provide(appLayer(google)));
  });

  it.effect('never fail a request over a count that cannot be written', () => {
    const google = newFake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOON);
      yield* seedAccount;
      const sql = yield* SqlClient;
      yield* sql`DROP TABLE google_request_counts`;
      yield* (yield* SyncEngine).syncAll;
      expect(asked(google).calendar).toBeGreaterThan(0);
    }).pipe(Effect.provide(appLayer(google)));
  });
});
