import {
  Account,
  AppBackendRpcs,
  BackendError,
  type BackendHandlers,
  EMPTY_SEARCH_RESULTS,
} from '@calendar/core';
import { makeInvalidationBus } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Effect, Fiber, Layer, Option, Schema, Stream } from 'effect';
import { RpcClient, RpcSerialization, RpcServer } from 'effect/rpc';
import { describe } from 'vite-plus/test';
import { makeAppBackendLayer } from './backendHandlers.ts';
import { duplexClientProtocol, duplexServerProtocol, type RpcFrame } from './rpcDuplex.ts';

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'nik@example.com',
  id: 'acc-1',
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});

/** In-memory frame pair connecting the client and server protocols. */
const makeFramePair = () => {
  let toServer: ((clientId: number, data: RpcFrame) => void) | undefined;
  let toClient: ((data: RpcFrame) => void) | undefined;
  return {
    client: {
      onFrame: (listener: (data: RpcFrame) => void) => {
        toClient = listener;
      },
      send: (data: RpcFrame) => toServer?.(1, data),
    },
    server: {
      onDisconnect: () => {},
      onFrame: (listener: (clientId: number, data: RpcFrame) => void) => {
        toServer = listener;
      },
      send: (_clientId: number, data: RpcFrame) => toClient?.(data),
    },
  };
};

class NotStubbed extends Schema.TaggedError<NotStubbed, { readonly brand: unique symbol }>()(
  'NotStubbed',
  {
    message: Schema.String,
  },
) {}

const notStubbed = () => Effect.fail(NotStubbed.make({ message: 'not stubbed' }));

const stubHandlers: BackendHandlers = {
  addAccount: notStubbed,
  ask: notStubbed,
  clearLocationCache: () => Effect.void,
  completeTask: () => Effect.void,
  connectAppleCalendar: () => Effect.succeed({ granted: false }),
  connectContacts: () => Effect.succeed({ granted: false }),
  connectReminders: () => Effect.succeed({ granted: false }),
  contactsNamed: () => Effect.succeed([]),
  convertEventToTask: notStubbed,
  convertTaskToEvent: notStubbed,
  createCalendar: notStubbed,
  createEvent: notStubbed,
  createTask: notStubbed,
  deleteEvent: () => Effect.void,
  deleteMirror: notStubbed,
  deleteRecurring: () => Effect.void,
  deleteTask: () => Effect.void,
  dictationVocabulary: () => Effect.succeed({ people: [], places: [] }),
  discardPendingOp: () => Effect.void,
  dismissRejectedChanges: () => Effect.void,
  exportSettings: () => Effect.succeed({ version: 1 as const }),
  getBirthdayPeople: () => Effect.succeed({ birthdays: [], without: [] }),
  getBirthdayReminderOverrides: () => Effect.succeed([]),
  getBirthdayReminderSettings: () =>
    Effect.succeed({ enabled: false, reminders: [{ leadDays: 0, time: '09:00' }] }),
  getBirthdaysInRange: () => Effect.succeed([]),
  getEvent: () => Effect.succeed(null),
  getEventNotificationSettings: () =>
    Effect.succeed({ enabled: true, includeAppleCalendar: false }),
  getEventsInRange: () => Effect.succeed([]),
  getGoogleRequestCounts: () => Effect.succeed([]),
  getInvitations: () => Effect.succeed([]),
  getNewEventSettings: () => Effect.succeed({ calendar: 'lastUsed' as const }),
  getOnboarding: () => Effect.succeed({ card: 'expanded' as const, lessons: {} }),
  getOverdueTasks: () => Effect.succeed([]),
  getTask: () => Effect.succeed(null),
  getTaskNotificationSettings: () =>
    Effect.succeed({ enabled: true, includeAppleReminders: true, time: '09:00' }),
  getTasksInRange: () => Effect.succeed([]),
  getTimeZoneSettings: () => Effect.succeed({ primary: 'device', zones: ['device'] }),
  getViewPreferences: () => Effect.succeed({ allDayLaneCollapsed: false }),
  importSettings: notStubbed,
  listAccounts: () => Effect.succeed([account]),
  listCalendars: () => Effect.succeed([]),
  listMirrors: () => Effect.succeed([]),
  listPendingOps: () => Effect.succeed([]),
  listRejectedChanges: () => Effect.succeed([]),
  listSyncStatus: () => Effect.succeed([]),
  listTaskLists: () => Effect.succeed([]),
  mapSnapshot: notStubbed,
  moveEvent: () => Effect.void,
  moveTask: notStubbed,
  placeCandidates: () => Effect.succeed([]),
  previewDeleteTask: notStubbed,
  previewEventToTask: notStubbed,
  previewMirror: notStubbed,
  previewMove: notStubbed,
  previewMoveTask: notStubbed,
  previewSeriesEdit: notStubbed,
  previewSettingsImport: notStubbed,
  previewTaskToEvent: notStubbed,
  removeAccount: () => Effect.void,
  removeCalendar: notStubbed,
  renameCalendar: notStubbed,
  reorderTask: () => Effect.void,
  resolveConflict: () => Effect.void,
  resolveLocation: () => Effect.succeed(null),
  respondToEvent: () => Effect.void,
  runMirrorsNow: () => Effect.void,
  saveMirror: notStubbed,
  search: () => Effect.succeed(EMPTY_SEARCH_RESULTS),
  searchContacts: () => Effect.succeed([]),
  searchPlaces: () => Effect.succeed([]),
  setBirthdayReminderOverride: () => Effect.void,
  setBirthdayReminderSettings: () => Effect.succeed({ notificationsGranted: true }),
  setCalendarColor: () => Effect.void,
  setCalendarVisible: () => Effect.void,
  setEventNotificationSettings: () => Effect.succeed({ notificationsGranted: true }),
  setMirrorEnabled: notStubbed,
  setNewEventSettings: notStubbed,
  setTaskListVisible: () => Effect.void,
  setTaskNotificationSettings: () => Effect.succeed({ notificationsGranted: true }),
  setTimeZoneSettings: () => Effect.void,
  setViewPreferences: () => Effect.void,
  syncNow: notStubbed,
  updateEvent: () => Effect.void,
  updateOnboarding: () => Effect.void,
  updateRecurring: () => Effect.void,
  updateTask: () => Effect.void,
};

