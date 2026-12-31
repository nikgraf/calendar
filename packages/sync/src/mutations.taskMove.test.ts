import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  type MoveTaskParams,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { AccountRepo, PendingOpRepo, reposLayer, runMigrations, TaskRepo } from '@calendar/db';
import {
  TokenManager,
  GoogleCalendarClient,
  type GoogleCalendarClientShape,
  GooglePeopleClient,
  type GooglePeopleClientShape,
  GoogleTasksClient,
  ApiUnavailableError,
  type GcalTask,
  type GoogleTasksClientShape,
  NotFoundError,
} from '@calendar/google';
import {
  makeFakeRemindersClient,
  RemindersClient,
  type RemindersClientShape,
  RemindersRequestError,
} from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer, Result, Scheduler } from 'effect';
import { TestClock } from 'effect/testing';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { commonBackendHandlers } from './backendHandlers.ts';
import { EventMutations } from './mutations.ts';

// Queue assertions run before the drain's worker gets a turn.
const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

const inertCalendarClient: GoogleCalendarClientShape = {
  deleteCalendar: () => Effect.die('not used'),
  deleteEvent: () => Effect.void,
  getColors: () => Effect.succeed({ calendar: {} }),
  getEvent: () => Effect.die('unexpected get'),
  insertCalendar: () => Effect.die('not used'),
  insertEvent: () => Effect.die('not used'),
  listCalendars: () => Effect.succeed({ items: [] }),
  listEvents: () => Effect.succeed({ items: [] }),
  moveEvent: () => Effect.die('unexpected move'),
  patchCalendar: () => Effect.die('not used'),
  patchCalendarListEntry: () => Effect.die('not used'),
  patchEvent: () => Effect.die('not used'),
  replaceEvent: () => Effect.die('not used'),
  unsubscribeCalendar: () => Effect.die('not used'),
};

const inertPeopleClient: GooglePeopleClientShape = {
  listConnections: () => Effect.die('people not used in this test'),
  listOtherContacts: () => Effect.die('people not used in this test'),
};

/** Records what the drain pushes and answers like Google; nothing here is ever pulled. */
const recordingTasks = (calls: Array<string>): GoogleTasksClientShape => {
  const stored = new Map<string, GcalTask>();
  return {
    deleteTask: ({ taskId, taskListId }) =>
      Effect.sync(() => {
        calls.push(`delete ${taskListId}/${taskId}`);
      }),
    insertTask: ({ parent, task, taskListId }) =>
      Effect.sync(() => {
        calls.push(
          `insert ${taskListId}/${task.title}${parent === undefined ? '' : ` under ${parent}`}`,
        );
        const created: GcalTask = {
          id: `srv-${String(calls.length)}`,
          status: 'needsAction' as const,
          title: task.title,
          updated: '2030-01-01T00:00:00.000Z',
          ...(task.due === undefined ? {} : { due: task.due }),
          ...(task.notes === undefined ? {} : { notes: task.notes }),
          ...(parent === undefined ? {} : { parent }),
        };
        stored.set(created.id, created);
        return created;
      }),
    listTaskLists: () => Effect.die('unexpected listTaskLists'),
    listTasks: () => Effect.die('unexpected listTasks'),
    moveTask: ({ destinationTaskListId, taskId, taskListId }) =>
      Effect.sync(() => {
        calls.push(`move ${taskListId}/${taskId} -> ${destinationTaskListId}`);
        return {
          id: taskId,
          status: 'needsAction' as const,
          title: 'moved',
          updated: '2030-01-01T00:00:00.000Z',
        };
      }),
    patchTask: ({ changes, taskId }) =>
      Effect.sync(() => {
        calls.push(`patch ${taskId}/${String(changes.status)}`);
        const base = stored.get(taskId) ?? {
          id: taskId,
          status: 'needsAction' as const,
          title: 'patched',
          updated: '2030-01-01T00:00:00.000Z',
        };
        return { ...base, status: changes.status ?? base.status };
      }),
  };
};

const testLayer = (reminders: RemindersClientShape, tasks: GoogleTasksClientShape) =>
  EventMutations.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(GoogleCalendarClient, inertCalendarClient)),
    Layer.provideMerge(Layer.succeed(GoogleTasksClient, tasks)),
    Layer.provideMerge(Layer.succeed(GooglePeopleClient, inertPeopleClient)),
    Layer.provideMerge(Layer.succeed(RemindersClient, reminders)),
  );

// Date-independent: everything hangs off today.
const today = Temporal.Now.plainDateISO();
const tomorrow = today.add({ days: 1 }).toString();

const account = (id: string, provider: 'apple' | 'google') =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email: provider === 'google' ? `${id}@example.com` : '',
    id,
    provider,
    status: 'ok',
    tasksEnabled: true,
  });

const list = (accountId: string, id: string, provider: 'apple' | 'google') =>
  TaskListInfo.make({ accountId, id, isVisible: true, provider, title: id });

const APPLE = APPLE_REMINDERS_ACCOUNT_ID;
const listA = { allowsModifications: true, colorHex: '#ff0000', id: 'list-a', title: 'list-a' };
const listB = { allowsModifications: true, colorHex: '#00ff00', id: 'list-b', title: 'list-b' };

const fakeWith = () =>
  makeFakeRemindersClient({
    lists: [listA, listB],
    reminders: [
      {
        alarms: [-15],
        completed: false,
        dueDate: tomorrow,
        dueTime: '09:00',
        id: 'rem-timed',
        listId: 'list-a',
        priority: 1,
        title: 'Call mom',
        updatedAt: 10,
        url: 'https://example.com',
      },
      {
        alarms: [],
        completed: true,
        completedAt: 5,
        dueDate: tomorrow,
        id: 'rem-done',
        listId: 'list-a',
        priority: 0,
        title: 'Water plants',
        updatedAt: 10,
      },
    ],
  });

/** Two Google accounts with a list each (plus a second list on the first) and the mirrored reminders. */
const seed = Effect.gen(function* () {
  const accounts = yield* AccountRepo;
  const repo = yield* TaskRepo;
  for (const row of [
    account('acc-1', 'google'),
    account('acc-2', 'google'),
    account(APPLE, 'apple'),
  ]) {
    yield* accounts.upsert(row);
  }
  yield* repo.upsertLists(
    [
      list('acc-1', 'list-1', 'google'),
      list('acc-1', 'list-2', 'google'),
      list('acc-2', 'list-x', 'google'),
      list(APPLE, 'list-a', 'apple'),
      list(APPLE, 'list-b', 'apple'),
    ],
    100,
  );
  yield* repo.upsertTasks(
    [
      TaskRecord.make({
        accountId: 'acc-1',
        dueDate: tomorrow,
        id: 't1',
        listId: 'list-1',
        notes: 'transfer first',
        provider: 'google',
        status: 'needsAction',
        title: 'Pay rent',
        updatedAt: 100,
        webViewLink: 'https://tasks.google.com/t1',
      }),
      TaskRecord.make({
        accountId: APPLE,
        alarms: [-15],
        dueDate: tomorrow,
        dueTime: '09:00',
        id: 'rem-timed',
        listId: 'list-a',
        priority: 'high',
        provider: 'apple',
        status: 'needsAction',
        title: 'Call mom',
        updatedAt: 100,
        url: 'https://example.com',
      }),
      TaskRecord.make({
        accountId: APPLE,
        completedAt: 5,
        dueDate: tomorrow,
        id: 'rem-done',
        listId: 'list-a',
        provider: 'apple',
        status: 'completed',
        title: 'Water plants',
        updatedAt: 100,
      }),
    ],
    100,
  );
});

