import {
  Account,
  AccountSyncStatus,
  addDaysToPlainDate,
  APPLE_CALENDAR_ACCOUNT_ID,
  APPLE_REMINDERS_ACCOUNT_ID,
  AppBackendRpcs,
  backendMethodNames,
  BackendError,
  mapToBackendError,
  plainDateToUtcMs,
  type BackendHandlers,
  type BackendMethodName,
  type BackendPayload,
  type BackendSuccess,
  birthdaysInRange,
  pendingOpDiff,
  type TaskRecord,
  contactsNamed,
  rankContacts,
  withPeopleMet,
} from '@calendar/core';
import { AppleCalendarClient } from '@calendar/apple-calendar';
import { ContactsClient, contactsReadable } from '@calendar/contacts';
import {
  AccountRepo,
  BirthdayRepo,
  CalendarRepo,
  ContactRepo,
  DeviceSettingsRepo,
  EventRepo,
  LocationGeoRepo,
  PendingOpRepo,
  SyncStateRepo,
  TaskRepo,
} from '@calendar/db';
import { GeoClient } from '@calendar/geo';
import { GoogleCalendarClient, TokenManager, TokenStore } from '@calendar/google';
import { RemindersClient } from '@calendar/reminders';
import { Clock, Effect, Queue, Stream } from 'effect';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { askCalendar } from './ask.ts';
import { loadMergedBirthdays } from './birthdays.ts';
import { DeviceContacts } from './deviceContacts.ts';
import { loadDictationVocabulary } from './dictationVocabulary.ts';
import { loadRecentEvents } from './recentEvents.ts';
import { loadEventsInRange, loadEventsInRangeOrFail } from './eventsInRange.ts';
import { loadInvitations } from './invitations.ts';
import { LocalNotifications } from './localNotifications.ts';
import {
  readBirthdayReminderOverrides,
  readBirthdayReminderSettings,
  readEventNotificationSettings,
  readNewEventSettings,
  readOnboarding,
  readPrimaryTimeZone,
  readTaskNotificationSettings,
  readTimeZoneSettings,
  readViewPreferences,
  updateOnboarding,
  writeNewEventSettings,
  writeViewPreferences,
} from './deviceSettings.ts';
import { NotificationSink } from './notificationSink.ts';
import {
  applyBirthdayReminderOverride,
  applyBirthdayReminderSettings,
  applyEventNotificationSettings,
  applyTaskNotificationSettings,
  applyTimeZoneSettings,
} from './notificationSettings.ts';
import { SyncEngine } from './engine.ts';
import { clearPendingVisibility } from './importedVisibility.ts';
import { locationHandlers } from './locationHandlers.ts';
import { ownVersion } from './heldEvents.ts';
import { type ConfirmSourceLossError, EventMutations } from './mutations.ts';
import { PlatformSettings } from './platformSettings.ts';
import { searchCalendar } from './search.ts';
import { SearchIndex } from './searchIndex.ts';
import { buildSettingsDocument } from './settingsExport.ts';
import { Mirrors } from './mirrors.ts';
import { importSettings, previewSettingsImport } from './settingsImport.ts';

/** Suggestions shown at once. */
const DEFAULT_SEARCH_LIMIT = 8;

/**
 * Everyone a guest lookup can offer — both address books and the people
 * on a year of events (`withPeopleMet`) — and how often and how lately
 * each was met, which orders them. Ranked whole, never a page cut first:
 * an alphabetical page of candidates would drop the person met most.
 */
const guestCandidates = Effect.gen(function* () {
  const google = yield* (yield* ContactRepo).listAll;
  const device = yield* (yield* DeviceContacts).list;
  const { met } = yield* loadRecentEvents;
  return { candidates: withPeopleMet([...google, ...device], met), met };
});

