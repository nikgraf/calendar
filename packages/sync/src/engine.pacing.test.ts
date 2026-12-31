/**
 * How often the engine asks Google (pacing.ts), on the test clock: the
 * timer's passes ask a quiet scope less and less, and a change, a return
 * to the app, a queued write and a mirror each make it ask sooner.
 */

import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { Account } from '@calendar/core';
import { AccountRepo, PendingOpRepo, reposLayer, runMigrations } from '@calendar/db';
import {
  ApiUnavailableError,
  GoogleApiError,
  type GcalCalendarListPage,
  type GcalEventsPage,
  GoogleCalendarClient,
  type GoogleCalendarClientShape,
  GooglePeopleClient,
  type GooglePeopleClientShape,
  GoogleTasksClient,
  type GoogleTasksClientShape,
  NotFoundError,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Clock, Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import { EventMutations } from './mutations.ts';

const calendar = (id: string, summary: string, primary: boolean) => ({
  accessRole: 'owner' as const,
  backgroundColor: '#16a765',
  id,
  primary,
  selected: true,
  summary,
  timeZone: 'Europe/Vienna',
});

const calendars: GcalCalendarListPage['items'] = [
  calendar('cal-1', 'Personal', true),
  calendar('cal-2', 'Work', false),
];

const timedItem = (id: string, hour: number) => ({
  end: { dateTime: `2026-07-02T${hour + 1}:00:00Z` },
  etag: `"${id}"`,
  id,
  start: { dateTime: `2026-07-02T${hour}:00:00Z` },
  status: 'confirmed',
  summary: `Event ${id}`,
});

/**
 * Google with two calendars, one task list and no contacts, that notes
 * what it was asked and when (in seconds on the test clock). `next` is
 * what a calendar's next pull brings, `'not-found'` for a 404 or
 * `'broken'` for a failure that says nothing. While `down`, the calendar
 * list fails too.
 */
const google = (
  options: {
    readonly deleteEvent?: GoogleCalendarClientShape['deleteEvent'];
    readonly getEvent?: GoogleCalendarClientShape['getEvent'];
  } = {},
) => {
  const asked: Array<{ readonly at: number; readonly what: string }> = [];
  const next = new Map<string, GcalEventsPage['items'] | 'broken' | 'not-found'>();
  const state = { down: false };
  const taskLists = [{ id: 'list-1', title: 'My Tasks', updated: '2026-07-01T00:00:00.000Z' }];
  const broken = GoogleApiError.make({ message: 'no answer', status: 400 });
  const note = (what: string) =>
    Effect.map(Clock.currentTimeMillis, (at) => {
      asked.push({ at: at / 1000, what });
    });
  const client: GoogleCalendarClientShape = {
    deleteCalendar: () => Effect.die('not used'),
    deleteEvent: options.deleteEvent ?? (() => Effect.void),
    getColors: () => Effect.as(note('colors'), { calendar: {} }),
    getEvent: options.getEvent ?? (() => Effect.die('unexpected get')),
    insertCalendar: () => Effect.die('not used'),
    insertEvent: () => Effect.die('not used'),
    listCalendars: ({ syncToken }) =>
      Effect.flatMap(note(syncToken ? 'calendars' : 'calendars in full'), () =>
        state.down
          ? Effect.fail(broken)
          : Effect.succeed(
              syncToken
                ? { items: [], nextSyncToken: 'list-2' }
                : { items: calendars, nextSyncToken: 'list-1' },
            ),
      ),
    listEvents: ({ calendarId }) =>
      Effect.gen(function* () {
        yield* note(calendarId);
        const items = next.get(calendarId) ?? [];
        next.delete(calendarId);
        if (items === 'broken') {
          return yield* broken;
        }
        if (items === 'not-found') {
          return yield* NotFoundError.make({ resource: calendarId });
        }
        return { items, nextSyncToken: 'events-1' };
      }),
    moveEvent: () => Effect.die('unexpected move'),
    patchCalendar: () => Effect.die('not used'),
    patchCalendarListEntry: () => Effect.die('unexpected calendarList patch'),
    patchEvent: () => Effect.die('not used'),
    replaceEvent: () => Effect.die('not used'),
    unsubscribeCalendar: () => Effect.die('not used'),
  };
  const tasks: GoogleTasksClientShape = {
    deleteTask: () => Effect.die('not used'),
    insertTask: () => Effect.die('not used'),
    listTaskLists: () => Effect.map(note('task lists'), () => ({ items: [...taskLists] })),
    listTasks: () => Effect.as(note('tasks'), { items: [] }),
    moveTask: () => Effect.die('not used'),
    patchTask: () => Effect.die('not used'),
  };
  const people: GooglePeopleClientShape = {
    listConnections: () => Effect.as(note('contacts'), { nextSyncToken: 'people-1' }),
    listOtherContacts: () => Effect.as(note('other contacts'), { nextSyncToken: 'people-2' }),
  };
  return {
    asked,
    /** When `what` was asked, after `since`. */
    askedAt: (what: string, since = -1): ReadonlyArray<number> =>
      asked.filter((entry) => entry.what === what && entry.at > since).map((entry) => entry.at),
    layer: SyncEngine.layer.pipe(
      Layer.provideMerge(EventMutations.layer),
      Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
      Layer.provideMerge(reposLayer),
      Layer.provideMerge(Layer.effectDiscard(runMigrations)),
      Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
      Layer.provideMerge(reactivityLayer),
      Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
      Layer.provideMerge(Layer.succeed(GoogleCalendarClient, client)),
      Layer.provideMerge(Layer.succeed(GoogleTasksClient, tasks)),
      Layer.provideMerge(Layer.succeed(GooglePeopleClient, people)),
    ),
    next,
    state,
    taskLists,
  };
};

const seedAccount = (extras: { readonly contacts: boolean; readonly tasks: boolean }) =>
  Effect.gen(function* () {
    yield* (yield* AccountRepo).upsert(
      Account.make({
        contactsEnabled: extras.contacts,
        createdAt: 1,
        email: 'nik@example.com',
        id: 'acc-1',
        provider: 'google',
        status: 'ok',
        tasksEnabled: extras.tasks,
      }),
    );
  });

/** Lets what a request or a write started run to where it waits again. */
const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 50; turn += 1) {
    yield* Effect.yieldNow;
  }
});

