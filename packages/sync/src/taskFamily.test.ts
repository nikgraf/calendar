import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { Account } from '@calendar/core';
import { AccountRepo, PendingOpRepo, reposLayer, rowsOf, runMigrations } from '@calendar/db';
import {
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  TokenManager,
  type TokenManagerShape,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { DateTime, Effect, Layer, Scheduler, Schema } from 'effect';
import { HttpClient } from 'effect/http';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import type { EventMutationsShape } from './mutationTypes.ts';
import { EventMutations } from './mutations.ts';
import { type FakeCall, FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * A to-do and its subtasks moved from one Google account to another: the
 * copies are creates, sent one after another, and the source goes once
 * they have landed. Two Googles here, one per account, so a copy's retry
 * reads the destination account's list and nothing else.
 */

const START = Date.parse('2026-08-24T10:00:00.000Z');
const HOUR = 60 * 60_000;
/** The day "Errands" is due, as Google holds it and as the form sends it. */
const DUE = `${DateTime.formatIso(DateTime.makeUnsafe(START + 72 * HOUR)).slice(0, 10)}T00:00:00.000Z`;
const DUE_DAY = DUE.slice(0, 10);

const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

/** The first account: "Errands" with two subtasks of one name, the second ticked off. */
const sourceGoogle = (): FakeGoogle => {
  const google = new FakeGoogle({
    calendars: [{ accessRole: 'owner', id: 'cal-1', primary: true, summary: 'Personal' }],
    taskLists: [{ id: 'list-1', title: 'My Tasks' }],
  });
  google.putTask('list-1', {
    due: DUE,
    id: 'p',
    position: '00000000000000000000',
    title: 'Errands',
  });
  google.putTask('list-1', {
    id: 's1',
    parent: 'p',
    position: '00000000000000000000',
    title: 'Call',
  });
  google.putTask('list-1', {
    id: 's2',
    parent: 'p',
    position: '00000000000000000001',
    title: 'Call',
  });
  return google;
};

/** The second account: one list, with an "Errands" of its own already ticked off (`twin`). */
const destinationGoogle = (twin = true): FakeGoogle => {
  const google = new FakeGoogle({
    calendars: [{ accessRole: 'owner', id: 'cal-x', primary: true, summary: 'Work' }],
    taskLists: [{ id: 'list-x', title: 'Work' }],
  });
  if (twin) {
    google.putTask('list-x', {
      completed: '2026-08-24T09:00:00.000Z',
      due: DUE,
      id: 'other',
      position: '00000000000000000000',
      status: 'completed',
      title: 'Errands',
    });
  }
  return google;
};

/** One HttpClient over both Googles: the account's token says which one answers. */
const twoGoogles = (first: FakeGoogle, second: FakeGoogle) => {
  const tokens: TokenManagerShape = {
    exchangeCode: () => Effect.die('not used'),
    getAccessToken: (accountId) => Effect.succeed(`token-${accountId}`),
    invalidateAccessToken: () => Effect.void,
    removeTokens: () => Effect.void,
    storeTokens: () => Effect.void,
  };
  return Layer.effect(HttpClient.HttpClient)(
    Effect.gen(function* () {
      const one = yield* Effect.provide(Effect.service(HttpClient.HttpClient), first.httpLayer);
      const two = yield* Effect.provide(Effect.service(HttpClient.HttpClient), second.httpLayer);
      return HttpClient.make((request) =>
        (request.headers['authorization'] === 'Bearer token-acc-2' ? two : one).execute(request),
      );
    }),
  ).pipe(Layer.merge(Layer.succeed(TokenManager, tokens)));
};

const layerFor = (first: FakeGoogle, second: FakeGoogle) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(twoGoogles(first, second)),
  );

const account = (id: string) =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email: `${id}@example.com`,
    id,
    provider: 'google',
    status: 'ok',
    tasksEnabled: true,
  });