export type CommonBackendServices =
  | AccountRepo
  | AppleCalendarClient
  | AppleCalendarEvents
  | LocalNotifications
  | Mirrors
  | BirthdayRepo
  | CalendarRepo
  | ContactRepo
  | ContactsClient
  | DeviceContacts
  | DeviceSettingsRepo
  | EventMutations
  | EventRepo
  | GeoClient
  // The calendar list's client, for a calendar an agent asks for (createCalendar).
  | GoogleCalendarClient
  | LocationGeoRepo
  | NotificationSink
  | PendingOpRepo
  | PlatformSettings
  | RemindersClient
  | SearchIndex
  | SyncEngine
  | SyncStateRepo
  | TaskRepo
  | TokenManager
  // Read only, for the scopes a new calendar needs (createCalendar). Token
  // writes go through the TokenManager.
  | TokenStore;

/**
 * The question goes to the client as it is to be shown: the RPC boundary
 * would otherwise put the error's name in front of it.
 */
const askFirst = (error: ConfirmSourceLossError) =>
  Effect.fail(BackendError.make({ message: error.message, tag: error._tag }));

/**
 * The platform-independent AppBackend handlers. Platforms add `addAccount`
 * (the OAuth code-acquisition step differs) on top of these.
 */
export const commonBackendHandlers = {
  ...locationHandlers,

  ask: ({ answer, query, timeZone }) => askCalendar(answer, query, timeZone),

  completeTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.completeTask(params);
    }),

  createMirrorCalendar: ({ target }) =>
    Effect.flatMap(Mirrors, (mirrors) =>
      mirrors.createCalendar(target).pipe(
        // The tag tells the UI apart a scope that is missing from a failure.
        Effect.mapError((error) =>
          BackendError.make({ message: error.message, tag: error.reason }),
        ),
      ),
    ),

  deleteMirror: ({ id, removeCopies }) =>
    Effect.flatMap(Mirrors, (mirrors) => mirrors.remove(id, removeCopies)),

  listMirrors: () => Effect.flatMap(Mirrors, (mirrors) => mirrors.list),

  previewMirror: ({ definition }) =>
    Effect.flatMap(Mirrors, (mirrors) => mirrors.preview(definition)),

  runMirrorsNow: () => Effect.flatMap(Mirrors, (mirrors) => mirrors.run({ force: true })),

  saveMirror: ({ definition }) => Effect.flatMap(Mirrors, (mirrors) => mirrors.save(definition)),

  setMirrorEnabled: ({ enabled, id }) =>
    Effect.flatMap(Mirrors, (mirrors) => mirrors.setEnabled(id, enabled)),

  // Asks for Contacts access (the OS prompt when undetermined) and loads
  // the address book into the typeahead cache on grant. A refusal resolves
  // to false; a failed request remains an error. iOS may already have asked
  // before initializing the backend, so reuse an existing grant.
  connectContacts: () =>
    Effect.gen(function* () {
      const contactsClient = yield* ContactsClient;
      const status = yield* contactsClient.status;
      const granted = contactsReadable(status) || (yield* contactsClient.requestAccess);
      if (granted) {
        yield* (yield* DeviceContacts).refresh;
      }
      return { granted };
    }),

  // Asks EventKit for events access (the OS prompt when undetermined; a
  // separate grant from Reminders). On grant the synthetic Apple Calendar
  // account appears and a sync mirrors its calendars; events are read live.
  connectAppleCalendar: () =>
    Effect.gen(function* () {
      const client = yield* AppleCalendarClient;
      // An existing grant does not prompt again; the bridge resets its
      // store after a grant made in Settings.
      const granted = yield* client.requestAccess;
      if (!granted) {
        return { granted: false };
      }
      const accountRepo = yield* AccountRepo;
      const existing = yield* accountRepo.get(APPLE_CALENDAR_ACCOUNT_ID);
      yield* accountRepo.upsert(
        Account.make({
          contactsEnabled: false,
          createdAt: existing?.createdAt ?? (yield* Clock.currentTimeMillis),
          displayName: 'Apple Calendar',
          email: '',
          id: APPLE_CALENDAR_ACCOUNT_ID,
          provider: 'apple',
          status: 'ok',
          tasksEnabled: false,
        }),
      );
      yield* (yield* SyncEngine).requestSync;
      return { granted: true };
    }),

  // Asks EventKit (the OS prompt when undetermined); on grant the synthetic
  // Apple account appears and a sync fills its lists. Denied leaves no trace
  // — the Settings row keeps offering the ask.
  connectReminders: () =>
    Effect.gen(function* () {
      const remindersClient = yield* RemindersClient;
      // An existing grant does not prompt again. Keep this call: the native
      // bridge resets EventKit's store after a grant made in Settings.
      const granted = yield* remindersClient.requestAccess;
      if (!granted) {
        return { granted: false };
      }
      const accountRepo = yield* AccountRepo;
      const existing = (yield* accountRepo.list).find(
        (account) => account.id === APPLE_REMINDERS_ACCOUNT_ID,
      );
      yield* accountRepo.upsert(
        Account.make({
          contactsEnabled: false,
          createdAt: existing?.createdAt ?? (yield* Clock.currentTimeMillis),
          displayName: 'Apple Reminders',
          email: '',
          id: APPLE_REMINDERS_ACCOUNT_ID,
          provider: 'apple',
          status: 'ok',
          tasksEnabled: true,
        }),
      );
      yield* (yield* SyncEngine).requestSync;
      return { granted: true };
    }),

  contactsNamed: ({ name }) =>
    Effect.map(guestCandidates, ({ candidates, met }) => contactsNamed(name, candidates, met)),

  convertEventToTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.convertEventToTask(params);
    }),

  convertTaskToEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.convertTaskToEvent(params);
    }),

  createEvent: (draft) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.createEvent(draft);
    }),

  createTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.createTask(params);
    }),

  deleteEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.deleteEvent(params);
    }),

  deleteRecurring: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.deleteRecurring(params);
    }),

  deleteTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.deleteTask(params);
    }),

  dictationVocabulary: () => loadDictationVocabulary,

  discardPendingOp: ({ confirmSourceLoss, opId }) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations
        .discardPendingOp(opId, { confirmSourceLoss })
        .pipe(Effect.catchTag('ConfirmSourceLossError', askFirst));
    }),

  exportSettings: () => buildSettingsDocument,

  getBirthdayReminderOverrides: () => readBirthdayReminderOverrides,

  getBirthdayReminderSettings: () => readBirthdayReminderSettings,

  getBirthdaysInRange: ({ endDate, startDate }) =>
    Effect.map(loadMergedBirthdays, (records) => birthdaysInRange(records, startDate, endDate)),

  getEvent: ({ accountId, calendarId, eventId }) =>
    Effect.gen(function* () {
      const eventRepo = yield* EventRepo;
      return yield* eventRepo.getById(accountId, calendarId, eventId);
    }),

  getEventNotificationSettings: () => readEventNotificationSettings,

  getEventsInRange: ({ rangeEndUtc, rangeStartUtc, strictApple }) =>
    strictApple === true
      ? loadEventsInRangeOrFail(rangeStartUtc, rangeEndUtc)
      : loadEventsInRange(rangeStartUtc, rangeEndUtc),

  getInvitations: ({ timeZone }) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* loadInvitations(now, timeZone);
    }),

  getNewEventSettings: () => readNewEventSettings,

  getOnboarding: () => readOnboarding,

  getOverdueTasks: ({ before }) =>
    Effect.gen(function* () {
      const taskRepo = yield* TaskRepo;
      return yield* taskRepo.getOverdue(before);
    }),

  // Google ids belong to their list. Only EventKit's stable reminder id
  // can follow a move by looking on another list.
  getTask: ({ accountId, listId, taskId }) =>
    Effect.gen(function* () {
      const repo = yield* TaskRepo;
      const original = yield* repo.get(accountId, listId, taskId);
      if (original) {
        return original;
      }
      const currentId = yield* repo.resolveCreatedId(accountId, listId, taskId);
      // A create alias belongs to this list. Another Google list may have
      // an unrelated task with the same server id; it is not this task moved.
      if (currentId !== taskId) {
        return (yield* repo.get(accountId, listId, currentId)) ?? null;
      }
      const moved = yield* repo.findById(accountId, taskId);
      return moved?.provider === 'apple' ? moved : null;
    }),
  getTaskNotificationSettings: () => readTaskNotificationSettings,
  getTasksInRange: ({ endDate, startDate }) =>
    Effect.gen(function* () {
      const taskRepo = yield* TaskRepo;
      // What the calendar draws inside the window: tasks due in it, open
      // undated ones (on today) and completions that sit on the day they
      // were completed. The completion query is a day wider on both
      // sides, since the views place by their own zone
      // (`taskCalendarDate`); partitionCalendarTasks drops the doubles.
      const [due, undated, completed] = yield* Effect.all(
        [
          taskRepo.getWindow(startDate, endDate),
          taskRepo.getUndatedOpen,
          taskRepo.getCompletedBetween(
            plainDateToUtcMs(addDaysToPlainDate(startDate, -1)),
            plainDateToUtcMs(addDaysToPlainDate(endDate, 2)),
          ),
        ],
        { concurrency: 1 },
      );
      return [...due, ...undated, ...completed];
    }),

  getTimeZoneSettings: () => readTimeZoneSettings,

  getViewPreferences: () => readViewPreferences,

  importSettings: ({ document }) => importSettings(document),

  listAccounts: () =>
    Effect.gen(function* () {
      const accountRepo = yield* AccountRepo;
      return yield* accountRepo.list;
    }),

  listCalendars: ({ accountId }) =>
    Effect.gen(function* () {
      const calendarRepo = yield* CalendarRepo;
      return yield* calendarRepo.list(accountId);
    }),

  listPendingOps: () =>
    Effect.gen(function* () {
      const pendingOps = yield* PendingOpRepo;
      const taskRepo = yield* TaskRepo;
      const ops = yield* pendingOps.listAll;
      // A task op carries no payload: its subject is the title it sets, or
      // the local row's — for a queued move, the row already in the target.
      // Without one the list showed Google's task id.
      const titles = yield* Effect.forEach(
        ops,
        (op) =>
          op.payload !== undefined || op.taskTitle !== undefined || op.taskListId === undefined
            ? Effect.succeed(op.payload?.title ?? op.taskTitle)
            : Effect.map(
                taskRepo.get(op.accountId, op.targetTaskListId ?? op.taskListId, op.eventId),
                (task) => task?.title,
              ),
        { concurrency: 1 },
      );
      // The diff is computed here, not shipped as records: the list is
      // re-read on every drain step, and the UIs only render lines.
      const calendars = yield* (yield* CalendarRepo).list();
      const taskLists = yield* taskRepo.listLists();
      const timeZone = yield* readPrimaryTimeZone;
      // Google's copy of each held task: what a task change is shown against.
      const copies = new Map<string, TaskRecord>();
      for (const accountId of new Set(
        ops.filter((op) => op.taskListId !== undefined).map((op) => op.accountId),
      )) {
        for (const copy of yield* taskRepo.listCopies(accountId)) {
          copies.set(`${accountId}:${copy.id}`, copy);
        }
      }
      // The tasks a reorder names: its old and new parent, the sibling it follows.
      const named = new Map<string, string>();
      for (const op of ops) {
        const listId = op.taskListId;
        if (op.kind !== 'reorderTask' || listId === undefined) {
          continue;
        }
        const before = copies.get(`${op.accountId}:${op.eventId}`)?.parentId;
        for (const id of [op.taskParent, op.taskPrevious, before]) {
          const key = id === undefined ? undefined : `${op.accountId}:${listId}:${id}`;
          if (id !== undefined && key !== undefined && !named.has(key)) {
            const task = yield* taskRepo.get(op.accountId, listId, id);
            if (task) {
              named.set(key, task.title);
            }
          }
        }
      }
      const context = {
        calendarName: (accountId: string, calendarId: string) =>
          calendars.find(
            (calendar) => calendar.accountId === accountId && calendar.id === calendarId,
          )?.summary,
        taskBefore: (accountId: string, taskId: string) => copies.get(`${accountId}:${taskId}`),
        taskListName: (accountId: string, taskListId: string) =>
          taskLists.find((list) => list.accountId === accountId && list.id === taskListId)?.title,
        taskTitle: (accountId: string, taskListId: string, taskId: string) =>
          named.get(`${accountId}:${taskListId}:${taskId}`),
        timeZone,
      };
      return ops.map((op, index) => {
        const diff = pendingOpDiff(op, context);
        return {
          accountId: op.accountId,
          attempts: op.attempts,
          calendarId: op.calendarId,
          createdAt: op.createdAt,
          eventId: op.eventId,
          id: op.id,
          kind: op.kind,
          nextAttemptAt: op.nextAttemptAt,
          ...(op.conflictAt === undefined
            ? {}
            : {
                conflict: {
                  at: op.conflictAt,
                  ...(op.payload === undefined ? {} : { mine: ownVersion(op) ?? op.payload }),
                  theirs: op.beforePayload ?? null,
                },
              }),
          ...(diff === undefined ? {} : { diff }),
          ...(op.discarded === true ? { discarded: true } : {}),
          ...(op.lastError === undefined ? {} : { lastError: op.lastError }),
          ...(titles[index] === undefined ? {} : { title: titles[index] }),
        };
      });
    }),

  listSyncStatus: () =>
    Effect.gen(function* () {
      const accounts = yield* (yield* AccountRepo).list;
      const summaries = yield* (yield* SyncStateRepo).summarizeEvents;
      const counts = yield* (yield* EventRepo).countByAccount;
      const importing = new Map(summaries.map((row) => [row.accountId, row.importing]));
      const eventCount = new Map(counts.map((row) => [row.accountId, row.eventCount]));
      return accounts.map((account) =>
        AccountSyncStatus.make({
          accountId: account.id,
          eventCount: eventCount.get(account.id) ?? 0,
          importing: (importing.get(account.id) ?? 0) > 0,
        }),
      );
    }),

  listTaskLists: () =>
    Effect.gen(function* () {
      const taskRepo = yield* TaskRepo;
      return yield* taskRepo.listLists();
    }),

  moveEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(params);
    }),

  moveTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.moveTask(params);
    }),

  previewDeleteTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewDeleteTask(params);
    }),

  previewEventToTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewEventToTask(params);
    }),

  previewMove: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewMove(params);
    }),

  previewMoveTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewMoveTask(params);
    }),

  previewSeriesEdit: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewSeriesEdit(params);
    }),

  previewSettingsImport: ({ document }) => previewSettingsImport(document),

  previewTaskToEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      return yield* mutations.previewTaskToEvent(params);
    }),

  removeAccount: ({ accountId, confirmSourceLoss }) =>
    Effect.gen(function* () {
      const accountRepo = yield* AccountRepo;
      const account = (yield* accountRepo.list).find((candidate) => candidate.id === accountId);
      // Its queued ops go with it: the sources of its queued copies stay.
      // First: an Apple source EventKit will not take back keeps the
      // account as it was, signed in, its copy still queued.
      // One whose calendar or list is gone asks first (ConfirmSourceLossError).
      yield* (yield* EventMutations)
        .releaseAccountCopies(accountId, { confirmSourceLoss })
        .pipe(Effect.catchTag('ConfirmSourceLossError', askFirst));
      if (account?.provider !== 'apple') {
        // The Apple accounts hold no tokens; their data is the cascade below.
        // Through the manager: a refresh in flight would restore them.
        yield* (yield* TokenManager).removeTokens(accountId);
      }
      yield* accountRepo.remove(accountId);
      if (account) {
        // Preferences an import parked for it would otherwise keep the
        // account in the exported document.
        yield* clearPendingVisibility(account);
      }
      if (accountId === APPLE_CALENDAR_ACCOUNT_ID) {
        // Its events are not in the cascade (never stored): repaint the views.
        yield* (yield* AppleCalendarEvents).invalidate;
      }
    }),

  reorderTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.reorderTask(params);
    }),

  resolveConflict: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.resolveConflict(params);
    }),

  respondToEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.respondToEvent(params);
    }),

  search: ({ query, timeZone }) => searchCalendar(query, timeZone),

  searchContacts: ({ limit, query }) =>
    query.trim() === ''
      ? Effect.succeed([])
      : Effect.map(guestCandidates, ({ candidates, met }) =>
          rankContacts(query, candidates, limit ?? DEFAULT_SEARCH_LIMIT, met),
        ),

  setBirthdayReminderOverride: (input) => applyBirthdayReminderOverride(input),

  // Saves, asks for permission and reschedules — see notificationSettings.ts.
  setBirthdayReminderSettings: (settings) => applyBirthdayReminderSettings(settings),

  setCalendarColor: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.setCalendarColor(params);
    }),

  setCalendarVisible: ({ accountId, calendarId, isVisible }) =>
    Effect.gen(function* () {
      const calendarRepo = yield* CalendarRepo;
      // setVisible invalidates the event views too, which is what repaints
      // an Apple calendar's read-through events.
      yield* calendarRepo.setVisible(accountId, calendarId, isVisible);
    }),

  setEventNotificationSettings: (settings) => applyEventNotificationSettings(settings),

  setNewEventSettings: (settings) => writeNewEventSettings(settings),

  setTaskListVisible: ({ accountId, isVisible, taskListId }) =>
    Effect.gen(function* () {
      const taskRepo = yield* TaskRepo;
      yield* taskRepo.setListVisible(accountId, taskListId, isVisible);
    }),

  setTaskNotificationSettings: (settings) => applyTaskNotificationSettings(settings),
  setTimeZoneSettings: (settings) => applyTimeZoneSettings(settings),

  setViewPreferences: (preferences) => writeViewPreferences(preferences),

  syncNow: () =>
    Effect.gen(function* () {
      const engine = yield* SyncEngine;
      yield* engine.syncAll;
    }),

  updateEvent: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.updateEvent(params);
    }),

  updateOnboarding: (change) => updateOnboarding(change),
  updateRecurring: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.updateRecurring(params);
    }),

  updateTask: (params) =>
    Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.updateTask(params);
    }),
} satisfies Omit<BackendHandlers<CommonBackendServices>, 'addAccount'>;

