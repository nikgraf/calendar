import {
  type AppleCalendarClientShape,
  type AppleCalendarJson,
  type AppleEventJson,
  makeFakeAppleCalendarClient,
} from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
} from '@calendar/core';
import {
  ACCOUNTS_KEY,
  AccountRepo,
  CALENDARS_KEY,
  CalendarRepo,
  EVENTS_KEY,
  reposLayer,
  runMigrations,
  TASKLISTS_KEY,
  TASKS_KEY,
} from '@calendar/db';
import { GoogleCalendarClient, GooglePeopleClient, GoogleTasksClient } from '@calendar/google';
import { makeFakeRemindersClient, RemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import { EventMutations } from './mutations.ts';
import { SearchIndex } from './searchIndex.ts';
import {
  fakeGoogleFrom,
  type GoogleFixture,
  seedFixtureAccounts,
} from './testing/googleFixture.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Within EventKit's search window of the test clock's now. */
const DENTIST = DAY + 9 * HOUR;

/** The keys the index listens to. */
const INDEX_KEYS = [ACCOUNTS_KEY, CALENDARS_KEY, EVENTS_KEY, TASKLISTS_KEY, TASKS_KEY];

/** Counts what reaches the keys the index listens to. */
const notices = Effect.gen(function* () {
  const reactivity = yield* Reactivity;
  const seen = { count: 0 };
  reactivity.registerUnsafe(INDEX_KEYS, () => {
    seen.count += 1;
  });
  return seen;
});

const appleCalendar: AppleCalendarJson = {
  allowsModifications: true,
  colorHex: '#34c759',
  id: 'ek-home',
  isDefault: true,
  sourceTitle: 'iCloud',
  sourceType: 'calDAV',
  title: 'Home',
  type: 'calDAV',
};

const appleEvent = (id: string, startUtc: number): AppleEventJson => ({
  calendarId: 'ek-home',
  endUtc: startUtc + HOUR,
  hasRecurrence: false,
  id,
  isAllDay: false,
  isDetached: false,
  startUtc,
  status: 'confirmed',
  timeZone: 'Europe/Vienna',
  title: id,
  updatedAt: 1,
});

const appleAccount = (id: string, displayName: string) =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    displayName,
    email: '',
    id,
    provider: 'apple',
    status: 'ok',
    tasksEnabled: id === APPLE_REMINDERS_ACCOUNT_ID,
  });

const fixture: GoogleFixture = {
  accounts: [{ email: 'fixture@example.com', id: 'fixture-google', tasksEnabled: true }],
  calendars: [{ accessRole: 'owner', id: 'work', primary: true, summary: 'Work' }],
  events: {
    work: [
      {
        end: { dateTime: '2026-10-20T13:00:00Z' },
        id: 'lunch',
        start: { dateTime: '2026-10-20T12:00:00Z' },
        status: 'confirmed',
        summary: 'Lunch with Anna',
      },
    ],
  },
  taskLists: [{ id: 'inbox', title: 'Inbox' }],
  tasks: {
    inbox: [{ id: 'rent', status: 'needsAction', title: 'Pay rent' }],
  },
};

/** The app's sync composition over every provider's fake, with the search index on top. */
const syncedLayer = () => {
  const google = fakeGoogleFrom(fixture);
  const reminders = makeFakeRemindersClient({
    lists: [{ allowsModifications: true, id: 'ek-list', title: 'Errands' }],
    reminders: [
      {
        alarms: [],
        completed: false,
        id: 'ek-milk',
        listId: 'ek-list',
        priority: 0,
        title: 'Buy milk',
        updatedAt: 1,
      },
    ],
  });
  const apple = makeFakeAppleCalendarClient({
    calendars: [appleCalendar],
    events: [{ event: appleEvent('Dentist', DENTIST) }],
  });
  const layer = SearchIndex.layer.pipe(
    Layer.provideMerge(SyncEngine.layer),
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(apple.client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, reminders.client)),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(google.layer),
  );
  return { google, layer, reminders };
};

const connectAll = Effect.gen(function* () {
  yield* seedFixtureAccounts(fixture);
  const accounts = yield* AccountRepo;
  yield* accounts.upsert(appleAccount(APPLE_CALENDAR_ACCOUNT_ID, 'Apple Calendar'));
  yield* accounts.upsert(appleAccount(APPLE_REMINDERS_ACCOUNT_ID, 'Apple Reminders'));
  yield* (yield* SyncEngine).syncAll;
});

const corpusTitles = Effect.gen(function* () {
  const corpus = yield* (yield* SearchIndex).corpus;
  return [...corpus.events.map((event) => event.title), ...corpus.tasks.map((task) => task.title)];
});