/** Two subtasks of `t1`, the second done. */
const withSubtasks = Effect.flatMap(TaskRepo, (repo) =>
  repo.upsertTasks(
    [
      TaskRecord.make({
        accountId: 'acc-1',
        id: 's1',
        listId: 'list-1',
        parentId: 't1',
        position: '00000000000000000000',
        provider: 'google',
        status: 'needsAction',
        title: 'First step',
        updatedAt: 100,
      }),
      TaskRecord.make({
        accountId: 'acc-1',
        completedAt: 50,
        id: 's2',
        listId: 'list-1',
        parentId: 't1',
        position: '00000000000000000001',
        provider: 'google',
        status: 'completed',
        title: 'Second step',
        updatedAt: 100,
      }),
    ],
    100,
  ),
);

const rowAt = (accountId: string, listId: string, taskId: string) =>
  Effect.flatMap(TaskRepo, (repo) => repo.get(accountId, listId, taskId));

const queued = Effect.map(
  Effect.flatMap(PendingOpRepo, (ops) => ops.listAll),
  (ops) => ops.map((op) => `${op.kind} ${op.accountId}/${op.calendarId}/${op.eventId}`),
);

const move = (
  [accountId, taskListId, taskId]: [string, string, string],
  [targetAccountId, targetListId]: [string, string],
  draft: MoveTaskParams['draft'],
) =>
  Effect.flatMap(EventMutations, (mutations) =>
    mutations.moveTask({
      accountId,
      draft,
      target: { accountId: targetAccountId, taskListId: targetListId },
      taskId,
      taskListId,
    }),
  );

