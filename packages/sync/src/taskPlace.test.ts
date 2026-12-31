import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { Account, compareTaskPosition } from '@calendar/core';
import {
  AccountRepo,
  PendingOpRepo,
  RejectedChangeRepo,
  reposLayer,
  runMigrations,
  TaskRepo,
} from '@calendar/db';
import { GoogleCalendarClient, GooglePeopleClient, GoogleTasksClient } from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Scheduler } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine } from './engine.ts';
import type { EventMutationsShape } from './mutationTypes.ts';
import { EventMutations } from './mutations.ts';
import { FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * Where a to-do sits in its list while other changes of the list wait,
 * land or are read back: the order on the device is the order the person
 * made, and Google ends with it.
 */

const ACCOUNT_ID = 'acc-1';
const LIST = 'list-1';
const START = Date.parse('2026-08-24T10:00:00.000Z');
const HOUR = 60 * 60_000;
/** The day Milk is due: a move's form sends one. */
const DUE = '2026-08-27T00:00:00.000Z';
const DUE_DAY = DUE.slice(0, 10);

const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

const at = (n: number) => String(n).padStart(20, '0');

/** Pears · Oats · Milk · Trip ▸ Pack, Book, in one list, in that order. */
const newGoogle = (): FakeGoogle => {
  const google = new FakeGoogle({
    calendars: [{ accessRole: 'owner', id: 'cal-1', primary: true, summary: 'Personal' }],
    taskLists: [
      { id: LIST, title: 'My Tasks' },
      { id: 'list-2', title: 'Errands' },
    ],
  });
  ['Pears', 'Oats', 'Milk', 'Trip'].forEach((title, index) => {
    google.putTask(LIST, {
      ...(title === 'Milk' ? { due: DUE } : {}),
      id: title.toLowerCase(),
      position: at(index),
      title,
    });
  });
  ['Pack', 'Book'].forEach((title, index) => {
    google.putTask(LIST, { id: title.toLowerCase(), parent: 'trip', position: at(index), title });
  });
  return google;
};

const layerFor = (google: FakeGoogle) =>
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
    Layer.provideMerge(google.layer),
  );

/** Writes fail (503) while true; reads always answer. */
const writesDown = (google: FakeGoogle) => {
  const state = { down: false };
  google.fault = (call) => (state.down && call.method !== 'GET' ? 'refused' : undefined);
  return state;
};

const scripted = <A, E>(
  google: FakeGoogle,
  body: Effect.Effect<
    A,
    E,
    EventMutations | PendingOpRepo | RejectedChangeRepo | SyncEngine | TaskRepo
  >,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    yield* (yield* AccountRepo).upsert(
      Account.make({
        contactsEnabled: false,
        createdAt: 1,
        email: 'place@example.com',
        id: ACCOUNT_ID,
        provider: 'google',
        status: 'ok',
        tasksEnabled: true,
      }),
    );
    yield* (yield* SyncEngine).syncAll;
    return yield* body;
  }).pipe(noYield, Effect.provide(layerFor(google)));

/** A person's next action: never in the millisecond of the one before. */
const then = TestClock.adjust(1000);

const drainAll = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    for (let round = 0; round < 4; round += 1) {
      yield* TestClock.adjust(HOUR);
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
    }
  });

/** The titles under `parent` (none: the top level) in the order the device draws them. */
const shown = (parent?: string) =>
  Effect.gen(function* () {
    const siblings = yield* (yield* TaskRepo).listSiblings(ACCOUNT_ID, LIST, parent);
    return [...siblings].sort(compareTaskPosition).map((task) => task.title);
  });

/** The same as Google has it. */
const held = (google: FakeGoogle, parent?: string) =>
  google
    .tasksIn(LIST)
    .filter((task) => task.parent === parent)
    .sort((a, b) => ((a.position ?? '') < (b.position ?? '') ? -1 : 1))
    .map((task) => task.title ?? '');

const place = (
  mutations: EventMutationsShape,
  taskId: string,
  where: { readonly parentId?: string; readonly previousId?: string },
) => mutations.reorderTask({ accountId: ACCOUNT_ID, taskId, taskListId: LIST, ...where });