describe('SearchIndex after a sync pass', () => {
  it.effect('keeps its corpus through a pass that found everything as it was', () => {
    const { layer } = syncedLayer();
    return Effect.gen(function* () {
      yield* connectAll;
      // Every provider's item made it in: the pass below has something to rewrite.
      expect((yield* corpusTitles).sort()).toEqual([
        'Buy milk',
        'Dentist',
        'Lunch with Anna',
        'Pay rent',
      ]);
      const before = yield* (yield* SearchIndex).corpus;
      const seen = yield* notices;
      yield* (yield* SyncEngine).syncAll;
      expect(seen.count).toBe(0);
      expect(yield* (yield* SearchIndex).corpus).toBe(before);
    }).pipe(Effect.provide(layer));
  });

  it.effect('tells nobody on the daily full pass that found everything as it was', () => {
    const { layer } = syncedLayer();
    return Effect.gen(function* () {
      yield* connectAll;
      yield* (yield* SyncEngine).syncAll;
      const seen = yield* notices;
      // Past the tasks' full-pass interval: every list and task is listed whole again.
      yield* TestClock.adjust(DAY + HOUR);
      yield* (yield* SyncEngine).syncAll;
      expect(seen.count).toBe(0);
      // The full pass kept the task it listed: its unchanged row still counts as synced now.
      expect(yield* corpusTitles).toContain('Pay rent');
    }).pipe(Effect.provide(layer));
  });

  it.effect('tells nobody on the pass that lists a deletion again', () => {
    const { google, layer } = syncedLayer();
    return Effect.gen(function* () {
      yield* connectAll;
      google.deleteTaskServerSide('inbox', 'rent');
      yield* (yield* SyncEngine).syncAll;
      expect(yield* corpusTitles).not.toContain('Pay rent');
      const seen = yield* notices;
      // The pull's watermark lags: the deletion comes again, with nothing left to delete.
      yield* (yield* SyncEngine).syncAll;
      expect(seen.count).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect('builds again after a pass that changed a task, a list or a reminder', () => {
    const { google, layer, reminders } = syncedLayer();
    return Effect.gen(function* () {
      yield* connectAll;
      const before = yield* (yield* SearchIndex).corpus;
      google.putTask('inbox', { id: 'rent', status: 'needsAction', title: 'Pay the rent' });
      yield* (yield* SyncEngine).syncAll;
      const afterTask = yield* (yield* SearchIndex).corpus;
      expect(afterTask).not.toBe(before);
      expect(yield* corpusTitles).toContain('Pay the rent');

      reminders.state.reminders.set('ek-milk', {
        alarms: [],
        completed: false,
        id: 'ek-milk',
        listId: 'ek-list',
        priority: 0,
        title: 'Buy oat milk',
        updatedAt: 2,
      });
      yield* (yield* SyncEngine).syncAll;
      expect(yield* (yield* SearchIndex).corpus).not.toBe(afterTask);
      expect(yield* corpusTitles).toContain('Buy oat milk');
    }).pipe(Effect.provide(layer));
  });
});

/**
 * An index whose EventKit read waits for `gate`, counting the reads: a
 * build stays under way until the test opens it.
 */
const gatedLayer = (gate: Deferred.Deferred<void>, reads: { count: number; finished?: number }) => {
  const fake = makeFakeAppleCalendarClient({
    calendars: [appleCalendar],
    events: [{ event: appleEvent('Dentist', DENTIST) }],
  });
  const client: AppleCalendarClientShape = {
    ...fake.client,
    events: (params) =>
      Effect.suspend(() => {
        reads.count += 1;
        return Deferred.await(gate).pipe(
          Effect.andThen(fake.client.events(params)),
          Effect.tap(() =>
            Effect.sync(() => {
              reads.finished = (reads.finished ?? 0) + 1;
            }),
          ),
        );
      }),
  };
  return SearchIndex.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );
};

const seedApple = Effect.gen(function* () {
  yield* (yield* AccountRepo).upsert(appleAccount(APPLE_CALENDAR_ACCOUNT_ID, 'Apple Calendar'));
  yield* (yield* CalendarRepo).upsertMany([
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      colorHex: '#34c759',
      id: 'ek-home',
      isPrimary: true,
      isVisible: true,
      provider: 'apple',
      summary: 'Home',
      timeZone: 'Europe/Vienna',
    }),
  ]);
});

/** Lets forked searches run up to the gate. */
const settle = Effect.repeat(Effect.yieldNow, { times: 20 });

describe('SearchIndex builds', () => {
  it.effect('serves the searches that come while it builds from that one build', () => {
    const reads = { count: 0 };
    const gate = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* seedApple;
      const index = yield* SearchIndex;
      const searches = yield* Effect.forEach([1, 2, 3], () => Effect.forkChild(index.corpus), {
        concurrency: 1,
      });
      yield* settle;
      yield* Deferred.succeed(gate, undefined);
      const corpora = yield* Effect.forEach(searches, Fiber.join, { concurrency: 1 });
      expect(reads.count).toBe(1);
      expect(new Set(corpora).size).toBe(1);
      expect(corpora[0]?.events.map((event) => event.title)).toEqual(['Dentist']);
    }).pipe(Effect.provide(gatedLayer(gate, reads)));
  });

  it.effect('finishes for the others when the search that started it is dropped', () => {
    const reads = { count: 0 };
    const gate = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* seedApple;
      const index = yield* SearchIndex;
      const first = yield* Effect.forkChild(index.corpus);
      yield* settle;
      const second = yield* Effect.forkChild(index.corpus);
      yield* settle;
      // The next keystroke replaces the one that started the build.
      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(gate, undefined);
      const corpus = yield* Fiber.join(second);
      expect(corpus.events.map((event) => event.title)).toEqual(['Dentist']);
      expect(reads.count).toBe(1);
      // Kept, too: the next search reads nothing.
      expect(yield* index.corpus).toBe(corpus);
      expect(reads.count).toBe(1);
    }).pipe(Effect.provide(gatedLayer(gate, reads)));
  });

  it.effect(
    'builds again for a search that comes after a change, not from the build under way',
    () => {
      const reads = { count: 0 };
      const gate = Deferred.makeUnsafe<void>();
      return Effect.gen(function* () {
        yield* seedApple;
        const index = yield* SearchIndex;
        const early = yield* Effect.forkChild(index.corpus);
        yield* settle;
        yield* (yield* Reactivity).invalidate([TASKS_KEY]);
        const late = yield* Effect.forkChild(index.corpus);
        yield* settle;
        expect(reads.count).toBe(2);
        yield* Deferred.succeed(gate, undefined);
        const [earlyCorpus, lateCorpus] = [yield* Fiber.join(early), yield* Fiber.join(late)];
        expect(lateCorpus).not.toBe(earlyCorpus);
        // The late one is kept, the early one (read before the change) is not.
        expect(yield* index.corpus).toBe(lateCorpus);
        expect(reads.count).toBe(2);
      }).pipe(Effect.provide(gatedLayer(gate, reads)));
    },
  );

  it.effect('stops a build no search waits for once a change made it stale', () => {
    const reads = { count: 0, finished: 0 };
    const gate = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* seedApple;
      const index = yield* SearchIndex;
      const reactivity = yield* Reactivity;
      // An open search while a sync writes page after page: each page
      // re-runs it, and the new run replaces the one before.
      let search = yield* Effect.forkChild(index.corpus);
      for (const _page of [1, 2, 3, 4, 5]) {
        yield* settle;
        yield* reactivity.invalidate([TASKS_KEY]);
        yield* Fiber.interrupt(search);
        search = yield* Effect.forkChild(index.corpus);
      }
      yield* settle;
      yield* Deferred.succeed(gate, undefined);
      const corpus = yield* Fiber.join(search);
      yield* settle;
      expect(corpus.events.map((event) => event.title)).toEqual(['Dentist']);
      // Six builds started, one per run; only the last one read EventKit to the end.
      expect(reads.count).toBe(6);
      expect(reads.finished).toBe(1);
    }).pipe(Effect.provide(gatedLayer(gate, reads)));
  });

  it.effect('stops a build left with no search once the next one starts after a change', () => {
    const reads = { count: 0, finished: 0 };
    const gate = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* seedApple;
      const index = yield* SearchIndex;
      // The next keystroke drops the search that started a build; nothing has changed yet.
      const dropped = yield* Effect.forkChild(index.corpus);
      yield* settle;
      yield* Fiber.interrupt(dropped);
      // Then a sync page lands, and the next search builds afresh.
      yield* (yield* Reactivity).invalidate([TASKS_KEY]);
      const next = yield* Effect.forkChild(index.corpus);
      yield* settle;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(next);
      yield* settle;
      expect(reads.count).toBe(2);
      expect(reads.finished).toBe(1);
    }).pipe(Effect.provide(gatedLayer(gate, reads)));
  });

  it.effect('keeps a build no search waits for while its data still stands', () => {
    const reads = { count: 0, finished: 0 };
    const gate = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* seedApple;
      const index = yield* SearchIndex;
      const dropped = yield* Effect.forkChild(index.corpus);
      yield* settle;
      yield* Fiber.interrupt(dropped);
      yield* Deferred.succeed(gate, undefined);
      yield* settle;
      expect(reads.finished).toBe(1);
      // Kept for the next search, which reads nothing.
      expect((yield* index.corpus).events.map((event) => event.title)).toEqual(['Dentist']);
      expect(reads.count).toBe(1);
    }).pipe(Effect.provide(gatedLayer(gate, reads)));
  });
});