describe('moveTask across providers', () => {
  it.effect(
    'Apple → Google queues a create with what Google holds and removes the reminder',
    () => {
      const fake = fakeWith();
      const calls: Array<string> = [];
      return Effect.gen(function* () {
        yield* seed;
        const created = yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
          dueDate: tomorrow,
          notes: 'from Reminders',
          title: 'Call mom',
        });
        expect(created).toMatchObject({
          accountId: 'acc-1',
          listId: 'list-1',
          notes: 'from Reminders',
          provider: 'google',
          status: 'needsAction',
          title: 'Call mom',
        });
        expect(created.id.startsWith('local-')).toBe(true);
        expect(created.dueTime).toBeUndefined();
        expect(fake.state.reminders.has('rem-timed')).toBe(false);
        expect(yield* rowAt(APPLE, 'list-a', 'rem-timed')).toBeUndefined();
        expect((yield* rowAt('acc-1', 'list-1', created.id))?.title).toBe('Call mom');
        expect(yield* queued).toEqual([`createTask acc-1/list-1/${created.id}`]);
        // The push swaps the temp id for the server's.
        yield* (yield* EventMutations).processPendingOps;
        expect(calls).toEqual(['insert list-1/Call mom']);
        expect(yield* queued).toEqual([]);
        expect(yield* rowAt('acc-1', 'list-1', created.id)).toBeUndefined();
        expect((yield* rowAt('acc-1', 'list-1', 'srv-1'))?.title).toBe('Call mom');
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
    },
  );

  it.effect('Apple → Google keeps a completed reminder completed', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      const created = yield* move([APPLE, 'list-a', 'rem-done'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Water plants',
      });
      expect(created.status).toBe('completed');
      expect((yield* rowAt('acc-1', 'list-1', created.id))?.status).toBe('completed');
      expect(yield* queued).toEqual([
        `createTask acc-1/list-1/${created.id}`,
        `completeTask acc-1/list-1/${created.id}`,
      ]);
      yield* (yield* EventMutations).processPendingOps;
      expect(calls).toEqual(['insert list-1/Water plants', 'patch srv-1/completed']);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('Apple → Google refuses Reminders-only draft fields and changes nothing', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const error = yield* Effect.flip(
        move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
          dueDate: tomorrow,
          dueTime: '09:00',
          title: 'Call mom',
        }),
      );
      expect(error._tag).toBe('UnsupportedForProviderError');
      expect(fake.state.reminders.has('rem-timed')).toBe(true);
      expect(yield* rowAt(APPLE, 'list-a', 'rem-timed')).toBeDefined();
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect(
    'Google → Apple writes the draft to EventKit (time and priority included) and queues the delete',
    () => {
      const fake = fakeWith();
      return Effect.gen(function* () {
        yield* seed;
        const created = yield* move(['acc-1', 'list-1', 't1'], [APPLE, 'list-b'], {
          alarms: [-30],
          dueDate: tomorrow,
          dueTime: '18:00',
          notes: 'transfer first',
          priority: 'high',
          title: 'Pay rent',
        });
        expect(created).toMatchObject({
          accountId: APPLE,
          alarms: [-30],
          dueTime: '18:00',
          listId: 'list-b',
          priority: 'high',
          provider: 'apple',
          title: 'Pay rent',
        });
        expect(created.webViewLink).toBeUndefined();
        expect(fake.state.reminders.get(created.id)).toMatchObject({
          dueTime: '18:00',
          listId: 'list-b',
          priority: 1,
        });
        expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeUndefined();
        expect((yield* rowAt(APPLE, 'list-b', created.id))?.title).toBe('Pay rent');
        expect(yield* queued).toEqual(['deleteTask acc-1/list-1/t1']);
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
    },
  );

  it.effect('Google → Apple of an unpushed create sends nothing to Google', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const local = yield* mutations.createTask({
        accountId: 'acc-1',
        dueDate: tomorrow,
        taskListId: 'list-1',
        title: 'Not yet pushed',
      });
      expect(yield* queued).toEqual([`createTask acc-1/list-1/${local.id}`]);
      const created = yield* move(['acc-1', 'list-1', local.id], [APPLE, 'list-a'], {
        dueDate: tomorrow,
        title: 'Not yet pushed',
      });
      expect(fake.state.reminders.get(created.id)?.title).toBe('Not yet pushed');
      expect(yield* rowAt('acc-1', 'list-1', local.id)).toBeUndefined();
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect(
    'Google → Google inside one account moves on Google: the id stays, the edits go first, the subtasks come along',
    () => {
      const fake = fakeWith();
      const calls: Array<string> = [];
      return Effect.gen(function* () {
        yield* seed;
        yield* withSubtasks;
        const moved = yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
          dueDate: tomorrow,
          notes: 'transfer first',
          title: 'Pay the rent',
        });
        expect(moved).toMatchObject({ id: 't1', listId: 'list-2', title: 'Pay the rent' });
        for (const id of ['t1', 's1', 's2']) {
          expect(yield* rowAt('acc-1', 'list-1', id)).toBeUndefined();
        }
        // The task left no parent behind; its subtasks keep theirs.
        expect((yield* rowAt('acc-1', 'list-2', 't1'))?.parentId).toBeUndefined();
        expect((yield* rowAt('acc-1', 'list-2', 's1'))?.parentId).toBe('t1');
        expect((yield* rowAt('acc-1', 'list-2', 's2'))?.parentId).toBe('t1');
        // The rename was queued first, in the source list; it follows the move.
        expect(yield* queued).toEqual(['moveTask acc-1/list-1/t1', 'updateTask acc-1/list-2/t1']);
        yield* (yield* EventMutations).processPendingOps;
        expect(calls).toEqual(['move list-1/t1 -> list-2', 'patch t1/undefined']);
        expect(yield* queued).toEqual([]);
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
    },
  );

  it.effect(
    'Google → Google across accounts copies the task and its subtasks, nested and in order, then deletes them',
    () => {
      const fake = fakeWith();
      const calls: Array<string> = [];
      return Effect.gen(function* () {
        yield* seed;
        yield* withSubtasks;
        const copied = yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
          dueDate: tomorrow,
          title: 'Pay rent',
        });
        expect(copied).toMatchObject({ accountId: 'acc-2', listId: 'list-x' });
        expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeUndefined();
        expect(yield* rowAt('acc-1', 'list-1', 's1')).toBeUndefined();
        yield* (yield* EventMutations).processPendingOps;
        // Google puts a new subtask first among its siblings: last one in first.
        expect(calls).toEqual([
          'insert list-x/Pay rent',
          'insert list-x/Second step under srv-1',
          'patch srv-2/completed',
          'insert list-x/First step under srv-1',
          'delete list-1/s1',
          'delete list-1/s2',
          'delete list-1/t1',
        ]);
        const copies = (yield* (yield* TaskRepo).getMirrorSource('acc-2', ['list-x'])).map(
          (task) => [task.title, task.parentId ?? null, task.status],
        );
        expect(copies).toEqual(
          expect.arrayContaining([
            ['Pay rent', null, 'needsAction'],
            ['First step', 'srv-1', 'needsAction'],
            ['Second step', 'srv-1', 'completed'],
          ]),
        );
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
    },
  );

  it.effect('Google → Apple brings the subtasks along as reminders of their own', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], [APPLE, 'list-b'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      const inB = [...fake.state.reminders.values()].filter((entry) => entry.listId === 'list-b');
      expect(inB.map((entry) => [entry.title, entry.completed]).sort()).toEqual([
        ['First step', false],
        ['Pay rent', false],
        ['Second step', true],
      ]);
      // Subtasks first: Google would otherwise delete them with their parent.
      expect(yield* queued).toEqual([
        'deleteTask acc-1/list-1/s1',
        'deleteTask acc-1/list-1/s2',
        'deleteTask acc-1/list-1/t1',
      ]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('Google → Apple leaves no reminder behind when Reminders refuses a subtask', () => {
    // Audit: EventKit commits each reminder as it is written. The second
    // subtask was refused, the move failed with the to-do and its first
    // subtask already in Reminders, and making the move again put a second
    // "Pay rent" and a second "First step" beside them.
    const fake = fakeWith();
    const refusal = { at: 3, creates: 0 };
    const flaky: RemindersClientShape = {
      ...fake.client,
      create: (args) => {
        refusal.creates += 1;
        return refusal.creates === refusal.at
          ? Effect.fail(
              RemindersRequestError.make({ answer: 'EventKit refused', method: 'create' }),
            )
          : fake.client.create(args);
      },
    };
    const inB = () =>
      [...fake.state.reminders.values()]
        .filter((entry) => entry.listId === 'list-b')
        .map((entry) => entry.title)
        .sort();
    const moved = move(['acc-1', 'list-1', 't1'], [APPLE, 'list-b'], {
      dueDate: tomorrow,
      title: 'Pay rent',
    });
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      const error = yield* Effect.flip(moved);
      expect(error._tag).toBe('RemindersRequestError');
      expect(inB()).toEqual([]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeDefined();
      yield* moved;
      expect(inB()).toEqual(['First step', 'Pay rent', 'Second step']);
    }).pipe(noYield, Effect.provide(testLayer(flaky, recordingTasks([]))));
  });

  it.effect(
    'the preview names a subtask leaving its parent and subtasks Reminders flattens',
    () => {
      const fake = fakeWith();
      return Effect.gen(function* () {
        yield* seed;
        yield* withSubtasks;
        const mutations = yield* EventMutations;
        const preview = (taskId: string, target: [string, string]) =>
          mutations.previewMoveTask({
            accountId: 'acc-1',
            target: { accountId: target[0], taskListId: target[1] },
            taskId,
            taskListId: 'list-1',
          });
        expect(yield* preview('t1', [APPLE, 'list-b'])).toMatchObject({
          leavesParent: false,
          subtasksUnnested: 2,
        });
        expect(yield* preview('t1', ['acc-1', 'list-2'])).toMatchObject({
          leavesParent: false,
          subtasksUnnested: 0,
        });
        expect(yield* preview('s1', ['acc-1', 'list-2'])).toMatchObject({
          leavesParent: true,
          subtasksUnnested: 0,
        });
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
    },
  );

  it.effect('a subtask moved inside one account becomes a task of its own there', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 's1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        title: 'First step',
      });
      expect((yield* rowAt('acc-1', 'list-2', 's1'))?.parentId).toBeUndefined();
      // Its parent and sibling stay.
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeDefined();
      expect(yield* rowAt('acc-1', 'list-1', 's2')).toBeDefined();
      // The form gave it a due day: that edit follows the move.
      expect(yield* queued).toEqual(['moveTask acc-1/list-1/s1', 'updateTask acc-1/list-2/s1']);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('a task whose create never went out moves without a server move', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const local = yield* mutations.createTask({
        accountId: 'acc-1',
        dueDate: tomorrow,
        taskListId: 'list-1',
        title: 'Fresh',
      });
      yield* move(['acc-1', 'list-1', local.id], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        title: 'Fresh',
      });
      expect(yield* rowAt('acc-1', 'list-2', local.id)).toBeDefined();
      expect(yield* queued).toEqual([`createTask acc-1/list-2/${local.id}`]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('refuses to move a task whose create went out and has not been answered', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const local = yield* mutations.createTask({
        accountId: 'acc-1',
        dueDate: tomorrow,
        taskListId: 'list-1',
        title: 'In flight',
      });
      const ops = yield* PendingOpRepo;
      const [create] = yield* ops.listAll;
      yield* ops.markDispatched(create!.id, 1);
      const error = yield* Effect.flip(
        move(['acc-1', 'list-1', local.id], ['acc-1', 'list-2'], {
          dueDate: tomorrow,
          title: 'In flight',
        }),
      );
      expect(error._tag).toBe('TaskCreatePendingError');
      expect(yield* rowAt('acc-1', 'list-1', local.id)).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a move Google answers 404 puts the task and its subtasks back in the source', () => {
    const fake = fakeWith();
    const gone: GoogleTasksClientShape = {
      ...recordingTasks([]),
      // Nor is it in the destination: the move never happened.
      listTasks: () => Effect.succeed({ items: [] }),
      moveTask: () => Effect.fail(NotFoundError.make({ resource: 'task t1' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'list-1', 't1'))?.parentId).toBeUndefined();
      expect((yield* rowAt('acc-1', 'list-1', 's1'))?.parentId).toBe('t1');
      expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeUndefined();
      expect(yield* rowAt('acc-1', 'list-2', 's2')).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, gone)));
  });

  it.effect(
    'an edit queued into the destination waits for the move, even after a failed attempt',
    () => {
      const fake = fakeWith();
      const calls: Array<string> = [];
      const flaky: GoogleTasksClientShape = {
        ...recordingTasks(calls),
        moveTask: () => Effect.fail(ApiUnavailableError.make({ cause: 'try later' })),
      };
      return Effect.gen(function* () {
        yield* seed;
        yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
          dueDate: tomorrow,
          notes: 'transfer first',
          title: 'Pay the rent',
        });
        const mutations = yield* EventMutations;
        yield* mutations.processPendingOps;
        // The move backs off; the rename behind it must not patch a list
        // Google has no such task in yet.
        yield* TestClock.adjust('1 hour');
        yield* mutations.processPendingOps;
        expect(calls).toEqual([]);
        expect(yield* queued).toEqual(['moveTask acc-1/list-1/t1', 'updateTask acc-1/list-2/t1']);
        expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeDefined();
      }).pipe(noYield, Effect.provide(testLayer(fake.client, flaky)));
    },
  );

  it.effect('discarding a queued move puts the task and its subtasks back', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      const [moveOp] = yield* (yield* PendingOpRepo).listAll;
      expect(moveOp?.kind).toBe('moveTask');
      yield* (yield* EventMutations).discardPendingOp(moveOp!.id);
      expect(yield* queued).toEqual([]);
      for (const id of ['t1', 's1', 's2']) {
        expect(yield* rowAt('acc-1', 'list-1', id)).toBeDefined();
        expect(yield* rowAt('acc-1', 'list-2', id)).toBeUndefined();
      }
      expect((yield* rowAt('acc-1', 'list-1', 's2'))?.parentId).toBe('t1');
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a move put back leaves the row in the list another device moved the task to', () => {
    // Review (Opus, round 11): moved to list-2 here, to a third list on
    // another device, whose row a pull wrote. Put back, the move deleted
    // that row and showed the task in list-1, where Google no longer has
    // it: an edit there met a 404 and the task showed nowhere.
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const tasks = yield* TaskRepo;
      yield* tasks.upsertLists([list('acc-1', 'list-3', 'google')], 100);
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      const elsewhere = (yield* rowAt('acc-1', 'list-2', 't1'))!;
      yield* tasks.upsertTasks(
        [TaskRecord.make({ ...elsewhere, listId: 'list-3', updatedAt: 200 })],
        200,
        { mode: 'pull' },
      );
      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops.map((op) => op.kind)).toEqual(['moveTask']);
      yield* (yield* EventMutations).discardPendingOp(ops[0]!.id);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-3', 't1')).toBeDefined();
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeUndefined();
      expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a 404 after a move that landed unanswered settles it in the destination', () => {
    const fake = fakeWith();
    const landed: GoogleTasksClientShape = {
      ...recordingTasks([]),
      listTasks: ({ taskListId }) =>
        Effect.succeed({
          items:
            taskListId === 'list-2'
              ? [
                  {
                    id: 't1',
                    status: 'needsAction',
                    title: 'Pay rent',
                    updated: '2030-01-01T00:00:00.000Z',
                  },
                ]
              : [],
        }),
      moveTask: () => Effect.fail(NotFoundError.make({ resource: 'task t1' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual([]);
      for (const id of ['t1', 's1', 's2']) {
        expect(yield* rowAt('acc-1', 'list-2', id)).toBeDefined();
        expect(yield* rowAt('acc-1', 'list-1', id)).toBeUndefined();
      }
    }).pipe(noYield, Effect.provide(testLayer(fake.client, landed)));
  });

  it.effect('a second move waits behind the first, and a discard sends what followed back', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    const flaky: GoogleTasksClientShape = {
      ...recordingTasks(calls),
      // A sent move's discard asks where the task is: not in the destination.
      listTasks: () => Effect.succeed({ items: [] }),
      moveTask: () => Effect.fail(ApiUnavailableError.make({ cause: 'try later' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* (yield* TaskRepo).upsertLists([list('acc-1', 'list-3', 'google')], 100);
      const draft = { dueDate: tomorrow, notes: 'transfer first', title: 'Pay the rent' };
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], draft);
      // Onwards before the first move landed.
      yield* move(['acc-1', 'list-2', 't1'], ['acc-1', 'list-3'], draft);
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      // Only the first move was tried; the second and the rename wait.
      expect(calls).toEqual([]);
      expect(yield* queued).toEqual([
        'moveTask acc-1/list-1/t1',
        'moveTask acc-1/list-2/t1',
        'updateTask acc-1/list-3/t1',
      ]);
      // Discarding the first sends the second back to the source: 1 → 3.
      const [first] = yield* (yield* PendingOpRepo).listAll;
      yield* mutations.discardPendingOp(first!.id);
      expect(yield* queued).toEqual(['moveTask acc-1/list-1/t1', 'updateTask acc-1/list-3/t1']);
      const [onwards] = yield* (yield* PendingOpRepo).listAll;
      expect(onwards?.targetTaskListId).toBe('list-3');
      expect(yield* rowAt('acc-1', 'list-3', 't1')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, flaky)));
  });

  it.effect('a pulled copy left in the source while the move waited goes when it lands', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* TaskRepo).upsertTasks(
        [
          TaskRecord.make({
            accountId: 'acc-1',
            id: 's1',
            listId: 'list-1',
            parentId: 't1',
            provider: 'google',
            status: 'needsAction',
            title: 'First step',
            updatedAt: 200,
          }),
        ],
        200,
        { mode: 'pull' },
      );
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* rowAt('acc-1', 'list-1', 's1')).toBeUndefined();
      expect(yield* rowAt('acc-1', 'list-2', 's1')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('an unsent subtask copy moved on its own nests under nothing there', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* (yield* TaskRepo).upsertLists([list('acc-2', 'list-y', 'google')], 100);
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      const [copy] = (yield* (yield* TaskRepo).getMirrorSource('acc-2', ['list-x'])).filter(
        (task) => task.title === 'First step',
      );
      yield* move(['acc-2', 'list-x', copy!.id], ['acc-2', 'list-y'], {
        dueDate: tomorrow,
        title: 'First step',
      });
      const create = (yield* (yield* PendingOpRepo).listAll).find(
        (op) => op.kind === 'createTask' && op.eventId === copy!.id,
      );
      expect(create).toMatchObject({ calendarId: 'list-y' });
      expect(create?.taskParent).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a parent create that is discarded takes the subtask creates waiting on it', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      const copied = yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      const parentCreate = (yield* (yield* PendingOpRepo).listAll).find(
        (op) => op.kind === 'createTask' && op.eventId === copied.id,
      );
      yield* (yield* EventMutations).discardPendingOp(parentCreate!.id);
      expect(yield* (yield* TaskRepo).getMirrorSource('acc-2', ['list-x'])).toEqual([]);
      expect((yield* queued).filter((entry) => entry.includes('acc-2/'))).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a task that comes back to a list and moves on keeps every move in order', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* (yield* TaskRepo).upsertLists([list('acc-1', 'list-3', 'google')], 100);
      const draft = { dueDate: tomorrow, notes: 'transfer first', title: 'Pay rent' };
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], draft);
      yield* move(['acc-1', 'list-2', 't1'], ['acc-1', 'list-1'], draft);
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-3'], draft);
      yield* (yield* EventMutations).processPendingOps;
      expect(calls).toEqual([
        'move list-1/t1 -> list-2',
        'move list-2/t1 -> list-1',
        'move list-1/t1 -> list-3',
      ]);
      expect(yield* rowAt('acc-1', 'list-3', 't1')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('a discarded move takes back the delete of a subtask removed after it', () => {
    const fake = fakeWith();
    const flaky: GoogleTasksClientShape = {
      ...recordingTasks([]),
      moveTask: () => Effect.fail(ApiUnavailableError.make({ cause: 'try later' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      const mutations = yield* EventMutations;
      yield* mutations.deleteTask({ accountId: 'acc-1', taskId: 's1', taskListId: 'list-2' });
      const [moveOp] = yield* (yield* PendingOpRepo).listAll;
      yield* mutations.discardPendingOp(moveOp!.id);
      expect(yield* queued).toEqual(['deleteTask acc-1/list-1/s1']);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, flaky)));
  });

  it.effect('a 404 whose destination cannot be checked keeps the move queued', () => {
    const fake = fakeWith();
    const unsure: GoogleTasksClientShape = {
      ...recordingTasks([]),
      listTasks: () => Effect.fail(ApiUnavailableError.make({ cause: 'try later' })),
      moveTask: () => Effect.fail(NotFoundError.make({ resource: 'task t1' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual(['moveTask acc-1/list-1/t1']);
      expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, unsure)));
  });

  it.effect('a landed move is found on a later page of the destination', () => {
    const fake = fakeWith();
    const paged: GoogleTasksClientShape = {
      ...recordingTasks([]),
      listTasks: ({ params }) =>
        Effect.succeed(
          params.pageToken === undefined
            ? { items: [{ id: 'other', title: 'Other' }], nextPageToken: 'p2' }
            : { items: [{ id: 't1', status: 'needsAction', title: 'Pay rent' }] },
        ),
      moveTask: () => Effect.fail(NotFoundError.make({ resource: 'task t1' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeDefined();
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, paged)));
  });

  it.effect('subtask copies go in one after another, so a retry cannot swap them', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    let refused = 0;
    const base = recordingTasks(calls);
    const flakyInsert: GoogleTasksClientShape = {
      ...base,
      // The retry first checks whether the refused insert landed after all.
      insertTask: (params) =>
        params.task.title === 'Second step' && refused++ === 0
          ? Effect.fail(ApiUnavailableError.make({ cause: 'try later' }))
          : base.insertTask(params),
      listTasks: () => Effect.succeed({ items: [] }),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      // The second step backs off; the first waits behind it.
      expect(calls.filter((call) => call.startsWith('insert'))).toEqual(['insert list-x/Pay rent']);
      yield* TestClock.adjust('1 hour');
      yield* mutations.processPendingOps;
      expect(calls.filter((call) => call.startsWith('insert'))).toEqual([
        'insert list-x/Pay rent',
        'insert list-x/Second step under srv-1',
        'insert list-x/First step under srv-1',
      ]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, flakyInsert)));
  });

  it.effect('a move into a list that is gone is put back, not retried forever', () => {
    const fake = fakeWith();
    const goneList: GoogleTasksClientShape = {
      ...recordingTasks([]),
      listTasks: () => Effect.fail(NotFoundError.make({ resource: 'task list list-2' })),
      moveTask: () => Effect.fail(NotFoundError.make({ resource: 'task list list-2' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeDefined();
      expect(yield* rowAt('acc-1', 'list-2', 't1')).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, goneList)));
  });

  it.effect('a discarded move sends the deletes of a parent and its subtasks to the source', () => {
    const fake = fakeWith();
    const flaky: GoogleTasksClientShape = {
      ...recordingTasks([]),
      moveTask: () => Effect.fail(ApiUnavailableError.make({ cause: 'try later' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      const mutations = yield* EventMutations;
      yield* mutations.deleteTask({ accountId: 'acc-1', taskId: 't1', taskListId: 'list-2' });
      const moveOp = (yield* (yield* PendingOpRepo).listAll).find((op) => op.kind === 'moveTask');
      yield* mutations.discardPendingOp(moveOp!.id);
      // The deletes go to the source, the subtasks' (which name their
      // parent) included; nothing comes back in either list.
      expect(yield* queued).toEqual([
        'deleteTask acc-1/list-1/s1',
        'deleteTask acc-1/list-1/s2',
        'deleteTask acc-1/list-1/t1',
      ]);
      for (const listId of ['list-1', 'list-2']) {
        expect(yield* rowAt('acc-1', listId, 's1')).toBeUndefined();
        expect(yield* rowAt('acc-1', listId, 't1')).toBeUndefined();
      }
    }).pipe(noYield, Effect.provide(testLayer(fake.client, flaky)));
  });

  it.effect('a pull holding the queue keeps a move from landing mid-request', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      const mutations = yield* EventMutations;
      const release = yield* Deferred.make<void>();
      const pull = yield* Effect.forkChild(mutations.whileQueueHeld(Deferred.await(release)));
      yield* Effect.yieldNow;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-2'], {
        dueDate: tomorrow,
        notes: 'transfer first',
        title: 'Pay rent',
      });
      const drain = yield* Effect.forkChild(mutations.processPendingOps);
      yield* Effect.yieldNow;
      expect(calls).toEqual([]);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(pull);
      yield* Fiber.join(drain);
      expect(calls).toEqual(['move list-1/t1 -> list-2']);
    }).pipe(Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect(
    'deleting a parent whose create never went out drops the subtasks waiting on it',
    () => {
      const fake = fakeWith();
      return Effect.gen(function* () {
        yield* seed;
        yield* withSubtasks;
        const copied = yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
          dueDate: tomorrow,
          title: 'Pay rent',
        });
        yield* (yield* EventMutations).deleteTask({
          accountId: 'acc-2',
          taskId: copied.id,
          taskListId: 'list-x',
        });
        expect(yield* (yield* TaskRepo).getMirrorSource('acc-2', ['list-x'])).toEqual([]);
        expect((yield* queued).filter((entry) => entry.includes('acc-2/'))).toEqual([]);
      }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
    },
  );

  it.effect('Apple → Apple re-homes the reminder in place and keeps its identifier', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const moved = yield* move([APPLE, 'list-a', 'rem-timed'], [APPLE, 'list-b'], {
        alarms: [-15],
        dueDate: tomorrow,
        dueTime: '10:30',
        priority: 'high',
        title: 'Call mum',
        url: 'https://example.com',
      });
      expect(moved).toMatchObject({ dueTime: '10:30', id: 'rem-timed', listId: 'list-b' });
      expect(fake.state.reminders.get('rem-timed')).toMatchObject({
        dueTime: '10:30',
        listId: 'list-b',
        title: 'Call mum',
      });
      expect(yield* rowAt(APPLE, 'list-a', 'rem-timed')).toBeUndefined();
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a move to the same list is a no-op', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const same = yield* move(['acc-1', 'list-1', 't1'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Renamed in the draft',
      });
      expect(same.title).toBe('Pay rent');
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('refuses an unknown target list and a missing source', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const noList = yield* Effect.flip(
        move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'nope'], { dueDate: tomorrow, title: 'x' }),
      );
      expect(noList._tag).toBe('TaskListNotFoundError');
      expect(fake.state.reminders.has('rem-timed')).toBe(true);
      const noTask = yield* Effect.flip(
        move(['acc-1', 'list-1', 'ghost'], [APPLE, 'list-a'], { dueDate: tomorrow, title: 'x' }),
      );
      expect(noTask._tag).toBe('TaskNotFoundError');
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a delete that fails after the copy leaves a duplicate, never a lost task', () => {
    const fake = fakeWith();
    const failingDelete: RemindersClientShape = {
      ...fake.client,
      delete: () =>
        Effect.fail(RemindersRequestError.make({ answer: 'EventKit refused', method: 'delete' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      const error = yield* Effect.flip(
        move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
          dueDate: tomorrow,
          title: 'Call mom',
        }),
      );
      expect(error._tag).toBe('RemindersRequestError');
      // The Google copy is queued and the reminder is still there.
      expect(yield* queued).toHaveLength(1);
      expect(fake.state.reminders.has('rem-timed')).toBe(true);
      expect(yield* rowAt(APPLE, 'list-a', 'rem-timed')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(failingDelete, recordingTasks([]))));
  });
});