/** Both accounts signed in and pulled once. */
const scripted = <A, E>(
  first: FakeGoogle,
  second: FakeGoogle,
  body: Effect.Effect<A, E, EventMutations | PendingOpRepo | SqlClient | SyncEngine>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const accounts = yield* AccountRepo;
    yield* accounts.upsert(account('acc-1'));
    yield* accounts.upsert(account('acc-2'));
    yield* (yield* SyncEngine).syncAll;
    return yield* body;
  }).pipe(noYield, Effect.provide(layerFor(first, second)));

const drainAll = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    for (let round = 0; round < 4; round += 1) {
      yield* TestClock.adjust(HOUR);
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
    }
  });

const moveErrands = (mutations: EventMutationsShape) =>
  mutations.moveTask({
    accountId: 'acc-1',
    draft: { dueDate: DUE_DAY, title: 'Errands' },
    target: { accountId: 'acc-2', taskListId: 'list-x' },
    taskId: 'p',
    taskListId: 'list-1',
  });

const isInsert = (call: FakeCall) => call.method === 'POST' && !call.url.includes('/move');

/** The destination's `nth` insert (from 1) meets `fault` once; everything else is answered. */
const faultInsert = (google: FakeGoogle, nth: number, fault: 'lost' | 'refused') => {
  let seen = 0;
  google.fault = (call) => {
    if (!isInsert(call)) {
      return undefined;
    }
    seen += 1;
    return seen === nth ? fault : undefined;
  };
};

/** What Google holds in the destination, as `title[/parent's title][ ✓]`, sorted. */
const held = (google: FakeGoogle) => {
  const tasks = google.tasksIn('list-x');
  const titleOf = new Map(tasks.map((task) => [task.id, task.title ?? '']));
  return tasks
    .map(
      (task) =>
        `${task.title ?? ''}${task.parent === undefined ? '' : `/${titleOf.get(task.parent) ?? '?'}`}${task.status === 'completed' ? ' ✓' : ''}`,
    )
    .sort();
};

const ShownRow = Schema.Struct({
  parent: Schema.NullOr(Schema.String),
  status: Schema.String,
  title: Schema.String,
});

/** What the device shows of the destination account, written as `held` writes it. */
const shown = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const rows = yield* sql`SELECT t.title AS title, t.status AS status, p.title AS parent
    FROM tasks t LEFT JOIN tasks p
      ON p.account_id = t.account_id AND p.list_id = t.list_id AND p.id = t.parent_id
    WHERE t.account_id = 'acc-2'`.pipe(rowsOf(ShownRow));
  return rows
    .map(
      (row) =>
        `${row.title}${row.parent === null ? '' : `/${row.parent}`}${row.status === 'completed' ? ' ✓' : ''}`,
    )
    .sort();
});

const queued = Effect.map(
  Effect.flatMap(PendingOpRepo, (ops) => ops.listAll),
  (ops) => ops.map((op) => `${op.kind} ${op.accountId}/${op.calendarId}/${op.eventId}`),
);

const WHOLE = ['Call/Errands', 'Call/Errands', 'Errands', 'Errands ✓'];

/** The subtasks of the moved "Errands" in the destination, first to last, as Google has them. */
const subtasksInOrder = (google: FakeGoogle) => {
  const tasks = google.tasksIn('list-x');
  const parent = tasks.find((task) => task.title === 'Errands' && task.status !== 'completed');
  return tasks
    .filter((task) => parent !== undefined && task.parent === parent.id)
    .sort((a, b) => ((a.position ?? '') < (b.position ?? '') ? -1 : 1))
    .map((task) => task.title ?? '');
};