const makeHarness = () => {
  const bus = makeInvalidationBus();
  const pair = makeFramePair();
  const serverLayer = RpcServer.layer(AppBackendRpcs, {
    disableFatalDefects: true,
  }).pipe(
    Layer.provide(
      makeAppBackendLayer({
        handlers: stubHandlers,
        subscribeInvalidations: bus.subscribe,
      }),
    ),
    Layer.provide(duplexServerProtocol(pair.server)),
    Layer.provide(RpcSerialization.layerNdjson),
  );
  const clientLayer = duplexClientProtocol(pair.client).pipe(
    Layer.provide(RpcSerialization.layerNdjson),
  );
  return { bus, clientLayer, serverLayer };
};

describe('AppBackend rpc bridge', () => {
  it.effect('round-trips a request/response through serialization', () => {
    const { clientLayer, serverLayer } = makeHarness();
    return Effect.gen(function* () {
      const client = yield* RpcClient.make(AppBackendRpcs);
      const accounts = yield* client.listAccounts(undefined);
      expect(accounts).toHaveLength(1);
      // Schema round-trip reconstructs the class instance.
      expect(accounts[0]).toBeInstanceOf(Account);
      expect(accounts[0]!.email).toBe('nik@example.com');
    }).pipe(Effect.provide([clientLayer, serverLayer]));
  });

  it.effect('normalizes handler failures to typed BackendError', () => {
    const { clientLayer, serverLayer } = makeHarness();
    return Effect.gen(function* () {
      const client = yield* RpcClient.make(AppBackendRpcs);
      const error = yield* client.syncNow(undefined).pipe(Effect.flip);
      expect(error).toBeInstanceOf(BackendError);
      expect(error.message).toContain('not stubbed');
    }).pipe(Effect.provide([clientLayer, serverLayer]));
  });

  it.effect('streams invalidation keys to the client', () => {
    const { bus, clientLayer, serverLayer } = makeHarness();
    return Effect.gen(function* () {
      const client = yield* RpcClient.make(AppBackendRpcs);
      const firstBatch = yield* Effect.forkChild(Stream.runHead(client.invalidations(undefined)));
      // Give the stream subscription a beat to reach the server.
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)));
      bus.publish(['accounts', 'events:cal-1']);
      const result = yield* Fiber.join(firstBatch);
      expect(Option.getOrThrow(result)).toEqual(['accounts', 'events:cal-1']);
    }).pipe(Effect.provide([clientLayer, serverLayer]));
  });
});