const rejected = Effect.map(
  Effect.flatMap(RejectedChangeRepo, (repo) => repo.list),
  (changes) => changes.map((change) => `${change.kind} ${change.eventId} ${change.cause}`),
);

describe('a to-do placed after one that is deleted before the queue drains', () => {
  it.effect('lands where it was dropped', () => {
    // Audit: offline, Pears is dragged below Milk, Oats below Pears, and
    // Pears is deleted. The delete took Pears's own waiting reorder with
    // it, so Google still had Pears first when "Oats after Pears" arrived:
    // Oats stayed above Milk, and nothing said so.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'pears', { previousId: 'milk' });
        yield* then;
        yield* place(mutations, 'oats', { previousId: 'pears' });
        yield* then;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'pears', taskListId: LIST });
        expect(yield* shown()).toEqual(['Milk', 'Oats', 'Trip']);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Milk', 'Oats', 'Trip']);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown()).toEqual(['Milk', 'Oats', 'Trip']);
      }),
    );
  });

  it.effect('stays out of the parent it was dragged out of', () => {
    // Audit: Pack is dragged out of Trip, Book out after it, and Pack is
    // deleted. Google still had Pack under Trip when "Book after Pack, at
    // the top level" arrived, refused it (Pack is no sibling there), and
    // Book went back under Trip with a rejected change.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'pack', { previousId: 'trip' });
        yield* then;
        yield* place(mutations, 'book', { previousId: 'pack' });
        yield* then;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'pack', taskListId: LIST });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Pears', 'Oats', 'Milk', 'Trip', 'Book']);
        expect(held(google, 'trip')).toEqual([]);
      }),
    );
  });
});

describe('a to-do changed after a new one landed, before the order is read again', () => {
  it.effect('a new to-do stays first when a note is added to it', () => {
    // Audit: Google puts a new to-do first and renumbers the others, which
    // the device learns at the next pass. Until then the new one is drawn
    // first on a place of its own. The answer to an edit of it brought
    // Google's number for it, the one the old first to-do still had here,
    // and the two were drawn by title: "Quince" under "Pears".
    const google = newGoogle();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const quince = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: LIST,
          title: 'Quince',
        });
        yield* mutations.processPendingOps;
        expect(yield* shown()).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
        yield* then;
        const landed = (yield* (yield* TaskRepo).listSiblings(ACCOUNT_ID, LIST, undefined)).find(
          (task) => task.title === 'Quince',
        );
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { notes: 'two' },
          taskId: landed?.id ?? quince.id,
          taskListId: LIST,
        });
        yield* mutations.processPendingOps;
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(held(google)).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
        expect(yield* shown()).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
      }),
    );
  });

  it.effect('a new to-do stays above one dragged to the top before it was made', () => {
    // Audit: Trip is dragged to the top and its move fails once, so it
    // waits out a backoff. Quince is made next and was sent at once, ahead
    // of the move: when the move followed, Trip went above Quince, and
    // every device drew the new to-do second.
    const google = newGoogle();
    const moves = { down: false };
    google.fault = (call) =>
      moves.down && call.url.includes('/move') ? ('refused' as const) : undefined;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        moves.down = true;
        yield* place(mutations, 'trip', {});
        yield* mutations.processPendingOps;
        moves.down = false;
        yield* then;
        yield* mutations.createTask({ accountId: ACCOUNT_ID, taskListId: LIST, title: 'Quince' });
        yield* mutations.processPendingOps;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Quince', 'Trip', 'Pears', 'Oats', 'Milk']);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown()).toEqual(['Quince', 'Trip', 'Pears', 'Oats', 'Milk']);
      }),
    );
  });

  it.effect('a new to-do goes as soon as the reorder it waited for has', () => {
    // Held back once by the reorder's backoff, the new to-do collects one
    // of its own, and the reorder's landing ends it.
    const google = newGoogle();
    const moves = { down: true };
    google.fault = (call) =>
      moves.down && call.url.includes('/move') ? ('refused' as const) : undefined;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        yield* place(mutations, 'trip', {});
        yield* mutations.processPendingOps;
        yield* TestClock.adjust(20_000);
        yield* mutations.createTask({ accountId: ACCOUNT_ID, taskListId: LIST, title: 'Quince' });
        yield* mutations.processPendingOps;
        expect((yield* ops.listAll).map((op) => op.kind)).toEqual(['reorderTask', 'createTask']);
        moves.down = false;
        // The reorder is due, the new to-do not for another 20 seconds.
        yield* TestClock.adjust(10_000);
        yield* mutations.processPendingOps;
        yield* mutations.processPendingOps;
        expect(yield* ops.listAll).toEqual([]);
        expect(held(google)).toEqual(['Quince', 'Trip', 'Pears', 'Oats', 'Milk']);
      }),
    );
  });

  it.effect('a to-do ticked off keeps its place among the others', () => {
    // Audit: after "Quince" landed, Pears is Google's second and Oats its
    // third. Ticking Pears brought its new number, the one Oats still had
    // here, and Oats was drawn above it.
    const google = newGoogle();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* mutations.createTask({ accountId: ACCOUNT_ID, taskListId: LIST, title: 'Quince' });
        yield* mutations.processPendingOps;
        yield* then;
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: 'pears',
          taskListId: LIST,
        });
        yield* mutations.processPendingOps;
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(held(google)).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
        expect(yield* shown()).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
      }),
    );
  });

  it.effect('a new to-do ticked off before it landed is drawn first when it does', () => {
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        const quince = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: LIST,
          title: 'Quince',
        });
        yield* mutations.processPendingOps;
        yield* then;
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: quince.id,
          taskListId: LIST,
        });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(held(google)).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
        expect(yield* shown()).toEqual(['Quince', 'Pears', 'Oats', 'Milk', 'Trip']);
      }),
    );
  });
});