describe('a to-do with subtasks moved to another Google account', () => {
  it.effect('arrives whole when every copy is answered', () => {
    const source = sourceGoogle();
    const destination = destinationGoogle();
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveErrands(mutations);
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(held(destination)).toEqual(WHOLE);
        expect(source.tasksIn('list-1')).toEqual([]);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown).toEqual(WHOLE);
      }),
    );
  });

  it.effect('keeps both subtasks of one name when the second copy is refused once', () => {
    // Audit: the copies of two subtasks named alike go in one after the
    // other. The second one's insert met a 503; its retry asked Google
    // what had landed, found the first one's task — same title, same
    // parent, changed since the stamp, nothing waiting for it here — and
    // took it for its own. One subtask arrived, and the source's two went.
    const source = sourceGoogle();
    const destination = destinationGoogle();
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        faultInsert(destination, 3, 'refused');
        yield* moveErrands(mutations);
        yield* mutations.processPendingOps;
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(held(destination)).toEqual(WHOLE);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown).toEqual(WHOLE);
      }),
    );
  });

  it.effect('makes no third subtask when the second copy lands unseen', () => {
    // Audit: the second copy landed, its answer lost. Its retry found two
    // tasks alike under the parent — its own and the first copy's — which
    // decide nothing, and inserted it again.
    const source = sourceGoogle();
    const destination = destinationGoogle();
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        faultInsert(destination, 3, 'lost');
        yield* moveErrands(mutations);
        yield* mutations.processPendingOps;
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(held(destination)).toEqual(WHOLE);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown).toEqual(WHOLE);
      }),
    );
  });

  it.effect('makes no third subtask when a pull comes before the retry', () => {
    const source = sourceGoogle();
    const destination = destinationGoogle();
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        faultInsert(destination, 3, 'lost');
        yield* moveErrands(mutations);
        yield* mutations.processPendingOps;
        yield* (yield* SyncEngine).syncAll;
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(held(destination)).toEqual(WHOLE);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown).toEqual(WHOLE);
      }),
    );
  });

  it.effect('stays a to-do of its own beside one of the same name there', () => {
    // Audit: the destination list has an "Errands" already, ticked off.
    // The moved one's insert met a 503; its retry took the ticked one for
    // its own, hung the subtasks under it, and the source went: the open
    // to-do the person moved showed done, and Google never got it.
    const source = sourceGoogle();
    const destination = destinationGoogle();
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        faultInsert(destination, 1, 'refused');
        yield* moveErrands(mutations);
        yield* mutations.processPendingOps;
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(held(destination)).toEqual(WHOLE);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown).toEqual(WHOLE);
      }),
    );
  });

  it.effect('keeps the subtasks in order when one is edited before the copies went', () => {
    // Audit: the subtask copies are queued last to first, in one
    // millisecond, because Google inserts each one first. Offline, a note
    // is added to the middle one: the edit went into its unsent create,
    // which left its place in the queue for the back of it, was inserted
    // last and ended up first on Google.
    const source = sourceGoogle();
    source.putTask('list-1', {
      id: 's3',
      parent: 'p',
      position: '00000000000000000002',
      title: 'Post',
    });
    source.putTask('list-1', { ...source.taskOf('list-1', 's1'), id: 's1', title: 'Bank' });
    const destination = destinationGoogle(false);
    let down = true;
    destination.fault = (call) => (down && call.method !== 'GET' ? 'refused' : undefined);
    return scripted(
      source,
      destination,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveErrands(mutations);
        const sql = yield* SqlClient;
        const [copy] = yield* sql`SELECT id FROM tasks
          WHERE account_id = 'acc-2' AND title = 'Call'`.pipe(
          rowsOf(Schema.Struct({ id: Schema.String })),
        );
        yield* TestClock.adjust(1000);
        yield* mutations.updateTask({
          accountId: 'acc-2',
          changes: { notes: 'after ten' },
          taskId: copy?.id ?? '',
          taskListId: 'list-x',
        });
        down = false;
        yield* drainAll(mutations);
        expect(yield* queued).toEqual([]);
        expect(subtasksInOrder(destination)).toEqual(['Bank', 'Call', 'Post']);
      }),
    );
  });
});
