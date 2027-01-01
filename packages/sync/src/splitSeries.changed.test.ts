import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { Account } from '@calendar/core';
import {
  AccountRepo,
  PendingOpRepo,
  RejectedChangeRepo,
  reposLayer,
  rowsOf,
  runMigrations,
} from '@calendar/db';
import { GoogleCalendarClient, GooglePeopleClient, GoogleTasksClient } from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer, Scheduler, Schema } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import type { EventMutationsShape } from './mutationTypes.ts';
import { EventMutations } from './mutations.ts';
import { FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * A this-and-following edit still queued (offline, or its cut on the way)
 * when every event of the old series is changed again: that change takes
 * the cut's place and carries it, and may itself draw on or after the
 * split. Landed, it read as the cut undone, and the series split off was
 * dropped: its days were on neither series (splitSeries.ts, `drawsBeyond`).
 */

const ACCOUNT_ID = 'acc-1';
const EMAIL = 'split@example.com';
const START = Date.parse('2026-08-24T10:00:00.000Z');
const WINDOW_FROM = Date.parse('2026-08-01T00:00:00.000Z');
const WINDOW_TO = Date.parse('2026-10-01T00:00:00.000Z');

/** `yoga`: daily at 15:00 UTC, August 26 to 31. */
const YOGA = { accountId: ACCOUNT_ID, calendarId: 'cal-1', masterId: 'yoga' };
/** `camp`: all-day, September 1 to 6. */
const CAMP = { accountId: ACCOUNT_ID, calendarId: 'cal-1', masterId: 'camp' };
const aug = (day: number): number => Date.parse(`2026-08-${day}T15:00:00Z`);
const sep = (day: number, time = '00:00:00'): number => Date.parse(`2026-09-0${day}T${time}Z`);

const newFake = (): FakeGoogle => {
  const google = new FakeGoogle({
    calendars: [
      { accessRole: 'owner', id: 'cal-1', primary: true, summary: 'Personal' },
      { accessRole: 'owner', id: 'cal-2', summary: 'Work' },
    ],
    organizerEmail: EMAIL,
    taskLists: [{ id: 'list-1', title: 'My Tasks' }],
  });
  google.putEvent('cal-1', {
    end: { dateTime: '2026-08-26T16:00:00Z', timeZone: 'UTC' },
    id: 'yoga',
    organizer: { email: EMAIL, self: true },
    recurrence: ['RRULE:FREQ=DAILY;COUNT=6'],
    start: { dateTime: '2026-08-26T15:00:00Z', timeZone: 'UTC' },
    status: 'confirmed',
    summary: 'Yoga',
  });
  google.putEvent('cal-1', {
    end: { date: '2026-09-02' },
    id: 'camp',
    organizer: { email: EMAIL, self: true },
    recurrence: ['RRULE:FREQ=DAILY;COUNT=6'],
    start: { date: '2026-09-01' },
    status: 'confirmed',
    summary: 'Camp',
  });
  return google;
};

/** Run once a PATCH, or a GET of one event, was answered, before the drain reads the answer. */
interface Hold {
  afterGet?: Effect.Effect<void>;
  afterPatch: Effect.Effect<void>;
}

const holdingClient = (hold: Hold) =>
  Layer.effect(GoogleCalendarClient)(
    Effect.gen(function* () {
      const client = yield* GoogleCalendarClient;
      return {
        ...client,
        getEvent: (params: Parameters<typeof client.getEvent>[0]) =>
          Effect.tap(client.getEvent(params), () =>
            Effect.suspend(() => hold.afterGet ?? Effect.void),
          ),
        patchEvent: (params: Parameters<typeof client.patchEvent>[0]) =>
          Effect.tap(client.patchEvent(params), () => Effect.suspend(() => hold.afterPatch)),
      };
    }),
  );

const layerFor = (google: FakeGoogle, hold: Hold, filename: string) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(holdingClient(hold)),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(google.layer),
  );