/** The timer's passes up to `seconds` on the test clock, one every 90 seconds. */
const runUntil = (seconds: number) =>
  Effect.gen(function* () {
    while ((yield* Clock.currentTimeMillis) < seconds * 1000) {
      yield* TestClock.adjust('90 seconds');
      yield* settle;
    }
  });

/** A calendars-only account whose first pass has run, at 0 on the clock. */
const started = Effect.gen(function* () {
  yield* seedAccount({ contacts: false, tasks: false });
  const engine = yield* SyncEngine;
  yield* engine.start;
  yield* settle;
  return engine;
});

/**
 * When a scope nothing happens to is asked in its first two hours: every
 * pass for six minutes, then after a quarter of the time it has been
 * quiet, then every fifteen minutes.
 */
const QUIET = [0, 90, 180, 270, 360, 540, 720, 990, 1350, 1800, 2430, 3240, 4140, 5040, 5940, 6840];
/** A moment between two pulls of a quiet calendar: last asked at 4140, next at 5040. */
const BETWEEN = 4230;
/** Long after a change was queued at BETWEEN that Google never took. */
const GIVEN_UP = 11_520;

describe('Pacing Google pulls', () => {
  it.effect('a quiet calendar is asked less and less, then every fifteen minutes', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(7200);
      expect(fake.askedAt('cal-1')).toEqual(QUIET);
      expect(fake.askedAt('cal-2')).toEqual(QUIET);
      // The calendar list too, and the palette only with the entries it colors.
      expect(fake.askedAt('calendars in full')).toEqual([0]);
      expect(fake.askedAt('calendars')).toEqual(QUIET.slice(1));
      expect(fake.askedAt('colors')).toEqual([0]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('one that changed is asked at every pass again, the quiet one beside it not', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(BETWEEN);
      fake.next.set('cal-1', [timedItem('evt-2', 11)]);
      yield* runUntil(5400);
      // Its pull at 5040 brought the event.
      expect(fake.askedAt('cal-1', 5040)).toEqual([5130, 5220, 5310, 5400]);
      expect(fake.askedAt('cal-2', 5040)).toEqual([]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('coming back to the app asks what was not asked in the last 90 seconds', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      yield* runUntil(BETWEEN);
      yield* engine.requestSyncNow;
      yield* settle;
      expect(fake.askedAt('cal-1', 4140)).toEqual([BETWEEN]);
      expect(fake.askedAt('cal-2', 4140)).toEqual([BETWEEN]);
      expect(fake.askedAt('calendars', 4140)).toEqual([BETWEEN]);
      // Back again half a minute later: nothing is old enough.
      yield* TestClock.adjust('30 seconds');
      yield* engine.requestSyncNow;
      yield* settle;
      expect(fake.askedAt('cal-1', 4140)).toEqual([BETWEEN]);
      expect(fake.askedAt('calendars', 4140)).toEqual([BETWEEN]);
      // But the person is back and may have changed something elsewhere
      // in that half minute: the timer's next pass asks, and only that one.
      yield* runUntil(BETWEEN + 360);
      expect(fake.askedAt('cal-1', BETWEEN)).toEqual([BETWEEN + 90]);
      expect(fake.askedAt('calendars', BETWEEN)).toEqual([BETWEEN + 90]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a change sent to Google has its calendar read at the next pass', () => {
    const fake = google();
    fake.next.set('cal-1', [timedItem('evt-1', 10)]);
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(BETWEEN);
      yield* (yield* EventMutations).deleteEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        eventId: 'evt-1',
      });
      yield* settle;
      yield* runUntil(4500);
      expect(fake.askedAt('cal-1', 4140)).toEqual([4320, 4410, 4500]);
      expect(fake.askedAt('cal-2', 4140)).toEqual([]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a calendar with a change still queued is read at every pass', () => {
    const fake = google({
      deleteEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    fake.next.set('cal-1', [timedItem('evt-1', 10)]);
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(BETWEEN);
      yield* (yield* EventMutations).deleteEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        eventId: 'evt-1',
      });
      yield* settle;
      // Two hours on, the tries are half an hour apart: the last at 9990.
      yield* runUntil(GIVEN_UP);
      const everyPass = Array.from({ length: 17 }, (_, pass) => 10_080 + pass * 90);
      expect(fake.askedAt('cal-1', 9990)).toEqual(everyPass);
      expect(fake.askedAt('cal-2', 9990)).toEqual([10_440, 11_340]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a queued change given up on has its calendar read once more', () => {
    // Offline: each try fails, and the tries end up half an hour apart.
    const tried: Array<number> = [];
    const fake = google({
      deleteEvent: () =>
        Effect.flatMap(Clock.currentTimeMillis, (at) => {
          tried.push(at / 1000);
          return Effect.fail(ApiUnavailableError.make({ cause: 'offline' }));
        }),
      // Asked on the discard whether a try landed after all: it did not.
      getEvent: () => Effect.succeed(timedItem('evt-1', 10)),
    });
    fake.next.set('cal-1', [timedItem('evt-1', 10)]);
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(BETWEEN);
      const mutations = yield* EventMutations;
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-1', eventId: 'evt-1' });
      yield* settle;
      yield* runUntil(GIVEN_UP);
      for (const op of yield* (yield* PendingOpRepo).listAll) {
        yield* mutations.discardPendingOp(op.id);
      }
      yield* runUntil(GIVEN_UP + 180);
      // The last try is 25 minutes back, nothing was sent since and
      // nothing is queued: the next pass reads the calendar all the same.
      expect(tried.at(-1)).toBe(9990);
      expect(fake.askedAt('cal-1', GIVEN_UP)).toEqual([GIVEN_UP + 90, GIVEN_UP + 180]);
      expect(fake.askedAt('cal-2', GIVEN_UP)).toEqual([]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a pass that reads everything asks the quiet ones too', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      yield* runUntil(BETWEEN);
      yield* TestClock.adjust('10 seconds');
      yield* engine.syncAll;
      expect(fake.askedAt('cal-1', 4140)).toEqual([BETWEEN + 10]);
      expect(fake.askedAt('cal-2', 4140)).toEqual([BETWEEN + 10]);
      expect(fake.askedAt('calendars', 4140)).toEqual([BETWEEN + 10]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a calendar a mirror reads is asked within half the mirror’s bound', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      yield* engine.keepFresh({
        calendars: [{ accountId: 'acc-1', calendarId: 'cal-2' }],
        taskAccounts: [],
        withinMs: 5 * 60_000,
      });
      yield* runUntil(7200);
      const at = fake.askedAt('cal-2');
      const gaps = at.slice(1).map((time, index) => time - (at[index] ?? 0));
      // Half of five minutes, at the next pass: three minutes.
      expect(Math.max(...gaps)).toBe(180);
      expect(fake.askedAt('cal-1')).toEqual(QUIET);
      // No mirror any more: the calendar goes quiet again.
      yield* engine.keepFresh({ calendars: [], taskAccounts: [], withinMs: 5 * 60_000 });
      yield* runUntil(9000);
      expect(fake.askedAt('cal-2', 7200)).toEqual([8100, 9000]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a mirror named over a calendar read long ago has it read at once', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      // Last read at 4140, next due at 5040.
      yield* runUntil(4410);
      const mirrored = {
        calendars: [{ accountId: 'acc-1', calendarId: 'cal-2' }],
        taskAccounts: [],
        withinMs: 5 * 60_000,
      };
      yield* engine.keepFresh(mirrored);
      yield* settle;
      expect(fake.askedAt('cal-2', 4140)).toEqual([4410]);
      expect(fake.askedAt('cal-1', 4140)).toEqual([]);
      // Named again by the mirror's next pass: nothing new to read.
      yield* TestClock.adjust('10 seconds');
      yield* engine.keepFresh(mirrored);
      yield* settle;
      expect(fake.askedAt('cal-2', 4140)).toEqual([4410]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('the task lists a mirror reads are asked within half its bound too', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* seedAccount({ contacts: false, tasks: true });
      const engine = yield* SyncEngine;
      yield* engine.start;
      yield* settle;
      yield* engine.keepFresh({ calendars: [], taskAccounts: ['acc-1'], withinMs: 5 * 60_000 });
      yield* runUntil(7200);
      const at = fake.askedAt('task lists');
      const gaps = at.slice(1).map((time, index) => time - (at[index] ?? 0));
      expect(Math.max(...gaps)).toBe(180);
      expect(fake.askedAt('cal-1')).toEqual(QUIET);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('what a return to the app could not read is read at the next pass', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      yield* runUntil(BETWEEN);
      // The Mac woke before its network: the calendar list fails.
      fake.state.down = true;
      yield* engine.requestSyncNow;
      yield* settle;
      fake.state.down = false;
      yield* runUntil(BETWEEN + 270);
      // The timer's next pass reads what the return asked for, and with
      // that done the calendars are back at their pace.
      expect(fake.askedAt('calendars', 4140)).toEqual([BETWEEN, BETWEEN + 90]);
      expect(fake.askedAt('cal-1', 4140)).toEqual([BETWEEN + 90]);
      expect(fake.askedAt('cal-2', 4140)).toEqual([BETWEEN + 90]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a calendar after one that failed in a full pass is read at the next', () => {
    const fake = google();
    return Effect.gen(function* () {
      const engine = yield* started;
      yield* runUntil(BETWEEN);
      yield* TestClock.adjust('10 seconds');
      fake.next.set('cal-1', 'broken');
      yield* engine.syncAll;
      // The account's pass ended at the first calendar.
      expect(fake.askedAt('cal-2', 4140)).toEqual([]);
      yield* runUntil(BETWEEN + 270);
      expect(fake.askedAt('cal-1', 4140)).toEqual([BETWEEN + 10, BETWEEN + 90]);
      expect(fake.askedAt('cal-2', 4140)).toEqual([BETWEEN + 90]);
      // Only what the full pass did not read: the list it did read is not asked again.
      expect(fake.askedAt('calendars', 4140)).toEqual([BETWEEN + 10]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a calendar that answers 404 is tried at the next pass, the list read in full', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* started;
      yield* runUntil(BETWEEN);
      fake.next.set('cal-2', 'not-found');
      yield* runUntil(5220);
      // 5040 was its turn; the pass after reads the list in full and the
      // calendar again, and with nothing wrong both go back to their pace.
      expect(fake.askedAt('cal-2', 4140)).toEqual([5040, 5130]);
      expect(fake.askedAt('calendars in full', 0)).toEqual([5130]);
      expect(fake.askedAt('cal-1', 4140)).toEqual([5040]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('a task list made elsewhere has the lists asked at every pass again', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* seedAccount({ contacts: false, tasks: true });
      yield* (yield* SyncEngine).start;
      yield* settle;
      // The lists are asked at 4320 and next at 5760.
      yield* runUntil(4410);
      fake.taskLists.push({ id: 'list-2', title: 'Trip', updated: '2026-07-02T00:00:00.000Z' });
      yield* runUntil(6030);
      // Someone is at work in the new list on another device.
      expect(fake.askedAt('task lists', 4320)).toEqual([5760, 5850, 5940, 6030]);
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect('task lists and contacts keep their own, slower pace', () => {
    const fake = google();
    return Effect.gen(function* () {
      yield* seedAccount({ contacts: true, tasks: true });
      const engine = yield* SyncEngine;
      yield* engine.start;
      yield* settle;
      yield* runUntil(7200);
      // Up to half an hour between two readings of the lists, and no
      // sooner than a quarter of an hour for contacts.
      expect(fake.askedAt('task lists')).toEqual([
        0, 90, 180, 270, 360, 540, 720, 990, 1350, 1800, 2430, 3240, 4320, 5760,
      ]);
      expect(fake.askedAt('contacts')).toEqual([0, 900, 1800, 2700, 3600, 4860, 6480]);
      expect(fake.askedAt('other contacts')).toEqual(fake.askedAt('contacts'));
      // Back in the app: the lists are read, the contacts are young enough.
      yield* engine.requestSyncNow;
      yield* settle;
      expect(fake.askedAt('task lists', 5760)).toEqual([7200]);
      expect(fake.askedAt('contacts', 6480)).toEqual([]);
    }).pipe(Effect.provide(fake.layer));
  });
});

describe('retry after a clock correction', () => {
  for (const kind of ['full', 'return'] as const) {
    it.effect(`remembers a failed ${kind} request across a backward clock step`, () => {
      const fake = google();
      return Effect.gen(function* () {
        const engine = yield* started;
        yield* runUntil(4140);
        yield* TestClock.setTime(4130 * 1000);
        fake.state.down = true;
        yield* kind === 'full' ? engine.syncAll : engine.requestSyncNow;
        yield* settle;
        expect(fake.askedAt('calendars', 4129)).toContain(4130);
        fake.state.down = false;
        yield* TestClock.setTime(4230 * 1000);
        yield* settle;
        yield* runUntil(4320);
        expect(fake.askedAt('cal-2', 4140)).toEqual([4230]);
      }).pipe(Effect.provide(fake.layer));
    });
  }
});