describe('a queued reorder shown again after the order was read', () => {
  it.effect('keeps its place after a to-do deleted since', () => {
    // Audit: offline, Milk is dragged below Pears and Pears is deleted.
    // Another device ticks a to-do, so the next pull reads the order and
    // lays the waiting reorder over it: "after Pears", which has no row
    // here any more, and Milk was drawn last instead of first.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'milk', { previousId: 'pears' });
        yield* then;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'pears', taskListId: LIST });
        expect(yield* shown()).toEqual(['Milk', 'Oats', 'Trip']);
        const trip = google.taskOf(LIST, 'trip');
        google.now += 1000;
        google.putTask(LIST, { ...trip, id: 'trip', status: 'completed' });
        yield* TestClock.adjust(HOUR);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shown()).toEqual(['Milk', 'Oats', 'Trip']);
        network.down = false;
        yield* drainAll(mutations);
        expect(held(google)).toEqual(['Milk', 'Oats', 'Trip']);
      }),
    );
  });
});

describe('a nest taken back before it was sent', () => {
  it.effect('is not turned down for a subtask the to-do was given afterwards', () => {
    // Audit: Oats goes under Pears, comes out again, and Milk goes under
    // Oats. As the first reorder was sent, the rows already showed Milk
    // under Oats — a change queued behind it — and it was dropped as a
    // second level of nesting, with a rejected change for the person.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'oats', { parentId: 'pears' });
        yield* then;
        yield* place(mutations, 'oats', { previousId: 'pears' });
        yield* then;
        yield* place(mutations, 'milk', { parentId: 'oats' });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Pears', 'Oats', 'Trip']);
        expect(held(google, 'oats')).toEqual(['Milk']);
      }),
    );
  });
});