/** The account signed in and a first pass done; a kicked drain runs only when the body lets it. */
const scripted = <A, E>(
  google: FakeGoogle,
  body: Effect.Effect<
    A,
    E,
    EventMutations | PendingOpRepo | RejectedChangeRepo | SqlClient | SyncEngine
  >,
  hold: Hold = { afterPatch: Effect.void },
  filename = ':memory:',
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    yield* (yield* AccountRepo).upsert(
      Account.make({
        contactsEnabled: false,
        createdAt: 1,
        email: EMAIL,
        id: ACCOUNT_ID,
        provider: 'google',
        status: 'ok',
        tasksEnabled: true,
      }),
    );
    yield* (yield* SyncEngine).syncAll;
    return yield* body;
  }).pipe(
    Effect.provideService(Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER),
    Effect.provide(layerFor(google, hold, filename)),
  );

/** Holds the drain once Google answered its next PATCH (or GET): `reached` then, on from `go`. */
const holdNext = (hold: Hold, point: 'afterGet' | 'afterPatch' = 'afterPatch') =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    hold[point] = Effect.suspend(() => {
      hold[point] = Effect.void;
      return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
    });
    return { go, reached };
  });

/** Discards the queued change of the old series. */
const giveUp = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    const queued = yield* (yield* PendingOpRepo).listAll;
    yield* mutations.discardPendingOp(queued.find((op) => op.kind === 'update')?.id ?? '');
  });

/** Writes fail (503) while `down`; reads always answer. */
const writesDown = (google: FakeGoogle) => {
  const state = { down: false };
  google.fault = (call) => (state.down && call.method !== 'GET' ? 'refused' : undefined);
  return state;
};

const drainAll = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    for (let round = 0; round < 4; round += 1) {
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
    }
  });

/** One series on Google: its title and the hours its occurrences start at. */
const onGoogle = (google: FakeGoogle, id: string): [string | undefined, Array<string>] => [
  google.eventOf('cal-1', id)?.summary,
  google
    .instancesOf('cal-1', id, WINDOW_FROM, WINDOW_TO)
    .map((instance) =>
      new Date(Date.parse(instance.start?.dateTime ?? instance.start?.date ?? ''))
        .toISOString()
        .slice(5, 13),
    ),
];

/** The series Google has that the fixtures did not put there: the ones split off. */
const splitOff = (google: FakeGoogle) =>
  google
    .eventsOf('cal-1')
    .filter(
      (event) =>
        event.status !== 'cancelled' &&
        event.recurringEventId === undefined &&
        event.id !== 'yoga' &&
        event.id !== 'camp',
    )
    .map((event) => onGoogle(google, event.id));

/** The series the client shows of `titles`: title and sync status, by start. */
const shown = (...titles: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* sql`SELECT title, sync_status FROM events
      WHERE recurring_event_id IS NULL AND status != 'cancelled' AND title IN ${sql.in(titles)}
      ORDER BY start_utc`.pipe(
      rowsOf(Schema.Struct({ sync_status: Schema.String, title: Schema.String })),
    );
    return rows.map((row) => `${row.title} ${row.sync_status}`);
  });

const queuedCount = Effect.gen(function* () {
  return (yield* (yield* PendingOpRepo).listAll).length;
});

/** August 29, 30 and 31 of "Yoga" become "Pilates". */
const splitYoga = (mutations: EventMutationsShape) =>
  mutations.updateRecurring({
    ...YOGA,
    changes: { title: 'Pilates' },
    originalStartUtc: aug(29),
    scope: 'following',
  });

const yogaGetsRule = (mutations: EventMutationsShape, rule: string) =>
  mutations.updateRecurring({
    ...YOGA,
    changes: { recurrence: [rule] },
    originalStartUtc: aug(26),
    scope: 'series',
  });

/** September 4, 5 and 6 of "Camp" become "Hike". */
const splitCamp = (mutations: EventMutationsShape) =>
  mutations.updateRecurring({
    ...CAMP,
    changes: { title: 'Hike' },
    originalStartUtc: sep(4),
    scope: 'following',
  });

/**
 * Every event of what is left of "Camp" turns timed, 20:00 in Los Angeles:
 * 03:00 UTC the next day, so September 3's starts on the UTC day the split
 * starts at.
 */
const campTurnsTimed = (mutations: EventMutationsShape) =>
  mutations.updateRecurring({
    ...CAMP,
    changes: {
      endUtc: sep(3, '04:00:00'),
      isAllDay: false,
      startTimeZone: 'America/Los_Angeles',
      startUtc: sep(3, '03:00:00'),
    },
    originalStartUtc: sep(2),
    scope: 'series',
  });