/** Google answers every new task with a 404: the list is gone there. */
/** list-1 loses the first insert's answer, then is gone; everything else answers. */
const lostThenGone = (calls: Array<string>): GoogleTasksClientShape => ({
  ...recordingTasks(calls),
  insertTask: (params) => {
    if (params.taskListId !== 'list-1') {
      return recordingTasks(calls).insertTask(params);
    }
    calls.push(`insert ${params.taskListId}/${params.task.title}`);
    return Effect.fail(ApiUnavailableError.make({ cause: 'connection dropped' }));
  },
  listTasks: () => Effect.fail(NotFoundError.make({ resource: 'task list' })),
});

/** Makes every queued op due and drains. */
const drainNow = Effect.gen(function* () {
  const ops = yield* PendingOpRepo;
  for (const op of yield* ops.listAll) {
    yield* ops.markFailed(op.id, op.attempts, 0, 'test');
  }
  yield* (yield* EventMutations).processPendingOps;
});

const listGone = (calls: Array<string>): GoogleTasksClientShape => ({
  ...recordingTasks(calls),
  insertTask: ({ task, taskListId }) => {
    calls.push(`insert ${taskListId}/${task.title}`);
    return Effect.fail(NotFoundError.make({ resource: 'task list' }));
  },
});

/** A reminder moved to Google whose delete got no answer, and whose copy Google turns down: what Reminders has. */
const givenUpAfterFailedDelete = (landed: boolean) => {
  const fake = fakeWith();
  const unanswered: RemindersClientShape = {
    ...fake.client,
    delete: (params) =>
      (landed ? fake.client.delete(params) : Effect.void).pipe(
        Effect.andThen(
          Effect.fail(RemindersRequestError.make({ answer: 'helper timed out', method: 'delete' })),
        ),
      ),
  };
  return Effect.gen(function* () {
    yield* seed;
    yield* Effect.flip(
      move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      }),
    );
    expect(fake.state.reminders.has('rem-timed')).toBe(!landed);
    yield* (yield* EventMutations).processPendingOps;
    expect(yield* queued).toEqual([]);
    return [...fake.state.reminders.values()].filter((entry) => entry.title === 'Call mom');
  }).pipe(noYield, Effect.provide(testLayer(unanswered, listGone([]))));
};