describe('the clock stepping back between two changes of a list', () => {
  it.effect('does not send a delete before the reorder made ahead of it', () => {
    // Audit: Milk is dragged below Pears, the clock is set back five
    // seconds (a correction from the network), and Pears is deleted. The
    // queue's order is the clock's: the delete stood first and went out
    // first, "after Pears" then named a to-do Google no longer had, and
    // Milk went back where it was with a rejected change.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* TestClock.adjust(HOUR);
        yield* place(mutations, 'milk', { previousId: 'pears' });
        yield* TestClock.setTime(START + HOUR - 5000);
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'pears', taskListId: LIST });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Milk', 'Oats', 'Trip']);
      }),
    );
  });

  it.effect('does not send an edit before the move that took its to-do to another list', () => {
    // Audit: a to-do is moved to another list and renamed there after the
    // clock stepped back. The rename stood before the move, was sent to
    // the list Google did not have the to-do in yet, met a 404 and was
    // gone: no rejected change, the old name back at the next pull.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* TestClock.adjust(HOUR);
        yield* mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: DUE_DAY, title: 'Milk' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
          taskId: 'milk',
          taskListId: LIST,
        });
        yield* TestClock.setTime(START + HOUR - 5000);
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Oat milk' },
          taskId: 'milk',
          taskListId: 'list-2',
        });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(google.tasksIn('list-2').map((task) => task.title)).toEqual(['Oat milk']);
      }),
    );
  });
});

const deleted = (mutations: EventMutationsShape, taskId: string) =>
  mutations.deleteTask({ accountId: ACCOUNT_ID, taskId, taskListId: LIST });

describe('a to-do deleted while its own reorder waits', () => {
  it.effect('is not reported when Google turns that reorder down', () => {
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'milk', { previousId: 'pears' });
        yield* deleted(mutations, 'milk');
        // Another device deleted Pears: Google cannot place Milk after it.
        google.deleteTaskServerSide(LIST, 'pears');
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Oats', 'Trip']);
      }),
    );
  });

  it.effect('keeps the parent it was put under in its list until that reorder is settled', () => {
    // Moved meanwhile, the parent took the to-do along on Google alone.
    // Its delete given up, the to-do stayed in this list here, and the
    // next edit of it met a 404 and was gone.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const moveTrip = mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: DUE_DAY, title: 'Trip' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
          taskId: 'trip',
          taskListId: LIST,
        });
        network.down = true;
        yield* place(mutations, 'milk', { parentId: 'trip' });
        yield* deleted(mutations, 'milk');
        expect((yield* Effect.flip(moveTrip))._tag).toBe('TaskCreatePendingError');
        const remove = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'deleteTask',
        );
        yield* mutations.discardPendingOp(remove?.id ?? '');
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Oat milk' },
          taskId: 'milk',
          taskListId: LIST,
        });
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* rejected).toEqual([]);
        expect(held(google, 'trip')).toContain('Oat milk');
        yield* moveTrip;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(google.tasksIn('list-2').map((task) => task.title)).toContain('Oat milk');
      }),
    );
  });

  it.effect('comes back where it was dropped when the delete is given up', () => {
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'milk', {});
        yield* deleted(mutations, 'milk');
        const remove = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'deleteTask',
        );
        yield* mutations.discardPendingOp(remove?.id ?? '');
        expect(yield* shown()).toEqual(['Milk', 'Pears', 'Oats', 'Trip']);
        network.down = false;
        yield* drainAll(mutations);
        expect(held(google)).toEqual(['Milk', 'Pears', 'Oats', 'Trip']);
      }),
    );
  });
});

describe('a to-do put under one that is deleted after it', () => {
  it.effect('takes the parent back with it when its own delete is given up', () => {
    // Its reorder is still queued ahead of the parent's delete: sent, it
    // put Milk under Trip on Google, and Trip's delete took it along.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'milk', { parentId: 'trip' });
        yield* deleted(mutations, 'trip');
        const remove = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'deleteTask' && op.eventId === 'milk',
        );
        yield* mutations.discardPendingOp(remove?.id ?? '');
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(held(google)).toEqual(['Pears', 'Oats', 'Trip']);
        expect(held(google, 'trip')).toEqual(['Milk']);
        expect(yield* shown()).toEqual(['Pears', 'Oats', 'Trip']);
        expect(yield* shown('trip')).toEqual(['Milk']);
      }),
    );
  });
});

