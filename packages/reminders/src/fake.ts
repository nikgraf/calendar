import { changesFromSubscription, errorMessage } from '@calendar/core';
import { Effect, Schema } from 'effect';
import {
  RemindersAccessError,
  type RemindersClientShape,
  RemindersRequestError,
} from './client.ts';
import { ReminderJson, type ReminderListJson, type RemindersAuthorization } from './protocol.ts';

/**
 * In-memory RemindersClient for tests: a mutable store of lists and
 * reminders with the same semantics as the Swift bridge (server-assigned
 * ids, null clears, list moves, windowed listing). Tests read `state`
 * directly to assert what EventKit "saw".
 */
export interface FakeRemindersState {
  authorization: RemindersAuthorization;
  readonly calls: Array<string>;
  /** Simulates EKEventStoreChanged. */
  readonly emitChange: () => void;
  readonly lists: Map<string, ReminderListJson>;
  nextId: number;
  readonly reminders: Map<string, ReminderJson>;
}

const apply = (base: ReminderJson, changes: object, now: number): ReminderJson => {
  const next: Record<string, unknown> = { ...base, updatedAt: now };
  const entries: ReadonlyArray<[string, unknown]> = Object.entries(changes);
  for (const [key, value] of entries) {
    if (key === 'listId' && typeof value === 'string') {
      next['listId'] = value;
    } else if (value === null) {
      delete next[key];
      if (key === 'alarms') {
        next['alarms'] = [];
      }
    } else if (key === 'locationAlarms' && Array.isArray(value) && value.length === 0) {
      // Like the bridge: no alarm at a place is no key at all.
      delete next[key];
    } else if (value !== undefined) {
      // Each kind of alarm is its own key, as on the bridge: a write of
      // `alarms` (the offsets) leaves `locationAlarms` as they are.
      next[key] = value;
    }
  }
  if (next['dueDate'] === undefined) {
    delete next['dueTime'];
  }
  // A write the bridge could not store fails like its rejection: `guard` makes it a request error.
  return Schema.decodeUnknownSync(ReminderJson)(next);
};

export const makeFakeRemindersClient = (
  initial: {
    readonly authorization?: RemindersAuthorization;
    readonly lists?: ReadonlyArray<ReminderListJson>;
    readonly reminders?: ReadonlyArray<ReminderJson>;
  } = {},
): { readonly client: RemindersClientShape; readonly state: FakeRemindersState } => {
  const changeListeners = new Set<() => void>();
  const state: FakeRemindersState = {
    authorization: initial.authorization ?? 'fullAccess',
    calls: [],
    emitChange: () => {
      for (const listener of changeListeners) {
        listener();
      }
    },
    lists: new Map((initial.lists ?? []).map((list) => [list.id, list])),
    nextId: 1,
    reminders: new Map((initial.reminders ?? []).map((reminder) => [reminder.id, reminder])),
  };

  const guard = <A>(
    method: string,
    run: () => A,
  ): Effect.Effect<A, RemindersAccessError | RemindersRequestError> =>
    Effect.suspend((): Effect.Effect<A, RemindersAccessError | RemindersRequestError> => {
      state.calls.push(method);
      if (state.authorization !== 'fullAccess') {
        return Effect.fail(RemindersAccessError.make({ authorization: state.authorization }));
      }
      // A thrown bridge error (notFound, …) reaches the real client as a
      // rejected promise → RemindersRequestError; mirror that here.
      return Effect.try({
        catch: (error) =>
          RemindersRequestError.make({
            answer: errorMessage(error),
            method,
          }),
        try: run,
      });
    });

  const find = (id: string): ReminderJson => {
    const reminder = state.reminders.get(id);
    if (!reminder) {
      throw new Error(`notFound: ${id}`);
    }
    return reminder;
  };

  const client: RemindersClientShape = {
    changes: changesFromSubscription((listener) => {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    }),
    create: ({ listId, reminder }) =>
      guard('create', () => {
        // Like the bridge: EventKit has no list at an unknown identifier.
        if (!state.lists.has(listId)) {
          throw new Error(`notFound: list ${listId}`);
        }
        const id = `rem-${String(state.nextId++)}`;
        const now = Date.now();
        const created = apply(
          {
            alarms: [],
            completed: false,
            // EventKit hands out both; only this one is the same on every device.
            externalId: `ext-${id}`,
            id,
            listId,
            priority: 0,
            title: '',
            updatedAt: now,
          },
          reminder,
          now,
        );
        state.reminders.set(id, created);
        return created;
      }),
    delete: ({ id }) =>
      guard('delete', () => {
        find(id);
        state.reminders.delete(id);
      }),
    listLists: guard('listLists', () => [...state.lists.values()]),
    requestAccess: Effect.sync(() => {
      state.calls.push('requestAccess');
      if (state.authorization === 'notDetermined') {
        state.authorization = 'fullAccess';
      }
      return state.authorization === 'fullAccess';
    }),
    setCompleted: ({ completed, id }) =>
      guard('setCompleted', () => {
        const now = Date.now();
        const next = apply(find(id), { completed, completedAt: completed ? now : null }, now);
        state.reminders.set(id, next);
        return next;
      }),
    snapshot: ({ changedSince }) =>
      guard('snapshot', () => {
        const all = [...state.reminders.values()];
        const floor = changedSince === undefined ? undefined : changedSince - 60_000;
        return {
          changed: floor === undefined ? all : all.filter((r) => r.updatedAt >= floor),
          ids: all.map((r) => ({ id: r.id, listId: r.listId })),
        };
      }),
    status: Effect.sync(() => {
      state.calls.push('status');
      return state.authorization;
    }),
    update: ({ changes, id }) =>
      guard('update', () => {
        if (changes.listId !== undefined && !state.lists.has(changes.listId)) {
          throw new Error(`notFound: list ${changes.listId}`);
        }
        const next = apply(find(id), changes, Date.now());
        state.reminders.set(id, next);
        return next;
      }),
  };

  return { client, state };
};