describe('a task copy toward Google that does not land', () => {
  it.effect('makes the reminder again, with what Reminders held', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      expect(fake.state.reminders.has('rem-timed')).toBe(false);
      yield* (yield* EventMutations).processPendingOps;
      expect(calls).toEqual(['insert list-1/Call mom']);
      expect(yield* queued).toEqual([]);
      const remade = [...fake.state.reminders.values()].filter(
        (reminder) => reminder.title === 'Call mom',
      );
      expect(remade).toHaveLength(1);
      expect(remade[0]).toMatchObject({
        alarms: [-15],
        dueDate: tomorrow,
        dueTime: '09:00',
        listId: 'list-a',
        url: 'https://example.com',
      });
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('makes the reminder again when its delete landed unanswered', () =>
    Effect.map(givenUpAfterFailedDelete(true), (found) => {
      expect(found).toHaveLength(1);
    }),
  );

  it.effect('does not make a reminder twice when its delete never ran', () =>
    Effect.map(givenUpAfterFailedDelete(false), (found) => {
      expect(found.map((entry) => entry.id)).toEqual(['rem-timed']);
    }),
  );

  it.effect('makes the reminder again with its alert at a place', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    const place = {
      lat: 48.2,
      lng: 16.37,
      proximity: 'enter',
      radius: 150,
      title: 'Home',
    } as const;
    return Effect.gen(function* () {
      yield* seed;
      // As the bridge reads it: the place is not an offset.
      const stored = fake.state.reminders.get('rem-timed')!;
      fake.state.reminders.set('rem-timed', { ...stored, locationAlarms: [place] });
      const repo = yield* TaskRepo;
      const row = yield* rowAt(APPLE, 'list-a', 'rem-timed');
      yield* repo.upsertTasks([TaskRecord.make({ ...row!, locationAlarms: [place] })], 100);
      yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(calls).toEqual(['insert list-1/Call mom']);
      const remade = [...fake.state.reminders.values()].filter(
        (reminder) => reminder.title === 'Call mom',
      );
      expect(remade).toHaveLength(1);
      expect(remade[0]).toMatchObject({ alarms: [-15], locationAlarms: [place] });
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('a Google list refuses an alert at a place', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      const refused = yield* Effect.flip(
        (yield* EventMutations).createTask({
          accountId: 'acc-1',
          locationAlarms: [{ proximity: 'leave', title: 'Office' }],
          taskListId: 'list-1',
          title: 'Post the letter',
        }),
      );
      expect(refused).toMatchObject({
        _tag: 'UnsupportedForProviderError',
        field: 'locationAlarms',
        provider: 'google',
      });
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('keeps the copy queued while Reminders will not take the reminder back', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      fake.state.authorization = 'denied';
      yield* (yield* EventMutations).processPendingOps;
      const [copy] = yield* (yield* PendingOpRepo).listAll;
      expect(copy?.copySource?.kind).toBe('reminder');
      expect(copy?.lastError).toContain(
        'Reminders did not take “Call mom” back, so its copy stays queued. Maytide has no access to Reminders.',
      );
      expect((yield* rowAt('acc-1', 'list-1', copy!.eventId))?.title).toBe('Call mom');
      fake.state.authorization = 'fullAccess';
      yield* drainNow;
      expect(yield* queued).toEqual([]);
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(1);
    }).pipe(
      noYield,
      Effect.provide(
        testLayer(fake.client, {
          ...listGone(calls),
          // Tried before: the retry first asks whether it landed after all.
          listTasks: () => Effect.succeed({ items: [] }),
        }),
      ),
    );
  });

  it.effect('says a copy’s Reminders list was deleted, and discards it once agreed', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      fake.state.lists.delete('list-a');
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      const [copy] = yield* (yield* PendingOpRepo).listAll;
      expect(copy?.lastError).toContain(
        'Its Reminders list can no longer be found. Delete this to-do to finish.',
      );
      const error = yield* Effect.flip(mutations.discardPendingOp(copy!.id));
      expect(error.message).toBe(
        'The original list can no longer be found, so this to-do will be deleted for good.',
      );
      expect(yield* queued).toHaveLength(1);
      yield* mutations.discardPendingOp(copy!.id, { confirmSourceLoss: true });
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-1', copy!.eventId)).toBeUndefined();
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('a completed reminder comes back completed', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move([APPLE, 'list-a', 'rem-done'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Water plants',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(yield* queued).toEqual([]);
      const remade = [...fake.state.reminders.values()].filter(
        (reminder) => reminder.title === 'Water plants',
      );
      expect(remade.map((reminder) => reminder.completed)).toEqual([true]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('a Google task moved to another account stays until its copy lands', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeUndefined();
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      const ops = yield* PendingOpRepo;
      for (const op of yield* ops.listAll) {
        yield* ops.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      // The copy's list is gone: the source was never deleted, and is back.
      expect(calls).toEqual(['insert list-x/Pay rent']);
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'list-1', 't1'))?.title).toBe('Pay rent');
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('a Google task moved to another account goes once its copy lands', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      yield* (yield* EventMutations).processPendingOps;
      expect(calls).toEqual(['insert list-x/Pay rent', 'delete list-1/t1']);
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });
});

describe('what a task copy came from, past the paths that end it', () => {
  it.effect('removing the account a copy waits in keeps its Google source', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    const offline: GoogleTasksClientShape = {
      ...recordingTasks(calls),
      insertTask: ({ task, taskListId }) => {
        calls.push(`insert ${taskListId}/${task.title}`);
        return Effect.fail(ApiUnavailableError.make({ cause: 'offline' }));
      },
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      // As the backend removes an account: its copies first, then the cascade.
      yield* mutations.releaseAccountCopies('acc-2');
      yield* (yield* AccountRepo).remove('acc-2');
      yield* drainNow;
      expect(calls).toEqual(['insert list-x/Pay rent']);
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'list-1', 't1'))?.title).toBe('Pay rent');
    }).pipe(noYield, Effect.provide(testLayer(fake.client, offline)));
  });

  it.effect('removing the account a copy waits in makes its reminder again', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      expect(fake.state.reminders.has('rem-timed')).toBe(false);
      yield* (yield* EventMutations).releaseAccountCopies('acc-2');
      yield* (yield* AccountRepo).remove('acc-2');
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('a sent copy moved on hands its source to the next copy', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    let firstInserts = 0;
    const tasks: GoogleTasksClientShape = {
      ...recordingTasks(calls),
      insertTask: ({ task, taskListId }) => {
        calls.push(`insert ${taskListId}/${task.title}`);
        // list-1: the answer is lost and nothing landed; list-x is gone.
        if (taskListId === 'list-1') {
          firstInserts += 1;
          return Effect.fail(ApiUnavailableError.make({ cause: 'connection dropped' }));
        }
        return Effect.fail(NotFoundError.make({ resource: 'task list' }));
      },
      listTasks: () => Effect.succeed({ items: [] }),
    };
    return Effect.gen(function* () {
      yield* seed;
      const first = yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      expect(firstInserts).toBe(1);
      // Moved on while its create's answer is out: that create stays.
      yield* move(['acc-1', 'list-1', first.id], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      yield* drainNow;
      yield* drainNow;
      expect(firstInserts).toBe(1);
      expect(yield* queued).toEqual([]);
      // Neither copy landed: the reminder is made again.
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, tasks)));
  });

  it.effect('a later copy that lands settles the move before the first one fails', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    const tasks: GoogleTasksClientShape = {
      ...recordingTasks(calls),
      insertTask: (params) =>
        params.taskListId === 'list-1'
          ? Effect.fail(ApiUnavailableError.make({ cause: 'connection dropped' }))
          : recordingTasks(calls).insertTask(params),
      // By the first copy's retry its list is gone.
      listTasks: () => Effect.fail(NotFoundError.make({ resource: 'task list' })),
    };
    return Effect.gen(function* () {
      yield* seed;
      const first = yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      yield* move(['acc-1', 'list-1', first.id], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      // The first copy is in backoff: only the second goes, and lands.
      yield* mutations.processPendingOps;
      expect(calls).toEqual(['insert list-x/Call mom']);
      yield* drainNow;
      expect(yield* queued).toEqual([]);
      // Moved, not doubled: the reminder is not made again.
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, tasks)));
  });

  it.effect('a copy discarded while its insert is out is released once', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      const sent = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const tasks: GoogleTasksClientShape = {
        ...recordingTasks(calls),
        insertTask: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(sent, undefined);
            yield* Deferred.await(answer);
            return yield* NotFoundError.make({ resource: 'task list' });
          }),
      };
      yield* Effect.gen(function* () {
        yield* seed;
        yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
          dueDate: tomorrow,
          title: 'Call mom',
        });
        const mutations = yield* EventMutations;
        const [copy] = yield* (yield* PendingOpRepo).listAll;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(sent);
        // The discard waits for the drain: the 404 puts the reminder back
        // once, and the discard then finds nothing left to put back.
        const discard = yield* Effect.forkChild(mutations.discardPendingOp(copy!.id));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(answer, undefined);
        yield* Fiber.join(drain);
        yield* Fiber.join(discard);
        expect(
          [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
        ).toHaveLength(1);
      }).pipe(Effect.provide(testLayer(fake.client, tasks)));
    });
  });

  it.effect('the drain waits for the Apple delete before it sends the copy', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      const deleting = yield* Deferred.make<void>();
      const deleted = yield* Deferred.make<void>();
      const reminders: RemindersClientShape = {
        ...fake.client,
        delete: (params) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(deleting, undefined);
            yield* Deferred.await(deleted);
            return yield* fake.client.delete(params);
          }),
      };
      yield* Effect.gen(function* () {
        yield* seed;
        const mutations = yield* EventMutations;
        const moving = yield* Effect.forkChild(
          move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
            dueDate: tomorrow,
            title: 'Call mom',
          }),
        );
        yield* Deferred.await(deleting);
        // A sync pass drains meanwhile: the copy must not go yet.
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        expect(calls).toEqual([]);
        yield* Deferred.succeed(deleted, undefined);
        yield* Fiber.join(moving);
        yield* Fiber.join(drain);
        yield* mutations.processPendingOps;
        expect(calls).toEqual(['insert list-1/Call mom']);
      }).pipe(Effect.provide(testLayer(reminders, recordingTasks(calls))));
    });
  });

  it.effect('a copy the user deleted while it was out is not undone by its refusal', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      const copy = yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      const mutations = yield* EventMutations;
      yield* mutations.processPendingOps;
      yield* mutations.deleteTask({ accountId: 'acc-1', taskId: copy.id, taskListId: 'list-1' });
      yield* drainNow;
      expect(yield* queued).toEqual([]);
      expect(
        [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
      ).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, lostThenGone(calls))));
  });

  it.effect('a copy moved back to Reminders while it was out is not made twice', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      const copy = yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      yield* (yield* EventMutations).processPendingOps;
      yield* move(['acc-1', 'list-1', copy.id], [APPLE, 'list-b'], {
        dueDate: tomorrow,
        title: 'Call mom',
      });
      yield* drainNow;
      expect(yield* queued).toEqual([]);
      const remade = [...fake.state.reminders.values()].filter(
        (reminder) => reminder.title === 'Call mom',
      );
      expect(remade.map((reminder) => reminder.listId)).toEqual(['list-b']);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, lostThenGone(calls))));
  });

  it.effect('a discard while a refusal puts the reminder back puts it back once', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      const restoring = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      const reminders: RemindersClientShape = {
        ...fake.client,
        create: (params) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(restoring, undefined);
            yield* Deferred.await(go);
            return yield* fake.client.create(params);
          }),
      };
      yield* Effect.gen(function* () {
        yield* seed;
        yield* move([APPLE, 'list-a', 'rem-timed'], ['acc-1', 'list-1'], {
          dueDate: tomorrow,
          title: 'Call mom',
        });
        const mutations = yield* EventMutations;
        const [copy] = yield* (yield* PendingOpRepo).listAll;
        const drain = yield* Effect.forkChild(mutations.processPendingOps);
        yield* Deferred.await(restoring);
        const discard = yield* Effect.forkChild(mutations.discardPendingOp(copy!.id));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(drain);
        yield* Fiber.join(discard);
        expect(
          [...fake.state.reminders.values()].filter((reminder) => reminder.title === 'Call mom'),
        ).toHaveLength(1);
      }).pipe(Effect.provide(testLayer(reminders, listGone(calls))));
    });
  });

  it.effect('a copy whose list is gone takes its subtask copies with it', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      yield* drainNow;
      yield* drainNow;
      // Nothing waits forever for a parent that will not land.
      expect(yield* queued).toEqual([]);
      expect(calls).toEqual(['insert list-x/Pay rent']);
      for (const id of ['t1', 's1', 's2']) {
        expect(yield* rowAt('acc-1', 'list-1', id)).toBeDefined();
      }
    }).pipe(noYield, Effect.provide(testLayer(fake.client, listGone(calls))));
  });

  it.effect('a subtask without a title is copied, not skipped', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* (yield* TaskRepo).upsertTasks(
        [
          TaskRecord.make({
            accountId: 'acc-1',
            id: 's-blank',
            listId: 'list-1',
            parentId: 't1',
            provider: 'google',
            status: 'needsAction',
            title: '',
            updatedAt: 100,
          }),
        ],
        100,
      );
      yield* move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
        dueDate: tomorrow,
        title: 'Pay rent',
      });
      yield* drainNow;
      expect(calls).toEqual([
        'insert list-x/Pay rent',
        'insert list-x/ under srv-1',
        'delete list-1/s-blank',
        'delete list-1/t1',
      ]);
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });
});

