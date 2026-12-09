import {
  ContactsClient,
  ContactsRequestError,
  makeFakeContactsClient,
  type ContactsClientShape,
} from '@calendar/contacts';
import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  type BirthdayReminderSettings,
  CalendarInfo,
  EventRecord,
  PendingOp,
  type PendingOpDiffLine,
  TaskListInfo,
  TaskRecord,
  type TimeZoneSettings,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  DeviceSettingsRepo,
  PendingOpRepo,
  reposLayer,
  runMigrations,
  TaskRepo,
} from '@calendar/db';
import {
  makeFakeRemindersClient,
  RemindersClient,
  RemindersRequestError,
  type RemindersClientShape,
} from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe, vi } from 'vite-plus/test';
import { commonBackendHandlers } from './backendHandlers.ts';
import { LocalNotifications } from './localNotifications.ts';
import { DeviceContacts } from './deviceContacts.ts';
import { readTimeZoneSettings } from './deviceSettings.ts';
import { SyncEngine } from './engine.ts';
import { NotificationSink, type NotificationSinkShape } from './notificationSink.ts';

// The exported handler map widens each method to all backend services.
// These tests intentionally supply only the services these two paths use:
// an unexpected dependency fails at runtime instead of hiding in a full app.
const connectReminders = commonBackendHandlers.connectReminders(undefined) as Effect.Effect<
  { readonly granted: boolean },
  unknown,
  AccountRepo | RemindersClient | SyncEngine
>;
const connectContacts = commonBackendHandlers.connectContacts(undefined) as Effect.Effect<
  { readonly granted: boolean },
  unknown,
  ContactsClient | DeviceContacts
>;

const setBirthdayReminderSettings = (settings: BirthdayReminderSettings) =>
  commonBackendHandlers.setBirthdayReminderSettings(settings) as Effect.Effect<
    { readonly notificationsGranted: boolean },
    unknown,
    DeviceSettingsRepo | LocalNotifications | NotificationSink
  >;

type OverrideInput = Parameters<typeof commonBackendHandlers.setBirthdayReminderOverride>[0];
const setBirthdayReminderOverride = (input: OverrideInput) =>
  commonBackendHandlers.setBirthdayReminderOverride(input) as Effect.Effect<
    void,
    unknown,
    DeviceSettingsRepo | LocalNotifications
  >;
const getBirthdayReminderOverrides = commonBackendHandlers.getBirthdayReminderOverrides(
  undefined,
) as Effect.Effect<ReadonlyArray<unknown>, unknown, DeviceSettingsRepo>;

const remindersSetup = (client: RemindersClientShape) => {
  const syncAll = vi.fn();
  const layer = Layer.mergeAll(
    AccountRepo.layer.pipe(
      Layer.provideMerge(Layer.effectDiscard(runMigrations)),
      Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
      Layer.provideMerge(reactivityLayer),
    ),
    Layer.succeed(RemindersClient, client),
    Layer.succeed(SyncEngine, {
      exclusive: (effect) => effect,
      start: Effect.void,
      syncAll: Effect.sync(syncAll),
      syncNow: Effect.sync(syncAll),
    }),
  );
  return { layer, syncAll };
};

const contactsSetup = (client: ContactsClientShape) => {
  const refresh = vi.fn();
  const layer = Layer.mergeAll(
    Layer.succeed(ContactsClient, client),
    Layer.succeed(DeviceContacts, {
      birthdays: Effect.succeed([]),
      list: Effect.succeed([]),
      refresh: Effect.sync(refresh),
    }),
  );
  return { layer, refresh };
};