/** The Yoga split at August 29, its cut given up unsent, and Google still down for the question. */
const splitGivenUp = (google: FakeGoogle, mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    google.fault = () => 'refused';
    yield* splitYoga(mutations);
    yield* giveUp(mutations);
    yield* mutations.processPendingOps;
  });

const YOGA_WHOLE = ['08-26T15', '08-27T15', '08-28T15', '08-29T15', '08-30T15', '08-31T15'];
const PILATES = ['Pilates', ['08-29T15', '08-30T15', '08-31T15']];
const CAMP_TIMED = ['Camp', ['09-02T03', '09-03T03', '09-04T03']];
const HIKE = ['Hike', ['09-04T00', '09-05T00', '09-06T00']];

describe('a this-and-following edit whose old series is changed before it synced', () => {
  it.effect('keeps the half split off an all-day series when the old half turns timed', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        yield* campTurnsTimed(mutations);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect(yield* (yield* RejectedChangeRepo).list).toEqual([]);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
    );
  });

  it.effect('keeps it when the old half gets a rule that draws past the split again', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitYoga(mutations);
        yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=5');
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        // What the same two edits leave when each lands before the next.
        expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual([
          ['Yoga', YOGA_WHOLE.slice(0, 5)],
          PILATES,
        ]);
        expect(yield* shown('Yoga', 'Pilates')).toEqual(['Yoga synced', 'Pilates synced']);
      }),
    );
  });

  it.effect('keeps it when that change is made while the cut is on its way', () => {
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        network.down = false;
        // The cut's PATCH is answered; the drain has not read the answer.
        const reached = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        hold.afterPatch = Effect.suspend(() => {
          hold.afterPatch = Effect.void;
          return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
        });
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* campTurnsTimed(mutations);
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
      hold,
    );
  });

  it.effect('keeps it when the old half is renamed while that change is on its way', () => {
    // The rename takes the change's place, and the landing clears what it
    // had inherited of the cut: nothing holds the new series back any more,
    // and the pending master is the rename's. Asked then, Google answered
    // with the change's own evenings.
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        yield* campTurnsTimed(mutations);
        network.down = false;
        const reached = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        hold.afterPatch = Effect.suspend(() => {
          hold.afterPatch = Effect.void;
          return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
        });
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* mutations.updateRecurring({
          ...CAMP,
          changes: { title: 'Camp 2' },
          originalStartUtc: sep(2, '03:00:00'),
          scope: 'series',
        });
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([
          ['Camp 2', CAMP_TIMED[1]],
          HIKE,
        ]);
        expect(yield* shown('Camp 2', 'Hike')).toEqual(['Camp 2 synced', 'Hike synced']);
      }),
      hold,
    );
  });

  it.effect('keeps it when a second change is given up after the first one landed', () => {
    // The second change took the first one's place while that was out.
    // Given up, Google was asked, and drew the evenings of the first.
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        yield* campTurnsTimed(mutations);
        network.down = false;
        const reached = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        hold.afterPatch = Effect.suspend(() => {
          hold.afterPatch = Effect.void;
          return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
        });
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        // An hour later, every evening.
        yield* mutations.updateRecurring({
          ...CAMP,
          changes: { endUtc: sep(2, '05:00:00'), startUtc: sep(2, '04:00:00') },
          originalStartUtc: sep(2, '03:00:00'),
          scope: 'series',
        });
        const second = (yield* (yield* PendingOpRepo).listAll).find((op) => op.kind === 'update');
        expect(second?.dropsFrom).toBeDefined();
        network.down = true;
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* mutations.discardPendingOp(second?.id ?? '');
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
      hold,
    );
  });

  it.effect('keeps it when that change is given up after it had landed', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        yield* campTurnsTimed(mutations);
        // The change lands with its answer lost; nothing else gets through.
        let lose = true;
        google.fault = (call) => {
          if (call.method === 'GET') {
            return undefined;
          }
          const fault = lose && call.method === 'PATCH' ? 'lost' : 'refused';
          lose = false;
          return fault;
        };
        yield* mutations.processPendingOps;
        expect(onGoogle(google, 'camp')).toEqual(CAMP_TIMED);
        google.fault = undefined;
        const [change] = yield* (yield* PendingOpRepo).listAll;
        expect(change?.attempts).toBe(1);
        yield* mutations.discardPendingOp(change?.id ?? '');
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
    );
  });

  it.effect('drops it with that change given up before it landed, whatever the change drew', () => {
    // The series as Google still has it draws part of what the change
    // drew from the split on, and is not the change: the cut is not there.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitYoga(mutations);
        yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=10');
        yield* mutations.processPendingOps;
        network.down = false;
        const [change] = yield* (yield* PendingOpRepo).listAll;
        expect(change?.attempts).toBe(1);
        yield* mutations.discardPendingOp(change?.id ?? '');
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual([['Yoga', YOGA_WHOLE]]);
        expect(yield* shown('Yoga', 'Pilates')).toEqual(['Yoga synced']);
      }),
    );
  });

  it.effect('keeps it when that change is given up while its first request is out', () => {
    // No attempt is counted yet, so the discard reads as one never sent.
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        yield* campTurnsTimed(mutations);
        network.down = false;
        const { go, reached } = yield* holdNext(hold);
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* giveUp(mutations);
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
      hold,
    );
  });

  it.effect(
    'keeps it when the app quits during that request and the change is given up after',
    () =>
      Effect.gen(function* () {
        const directory = yield* Effect.acquireRelease(
          Effect.sync(() => mkdtempSync(join(tmpdir(), 'split-'))),
          (path) => Effect.sync(() => rmSync(path, { force: true, recursive: true })),
        );
        const filename = join(directory, 'calendar.db');
        const google = newFake();
        const network = writesDown(google);
        const hold: Hold = { afterPatch: Effect.void };
        yield* scripted(
          google,
          Effect.gen(function* () {
            const mutations = yield* EventMutations;
            network.down = true;
            yield* splitCamp(mutations);
            yield* campTurnsTimed(mutations);
            network.down = false;
            const { reached } = yield* holdNext(hold);
            yield* mutations.retryPendingOps;
            const drain = yield* Effect.forkChild(mutations.processPendingOps);
            yield* Deferred.await(reached);
            yield* Fiber.interrupt(drain);
            network.down = true;
          }),
          hold,
          filename,
        );
        yield* Effect.gen(function* () {
          const mutations = yield* EventMutations;
          yield* giveUp(mutations);
          network.down = false;
          yield* drainAll(mutations);
          expect(yield* queuedCount).toBe(0);
          expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
          expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
        }).pipe(
          Effect.provideService(Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER),
          Effect.provide(layerFor(google, hold, filename)),
        );
      }),
  );

  it.effect(
    'keeps it when the first of two changes landed unseen and the second is given up',
    () => {
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* splitCamp(mutations);
          yield* campTurnsTimed(mutations);
          let lose = true;
          google.fault = (call) => {
            if (call.method === 'GET') {
              return undefined;
            }
            const fault = lose && call.method === 'PATCH' ? 'lost' : 'refused';
            lose = false;
            return fault;
          };
          yield* mutations.processPendingOps;
          expect(onGoogle(google, 'camp')).toEqual(CAMP_TIMED);
          yield* mutations.updateRecurring({
            ...CAMP,
            changes: { endUtc: sep(2, '05:00:00'), startUtc: sep(2, '04:00:00') },
            originalStartUtc: sep(2, '03:00:00'),
            scope: 'series',
          });
          yield* giveUp(mutations);
          google.fault = undefined;
          yield* drainAll(mutations);
          expect(yield* queuedCount).toBe(0);
          expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
          expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
        }),
      );
    },
  );

  it.effect('keeps it when the cut is given up on its way and the old half changed after', () => {
    // The new series still has its question for Google open when the next
    // change of the old half goes out, and meets that change there.
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitCamp(mutations);
        network.down = false;
        // Google refuses the new series for now, and its question.
        google.fault = (call) => (call.method === 'PATCH' ? undefined : 'refused');
        const { go, reached } = yield* holdNext(hold);
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* giveUp(mutations);
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* campTurnsTimed(mutations);
        google.fault = undefined;
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'camp'), ...splitOff(google)]).toEqual([CAMP_TIMED, HIKE]);
        expect(yield* shown('Camp', 'Hike')).toEqual(['Camp synced', 'Hike synced']);
      }),
      hold,
    );
  });

  // The old half got the rule Google still has: what Google draws from the
  // split on is what the change would have drawn, and is the series whole.
  for (const sent of [false, true]) {
    it.effect(
      `drops it with a change back to the old rule given up ${sent ? 'after it failed' : 'unsent'}`,
      () => {
        const google = newFake();
        const network = writesDown(google);
        return scripted(
          google,
          Effect.gen(function* () {
            const mutations = yield* EventMutations;
            network.down = true;
            yield* splitYoga(mutations);
            yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=6');
            if (sent) {
              yield* mutations.processPendingOps;
            }
            network.down = false;
            yield* giveUp(mutations);
            yield* drainAll(mutations);
            expect(yield* queuedCount).toBe(0);
            expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual([['Yoga', YOGA_WHOLE]]);
            expect(yield* shown('Yoga', 'Pilates')).toEqual(['Yoga synced']);
          }),
        );
      },
    );
  }

  const overtaking: ReadonlyArray<{
    readonly left: ReadonlyArray<unknown>;
    readonly name: string;
    readonly next: (
      mutations: EventMutationsShape,
    ) => ReturnType<EventMutationsShape['deleteRecurring' | 'updateRecurring']>;
  }> = [
    {
      left: [['Yoga', YOGA_WHOLE.map((start) => start.replace('T15', 'T16'))]],
      name: 'the whole series moved',
      next: (mutations) =>
        mutations.updateRecurring({
          ...YOGA,
          changes: { endUtc: aug(26) + 2 * 3_600_000, startUtc: aug(26) + 3_600_000 },
          originalStartUtc: aug(26),
          scope: 'series',
        }),
    },
    {
      left: [['Yoga', YOGA_WHOLE.slice(0, 2)]],
      name: 'the whole series ended before it',
      next: (mutations) => yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=2'),
    },
    {
      left: [
        ['Yoga', YOGA_WHOLE.slice(0, 3)],
        ['Swim', ['08-29T15', '08-30T15', '08-31T15']],
      ],
      name: 'the series split there again',
      next: (mutations) =>
        mutations.updateRecurring({
          ...YOGA,
          changes: { title: 'Swim' },
          originalStartUtc: aug(29),
          scope: 'following',
        }),
    },
    {
      left: [[undefined, []]],
      name: 'the whole series deleted',
      next: (mutations) =>
        mutations.deleteRecurring({ ...YOGA, originalStartUtc: aug(26), scope: 'series' }),
    },
  ];
  for (const { left, name, next } of overtaking) {
    it.effect(`a split given up stays given up with ${name} before Google was asked`, () => {
      const google = newFake();
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          yield* splitGivenUp(google, mutations);
          yield* next(mutations);
          yield* mutations.processPendingOps;
          google.fault = undefined;
          yield* drainAll(mutations);
          expect(yield* queuedCount).toBe(0);
          expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual(left);
          expect(yield* shown('Pilates')).toEqual([]);
        }),
      );
    });
  }

  it.effect('a split a day earlier made while the first cut is out goes with its own cut', () => {
    const google = newFake();
    const network = writesDown(google);
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* splitYoga(mutations);
        network.down = false;
        const { go, reached } = yield* holdNext(hold);
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* mutations.updateRecurring({
          ...YOGA,
          changes: { title: 'Swim' },
          originalStartUtc: aug(28),
          scope: 'following',
        });
        network.down = true;
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* giveUp(mutations);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual([
          ['Yoga', YOGA_WHOLE.slice(0, 3)],
          PILATES,
        ]);
      }),
      hold,
    );
  });

  for (const [name, edit, halves] of [
    ['renamed', 'series', [['Trek', HIKE[1]]]],
    [
      'split again',
      'following',
      [
        ['Hike', ['09-04T00']],
        ['Trek', ['09-05T00', '09-06T00']],
      ],
    ],
  ] as const) {
    it.effect(`keeps a new series ${name} while a change of the old half is out`, () => {
      // The create is written anew, with what was sent before it.
      const google = newFake();
      const network = writesDown(google);
      const hold: Hold = { afterPatch: Effect.void };
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* splitCamp(mutations);
          yield* campTurnsTimed(mutations);
          network.down = false;
          const { go, reached } = yield* holdNext(hold);
          yield* mutations.retryPendingOps;
          const drain = yield* Effect.forkChild(mutations.processPendingOps);
          yield* Deferred.await(reached);
          const create = (yield* (yield* PendingOpRepo).listAll).find((op) => op.kind === 'create');
          yield* mutations.updateRecurring({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            changes: { title: 'Trek' },
            masterId: create?.eventId ?? '',
            originalStartUtc: edit === 'series' ? sep(4) : sep(5),
            scope: edit,
          });
          yield* giveUp(mutations);
          yield* Deferred.succeed(go, undefined);
          yield* Fiber.join(drain);
          yield* drainAll(mutations);
          expect(yield* queuedCount).toBe(0);
          expect(onGoogle(google, 'camp')).toEqual(CAMP_TIMED);
          expect(splitOff(google)).toHaveLength(halves.length);
          expect(splitOff(google)).toEqual(expect.arrayContaining([...halves]));
        }),
        hold,
      );
    });
  }

  for (const [name, next, calendarId] of [
    [
      'renamed',
      (mutations: EventMutationsShape) =>
        mutations.updateRecurring({
          ...YOGA,
          changes: { title: 'Yoga 2' },
          originalStartUtc: aug(26),
          scope: 'series',
        }),
      'cal-1',
    ],
    [
      'moved to another calendar',
      (mutations: EventMutationsShape) =>
        mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'yoga',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        }),
      'cal-2',
    ],
  ] as const) {
    it.effect(`drops it with a change that never landed given up, the series ${name} next`, () => {
      // The change drew what Google has. The series' next write moves its
      // etag on, and sent before the question it made that change look landed.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* splitYoga(mutations);
          yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=6');
          // Sent and failed; with no attempt counted (the app quit before it
          // could), the discard leaves the question to the new series.
          google.fault = () => 'refused';
          yield* mutations.processPendingOps;
          yield* (yield* PendingOpRepo).markFailed(
            (yield* (yield* PendingOpRepo).listAll).find((op) => op.kind === 'update')?.id ?? '',
            0,
            0,
            'refused',
          );
          yield* giveUp(mutations);
          yield* mutations.processPendingOps;
          google.fault = undefined;
          yield* next(mutations);
          yield* mutations.processPendingOps;
          yield* drainAll(mutations);
          expect(yield* queuedCount).toBe(0);
          expect(
            google
              .eventsOf(calendarId)
              .filter((event) => event.status !== 'cancelled' && event.id !== 'camp')
              .map((event) => event.id),
          ).toEqual(['yoga']);
          expect(splitOff(google)).toEqual([]);
          expect(yield* shown('Pilates')).toEqual([]);
        }),
      );
    });
  }

  it.effect('drops it with a change given up that only waited and was never sent', () => {
    // An occurrence's edit goes first: the change of the series behind it
    // counts an attempt without a request.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateRecurring({
          ...YOGA,
          changes: { title: 'Yoga outside' },
          originalStartUtc: aug(27),
          scope: 'instance',
        });
        yield* splitYoga(mutations);
        yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=6');
        yield* mutations.processPendingOps;
        const queued = yield* (yield* PendingOpRepo).listAll;
        const change = queued.find((op) => op.kind === 'update' && op.eventId === 'yoga');
        expect(change?.attempts).toBe(1);
        expect(
          google.requests.filter(
            (call) => call.url.includes('/events/yoga?') || call.url.endsWith('/events/yoga'),
          ),
        ).toEqual([]);
        network.down = false;
        yield* mutations.discardPendingOp(change?.id ?? '');
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect(splitOff(google).filter(([title]) => title === 'Pilates')).toEqual([]);
        expect(yield* shown('Pilates')).toEqual([]);
      }),
    );
  });

  it.effect('a later change given up while Google is asked about the split is not sent', () => {
    const google = newFake();
    const hold: Hold = { afterPatch: Effect.void };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* splitGivenUp(google, mutations);
        yield* mutations.updateRecurring({
          ...YOGA,
          changes: { endUtc: aug(26) + 2 * 3_600_000, startUtc: aug(26) + 3_600_000 },
          originalStartUtc: aug(26),
          scope: 'series',
        });
        google.fault = undefined;
        const { go, reached } = yield* holdNext(hold, 'afterGet');
        yield* mutations.retryPendingOps;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(reached);
        yield* giveUp(mutations);
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* drainAll(mutations);
        expect(yield* queuedCount).toBe(0);
        expect([onGoogle(google, 'yoga'), ...splitOff(google)]).toEqual([['Yoga', YOGA_WHOLE]]);
      }),
      hold,
    );
  });

  for (const route of [
    ['cal-2', 'cal-1'],
    ['cal-2', 'cal-1', 'cal-2'],
  ]) {
    it.effect(
      `drops it with a change that never landed given up, moved to ${route.join(', ')}`,
      () => {
        // Every move is queued before Google could be asked: the first one asks
        // where the series is, and waits for none of those behind it.
        const google = newFake();
        return scripted(
          google,
          Effect.gen(function* () {
            const mutations = yield* EventMutations;
            google.fault = () => 'refused';
            yield* splitYoga(mutations);
            yield* yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=6');
            yield* mutations.processPendingOps;
            const ops = yield* PendingOpRepo;
            const change = (yield* ops.listAll).find((op) => op.kind === 'update');
            yield* ops.markFailed(change?.id ?? '', 0, 0, 'refused');
            yield* giveUp(mutations);
            let from = 'cal-1';
            for (const to of route) {
              yield* mutations.moveEvent({
                accountId: ACCOUNT_ID,
                calendarId: from,
                eventId: 'yoga',
                target: {
                  accountId: ACCOUNT_ID,
                  calendarId: to,
                },
              });
              from = to;
            }
            google.fault = undefined;
            yield* drainAll(mutations);
            yield* drainAll(mutations);
            expect(yield* queuedCount).toBe(0);
            expect(
              ['cal-1', 'cal-2'].map((calendar) =>
                google
                  .eventsOf(calendar)
                  .filter((event) => event.status !== 'cancelled' && event.id !== 'camp')
                  .map((event) => event.id),
              ),
            ).toEqual(from === 'cal-1' ? [['yoga'], []] : [[], ['yoga']]);
            expect(yield* shown('Pilates')).toEqual([]);
          }),
        );
      },
    );
  }

  for (const landed of [false, true]) {
    it.effect(
      `asks before a move tried once goes again, which ${landed ? 'had landed unseen' : 'had failed'}`,
      () => {
        // Queued behind the change, the move was tried before that was given up.
        const google = newFake();
        return scripted(
          google,
          Effect.gen(function* () {
            const mutations = yield* EventMutations;
            const ops = yield* PendingOpRepo;
            google.fault = () => 'refused';
            yield* splitYoga(mutations);
            // Landed unseen, only a cut that did land is told from one that did not.
            yield* landed ? Effect.void : yogaGetsRule(mutations, 'RRULE:FREQ=DAILY;COUNT=6');
            yield* mutations.processPendingOps;
            yield* mutations.moveEvent({
              accountId: ACCOUNT_ID,
              calendarId: 'cal-1',
              eventId: 'yoga',
              target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
            });
            if (landed) {
              google.fault = (call) =>
                call.url.includes('/move') ? 'lost' : call.method === 'GET' ? undefined : 'refused';
            }
            yield* mutations.retryPendingOps;
            yield* mutations.processPendingOps;
            expect(
              (yield* ops.listAll).find((op) => op.kind === 'move')?.dispatchedAt,
            ).toBeDefined();
            yield* giveUp(mutations);
            google.fault = undefined;
            yield* drainAll(mutations);
            expect(yield* queuedCount).toBe(0);
            expect(
              google
                .eventsOf('cal-2')
                .filter((event) => event.status !== 'cancelled')
                .map((event) => event.id),
            ).toEqual(['yoga']);
            expect(splitOff(google)).toEqual([]);
            expect(yield* shown('Pilates')).toEqual([]);
          }),
        );
      },
    );
  }
});