/**
 * Builds the AppBackend rpc handlers layer from platform pieces: the full
 * handler record (common + platform addAccount) and the invalidation feed.
 * Handler errors are normalized to the declared BackendError schema so they
 * cross the rpc boundary as typed failures instead of defects.
 */
export const makeAppBackendLayer = <E, R>(options: {
  readonly handlers: {
    readonly [M in BackendMethodName]: (
      payload: BackendPayload<M>,
    ) => Effect.Effect<BackendSuccess<M>, E, R>;
  };
  readonly subscribeInvalidations: (listener: (keys: ReadonlyArray<string>) => void) => () => void;
}) => {
  // Request/response methods are all the same shape — normalize errors and
  // delegate. Derived from the group so adding an rpc means adding only its
  // handler (BackendHandlers stays exhaustively typed); the cast reassembles
  // the per-method entries into the mapped record.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Object.fromEntries cannot type a record keyed by a mapped union; each entry is built from the same `name`.
  const methods = Object.fromEntries(
    backendMethodNames.map((name) => [
      name,
      (payload: never) => mapToBackendError(options.handlers[name](payload)),
    ]),
  ) as {
    [M in BackendMethodName]: (
      payload: BackendPayload<M>,
    ) => Effect.Effect<BackendSuccess<M>, BackendError, R>;
  };
  return AppBackendRpcs.toLayer({
    ...methods,
    invalidations: () =>
      Stream.callback<ReadonlyArray<string>>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            options.subscribeInvalidations((keys) => {
              Queue.offerUnsafe(queue, keys);
            }),
          ),
          (unsubscribe) => Effect.sync(() => unsubscribe()),
        ),
      ),
  });
};