describe('a subtask another device took out of its parent', () => {
  it.effect('is a to-do of its own once an edit of it lands here', () => {
    // The edit's answer is what says so first. Kept at the place this
    // device knew, the to-do moved along with its old parent here alone,
    // and the next edit of it met a 404 in a list it never was in.
    const google = newGoogle();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const pack = google.tasksIn(LIST).find((task) => task.id === 'pack')!;
        const { parent: _parent, ...alone } = pack;
        google.putTask(LIST, { ...alone, position: at(9) });
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Pack bags' },
          taskId: 'pack',
          taskListId: LIST,
        });
        yield* mutations.processPendingOps;
        expect(yield* shown('trip')).toEqual(['Book']);
        expect(yield* shown()).toEqual(['Pears', 'Oats', 'Milk', 'Trip', 'Pack bags']);
      }),
    );
  });
});

describe('a to-do ticked after the clock was set back', () => {
  it.effect('keeps the time it was ticked at through a pull', () => {
    // Its tick stands in the queue behind a change stamped a day ahead,
    // and takes that time there. Rebuilt from it, the to-do was done
    // tomorrow.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* TestClock.setTime(START + 24 * HOUR);
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Oats!' },
          taskId: 'oats',
          taskListId: LIST,
        });
        yield* TestClock.setTime(START);
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: 'milk',
          taskListId: LIST,
        });
        yield* (yield* SyncEngine).syncAll;
        const milk = yield* (yield* TaskRepo).get(ACCOUNT_ID, LIST, 'milk');
        expect([milk?.status, milk?.completedAt]).toEqual(['completed', START]);
        // One Google has not got yet: its row is rebuilt when an edit is given up.
        const { id } = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: LIST,
          title: 'Rent',
        });
        const rent = { accountId: ACCOUNT_ID, taskId: id, taskListId: LIST };
        yield* mutations.completeTask({ ...rent, status: 'completed' });
        // Sent once, so an edit is a change of its own.
        yield* mutations.processPendingOps;
        yield* mutations.updateTask({ ...rent, changes: { title: 'Rent!' } });
        const edit = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'updateTask' && op.eventId === id,
        );
        yield* mutations.discardPendingOp(edit?.id ?? '');
        const made = yield* (yield* TaskRepo).get(ACCOUNT_ID, LIST, id);
        expect([made?.title, made?.completedAt]).toEqual(['Rent', START]);
      }),
    );
  });
});

describe('a subtask taken from one deleted parent to another', () => {
  it.effect('takes both parents back when its own delete is given up', () => {
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* place(mutations, 'pack', { parentId: 'oats' });
        yield* deleted(mutations, 'pack');
        yield* deleted(mutations, 'trip');
        yield* deleted(mutations, 'oats');
        const remove = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'deleteTask' && op.eventId === 'pack',
        );
        yield* mutations.discardPendingOp(remove?.id ?? '');
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(held(google, 'oats')).toEqual(['Pack']);
        expect(held(google)).toEqual(['Pears', 'Oats', 'Milk', 'Trip']);
      }),
    );
  });
});

describe('a to-do moved to another list after the clock was set back', () => {
  it.effect('is found there when the answer was lost, and keeps its new name', () => {
    // The move stands behind a change stamped a day ahead, and takes that
    // time. Asked what changed since then, the list named nothing.
    const google = newGoogle();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const rename = (taskId: string, taskListId: string, title: string) =>
          mutations.updateTask({ accountId: ACCOUNT_ID, changes: { title }, taskId, taskListId });
        network.down = true;
        yield* TestClock.setTime(START + 24 * HOUR);
        yield* rename('oats', LIST, 'Oats!');
        // The fake stamps its tasks at this time.
        yield* TestClock.setTime(START);
        yield* mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: DUE_DAY, title: 'Milk' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
          taskId: 'milk',
          taskListId: LIST,
        });
        yield* rename('milk', 'list-2', 'Oat milk');
        let lose = true;
        google.fault = (call) => {
          if (!lose || !call.url.includes('/move')) {
            return undefined;
          }
          lose = false;
          return 'lost';
        };
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(google.tasksIn('list-2').map((task) => task.title)).toEqual(['Milk']);
        yield* drainAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* rejected).toEqual([]);
        expect(google.tasksIn('list-2').map((task) => task.title)).toEqual(['Oat milk']);
      }),
    );
  });
});