describe('connectReminders', () => {
  it.effect('requests first access and provisions the Apple account before syncing', () => {
    const { client, state } = makeFakeRemindersClient({ authorization: 'notDetermined' });
    const { layer, syncAll } = remindersSetup(client);
    return Effect.gen(function* () {
      expect(yield* connectReminders).toEqual({ granted: true });
      expect(state.calls).toContain('requestAccess');
      expect(yield* (yield* AccountRepo).list).toMatchObject([
        {
          contactsEnabled: false,
          displayName: 'Apple Reminders',
          id: APPLE_REMINDERS_ACCOUNT_ID,
          provider: 'apple',
          status: 'ok',
          tasksEnabled: true,
        },
      ]);
      // The pass runs on a detached fiber: let it start.
      yield* Effect.yieldNow;
      expect(syncAll).toHaveBeenCalledOnce();
    }).pipe(Effect.provide(layer));
  });

  it.effect('a declined request creates no account and starts no sync', () => {
    const { client } = makeFakeRemindersClient({ authorization: 'notDetermined' });
    const requestAccess = vi.fn(() => Effect.succeed(false));
    const { layer, syncAll } = remindersSetup({
      ...client,
      requestAccess: Effect.suspend(requestAccess),
    });
    return Effect.gen(function* () {
      expect(yield* connectReminders).toEqual({ granted: false });
      expect(requestAccess).toHaveBeenCalledOnce();
      expect(yield* (yield* AccountRepo).list).toEqual([]);
      // A pass would run on a detached fiber: give it the chance.
      yield* Effect.yieldNow;
      expect(syncAll).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });

  it.effect('a native request failure remains an error and creates no account', () => {
    const { client } = makeFakeRemindersClient({ authorization: 'notDetermined' });
    const error = new RemindersRequestError({
      message: 'EventKit could not request permission',
      method: 'reminders.requestAccess',
    });
    const { layer, syncAll } = remindersSetup({
      ...client,
      requestAccess: Effect.fail(error),
    });
    return Effect.gen(function* () {
      const result = yield* Effect.result(connectReminders);
      expect(result._tag).toBe('Failure');
      if (result._tag === 'Failure') {
        expect(result.failure).toBe(error);
      }
      expect(yield* (yield* AccountRepo).list).toEqual([]);
      // A pass would run on a detached fiber: give it the chance.
      yield* Effect.yieldNow;
      expect(syncAll).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    'refreshes native access and reconnects the same account after an existing grant',
    () => {
      const { client, state } = makeFakeRemindersClient({ authorization: 'fullAccess' });
      const { layer, syncAll } = remindersSetup(client);
      return Effect.gen(function* () {
        const accounts = yield* AccountRepo;
        yield* accounts.upsert(
          new Account({
            contactsEnabled: false,
            createdAt: 123,
            email: '',
            id: APPLE_REMINDERS_ACCOUNT_ID,
            provider: 'apple',
            status: 'reauth_required',
            tasksEnabled: true,
          }),
        );
        expect(yield* connectReminders).toEqual({ granted: true });
        expect(state.calls).toContain('requestAccess');
        expect(yield* accounts.list).toMatchObject([
          { createdAt: 123, id: APPLE_REMINDERS_ACCOUNT_ID, status: 'ok' },
        ]);
        // The pass runs on a detached fiber: let it start.
        yield* Effect.yieldNow;
        expect(syncAll).toHaveBeenCalledOnce();
      }).pipe(Effect.provide(layer));
    },
  );
});

describe('connectContacts', () => {
  it.effect('requests first access and refreshes device contacts after a grant', () => {
    const { client, state } = makeFakeContactsClient({ authorization: 'notDetermined' });
    const { layer, refresh } = contactsSetup(client);
    return Effect.gen(function* () {
      expect(yield* connectContacts).toEqual({ granted: true });
      expect(state.calls).toContain('requestAccess');
      expect(refresh).toHaveBeenCalledOnce();
    }).pipe(Effect.provide(layer));
  });

  it.effect('a declined request does not read device contacts', () => {
    const { client } = makeFakeContactsClient({ authorization: 'notDetermined' });
    const requestAccess = vi.fn(() => Effect.succeed(false));
    const { layer, refresh } = contactsSetup({
      ...client,
      requestAccess: Effect.suspend(requestAccess),
    });
    return Effect.gen(function* () {
      expect(yield* connectContacts).toEqual({ granted: false });
      expect(requestAccess).toHaveBeenCalledOnce();
      expect(refresh).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });

  it.effect('a native request failure remains an error and does not read device contacts', () => {
    const { client } = makeFakeContactsClient({ authorization: 'notDetermined' });
    const error = new ContactsRequestError({
      message: 'Contacts could not request permission',
      method: 'contacts.requestAccess',
    });
    const { layer, refresh } = contactsSetup({
      ...client,
      requestAccess: Effect.fail(error),
    });
    return Effect.gen(function* () {
      const result = yield* Effect.result(connectContacts);
      expect(result._tag).toBe('Failure');
      if (result._tag === 'Failure') {
        expect(result.failure).toBe(error);
      }
      expect(refresh).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });

  for (const authorization of ['authorized', 'limited'] as const) {
    it.effect(`reuses ${authorization} access without asking again`, () => {
      const { client, state } = makeFakeContactsClient({ authorization });
      const { layer, refresh } = contactsSetup(client);
      return Effect.gen(function* () {
        expect(yield* connectContacts).toEqual({ granted: true });
        expect(state.calls).not.toContain('requestAccess');
        expect(refresh).toHaveBeenCalledOnce();
      }).pipe(Effect.provide(layer));
    });
  }
});

const birthdaySetup = (kind: 'immediate' | 'scheduled', granted = true) => {
  const ensurePermission = vi.fn(() => Effect.succeed(granted));
  const run = vi.fn();
  const sink: NotificationSinkShape =
    kind === 'immediate'
      ? { ensurePermission: Effect.suspend(ensurePermission), kind, show: () => Effect.void }
      : {
          dismissDelivered: () => Effect.void,
          ensurePermission: Effect.suspend(ensurePermission),
          kind,
          replaceSchedule: () => Effect.void,
        };
  const layer = Layer.mergeAll(
    DeviceSettingsRepo.layer.pipe(
      Layer.provideMerge(Layer.effectDiscard(runMigrations)),
      Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
      Layer.provideMerge(reactivityLayer),
    ),
    Layer.succeed(NotificationSink, sink),
    Layer.succeed(LocalNotifications, { run: Effect.sync(run), start: Effect.void }),
  );
  return { ensurePermission, layer, run };
};

describe('setBirthdayReminderOverride', () => {
  const alice = { day: 4, displayName: 'Alice', month: 3 };

  it.effect('stores, replaces and removes one person, re-planning without a prompt', () => {
    const { ensurePermission, layer, run } = birthdaySetup('scheduled');
    return Effect.gen(function* () {
      yield* setBirthdayReminderOverride({
        ...alice,
        reminders: [
          { leadDays: 14, time: '09:00' },
          { leadDays: 0, time: '09:00' },
        ],
      });
      expect(yield* getBirthdayReminderOverrides).toEqual([
        {
          ...alice,
          reminders: [
            { leadDays: 0, time: '09:00' },
            { leadDays: 14, time: '09:00' },
          ],
        },
      ]);
      yield* setBirthdayReminderOverride({ ...alice, displayName: 'alice', reminders: [] });
      expect(yield* getBirthdayReminderOverrides).toEqual([
        { ...alice, displayName: 'alice', reminders: [] },
      ]);
      yield* setBirthdayReminderOverride({ ...alice, reminders: null });
      expect(yield* getBirthdayReminderOverrides).toEqual([]);
      // Each pass runs on a detached fiber: let them start.
      yield* Effect.yieldNow;
      expect(run).toHaveBeenCalledTimes(3);
      expect(ensurePermission).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });
});

describe('setBirthdayReminderSettings', () => {
  const on: BirthdayReminderSettings = {
    enabled: true,
    reminders: [{ leadDays: 0, time: '09:00' }],
  };

  it.effect('an immediate sink is asked once, as the reminders turn on', () => {
    const { ensurePermission, layer } = birthdaySetup('immediate');
    return Effect.gen(function* () {
      expect(yield* setBirthdayReminderSettings(on)).toEqual({ notificationsGranted: true });
      expect(
        yield* setBirthdayReminderSettings({
          ...on,
          reminders: [
            { leadDays: 0, time: '09:00' },
            { leadDays: 1, time: '09:00' },
          ],
        }),
      ).toEqual({
        notificationsGranted: true,
      });
      expect(ensurePermission).toHaveBeenCalledOnce();
      yield* setBirthdayReminderSettings({ ...on, enabled: false });
      yield* setBirthdayReminderSettings(on);
      expect(ensurePermission).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a declined immediate sink reports notifications off', () => {
    const { layer } = birthdaySetup('immediate', false);
    return Effect.gen(function* () {
      expect(yield* setBirthdayReminderSettings(on)).toEqual({ notificationsGranted: false });
    }).pipe(Effect.provide(layer));
  });

  it.effect('a scheduled sink is asked on every enabled save', () => {
    const { ensurePermission, layer } = birthdaySetup('scheduled');
    return Effect.gen(function* () {
      yield* setBirthdayReminderSettings(on);
      yield* setBirthdayReminderSettings({ ...on, reminders: [{ leadDays: 0, time: '08:00' }] });
      expect(ensurePermission).toHaveBeenCalledTimes(2);
      yield* setBirthdayReminderSettings({ ...on, enabled: false });
      expect(ensurePermission).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(layer));
  });
});

const setTimeZoneSettings = (settings: TimeZoneSettings) =>
  commonBackendHandlers.setTimeZoneSettings(settings) as Effect.Effect<
    void,
    unknown,
    DeviceSettingsRepo | LocalNotifications
  >;

describe('setTimeZoneSettings', () => {
  it.effect('stores the zones and re-plans the notifications, without a prompt', () => {
    const { ensurePermission, layer, run } = birthdaySetup('scheduled');
    return Effect.gen(function* () {
      const settings = { primary: 'Europe/Vienna', zones: ['device', 'Europe/Vienna'] };
      yield* setTimeZoneSettings(settings);
      expect(yield* readTimeZoneSettings).toEqual(settings);
      // The pass runs on a detached fiber: let it start.
      yield* Effect.yieldNow;
      expect(run).toHaveBeenCalledOnce();
      expect(ensurePermission).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });
});

const listPendingOps = commonBackendHandlers.listPendingOps(undefined) as Effect.Effect<
  ReadonlyArray<{
    readonly diff?: ReadonlyArray<PendingOpDiffLine> | undefined;
    readonly id: string;
    readonly title?: string | undefined;
  }>,
  unknown,
  CalendarRepo | DeviceSettingsRepo | PendingOpRepo | TaskRepo
>;

const queueLayer = reposLayer.pipe(
  Layer.provideMerge(Layer.effectDiscard(runMigrations)),
  Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
  Layer.provideMerge(reactivityLayer),
);

const googleAccount = new Account({
  contactsEnabled: false,
  createdAt: 1,
  email: 'nik@example.com',
  id: 'acc-1',
  provider: 'google',
  status: 'ok',
  tasksEnabled: true,
});

const eventRow = (title: string) =>
  new EventRecord({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    endUtc: 2,
    etag: '"e"',
    id: 'evt-1',
    isAllDay: false,
    startUtc: 1,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'pending',
    title,
    updatedAt: 1,
  });
const taskOp = (id: string, kind: PendingOp['kind'], taskId: string, extra = {}) =>
  new PendingOp({
    accountId: 'acc-1',
    attempts: 0,
    calendarId: 'list-1',
    createdAt: 1,
    eventId: taskId,
    id,
    kind,
    nextAttemptAt: 0,
    taskListId: 'list-1',
    ...extra,
  });

describe('listPendingOps', () => {
  it.effect('names a task op by the title it sets, else by its row, else not at all', () =>
    Effect.gen(function* () {
      yield* (yield* AccountRepo).upsert(
        new Account({
          contactsEnabled: false,
          createdAt: 1,
          email: 'nik@nikgraf.com',
          id: 'acc-1',
          provider: 'google',
          status: 'ok',
          tasksEnabled: true,
        }),
      );
      const tasks = yield* TaskRepo;
      yield* tasks.upsertLists(
        [
          new TaskListInfo({
            accountId: 'acc-1',
            id: 'list-1',
            isVisible: true,
            provider: 'google',
            title: 'My Tasks',
          }),
        ],
        1,
      );
      yield* tasks.upsertTasks(
        [
          new TaskRecord({
            accountId: 'acc-1',
            id: 't1',
            listId: 'list-1',
            provider: 'google',
            status: 'needsAction',
            title: 'Pay rent',
            updatedAt: 1,
          }),
        ],
        1,
      );
      const queue = yield* PendingOpRepo;
      yield* queue.enqueue(taskOp('complete', 'completeTask', 't1', { taskStatus: 'completed' }));
      yield* queue.enqueue(taskOp('rename', 'updateTask', 't1', { taskTitle: 'Pay rent today' }));
      yield* queue.enqueue(taskOp('gone', 'completeTask', 'gone-1', { taskStatus: 'completed' }));
      const titles = Object.fromEntries((yield* listPendingOps).map((op) => [op.id, op.title]));
      expect(titles).toEqual({ complete: 'Pay rent', gone: undefined, rename: 'Pay rent today' });
    }).pipe(Effect.provide(queueLayer)),
  );

  it.effect(
    'says what each op does, naming calendars, and lists what an op made from nothing',
    () =>
      Effect.gen(function* () {
        yield* (yield* AccountRepo).upsert(googleAccount);
        yield* (yield* CalendarRepo).upsertMany(
          [
            ['cal-1', 'Work'],
            ['cal-2', 'Home'],
          ].map(
            ([id, summary]) =>
              new CalendarInfo({
                accessRole: 'owner',
                accountId: 'acc-1',
                colorHex: '#3b82f6',
                id: id ?? '',
                isPrimary: id === 'cal-1',
                isVisible: true,
                provider: 'google',
                summary: summary ?? '',
                timeZone: 'UTC',
              }),
          ),
        );
        const queue = yield* PendingOpRepo;
        const base = { accountId: 'acc-1', attempts: 0, calendarId: 'cal-1', nextAttemptAt: 0 };
        yield* queue.enqueue(
          new PendingOp({
            ...base,
            beforePayload: eventRow('Standup'),
            createdAt: 1,
            eventId: 'evt-1',
            id: 'edit',
            kind: 'update',
            payload: eventRow('Standup (moved)'),
          }),
        );
        // An occurrence whose override the edit made: Google has none of it.
        yield* queue.enqueue(
          new PendingOp({
            ...base,
            beforePayload: null,
            createdAt: 2,
            eventId: 'evt-1_20260702T090000Z',
            id: 'made',
            kind: 'update',
            payload: eventRow('Standup (moved)'),
          }),
        );
        yield* queue.enqueue(
          new PendingOp({
            ...base,
            createdAt: 3,
            eventId: 'evt-1',
            id: 'move',
            kind: 'move',
            targetCalendarId: 'cal-2',
          }),
        );
        const diffs = Object.fromEntries((yield* listPendingOps).map((op) => [op.id, op.diff]));
        expect(diffs['edit']).toEqual([
          { after: 'Standup (moved)', before: 'Standup', label: 'Title' },
        ]);
        expect(diffs['made']?.[0]).toEqual({
          after: 'Standup (moved)',
          before: null,
          label: 'Title',
        });
        expect(diffs['move']).toEqual([{ after: 'Home', before: 'Work', label: 'Calendar' }]);
      }).pipe(Effect.provide(queueLayer)),
  );
  it.effect("a parked change is shown with its own fields, not an earlier one's too", () =>
    // Review (Opus, round 4): two changes of one event queued in order, the
    // second parked. Its version holds the first one's title as well; the
    // banner showed that title as part of the choice, and "theirs" left it
    // queued all the same.
    Effect.gen(function* () {
      yield* (yield* AccountRepo).upsert(googleAccount);
      const queue = yield* PendingOpRepo;
      const base = { accountId: 'acc-1', attempts: 0, calendarId: 'cal-1', nextAttemptAt: 0 };
      const copy = new EventRecord({ ...eventRow('Standup'), syncStatus: 'synced' });
      const renamed = eventRow('Standup (renamed)');
      yield* queue.enqueue(
        new PendingOp({
          ...base,
          beforePayload: copy,
          createdAt: 1,
          eventId: 'evt-1',
          id: 'rename',
          kind: 'update',
          payload: renamed,
        }),
      );
      yield* queue.enqueue(
        new PendingOp({
          ...base,
          beforePayload: copy,
          conflictAt: 5,
          createdAt: 2,
          eventId: 'evt-1',
          id: 'place',
          kind: 'update',
          payload: new EventRecord({ ...renamed, location: 'Room 4' }),
        }),
      );
      const listed = (yield* listPendingOps) as ReadonlyArray<{
        readonly conflict?: { readonly mine?: EventRecord };
        readonly diff?: ReadonlyArray<PendingOpDiffLine>;
        readonly id: string;
      }>;
      const place = listed.find((op) => op.id === 'place');
      expect([place?.conflict?.mine?.title, place?.conflict?.mine?.location]).toEqual([
        'Standup',
        'Room 4',
      ]);
      expect(place?.diff?.map((line) => line.label)).toEqual(['Location']);
    }).pipe(Effect.provide(queueLayer)),
  );
});