describe('deleting a Google parent task', () => {
  it.effect('takes its subtasks first, each a delete of its own, as Google does', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      const mutations = yield* EventMutations;
      yield* mutations.deleteTask({ accountId: 'acc-1', taskId: 't1', taskListId: 'list-1' });
      for (const id of ['t1', 's1', 's2']) {
        expect(yield* rowAt('acc-1', 'list-1', id)).toBeUndefined();
      }
      expect(yield* queued).toEqual([
        'deleteTask acc-1/list-1/s1',
        'deleteTask acc-1/list-1/s2',
        'deleteTask acc-1/list-1/t1',
      ]);
      // Keeping a subtask keeps its parent: Google would take it along.
      const [first] = yield* (yield* PendingOpRepo).listAll;
      yield* mutations.discardPendingOp(first!.id);
      expect((yield* rowAt('acc-1', 'list-1', 's1'))?.parentId).toBe('t1');
      expect((yield* rowAt('acc-1', 'list-1', 't1'))?.title).toBe('Pay rent');
      expect(yield* queued).toEqual(['deleteTask acc-1/list-1/s2']);
      yield* mutations.processPendingOps;
      expect(calls).toEqual(['delete list-1/s2']);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks(calls))));
  });

  it.effect('a subtask delete still retrying is settled when its parent’s delete lands', () => {
    const fake = fakeWith();
    const calls: Array<string> = [];
    const recording = recordingTasks(calls);
    const flaky: GoogleTasksClientShape = {
      ...recording,
      deleteTask: (params) =>
        params.taskId === 's1'
          ? Effect.fail(ApiUnavailableError.make({ cause: 'try later' }))
          : recording.deleteTask(params),
    };
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      const mutations = yield* EventMutations;
      yield* mutations.deleteTask({ accountId: 'acc-1', taskId: 't1', taskListId: 'list-1' });
      yield* mutations.processPendingOps;
      // Google took s1 with its parent: nothing is left to retry, or to
      // discard back into a subtask Google no longer has.
      expect(calls).toEqual(['delete list-1/s2', 'delete list-1/t1']);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'list-1', 's1')).toBeUndefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, flaky)));
  });

  it.effect('the preview counts the subtasks a delete takes: a parent’s, nothing else’s', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      const mutations = yield* EventMutations;
      const preview = (accountId: string, taskListId: string, taskId: string) =>
        mutations.previewDeleteTask({ accountId, taskId, taskListId });
      expect(yield* preview('acc-1', 'list-1', 't1')).toEqual({ subtasks: 2 });
      expect(yield* preview('acc-1', 'list-1', 's1')).toEqual({ subtasks: 0 });
      expect(yield* preview(APPLE, 'list-a', 'rem-timed')).toEqual({ subtasks: 0 });
      // Asking writes nothing.
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });

  it.effect('a subtask alone goes alone; its parent stays', () => {
    const fake = fakeWith();
    return Effect.gen(function* () {
      yield* seed;
      yield* withSubtasks;
      yield* (yield* EventMutations).deleteTask({
        accountId: 'acc-1',
        taskId: 's1',
        taskListId: 'list-1',
      });
      expect(yield* queued).toEqual(['deleteTask acc-1/list-1/s1']);
      expect(yield* rowAt('acc-1', 'list-1', 't1')).toBeDefined();
      expect(yield* rowAt('acc-1', 'list-1', 's2')).toBeDefined();
    }).pipe(noYield, Effect.provide(testLayer(fake.client, recordingTasks([]))));
  });
});

