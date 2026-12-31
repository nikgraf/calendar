import { Account, TaskListInfo, TaskRecord } from '@calendar/core';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { TASKLISTS_KEY, TASKS_KEY } from './keys.ts';
import { runMigrations } from './migrate.ts';
import { AccountRepo, reposLayer, TaskRepo } from './repos.ts';
import { rowsOf } from './sqlRows.ts';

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

const freshDbLayer = () =>
  Layer.effectDiscard(seedAccounts).pipe(
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const list = (overrides: Partial<TaskListInfo> = {}): TaskListInfo =>
  TaskListInfo.make({
    accountId: 'acc-1',
    id: 'list-1',
    isVisible: true,
    provider: 'google',
    title: 'My Tasks',
    ...overrides,
  });

const task = (overrides: Partial<TaskRecord> = {}): TaskRecord =>
  TaskRecord.make({
    accountId: 'acc-1',
    dueDate: '2026-08-30',
    id: 'task-1',
    listId: 'list-1',
    provider: 'google',
    status: 'needsAction',
    title: 'Pay rent',
    updatedAt: 100,
    ...overrides,
  });

/** One Reminders snapshot of list-a, naming `r1`. */
const mirror = (changed: ReadonlyArray<TaskRecord>, syncedAt: number, title = 'Errands') => ({
  accountId: 'acc-1',
  changed,
  ids: [{ id: 'r1', listId: 'list-a' }],
  lists: [list({ id: 'list-a', provider: 'apple', title })],
  syncedAt,
});

/** Google's 20-digit ordinal for index `n`. */
const pos = (n: number) => String(n).padStart(20, '0');

describe('TaskRepo', () => {
  it.effect(
    'scopes create aliases to account and list, keeping raw storage addresses unchanged',
    () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        yield* repo.upsertLists([list()], 1);
        yield* repo.upsertTasks([task({ id: 'local-1' })], 1);
        yield* repo.rememberCreatedId('acc-1', 'list-1', 'local-1', 'server-1');
        expect(yield* repo.resolveCreatedId('acc-1', 'list-1', 'local-1')).toBe('server-1');
        expect(yield* repo.resolveCreatedId('acc-2', 'list-1', 'local-1')).toBe('local-1');
        expect(yield* repo.resolveCreatedId('acc-1', 'list-2', 'local-1')).toBe('local-1');
        // A failed transaction can restore the temp row; the alias never changes raw reads.
        expect((yield* repo.get('acc-1', 'list-1', 'local-1'))?.id).toBe('local-1');
        expect(yield* repo.get('acc-1', 'list-1', 'server-1')).toBeUndefined();
      }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('findById reads a task on whichever list it is now, the open row first', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list(), list({ id: 'list-2', title: 'Home' })], 1);
      yield* repo.upsertTasks([task({ listId: 'list-2' })], 1);
      expect((yield* repo.findById('acc-1', 'task-1'))?.listId).toBe('list-2');
      yield* repo.upsertTasks([task({ status: 'completed' })], 1);
      expect((yield* repo.findById('acc-1', 'task-1'))?.listId).toBe('list-2');
      expect(yield* repo.findById('acc-1', 'task-9')).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('round-trips tasks through the due-window query', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.upsertTasks([task()], 100);
      const window = yield* repo.getWindow('2026-08-24', '2026-08-31');
      expect(window).toHaveLength(1);
      expect(window[0]?.title).toBe('Pay rent');
      // Outside the window: nothing.
      expect(yield* repo.getWindow('2026-09-01', '2026-09-08')).toHaveLength(0);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('lists open tasks due before a day as overdue, visible lists only', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list(), list({ id: 'list-hidden', title: 'Hidden' })], 100);
      yield* repo.upsertTasks(
        [
          task({ dueDate: '2026-08-28', id: 'old-timed', title: 'Old timed' }),
          task({ dueDate: '2026-08-29', id: 'old', title: 'Old' }),
          task({ dueDate: '2026-08-30', id: 'boundary', title: 'Due on the day itself' }),
          task({
            completedAt: 1,
            dueDate: '2026-08-01',
            id: 'done',
            status: 'completed',
            title: 'Done long ago',
          }),
          task({ dueDate: '2026-08-01', id: 'hidden', listId: 'list-hidden', title: 'Hidden' }),
          task({ dueDate: undefined, id: 'undated', title: 'Undated' }),
        ],
        100,
      );
      yield* repo.setListVisible('acc-1', 'list-hidden', false);
      const overdue = yield* repo.getOverdue('2026-08-30');
      expect(overdue.map((row) => row.id)).toEqual(['old-timed', 'old']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('hides tasks of hidden lists and undated tasks', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.upsertTasks([task(), task({ dueDate: undefined, id: 'task-2' })], 100);
      yield* repo.setListVisible('acc-1', 'list-1', false);
      expect(yield* repo.getWindow('2026-08-24', '2026-08-31')).toHaveLength(0);
      yield* repo.setListVisible('acc-1', 'list-1', true);
      // The undated task never appears in a window.
      expect(yield* repo.getWindow('2026-08-24', '2026-08-31')).toHaveLength(1);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('finds open undated tasks and completions by time, visible lists only', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list(), list({ id: 'list-hidden' })], 100);
      yield* repo.upsertTasks(
        [
          task({ dueDate: undefined, id: 'loose-b', title: 'Beta' }),
          task({ dueDate: undefined, id: 'loose-a', title: 'Alpha' }),
          task({ dueDate: undefined, id: 'loose-hidden', listId: 'list-hidden' }),
          task({ completedAt: 500, dueDate: undefined, id: 'done-loose', status: 'completed' }),
          task({ completedAt: 999, dueDate: '2026-08-01', id: 'done-late', status: 'completed' }),
          task({
            completedAt: 1000,
            dueDate: '2026-08-01',
            id: 'done-at-end',
            status: 'completed',
          }),
          task({
            completedAt: 600,
            dueDate: undefined,
            id: 'done-hidden',
            listId: 'list-hidden',
            status: 'completed',
          }),
          task({ id: 'dated' }),
        ],
        100,
      );
      yield* repo.setListVisible('acc-1', 'list-hidden', false);
      expect((yield* repo.getUndatedOpen).map((row) => row.id)).toEqual(['loose-a', 'loose-b']);
      // The end bound is exclusive.
      expect((yield* repo.getCompletedBetween(500, 1000)).map((row) => row.id)).toEqual([
        'done-loose',
        'done-late',
      ]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('reads a mirror’s source lists whole and keeps a reminder’s portable identity', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list(), list({ id: 'list-other' })], 100);
      yield* repo.upsertTasks(
        [
          task({ dueUtc: 1_760_000_000_000, externalId: 'ext-1', id: 'a' }),
          task({ dueDate: undefined, id: 'b' }),
          task({ completedAt: 5, id: 'c', status: 'completed' }),
          task({ id: 'd', listId: 'list-other' }),
        ],
        100,
      );
      // Hidden here is still a source: visibility is this device's own toggle.
      yield* repo.setListVisible('acc-1', 'list-1', false);
      const rows = yield* repo.getMirrorSource('acc-1', ['list-1']);
      expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
      expect(rows[0]).toMatchObject({ dueUtc: 1_760_000_000_000, externalId: 'ext-1' });
      expect(yield* repo.getMirrorSource('acc-1', [])).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('preserves the local visibility toggle across list upserts', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.setListVisible('acc-1', 'list-1', false);
      // A later pull must not resurrect the list.
      yield* repo.upsertLists([list({ title: 'Renamed' })], 200);
      const lists = yield* repo.listLists('acc-1');
      expect(lists[0]?.isVisible).toBe(false);
      expect(lists[0]?.title).toBe('Renamed');
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('setStatus flips completion optimistically', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.upsertTasks([task()], 100);
      yield* repo.setStatus({
        accountId: 'acc-1',
        completedAt: 500,
        listId: 'list-1',
        status: 'completed',
        taskId: 'task-1',
      });
      const [row] = yield* repo.getWindow('2026-08-24', '2026-08-31');
      expect(row?.status).toBe('completed');
      expect(row?.completedAt).toBe(500);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('deleteStale removes only rows from before the pass', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.upsertTasks([task()], 100);
      yield* repo.upsertTasks([task({ dueDate: '2026-08-29', id: 'task-2' })], 200);
      yield* repo.deleteStale('acc-1', 'list-1', 150, 1000);
      const window = yield* repo.getWindow('2026-08-24', '2026-08-31');
      expect(window.map((row) => row.id)).toEqual(['task-2']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('deleteStale spares unpushed local creates', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.insertLocal(task({ id: 'local-abc', updatedAt: 50 }));
      // A full pass at t=200 must not eat the pending row.
      yield* repo.deleteStale('acc-1', 'list-1', 200, 1000);
      const window = yield* repo.getWindow('2026-08-24', '2026-08-31');
      expect(window.map((row) => row.id)).toEqual(['local-abc']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('keeps a Google task’s parent and position, and lists subtasks in order', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.upsertTasks(
        [
          task({ id: 'p1' }),
          task({ id: 'c2', parentId: 'p1', position: '00000000000000000001', title: 'Two' }),
          task({ id: 'c1', parentId: 'p1', position: '00000000000000000000', title: 'One' }),
        ],
        100,
      );
      expect(
        (yield* repo.listSubtasks('acc-1', 'list-1', 'p1')).map((row) => [row.id, row.position]),
      ).toEqual([
        ['c1', '00000000000000000000'],
        ['c2', '00000000000000000001'],
      ]);
      // A temp parent swapped for its server id takes its subtasks along.
      yield* repo.replaceParent('acc-1', 'p1', 'srv-p1');
      expect(yield* repo.listSubtasks('acc-1', 'list-1', 'srv-p1')).toHaveLength(2);
      // A local edit can make a subtask a task of its own.
      yield* repo.updateLocal({
        accountId: 'acc-1',
        changes: { parentId: null },
        listId: 'list-1',
        taskId: 'c1',
      });
      expect((yield* repo.get('acc-1', 'list-1', 'c1'))?.parentId).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('replaceId swaps a temp id and marks the row synced', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list()], 100);
      yield* repo.insertLocal(task({ id: 'local-abc' }));
      yield* repo.replaceId('acc-1', 'list-1', 'local-abc', 'server-9');
      // Now a synced row: deleteStale applies again.
      yield* repo.deleteStale('acc-1', 'list-1', 9_999_999_999_999, 9_999_999_999_999);
      expect(yield* repo.getWindow('2026-08-24', '2026-08-31')).toHaveLength(0);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('removeListsMissing drops vanished lists and their tasks', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list(), list({ id: 'list-2', title: 'Other' })], 100);
      yield* repo.upsertTasks([task(), task({ id: 'task-2', listId: 'list-2' })], 100);
      yield* repo.removeListsMissing('acc-1', ['list-1']);
      expect(yield* repo.listLists('acc-1')).toHaveLength(1);
      const window = yield* repo.getWindow('2026-08-24', '2026-08-31');
      expect(window.map((row) => row.listId)).toEqual(['list-1']);
    }).pipe(Effect.provide(freshDbLayer())),
  );
  it.effect('orders timed reminders first and joins the list provider + color', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list({ colorHex: '#ff0000', id: 'list-a', provider: 'apple' })], 1);
      yield* repo.upsertTasks(
        [
          task({ dueDate: '2030-01-02', id: 'allday', listId: 'list-a', title: 'A' }),
          task({
            alarms: [-15],
            dueDate: '2030-01-02',
            dueTime: '09:00',
            id: 'timed',
            listId: 'list-a',
            priority: 'high',
            title: 'Z',
            url: 'https://example.com',
          }),
        ],
        1,
      );
      const rows = yield* repo.getWindow('2030-01-01', '2030-01-03');
      expect(rows.map((row) => row.id)).toEqual(['timed', 'allday']);
      expect(rows[0]).toMatchObject({
        alarms: [-15],
        dueTime: '09:00',
        priority: 'high',
        provider: 'apple',
        url: 'https://example.com',
      });
      expect(rows[1]?.provider).toBe('apple');
      const lists = yield* repo.listLists('acc-1');
      expect(lists[0]).toMatchObject({ colorHex: '#ff0000', provider: 'apple' });
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('updateLocal moves a row between lists and null clears reminder fields', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists(
        [list({ id: 'list-a', provider: 'apple' }), list({ id: 'list-b', provider: 'apple' })],
        1,
      );
      yield* repo.upsertTasks(
        [
          task({
            dueDate: '2030-01-02',
            dueTime: '09:00',
            id: 'r1',
            listId: 'list-a',
            priority: 'low',
            recurrence: { freq: 'daily', interval: 1 },
          }),
        ],
        1,
      );
      yield* repo.updateLocal({
        accountId: 'acc-1',
        changes: { dueTime: null, listId: 'list-b', priority: null, recurrence: null },
        listId: 'list-a',
        taskId: 'r1',
      });
      const rows = yield* repo.getWindow('2030-01-01', '2030-01-03');
      expect(rows.length).toBe(1);
      expect(rows[0]?.listId).toBe('list-b');
      expect(rows[0]?.dueTime).toBeUndefined();
      expect(rows[0]?.priority).toBeUndefined();
      expect(rows[0]?.recurrence).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );
  it.effect('updateLocal with a null due day takes the day and its time away', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list({ id: 'list-a' })], 1);
      yield* repo.upsertTasks(
        [task({ dueDate: '2030-01-02', dueTime: '09:00', id: 't1', listId: 'list-a' })],
        1,
      );
      yield* repo.updateLocal({
        accountId: 'acc-1',
        changes: { dueDate: null },
        listId: 'list-a',
        taskId: 't1',
      });
      const row = yield* repo.get('acc-1', 'list-a', 't1');
      expect(row && { dueDate: row.dueDate, dueTime: row.dueTime }).toEqual({
        dueDate: undefined,
        dueTime: undefined,
      });
    }).pipe(Effect.provide(freshDbLayer())),
  );
  it.effect(
    'replaceMirror: newer wins, stale unseen rows go, fresh unseen rows stay, visibility kept',
    () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        yield* repo.upsertLists([list({ id: 'list-a', provider: 'apple' })], 1);
        yield* repo.setListVisible('acc-1', 'list-a', false);
        yield* repo.upsertTasks(
          [
            task({ id: 'unchanged', listId: 'list-a', title: 'old', updatedAt: 5 }),
            task({ id: 'local-newer', listId: 'list-a', title: 'mine', updatedAt: 50 }),
            task({ id: 'gone-stale', listId: 'list-a', updatedAt: 5 }),
            task({ dueDate: undefined, id: 'gone-undated', listId: 'list-a', updatedAt: 5 }),
          ],
          1,
        );
        // Mirrored by a concurrent write-through *after* the pass stamp.
        yield* repo.upsertTasks([task({ id: 'fresh', listId: 'list-a', updatedAt: 5 })], 1000);
        const result = yield* repo.replaceMirror({
          accountId: 'acc-1',
          changed: [
            task({ id: 'unchanged', listId: 'list-a', title: 'new', updatedAt: 6 }),
            task({ id: 'local-newer', listId: 'list-a', title: 'theirs', updatedAt: 40 }),
            task({ id: 'added', listId: 'list-a', updatedAt: 7 }),
          ],
          ids: [
            { id: 'unchanged', listId: 'list-a' },
            { id: 'local-newer', listId: 'list-a' },
            { id: 'added', listId: 'list-a' },
          ],
          lists: [list({ colorHex: '#00ff00', id: 'list-a', provider: 'apple', title: 'Renamed' })],
          syncedAt: 500,
        });
        expect(result.needsFull).toBe(false);
        const lists = yield* repo.listLists('acc-1');
        // Renamed + recolored, but the local hide toggle survived.
        expect(lists[0]).toMatchObject({ colorHex: '#00ff00', isVisible: false, title: 'Renamed' });
        yield* repo.setListVisible('acc-1', 'list-a', true);
        const rows = yield* repo.getWindow('2000-01-01', '2099-12-31');
        const byId = new Map(rows.map((row) => [row.id, row]));
        expect(byId.get('unchanged')?.title).toBe('new');
        expect(byId.get('local-newer')?.title).toBe('mine');
        expect(byId.has('added')).toBe(true);
        expect(byId.has('gone-stale')).toBe(false);
        expect(byId.has('fresh')).toBe(true);
        const sql = yield* SqlClient;
        const undated = yield* sql`SELECT COUNT(*) AS n FROM tasks WHERE id = 'gone-undated'`.pipe(
          rowsOf(Schema.Struct({ n: Schema.Finite })),
        );
        expect(undated[0]?.n).toBe(0);
      }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect(
    'lists one sibling group in Google’s order, and takes Google’s order back onto every row',
    () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        yield* repo.upsertLists([list()], 100);
        yield* repo.upsertTasks(
          [
            task({ id: 'p', position: pos(0) }),
            task({ id: 'a', parentId: 'p', position: pos(1) }),
            task({ id: 'b', parentId: 'p', position: pos(0) }),
            task({ id: 'q', position: pos(1) }),
          ],
          100,
        );
        const ids = (parent: string | undefined) =>
          Effect.map(repo.listSiblings('acc-1', 'list-1', parent), (rows) =>
            rows.map((row) => row.id),
          );
        expect(yield* ids(undefined)).toEqual(['p', 'q']);
        expect(yield* ids('p')).toEqual(['b', 'a']);
        // A reorder of `a` is queued: its row is pending.
        yield* repo.updateLocal({
          accountId: 'acc-1',
          changes: { parentId: null, position: `${pos(0)}4` },
          listId: 'list-1',
          taskId: 'a',
        });
        yield* repo.refreshHierarchy('acc-1', 'list-1', [
          { id: 'a', parentId: 'p', position: pos(0) },
          { id: 'b', parentId: 'q', position: pos(0) },
          { id: 'p', parentId: undefined, position: pos(1) },
          { id: 'q', parentId: undefined, position: pos(0) },
        ]);
        // Pending rows too: the caller replays the queued reorders over it.
        expect(yield* ids(undefined)).toEqual(['q', 'p']);
        expect(yield* ids('p')).toEqual(['a']);
        expect(yield* ids('q')).toEqual(['b']);
      }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('a read-only list round-trips its flag and can become writable again', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list({ id: 'ro', provider: 'apple', readOnly: true })], 1);
      expect((yield* repo.listLists('acc-1'))[0]?.readOnly).toBe(true);
      yield* repo.upsertLists([list({ id: 'ro', provider: 'apple' })], 2);
      expect((yield* repo.listLists('acc-1'))[0]?.readOnly).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('replaceMirror after the account was removed writes nothing and says so', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      const accounts = yield* AccountRepo;
      const appleList = list({ id: 'list-a', provider: 'apple' });
      yield* repo.upsertLists([appleList], 1);
      yield* accounts.remove('acc-1');
      const result = yield* repo.replaceMirror({
        accountId: 'acc-1',
        changed: [task({ id: 'r1', listId: 'list-a', updatedAt: 1 })],
        ids: [{ id: 'r1', listId: 'list-a' }],
        lists: [appleList],
        syncedAt: 10,
      });
      expect(result).toEqual({ needsFull: false, skipped: true });
      expect(yield* repo.listLists('acc-1')).toEqual([]);
      expect(yield* repo.getWindow('2000-01-01', '2099-12-31')).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('replaceMirror handles thousands of ids and flags a missing row', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      yield* repo.upsertLists([list({ id: 'list-a', provider: 'apple' })], 1);
      const ids = Array.from({ length: 2500 }, (_, index) => ({
        id: `r${String(index)}`,
        listId: 'list-a',
      }));
      const changed = ids.map((entry) => task({ id: entry.id, listId: 'list-a', updatedAt: 1 }));
      const full = yield* repo.replaceMirror({
        accountId: 'acc-1',
        changed,
        ids,
        lists: [list({ id: 'list-a', provider: 'apple' })],
        syncedAt: 10,
      });
      expect(full.needsFull).toBe(false);
      expect((yield* repo.getWindow('2000-01-01', '2099-12-31')).length).toBe(2500);
      // A delta pass whose id list names a row we do not have → needsFull.
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM tasks WHERE id = 'r7'`;
      const delta = yield* repo.replaceMirror({
        accountId: 'acc-1',
        changed: [],
        ids,
        lists: [list({ id: 'list-a', provider: 'apple' })],
        syncedAt: 20,
      });
      expect(delta.needsFull).toBe(true);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('keeps a reminder’s alarms at a place in a column of their own', () =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      const home = {
        lat: 48.2,
        lng: 16.37,
        proximity: 'enter',
        radius: 150,
        title: 'Home',
      } as const;
      const reminder = task({
        alarms: [-15],
        id: 'r1',
        listId: 'list-a',
        locationAlarms: [home],
        provider: 'apple',
      });
      yield* repo.replaceMirror(mirror([reminder], 10));
      const stored = yield* repo.get('acc-1', 'list-a', 'r1');
      expect(stored?.alarms).toEqual([-15]);
      expect(stored?.locationAlarms).toEqual([home]);
      // A write that changes only the place is a change.
      const leaving = task({ ...reminder, locationAlarms: [{ ...home, proximity: 'leave' }] });
      yield* repo.upsertTasks([leaving], 20);
      expect((yield* repo.get('acc-1', 'list-a', 'r1'))?.locationAlarms).toEqual([
        { ...home, proximity: 'leave' },
      ]);
      yield* repo.upsertTasks([task({ ...reminder, locationAlarms: undefined })], 30);
      expect((yield* repo.get('acc-1', 'list-a', 'r1'))?.locationAlarms).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );
});

describe('TaskRepo provider copies', () => {
  const seed = Effect.gen(function* () {
    const repo = yield* TaskRepo;
    yield* repo.upsertLists([list(), list({ id: 'list-2', title: 'Errands' })], 1);
    yield* repo.upsertTasks([task(), task({ id: 'task-2', title: 'Call bank' })], 1);
    return repo;
  });

  it.effect('holdTasks keeps Google’s copy of a synced row, once', () =>
    Effect.gen(function* () {
      const repo = yield* seed;
      yield* repo.holdTasks('acc-1', 'list-1', ['task-1']);
      expect((yield* repo.getCopy('acc-1', 'list-1', 'task-1'))?.title).toBe('Pay rent');
      // The row takes a local change; held again, the copy stays Google's.
      yield* repo.updateLocal({
        accountId: 'acc-1',
        changes: { title: 'Pay rent today' },
        listId: 'list-1',
        taskId: 'task-1',
      });
      yield* repo.holdTasks('acc-1', 'list-1', ['task-1']);
      expect((yield* repo.findCopy('acc-1', 'task-1'))?.title).toBe('Pay rent');
      expect(yield* repo.getCopy('acc-1', 'list-1', 'task-2')).toBeUndefined();
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('holdTasks keeps nothing for a row Google has not got yet', () =>
    Effect.gen(function* () {
      const repo = yield* seed;
      yield* repo.insertLocal(task({ id: 'local-1', title: 'New here' }));
      yield* repo.holdTasks('acc-1', 'list-1', ['local-1', 'missing']);
      expect(yield* repo.listCopies('acc-1')).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('updateCopies writes Google’s newer version to the held tasks only', () =>
    Effect.gen(function* () {
      const repo = yield* seed;
      yield* repo.holdTasks('acc-1', 'list-1', ['task-1']);
      const held = yield* repo.updateCopies([
        task({ notes: 'by Friday' }),
        task({ id: 'task-2', title: 'Call the bank' }),
        // The same id in another list is another task.
        task({ listId: 'list-2', title: 'Elsewhere' }),
      ]);
      expect(held.map((entry) => [entry.listId, entry.id])).toEqual([['list-1', 'task-1']]);
      expect((yield* repo.getCopy('acc-1', 'list-1', 'task-1'))?.notes).toBe('by Friday');
      // The rows are the caller's to write: none changed here.
      expect((yield* repo.get('acc-1', 'list-1', 'task-2'))?.title).toBe('Call bank');
      expect(yield* repo.updateCopies([])).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('putCopy replaces a copy and removeCopies forgets it', () =>
    Effect.gen(function* () {
      const repo = yield* seed;
      yield* repo.putCopy(task({ title: 'As Google has it' }));
      yield* repo.putCopy(task({ title: 'As Google has it now' }));
      yield* repo.putCopy(task({ id: 'task-2', listId: 'list-2' }));
      expect((yield* repo.listCopies('acc-1')).map((entry) => entry.title)).toEqual([
        'As Google has it now',
        'Pay rent',
      ]);
      yield* repo.removeCopies('acc-1', 'list-1', ['task-1', 'missing']);
      yield* repo.removeCopies('acc-1', 'list-1', []);
      expect((yield* repo.listCopies('acc-1')).map((entry) => entry.id)).toEqual(['task-2']);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  it.effect('a list that goes takes its copies along', () =>
    Effect.gen(function* () {
      const repo = yield* seed;
      yield* repo.putCopy(task());
      yield* repo.putCopy(task({ id: 'task-2', listId: 'list-2' }));
      yield* repo.removeListsMissing('acc-1', ['list-1']);
      expect((yield* repo.listCopies('acc-1')).map((entry) => entry.listId)).toEqual(['list-1']);
      yield* repo.removeListsMissing('acc-1', []);
      expect(yield* repo.listCopies('acc-1')).toEqual([]);
    }).pipe(Effect.provide(freshDbLayer())),
  );

  describe('tells only when a row changed', () => {
    /** How many times a step reached the task keys: a step that changed nothing, none. */
    const noticesOf = Effect.gen(function* () {
      const reactivity = yield* Reactivity;
      const seen = { count: 0 };
      reactivity.registerUnsafe([TASKS_KEY, TASKLISTS_KEY], () => {
        seen.count += 1;
      });
      return <A, E, R>(step: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          seen.count = 0;
          yield* step;
          return seen.count;
        });
    });

    it.effect('a pass that lists every list and task as they are tells nobody', () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        const noticed = yield* noticesOf;
        expect(yield* noticed(repo.upsertLists([list()], 100))).toBeGreaterThan(0);
        expect(yield* noticed(repo.upsertTasks([task()], 100, { mode: 'pull' }))).toBeGreaterThan(
          0,
        );
        expect(yield* noticed(repo.upsertLists([list()], 200))).toBe(0);
        expect(yield* noticed(repo.removeListsMissing('acc-1', ['list-1']))).toBe(0);
        expect(yield* noticed(repo.upsertTasks([], 200, { mode: 'pull' }))).toBe(0);
        expect(yield* noticed(repo.upsertTasks([task()], 200, { mode: 'pull' }))).toBe(0);
        expect(yield* noticed(repo.upsertTasks([task()], 300))).toBe(0);
        expect(yield* noticed(repo.deleteStale('acc-1', 'list-1', 300, 1000))).toBe(0);
        // Still listed: the unchanged row counts as seen by the last pass.
        expect((yield* repo.getWindow('2026-08-24', '2026-08-31')).map((row) => row.id)).toEqual([
          'task-1',
        ]);
      }).pipe(Effect.provide(freshDbLayer())),
    );

    it.effect('each change tells: a field, a list, an ack, a list or task gone', () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        const noticed = yield* noticesOf;
        yield* repo.upsertLists([list(), list({ id: 'list-2', title: 'Later' })], 100);
        yield* repo.upsertTasks([task(), task({ id: 'task-2' })], 100, { mode: 'pull' });
        expect(yield* noticed(repo.upsertLists([list({ title: 'Inbox' })], 200))).toBeGreaterThan(
          0,
        );
        expect(
          yield* noticed(
            repo.upsertTasks([task({ title: 'Pay the rent' })], 200, { mode: 'pull' }),
          ),
        ).toBeGreaterThan(0);
        // A queued edit's row put back as Google answered it: the same fields, now synced.
        yield* repo.markPending('acc-1', 'list-1', 'task-1');
        expect(
          yield* noticed(repo.upsertTasks([task({ title: 'Pay the rent' })], 300)),
        ).toBeGreaterThan(0);
        expect(yield* noticed(repo.deleteStale('acc-1', 'list-1', 300, 1000))).toBeGreaterThan(0);
        expect(yield* noticed(repo.removeListsMissing('acc-1', ['list-1']))).toBeGreaterThan(0);
        expect((yield* repo.listLists('acc-1')).map((entry) => entry.id)).toEqual(['list-1']);
      }).pipe(Effect.provide(freshDbLayer())),
    );

    it.effect('a pull leaves a queued edit alone and tells nobody about it', () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        const noticed = yield* noticesOf;
        yield* repo.upsertLists([list()], 100);
        yield* repo.upsertTasks([task()], 100);
        yield* repo.updateLocal({
          accountId: 'acc-1',
          changes: { title: 'Mine' },
          listId: 'list-1',
          taskId: 'task-1',
        });
        expect(
          yield* noticed(repo.upsertTasks([task({ title: 'Theirs' })], 200, { mode: 'pull' })),
        ).toBe(0);
        // Not seen by the pull either: a full pass spares it as pending, not as fresh.
        const sql = yield* SqlClient;
        const rows = yield* sql`SELECT title, synced_at FROM tasks WHERE id = 'task-1'`.pipe(
          rowsOf(Schema.Struct({ synced_at: Schema.Finite, title: Schema.String })),
        );
        expect(rows).toEqual([{ synced_at: 100, title: 'Mine' }]);
      }).pipe(Effect.provide(freshDbLayer())),
    );

    it.effect('a Reminders snapshot that changed nothing tells nobody', () =>
      Effect.gen(function* () {
        const repo = yield* TaskRepo;
        const noticed = yield* noticesOf;
        const reminder = task({ id: 'r1', listId: 'list-a', provider: 'apple', updatedAt: 5 });
        expect(yield* noticed(repo.replaceMirror(mirror([reminder], 100)))).toBeGreaterThan(0);
        // EventKit's delta names it again, no newer than the row.
        expect(yield* noticed(repo.replaceMirror(mirror([reminder], 200)))).toBe(0);
        expect(yield* noticed(repo.replaceMirror(mirror([], 300)))).toBe(0);
        expect(yield* noticed(repo.replaceMirror(mirror([], 400, 'Shopping')))).toBeGreaterThan(0);
        expect(
          yield* noticed(
            repo.replaceMirror(mirror([task({ ...reminder, title: 'Milk', updatedAt: 6 })], 500)),
          ),
        ).toBeGreaterThan(0);
        // Gone from the snapshot: pruned, and told.
        expect(
          yield* noticed(repo.replaceMirror({ ...mirror([], 600, 'Shopping'), ids: [] })),
        ).toBeGreaterThan(0);
        expect(yield* repo.getWindow('2000-01-01', '2099-12-31')).toEqual([]);
      }).pipe(Effect.provide(freshDbLayer())),
    );
  });
});