describe('a task move into an account being removed', () => {
  for (const source of ['apple', 'google'] as const) {
    it.effect(`keeps the ${source} task when a move overlaps token removal`, () => {
      const fake = fakeWith();
      const calls: Array<string> = [];
      const tasks = {
        ...recordingTasks(calls),
        insertTask: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
      };
      return Effect.gen(function* () {
        yield* seed;
        yield* withSubtasks;
        const removing = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const tokenManager = Layer.mock(TokenManager, {
          removeTokens: () =>
            Effect.andThen(Deferred.succeed(removing, undefined), Deferred.await(resume)),
        });
        const fiber = yield* Effect.forkChild(
          commonBackendHandlers
            .removeAccount({ accountId: 'acc-2' })
            .pipe(Effect.provide(tokenManager)),
        );
        yield* Deferred.await(removing);
        const result = yield* Effect.result(
          source === 'apple'
            ? move([APPLE, 'list-a', 'rem-timed'], ['acc-2', 'list-x'], {
                dueDate: tomorrow,
                title: 'Call mom',
              })
            : move(['acc-1', 'list-1', 't1'], ['acc-2', 'list-x'], {
                dueDate: tomorrow,
                title: 'Pay rent',
              }),
        );
        yield* Deferred.succeed(resume, undefined);
        yield* Fiber.join(fiber);
        const mutations = yield* EventMutations;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(fake.state.reminders.has('rem-timed')).toBe(true);
        expect(calls).toEqual([]);
        expect((yield* rowAt('acc-1', 'list-1', 't1'))?.title).toBe('Pay rent');
        for (const id of ['s1', 's2']) {
          expect((yield* rowAt('acc-1', 'list-1', id))?.parentId).toBe('t1');
        }
        expect(yield* queued).toEqual([]);
        expect(Result.isFailure(result)).toBe(true);
      }).pipe(noYield, Effect.provide(testLayer(fake.client, tasks)));
    });
  }
});
