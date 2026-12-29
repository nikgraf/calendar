import { Cause, Context, Effect, Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { BirthdayPeople } from './birthdays/people.ts';
import {
  BirthdayReminder,
  BirthdayReminderOverrides,
  BirthdayReminderSettings,
} from './birthdays/reminders.ts';
import { EventToTaskPreview, TaskToEventLoss } from './editor/convertLoss.ts';
import { MoveLoss } from './editor/moveLoss.ts';
import { SeriesEditLoss } from './editor/seriesEditLoss.ts';
import { TaskMoveLoss } from './editor/taskMoveLoss.ts';
import { errorMessage } from './failureText.ts';
import { Invitation } from './invitations.ts';
import { PlaceCandidate } from './geo/candidates.ts';
import { PlaceSuggestion } from './geo/location.ts';
import { GoogleRequestDay } from './googleRequests.ts';
import { MirrorCalendarRef, MirrorDefinition } from './mirror/definition.ts';
import { MirrorPreview, MirrorView } from './mirror/status.ts';
import { EventNotificationSettings, TaskNotificationSettings } from './notifications/settings.ts';
import { AskAnswer, AskResult } from './search/ask.ts';
import { SearchQuery } from './search/query.ts';
import { SearchResults } from './search/results.ts';
import { NewEventSettings, SettingsDocument, SettingsImportSummary } from './settingsDocument.ts';
import { AccountSyncStatus } from './syncStatus.ts';
import {
  Account,
  BirthdayOccurrence,
  CalendarInfo,
  CalendarRemoval,
  Contact,
  EventRecord,
  EventReminders,
  EventTransparency,
  EventVisibility,
  GeoLocation,
  TaskListInfo,
  TaskPriority,
  TaskRecord,
  TaskRecurrence,
  TaskStatus,
} from './types.ts';
import { TimeZoneSettings } from './timeZoneSettings.ts';
import { OnboardingChange, OnboardingState } from './onboarding.ts';
import { ViewPreferences } from './viewPreferences.ts';

/**
 * The platform seam: every UI talks to the backend exclusively through this
 * Schema-typed rpc group. iOS wraps the handlers in-process (no serialization
 * hop); Electron serves it from the main process over an IPC transport.
 */

/** A guest as the editor names them; response status is Google's to assign. */
export const AttendeeInput = Schema.Struct({
  displayName: Schema.optional(Schema.String),
  email: Schema.String,
});
export type AttendeeInput = typeof AttendeeInput.Type;

export const EventDraft = Schema.Struct({
  accountId: Schema.String,
  /** Guests to invite; the organizer is added by Google on insert. */
  attendees: Schema.optional(Schema.Array(AttendeeInput)),
  calendarId: Schema.String,
  description: Schema.optional(Schema.String),
  /** All-day drafts use dates; timed drafts use epochs + zone. */
  endDate: Schema.optional(Schema.String),
  endUtc: Schema.Finite,
  /** Coordinates for `location` (from the place picker); dropped unless they match it. */
  geo: Schema.optional(GeoLocation),
  isAllDay: Schema.Boolean,
  location: Schema.optional(Schema.String),
  /** RFC 5545 lines (RRULE/...) to create the event as a recurring master. */
  recurrence: Schema.optional(Schema.Array(Schema.String)),
  /** Absent = the calendar's default (Google) / no alarms (Apple). */
  reminders: Schema.optional(EventReminders),
  startDate: Schema.optional(Schema.String),
  startTimeZone: Schema.optional(Schema.String),
  startUtc: Schema.Finite,
  title: Schema.String,
  /**
   * Set by a copy of an event marked free (a move); absent = it blocks time.
   * An Apple calendar that keeps no such mark ignores it: `previewMove`
   * names that loss before the copy is made.
   */
  transparency: Schema.optional(EventTransparency),
  /**
   * Apple calendars only: the event's URL (a Google→Apple move carries the
   * meeting link here). Google creates ignore it.
   */
  url: Schema.optional(Schema.String),
  /**
   * Google calendars only: set by the copy of a Google event (a move, or
   * the Assistant's "another one like it"); absent = the calendar's
   * default. An Apple calendar refuses a private one.
   */
  visibility: Schema.optional(EventVisibility),
});
export type EventDraft = typeof EventDraft.Type;

export const UpdateEventChanges = Schema.Struct({
  /** Full replacement guest list: undefined leaves it alone, [] removes everyone. */
  attendees: Schema.optional(Schema.Array(AttendeeInput)),
  description: Schema.optional(Schema.String),
  endDate: Schema.optional(Schema.String),
  endUtc: Schema.optional(Schema.Finite),
  /** Coordinates for the (new) location: null clears, undefined leaves them alone. */
  geo: Schema.optional(Schema.NullOr(GeoLocation)),
  isAllDay: Schema.optional(Schema.Boolean),
  location: Schema.optional(Schema.String),
  /**
   * The series' new rule (RFC 5545 lines) or null for "does not repeat";
   * undefined leaves it alone. Only `updateRecurring` with scope `series`
   * (the whole series takes the rule, its exceptions are dropped) or
   * `following` (the split-off half takes it; null makes the occurrence a
   * single event) accepts it; an `instance` edit and `updateEvent` refuse.
   */
  recurrence: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  /**
   * Full replacement: undefined leaves the reminders alone. There is no
   * "clear" — `{ useDefault: true, overrides: [] }` is the Google reset and
   * `{ useDefault: false, overrides: [] }` means none.
   */
  reminders: Schema.optional(EventReminders),
  startDate: Schema.optional(Schema.String),
  /**
   * The zone a timed start's wall clock is read in (IANA). It rides with
   * the times; what a repeating series turning timed keeps its time of day
   * in across DST.
   */
  startTimeZone: Schema.optional(Schema.String),
  startUtc: Schema.optional(Schema.Finite),
  title: Schema.optional(Schema.String),
});

export const RecurringScope = Schema.Literals(['following', 'instance', 'series']);
export type RecurringScope = typeof RecurringScope.Type;

export const ConflictChoice = Schema.Literals(['mine', 'theirs']);
export type ConflictChoice = typeof ConflictChoice.Type;

export const RsvpResponse = Schema.Literals(['accepted', 'declined', 'tentative']);
export type RsvpResponse = typeof RsvpResponse.Type;

/**
 * A parked 412: `mine` is the queued version (the deleted row for a
 * delete), `theirs` Google's version when the op was parked (null =
 * deleted on Google).
 */
export const PendingOpConflict = Schema.Struct({
  at: Schema.Finite,
  mine: Schema.optional(EventRecord),
  theirs: Schema.NullOr(EventRecord),
});
export type PendingOpConflict = typeof PendingOpConflict.Type;

/**
 * One line of what a queued change does, as the unsynced-changes list
 * shows it: a field, its value before the change and after. `null` on a
 * side that has no record (before a create, after a delete).
 */
export const PendingOpDiffLine = Schema.Struct({
  after: Schema.NullOr(Schema.String),
  before: Schema.NullOr(Schema.String),
  label: Schema.String,
});
export type PendingOpDiffLine = typeof PendingOpDiffLine.Type;

/** Queue entry surfaced to the UI (payload stripped; title pulled out). */
export const PendingOpSummary = Schema.Struct({
  /** Whose queue it is: removing that account drops the change. */
  accountId: Schema.String,
  attempts: Schema.Finite,
  calendarId: Schema.String,
  /** Set while a 412 has the op parked, waiting for keep-mine / take-theirs. */
  conflict: Schema.optional(PendingOpConflict),
  createdAt: Schema.Finite,
  /**
   * What the change does, field by field (`pendingOpDiff`). Absent when
   * the op has no snapshot to compare against: no details.
   */
  diff: Schema.optional(Schema.Array(PendingOpDiffLine)),
  /**
   * A change the user gave up after it was tried, waiting for Google to
   * say whether it had landed: a move, or a delete or a redraw of a
   * series discarded with Google out of reach (`PendingOp.discarded`).
   */
  discarded: Schema.optional(Schema.Boolean),
  eventId: Schema.String,
  id: Schema.String,
  kind: Schema.Literals([
    'calendarColor',
    'completeTask',
    'create',
    'createTask',
    'delete',
    'deleteTask',
    'move',
    'moveTask',
    'reorderTask',
    'rsvp',
    'update',
    'updateTask',
  ]),
  lastError: Schema.optional(Schema.String),
  nextAttemptAt: Schema.Finite,
  title: Schema.optional(Schema.String),
});
export type PendingOpSummary = typeof PendingOpSummary.Type;

/**
 * Why the queue gave a change up for good (`rejectionWhy` says it in
 * plain words): Google's 403, another 4xx, a scope the account no longer
 * grants, an answer changed on Google first, a task or its new place gone
 * there, a subtask nested too deep, a move that names no destination and
 * a stored change that no longer reads. The last two never reached Google
 * (`reachedGoogle`).
 */
export const RejectionCause = Schema.Literals([
  'changedOnGoogle',
  'forbidden',
  'gone',
  'nested',
  'noDestination',
  'refused',
  'scope',
  'unreadable',
]);
export type RejectionCause = typeof RejectionCause.Type;

/**
 * A queued change Google turned down for good, as it is kept for the
 * person to read: what it was (`title`, `kind`, `diff` as the
 * unsynced-changes list showed it) and why (`cause`, and Google's own
 * words in `detail`). The item is back as Google has it, a new one is
 * gone. `copy`: the new item was a copy of one from elsewhere (a move
 * between accounts, a conversion), and that one is back where it was.
 * `id` is the op's.
 */
export const RejectedChange = Schema.Struct({
  accountId: Schema.String,
  at: Schema.Finite,
  calendarId: Schema.String,
  cause: RejectionCause,
  copy: Schema.optional(Schema.Boolean),
  detail: Schema.optional(Schema.String),
  diff: Schema.optional(Schema.Array(PendingOpDiffLine)),
  eventId: Schema.String,
  id: Schema.String,
  kind: PendingOpSummary.fields.kind,
  title: Schema.optional(Schema.String),
});
export type RejectedChange = typeof RejectedChange.Type;

/** Source event (the master id for a series) and the calendar it moves to. */
export const MoveEventParams = Schema.Struct({
  accountId: Schema.String,
  calendarId: Schema.String,
  eventId: Schema.String,
  target: Schema.Struct({ accountId: Schema.String, calendarId: Schema.String }),
});
export type MoveEventParams = typeof MoveEventParams.Type;

/** A task as the editor submits it; the fields after `dueDate` are Reminders-only. */
export const TaskDraft = Schema.Struct({
  alarms: Schema.optional(Schema.Array(Schema.Finite)),
  dueDate: Schema.String,
  dueTime: Schema.optional(Schema.String),
  notes: Schema.optional(Schema.String),
  priority: Schema.optional(TaskPriority),
  recurrence: Schema.optional(TaskRecurrence),
  title: Schema.String,
  url: Schema.optional(Schema.String),
});
export type TaskDraft = typeof TaskDraft.Type;

/**
 * Source task and the list it moves to. `draft` is what the target
 * provider's form holds on Save: unlike an event move, the copy is
 * written from it rather than from the source row, so a Google task can
 * pick up a due time or priority on its way into Reminders.
 */
export const MoveTaskParams = Schema.Struct({
  accountId: Schema.String,
  draft: TaskDraft,
  target: Schema.Struct({ accountId: Schema.String, taskListId: Schema.String }),
  taskId: Schema.String,
  taskListId: Schema.String,
});
export type MoveTaskParams = typeof MoveTaskParams.Type;

/** `MoveTaskParams` without the draft: what the preview needs. */
export const PreviewMoveTaskParams = Schema.Struct({
  accountId: Schema.String,
  target: Schema.Struct({ accountId: Schema.String, taskListId: Schema.String }),
  taskId: Schema.String,
  taskListId: Schema.String,
});
export type PreviewMoveTaskParams = typeof PreviewMoveTaskParams.Type;

/**
 * A Google task's new place in its own list, as `tasks.move` takes it:
 * under `parentId` (absent: a task of its own) right after `previousId`
 * (absent: first among those siblings).
 */
export const ReorderTaskParams = Schema.Struct({
  accountId: Schema.String,
  parentId: Schema.optional(Schema.String),
  previousId: Schema.optional(Schema.String),
  taskId: Schema.String,
  taskListId: Schema.String,
});
export type ReorderTaskParams = typeof ReorderTaskParams.Type;

/** A task by its address: what the delete and task → event previews need. */
export const TaskAddressParams = Schema.Struct({
  accountId: Schema.String,
  taskId: Schema.String,
  taskListId: Schema.String,
});
export type TaskAddressParams = typeof TaskAddressParams.Type;

/**
 * What a task delete takes with it: Google deletes a parent's subtasks
 * together with the parent (Reminders has none).
 */
export const TaskDeletePreview = Schema.Struct({ subtasks: Schema.Finite });
export type TaskDeletePreview = typeof TaskDeletePreview.Type;

/**
 * One occurrence of a series, by the slot its rule drew it at: with it a
 * conversion takes that occurrence alone and the series keeps the rest.
 */
export const ConvertOccurrence = Schema.Struct({ originalStartUtc: Schema.Finite });
export type ConvertOccurrence = typeof ConvertOccurrence.Type;

/**
 * Source event (the master id for a series) and the list the task it
 * becomes goes to. `draft` is what the task form holds on Save: like a
 * task move, the copy is written from it, not from the event row.
 * `occurrence` names one occurrence of the series; absent, the whole
 * series converts.
 */
export const ConvertEventToTaskParams = Schema.Struct({
  accountId: Schema.String,
  calendarId: Schema.String,
  draft: TaskDraft,
  eventId: Schema.String,
  occurrence: Schema.optional(ConvertOccurrence),
  target: Schema.Struct({ accountId: Schema.String, taskListId: Schema.String }),
});
export type ConvertEventToTaskParams = typeof ConvertEventToTaskParams.Type;

/** `ConvertEventToTaskParams` without the draft: what the preview needs. */
export const PreviewEventToTaskParams = Schema.Struct({
  accountId: Schema.String,
  calendarId: Schema.String,
  eventId: Schema.String,
  occurrence: Schema.optional(ConvertOccurrence),
  target: Schema.Struct({ accountId: Schema.String, taskListId: Schema.String }),
});
export type PreviewEventToTaskParams = typeof PreviewEventToTaskParams.Type;

/** Source task and the event it becomes (`draft` names the target calendar). */
export const ConvertTaskToEventParams = Schema.Struct({
  accountId: Schema.String,
  draft: EventDraft,
  taskId: Schema.String,
  taskListId: Schema.String,
});
export type ConvertTaskToEventParams = typeof ConvertTaskToEventParams.Type;

/** Wire format of a failed backend call. */
export class BackendError extends Schema.Error<BackendError, { readonly brand: unique symbol }>(
  'core/BackendError',
)({
  message: Schema.String,
  tag: Schema.String,
}) {}

/**
 * "Add Google Account" / "Sign in again". `loginHint` is the account being
 * reconnected: Google opens on it instead of the account chooser, so
 * picking another account by mistake no longer adds that one. `contacts`
 * and `tasks` left unset ask a new account for both and an account signed
 * in before for what it has.
 */
export const AddAccountParams = Schema.Struct({
  /** Whether to ask for Google contacts; false leaves both contacts scopes off the consent screen. */
  contacts: Schema.optional(Schema.Boolean),
  /** The account being reconnected: Google opens on it instead of the chooser. */
  loginHint: Schema.optional(Schema.String),
  /** Whether to ask for Google Tasks; false leaves the tasks scope off the consent screen. */
  tasks: Schema.optional(Schema.Boolean),
});
export type AddAccountParams = typeof AddAccountParams.Type;

/**
 * The user stopped a sign-in: the consent sheet was dismissed, Google
 * reported `access_denied`, or the desktop's Cancel. Not an error to show.
 */
export class SignInCancelledError extends Schema.TaggedError<
  SignInCancelledError,
  { readonly brand: unique symbol }
>()('SignInCancelledError', { message: Schema.String }) {}

/** Whether a failed addAccount was the user cancelling (as it crosses the wire). */
export const isSignInCancelled = (error: unknown): boolean =>
  (Schema.is(BackendError)(error) && error.tag === 'SignInCancelledError') ||
  Schema.is(SignInCancelledError)(error);

export class AppBackendRpcs extends RpcGroup.make(
  Rpc.make('addAccount', { error: BackendError, payload: AddAccountParams, success: Account }),
  /** Wipes the on-device location geocode cache (Settings). */
  Rpc.make('clearLocationCache', { error: BackendError }),
  Rpc.make('completeTask', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      status: TaskStatus,
      taskId: Schema.String,
      taskListId: Schema.String,
    },
  }),
  Rpc.make('createEvent', {
    error: BackendError,
    payload: EventDraft,
    success: EventRecord,
  }),
  /**
   * A new calendar: in a Google account (one that has not allowed the app
   * to change calendars fails with tag 'needsSignIn') or in the device's
   * default Apple account. Resolves to the ref a mirror names it by.
   */
  Rpc.make('createCalendar', {
    error: BackendError,
    payload: {
      target: Schema.Union([
        Schema.Struct({
          accountId: Schema.String,
          kind: Schema.Literal('google'),
          title: Schema.String,
        }),
        Schema.Struct({ kind: Schema.Literal('apple'), title: Schema.String }),
      ]),
    },
    success: MirrorCalendarRef,
  }),
  /** Device contacts: asks for Contacts access (the OS prompt when undetermined). */
  Rpc.make('connectContacts', {
    error: BackendError,
    success: Schema.Struct({ granted: Schema.Boolean }),
  }),
  /** Apple Calendar: asks for EventKit events access; on grant, the synthetic account exists afterwards. */
  Rpc.make('connectAppleCalendar', {
    error: BackendError,
    success: Schema.Struct({ granted: Schema.Boolean }),
  }),
  /** Apple Reminders: asks for EventKit access; on grant, the synthetic account exists afterwards. */
  Rpc.make('connectReminders', {
    error: BackendError,
    success: Schema.Struct({ granted: Schema.Boolean }),
  }),
  /**
   * Turns an event into a task in the given list: the task is created
   * from `draft`, then the event is deleted — call `previewEventToTask`
   * first and confirm what that drops. A series converts as a whole (pass
   * the master id), or one occurrence of it with `occurrence`, which
   * leaves the rest of the series as it is.
   */
  Rpc.make('convertEventToTask', {
    error: BackendError,
    payload: ConvertEventToTaskParams,
    success: TaskRecord,
  }),
  /**
   * Turns a task into an event: the event is created from `draft`, then
   * the task is deleted, its subtasks with it — call `previewTaskToEvent`
   * first and confirm what that drops.
   */
  Rpc.make('convertTaskToEvent', {
    error: BackendError,
    payload: ConvertTaskToEventParams,
    success: EventRecord,
  }),
  Rpc.make('createTask', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      // The fields after `dueDate` are Reminders-only; Google lists reject them.
      alarms: Schema.optional(Schema.Array(Schema.Finite)),
      /** Absent = no due day: the task shows on today until it is done. */
      dueDate: Schema.optional(Schema.String),
      dueTime: Schema.optional(Schema.String),
      notes: Schema.optional(Schema.String),
      priority: Schema.optional(TaskPriority),
      recurrence: Schema.optional(TaskRecurrence),
      taskListId: Schema.String,
      title: Schema.String,
      url: Schema.optional(Schema.String),
    },
    success: TaskRecord,
  }),
  Rpc.make('deleteEvent', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      eventId: Schema.String,
    },
  }),
  Rpc.make('deleteTask', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      taskId: Schema.String,
      taskListId: Schema.String,
    },
  }),
  /** Takes a rejected change off the list; without an `id`, all of them. */
  Rpc.make('dismissRejectedChanges', {
    error: BackendError,
    payload: { id: Schema.optional(Schema.String) },
  }),
  /**
   * `confirmSourceLoss`: the user agreed to lose a copy's Apple source
   * whose calendar or list is gone; without it, such a discard fails with
   * the question (`ConfirmSourceLossError`) and changes nothing.
   */
  Rpc.make('discardPendingOp', {
    error: BackendError,
    payload: { confirmSourceLoss: Schema.optional(Schema.Boolean), opId: Schema.String },
  }),
  Rpc.make('deleteRecurring', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      masterId: Schema.String,
      originalStartUtc: Schema.Finite,
      scope: RecurringScope,
    },
  }),
  /**
   * The portable settings document (device settings, desktop-only settings,
   * accounts as a sign-in checklist with calendar/list visibility). Never
   * contains tokens.
   */
  Rpc.make('exportSettings', {
    error: BackendError,
    success: SettingsDocument,
  }),
  /** Forgets a mirror here; with `removeCopies` its copies leave the destination first. */
  Rpc.make('deleteMirror', {
    error: BackendError,
    payload: { id: Schema.String, removeCopies: Schema.Boolean },
  }),
  /** People with their own birthday lead days, in merge-key order. */
  Rpc.make('getBirthdayReminderOverrides', {
    error: BackendError,
    success: BirthdayReminderOverrides,
  }),
  /** Device-local birthday reminder preferences (never synced). */
  Rpc.make('getBirthdayReminderSettings', {
    error: BackendError,
    success: BirthdayReminderSettings,
  }),
  /** Device-local event notification preferences (never synced). */
  Rpc.make('getEventNotificationSettings', {
    error: BackendError,
    success: EventNotificationSettings,
  }),
  Rpc.make('getTaskNotificationSettings', {
    error: BackendError,
    success: TaskNotificationSettings,
  }),
  /** One task by its stored identity (what a tapped task reminder names), or null when gone. */
  Rpc.make('getTask', {
    error: BackendError,
    payload: { accountId: Schema.String, listId: Schema.String, taskId: Schema.String },
    success: Schema.NullOr(TaskRecord),
  }),
  /** Everyone with a birthday, and the contacts without one (for Settings' list of people). */
  Rpc.make('getBirthdayPeople', {
    error: BackendError,
    success: BirthdayPeople,
  }),
  /** Contact birthdays (Google People + device) falling on days in the window, inclusive bounds. */
  Rpc.make('getBirthdaysInRange', {
    error: BackendError,
    payload: { endDate: Schema.String, startDate: Schema.String },
    success: Schema.Array(BirthdayOccurrence),
  }),
  /**
   * One stored event by id — the editor reads a series' master this way
   * for its rule, since an occurrence row never carries the lines. Apple
   * events are read through, not stored: null for them.
   */
  Rpc.make('getEvent', {
    error: BackendError,
    payload: { accountId: Schema.String, calendarId: Schema.String, eventId: Schema.String },
    success: Schema.NullOr(EventRecord),
  }),
  Rpc.make('getEventsInRange', {
    error: BackendError,
    payload: {
      rangeEndUtc: Schema.Finite,
      rangeStartUtc: Schema.Finite,
      /**
       * Fail when EventKit cannot be read instead of leaving the Apple
       * events out (a grid draws the rest): for a lookup of an Apple event,
       * where a missing row must mean the event is gone.
       */
      strictApple: Schema.optional(Schema.Boolean),
    },
    success: Schema.Array(EventRecord),
  }),
  /**
   * How many answers each Google API gave this device on each of Google's
   * last days, newest first and the running day always there (diagnostics).
   */
  Rpc.make('getGoogleRequestCounts', {
    error: BackendError,
    success: Schema.Array(GoogleRequestDay),
  }),
  /**
   * The invitations awaiting the user's reply on shown calendars, soonest
   * first (`loadInvitations`): Google's on the accounts' primary calendars,
   * Apple Calendar's on any (answered in Apple's UI). A
   * series once, by its next occurrence, with the titles of what each
   * collides with. An all-day one is over at the end of its day in
   * `timeZone` (the primary zone).
   */
  Rpc.make('getInvitations', {
    error: BackendError,
    payload: { timeZone: Schema.String },
    success: Schema.Array(Invitation),
  }),
  /** The calendar new events start in (travels in the settings document). */
  Rpc.make('getNewEventSettings', {
    error: BackendError,
    success: NewEventSettings,
  }),
  /** The first run and the Getting started card on this device (never synced). */
  Rpc.make('getOnboarding', {
    error: BackendError,
    success: OnboardingState,
  }),
  Rpc.make('getOverdueTasks', {
    error: BackendError,
    /** Open tasks due strictly before `before` ('YYYY-MM-DD'), visible lists only; drawn on today. */
    payload: { before: Schema.String },
    success: Schema.Array(TaskRecord),
  }),
  Rpc.make('getTasksInRange', {
    error: BackendError,
    /**
     * What the calendar draws inside an inclusive 'YYYY-MM-DD' window:
     * tasks due in it, every open undated task (drawn on today) and tasks
     * completed around it (a late or undated completion sits on its
     * completion day). May repeat a task; place with `taskCalendarDate`.
     */
    payload: { endDate: Schema.String, startDate: Schema.String },
    success: Schema.Array(TaskRecord),
  }),
  /** Device-local time zones: 1–3 IANA ids, one primary (never synced). */
  Rpc.make('getTimeZoneSettings', {
    error: BackendError,
    success: TimeZoneSettings,
  }),
  /** Device-local view preferences (never synced). */
  Rpc.make('getViewPreferences', {
    error: BackendError,
    success: ViewPreferences,
  }),
  Rpc.make('invalidations', {
    /** Server-push stream of invalidated Reactivity key batches. */
    stream: true,
    success: Schema.Array(Schema.String),
  }),
  Rpc.make('listTaskLists', {
    error: BackendError,
    success: Schema.Array(TaskListInfo),
  }),
  Rpc.make('listPendingOps', {
    error: BackendError,
    success: Schema.Array(PendingOpSummary),
  }),
  /** The changes Google turned down for good that are still kept, newest first. */
  Rpc.make('listRejectedChanges', {
    error: BackendError,
    success: Schema.Array(RejectedChange),
  }),
  Rpc.make('listAccounts', {
    error: BackendError,
    success: Schema.Array(Account),
  }),
  Rpc.make('listCalendars', {
    error: BackendError,
    payload: { accountId: Schema.optional(Schema.String) },
    success: Schema.Array(CalendarInfo),
  }),
  /** Events history import progress per account, for the Settings line. */
  Rpc.make('listSyncStatus', {
    error: BackendError,
    success: Schema.Array(AccountSyncStatus),
  }),
  /**
   * Static map image (MKMapSnapshotter in the Swift bridge): the desktop
   * editor's ~700 m map around a place with its pin, or — given `rect` —
   * exactly that stretch of the world with no pin, for the Assistant's
   * maps on both platforms, which draw their own pins over it
   * (`placeMapLayout`). `fitted` says the image is that rect: a native
   * side from before rects answers without it.
   */
  Rpc.make('mapSnapshot', {
    error: BackendError,
    payload: {
      appearance: Schema.Literals(['dark', 'light']),
      height: Schema.Finite,
      lat: Schema.Finite,
      lng: Schema.Finite,
      rect: Schema.optional(
        Schema.Struct({
          height: Schema.Finite,
          width: Schema.Finite,
          x: Schema.Finite,
          y: Schema.Finite,
        }),
      ),
      scale: Schema.Finite,
      width: Schema.Finite,
    },
    success: Schema.Struct({ fitted: Schema.optional(Schema.Boolean), pngBase64: Schema.String }),
  }),
  /**
   * Moves an event (a whole series: pass the master id) to another
   * calendar, possibly in another account or provider. Inside one Google
   * account this is a server move; anything else copies the event into
   * the target and deletes the source — call `previewMove` first and
   * confirm what that drops.
   */
  Rpc.make('moveEvent', {
    error: BackendError,
    payload: MoveEventParams,
  }),
  /**
   * Moves a task to another list, account or provider. Apple → Apple is
   * EventKit's own list change (same identifier), and so is Google →
   * Google inside one account (`tasks.move`: the id stays and the
   * subtasks come along); every other route creates the task — and its
   * subtasks — in the target from `draft` and deletes the source. Call
   * `previewMoveTask` first and confirm what that drops.
   */
  Rpc.make('moveTask', {
    error: BackendError,
    payload: MoveTaskParams,
    success: TaskRecord,
  }),
  /**
   * Reorders or re-nests a Google task inside its list (`tasks.move` with
   * `parent`/`previous`): shown in place at once, pushed through the
   * queue. One level deep, as Google Tasks draws it: a task with subtasks
   * cannot become a subtask, nor a task go under a subtask. Reminders
   * have no order or subtasks through EventKit.
   */
  Rpc.make('reorderTask', {
    error: BackendError,
    payload: ReorderTaskParams,
  }),
  /**
   * Applies a settings document: sections present are written, a Google
   * account unknown here is created as "Sign in again" (no token), Apple
   * accounts are never connected by an import, and visibility for rows not
   * synced yet waits for their sync. Never removes anything.
   */
  Rpc.make('importSettings', {
    error: BackendError,
    payload: { document: SettingsDocument },
    success: SettingsImportSummary,
  }),
  /** Every mirror with its state on this device. */
  Rpc.make('listMirrors', {
    error: BackendError,
    success: Schema.Array(MirrorView),
  }),
  /** What `convertEventToTask` with the same source and target would drop (guests, location, time…). */
  Rpc.make('previewEventToTask', {
    error: BackendError,
    payload: PreviewEventToTaskParams,
    success: EventToTaskPreview,
  }),
  /** What `importSettings` with the same document would do, without doing it. */
  Rpc.make('previewSettingsImport', {
    error: BackendError,
    payload: { document: SettingsDocument },
    success: SettingsImportSummary,
  }),
  /** What a mirror definition would write, before it is saved. Reads only. */
  Rpc.make('previewMirror', {
    error: BackendError,
    payload: { definition: MirrorDefinition },
    success: MirrorPreview,
  }),
  /** One pass over every mirror now, skipping the large-removal wait. */
  Rpc.make('runMirrorsNow', { error: BackendError }),
  /** Adds or replaces a mirror; a new one is switched on here. The error names a collision. */
  Rpc.make('saveMirror', {
    error: BackendError,
    payload: { definition: MirrorDefinition },
    success: MirrorView,
  }),
  /** Switches a mirror on or off on this device. */
  Rpc.make('setMirrorEnabled', {
    error: BackendError,
    payload: { enabled: Schema.Boolean, id: Schema.String },
  }),
  Rpc.make('setNewEventSettings', {
    error: BackendError,
    payload: NewEventSettings,
  }),
  /** What `moveEvent` with the same payload would drop (guests, link, modified occurrences…). */
  Rpc.make('previewMove', {
    error: BackendError,
    payload: MoveEventParams,
    success: MoveLoss,
  }),
  /** What `moveTask` with the same source and target would drop (reminder fields, its place among subtasks…). */
  Rpc.make('previewMoveTask', {
    error: BackendError,
    payload: PreviewMoveTaskParams,
    success: TaskMoveLoss,
  }),
  /**
   * What `updateRecurring` with the same payload takes from the
   * occurrences changed on their own: a new start or rule drops them.
   * Ask before saving for all events.
   */
  Rpc.make('previewSeriesEdit', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      changes: UpdateEventChanges,
      masterId: Schema.String,
      originalStartUtc: Schema.Finite,
      scope: RecurringScope,
    },
    success: SeriesEditLoss,
  }),
  /** What `deleteTask` takes with it: a Google task's subtasks. Ask before deleting. */
  Rpc.make('previewDeleteTask', {
    error: BackendError,
    payload: TaskAddressParams,
    success: TaskDeletePreview,
  }),
  /** What `convertTaskToEvent` would drop, from the stored task — the subtasks its delete takes included. */
  Rpc.make('previewTaskToEvent', {
    error: BackendError,
    payload: TaskAddressParams,
    success: TaskToEventLoss,
  }),
  /** `confirmSourceLoss` as for `discardPendingOp`, for the account's queued copies. */
  Rpc.make('removeAccount', {
    error: BackendError,
    payload: { accountId: Schema.String, confirmSourceLoss: Schema.optional(Schema.Boolean) },
  }),
  /**
   * Settles a parked 412: 'mine' re-sends the queued change without
   * If-Match (overwriting Google), 'theirs' replaces the local copy with
   * Google's current version and drops the change. A no-op for an op that
   * is gone or no longer parked.
   */
  Rpc.make('resolveConflict', {
    error: BackendError,
    payload: { choice: ConflictChoice, opId: Schema.String },
  }),
  /**
   * The places free location text could name, best first: the user's
   * own past places that resemble it (`rankPastPlaces`, by text, name or
   * sound), then MapKit's matches it names — resembling it, and near the
   * user's places or where the text says (`rankFoundPlaces`) — then the
   * nearby hits that do not and one far namesake, offered as `search`.
   * Not cached — for offering a choice, where `resolveLocation` gives the
   * one best guess. Empty when the text is not a place or nothing
   * resembles it; without a bridge the past places alone.
   * `alternatives`: the text as dictation's other readings of the words
   * have it, the likeliest first (`readingsFor`: the recogniser's
   * likeliest own, then the other language's, then the rest). Asked beside
   * the text itself; the places they name come first, or right after the
   * place the text took, each marked with its reading and never taken
   * unasked.
   */
  Rpc.make('placeCandidates', {
    error: BackendError,
    payload: {
      alternatives: Schema.optional(Schema.Array(Schema.String)),
      location: Schema.String,
    },
    success: Schema.Array(PlaceCandidate),
  }),
  /**
   * Coordinates for a location string, on-device and cached per string.
   * `suggestion` is the typeahead row the user picked (resolves exactly);
   * null when the text is not a place, nothing resembling it was found,
   * or there is no bridge.
   */
  Rpc.make('resolveLocation', {
    error: BackendError,
    payload: { location: Schema.String, suggestion: Schema.optional(PlaceSuggestion) },
    success: Schema.NullOr(GeoLocation),
  }),
  /**
   * The user's answer to an invitation: to the series `eventId` names, or
   * to `occurrenceId` (the stored occurrence answered from) when that
   * series is not stored, an invitation to the one occurrence.
   */
  Rpc.make('respondToEvent', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      eventId: Schema.String,
      occurrenceId: Schema.optional(Schema.String),
      response: RsvpResponse,
    },
  }),
  /**
   * Events and tasks answering `query`: every word met in their text, case
   * and accents ignored (`buildTextIndex`: at a word's start, inside it,
   * or one edit away when it meets nothing as typed), and every filter set
   * (dates, place, people, calendars and lists, kind, all-day —
   * `eventMatchesFilters`, `taskMatchesFilters`), read the way the views
   * read them: visible calendars and lists only, no mirror copies, no
   * cancelled events. Stored events whatever their age; Apple events
   * through EventKit, SEARCH_WINDOW_YEARS either side of today in
   * `timeZone` (the primary zone); a series collapsed into one hit
   * (`buildSearchResults`). With them: the few that match best, the
   * people and places the last words typed start, and the words read as a
   * near spelling. A blank query finds nothing.
   */
  Rpc.make('search', {
    error: BackendError,
    payload: { query: SearchQuery, timeZone: Schema.String },
    success: SearchResults,
  }),
  /**
   * A question's plan run over the search index (`askCalendar`): the
   * query's matches with a series as every occurrence in its days, how
   * many are over and how many still to come, and the rows the answer
   * stands on — the latest match, the next one, or the list.
   */
  Rpc.make('ask', {
    error: BackendError,
    payload: { answer: AskAnswer, query: SearchQuery, timeZone: Schema.String },
    success: AskResult,
  }),
  /**
   * Every contact a name a phrase invited could mean (`contactsNamed`):
   * device + cached Google contacts and the people on a year of events,
   * matched on folded words, never cut short — the thread decides from
   * them whether the name is one person.
   */
  Rpc.make('contactsNamed', {
    error: BackendError,
    payload: { name: Schema.String },
    success: Schema.Array(Contact),
  }),
  /**
   * The names dictation's Parakeet listens for (`dictationVocabulary`):
   * the people and places of a year of events, the contacts after them.
   */
  Rpc.make('dictationVocabulary', {
    error: BackendError,
    success: Schema.Struct({
      people: Schema.Array(Schema.String),
      places: Schema.Array(Schema.String),
    }),
  }),
  /**
   * Invitee typeahead: device + cached Google contacts and the people on a
   * year of events, ranked (the person met most first), deduped by email.
   */
  Rpc.make('searchContacts', {
    error: BackendError,
    payload: { limit: Schema.optional(Schema.Finite), query: Schema.String },
    success: Schema.Array(Contact),
  }),
  /**
   * Location typeahead: MapKit's completer, and where it runs short its
   * search, whose rows for the places the text names carry coordinates
   * (`withFoundSuggestions`); empty where there is no bridge.
   */
  Rpc.make('searchPlaces', {
    error: BackendError,
    payload: { limit: Schema.optional(Schema.Finite), query: Schema.String },
    success: Schema.Array(PlaceSuggestion),
  }),
  /**
   * Gives one person their own reminders (`[]`: none for them), or with
   * `reminders: null` returns them to the general ones. Never asks for
   * permission — the general switch did, and an override cannot turn the
   * reminders on.
   */
  Rpc.make('setBirthdayReminderOverride', {
    error: BackendError,
    payload: {
      day: Schema.Finite,
      displayName: Schema.String,
      month: Schema.Finite,
      reminders: Schema.NullOr(Schema.Array(BirthdayReminder)),
    },
  }),
  /**
   * Saves the device-local reminder preferences. `notificationsGranted`
   * is false when enabling asked the OS for notification permission and
   * the user declined — the settings are saved either way.
   */
  Rpc.make('setBirthdayReminderSettings', {
    error: BackendError,
    payload: BirthdayReminderSettings,
    success: Schema.Struct({ notificationsGranted: Schema.Boolean }),
  }),
  /** Same contract as setBirthdayReminderSettings, for event notifications. */
  Rpc.make('setEventNotificationSettings', {
    error: BackendError,
    payload: EventNotificationSettings,
    success: Schema.Struct({ notificationsGranted: Schema.Boolean }),
  }),
  Rpc.make('setTaskNotificationSettings', {
    error: BackendError,
    payload: TaskNotificationSettings,
    success: Schema.Struct({ notificationsGranted: Schema.Boolean }),
  }),
  /**
   * Deletes a calendar of one's own for everyone, or unsubscribes from
   * someone else's, and drops what this device kept for it: its events and
   * queued edits, the default calendar if it was that one, and on the Mac
   * the agents' access to it. `mode` is what the person agreed to; a
   * calendar that can no longer go that way fails.
   */
  Rpc.make('removeCalendar', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      mode: CalendarRemoval,
    },
  }),
  /** Renames a calendar of one's own (`CalendarInfo.removal` is 'delete') for everyone who sees it. */
  Rpc.make('renameCalendar', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      title: Schema.String,
    },
  }),
  Rpc.make('setCalendarColor', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      colorHex: Schema.String,
    },
  }),
  Rpc.make('setCalendarVisible', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      isVisible: Schema.Boolean,
    },
  }),
  Rpc.make('setTaskListVisible', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      isVisible: Schema.Boolean,
      taskListId: Schema.String,
    },
  }),
  Rpc.make('setTimeZoneSettings', {
    error: BackendError,
    payload: TimeZoneSettings,
  }),
  Rpc.make('setViewPreferences', {
    error: BackendError,
    payload: ViewPreferences,
  }),
  Rpc.make('syncNow', { error: BackendError }),
  Rpc.make('updateEvent', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      changes: UpdateEventChanges,
      eventId: Schema.String,
    },
  }),
  /** One change to this device's onboarding state, applied to what is stored (`applyOnboardingChange`). */
  Rpc.make('updateOnboarding', {
    error: BackendError,
    payload: OnboardingChange,
  }),
  Rpc.make('updateRecurring', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      calendarId: Schema.String,
      changes: UpdateEventChanges,
      masterId: Schema.String,
      originalStartUtc: Schema.Finite,
      scope: RecurringScope,
    },
  }),
  Rpc.make('updateTask', {
    error: BackendError,
    payload: {
      accountId: Schema.String,
      // null clears a field (the due day too: the task goes back to "No
      // due date"); `moveToListId` moves the reminder to another list
      // (Google lists are fixed after create).
      changes: Schema.Struct({
        alarms: Schema.optional(Schema.NullOr(Schema.Array(Schema.Finite))),
        dueDate: Schema.optional(Schema.NullOr(Schema.String)),
        dueTime: Schema.optional(Schema.NullOr(Schema.String)),
        moveToListId: Schema.optional(Schema.String),
        notes: Schema.optional(Schema.String),
        priority: Schema.optional(Schema.NullOr(TaskPriority)),
        recurrence: Schema.optional(Schema.NullOr(TaskRecurrence)),
        title: Schema.optional(Schema.String),
        url: Schema.optional(Schema.NullOr(Schema.String)),
      }),
      taskId: Schema.String,
      taskListId: Schema.String,
    },
  }),
) {}

/**
 * Every request/response method tag, derived from the rpc group — adding an
 * Rpc.make above is the single edit; the stream rpc (`invalidations`) is
 * platform wiring, not a method.
 */
export type BackendMethodName = Exclude<
  RpcGroup.Rpcs<typeof AppBackendRpcs>['_tag'],
  'invalidations'
>;

/** The same list at runtime (drives the derived client/handler records). */
export const backendMethodNames: ReadonlyArray<BackendMethodName> = [
  ...AppBackendRpcs.requests.keys(),
].filter((tag): tag is BackendMethodName => tag !== 'invalidations');

/** Payload/success types per method, derived from the rpc group. */
type RpcByTag<Tag extends string> = Extract<
  RpcGroup.Rpcs<typeof AppBackendRpcs>,
  { readonly _tag: Tag }
>;
export type BackendPayload<Tag extends BackendMethodName> = Rpc.Payload<RpcByTag<Tag>>;
export type BackendSuccess<Tag extends BackendMethodName> = Rpc.Success<RpcByTag<Tag>>;

/**
 * The request/response surface the UI consumes (the invalidations stream is
 * platform wiring, not part of this shape). The Electron rpc client and the
 * iOS direct client both conform structurally.
 */
export type BackendClient = {
  readonly [M in BackendMethodName]: (
    payload: BackendPayload<M>,
  ) => Effect.Effect<BackendSuccess<M>, BackendError | RpcClientError>;
};

/**
 * Host-side handler map (request/response methods): platform-independent
 * implementations with arbitrary error types; `mapToBackendError` normalizes
 * them to the declared BackendError before they cross the rpc boundary.
 */
export type BackendHandlers<R = never, E = unknown> = {
  readonly [M in BackendMethodName]: (
    payload: BackendPayload<M>,
  ) => Effect.Effect<BackendSuccess<M>, E, R>;
};

/**
 * Collapses any failure cause into the wire-format BackendError: `message`
 * is what the user reads, the error's name is only in `tag`.
 */
export const mapToBackendError = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, BackendError, R> =>
  Effect.catchCause(effect, (cause) => {
    const failure = cause.reasons.find((reason) => Cause.isFailReason(reason));
    const error: unknown = failure?.error;
    if (Schema.is(BackendError)(error)) {
      return Effect.fail(error);
    }
    const tag =
      typeof error === 'object' &&
      error !== null &&
      '_tag' in error &&
      typeof error._tag === 'string'
        ? error._tag
        : 'UnknownError';
    const message = errorMessage(error ?? Cause.squash(cause));
    return Effect.fail(BackendError.make({ message, tag }));
  });

/**
 * In-process client: wraps handlers directly (no serialization hop) — used on
 * iOS where the backend runs inside the app.
 */
export const makeDirectBackendClient = <R, E, Failure>(
  handlers: BackendHandlers<R, E>,
  services: Effect.Effect<Context.Context<R>, Failure>,
): BackendClient => {
  const method =
    <M extends BackendMethodName>(name: M) =>
    (payload: BackendPayload<M>): Effect.Effect<BackendSuccess<M>, BackendError> =>
      mapToBackendError(
        Effect.flatMap(services, (context) =>
          Effect.provideContext(handlers[name](payload), context),
        ),
      );
  // Derived record: per-method types are guaranteed by `method` itself; the
  // cast only reassembles them into the mapped BackendClient shape.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Object.fromEntries cannot type a record mapped over the method names.
  return Object.fromEntries(
    backendMethodNames.map((name) => [name, method(name)]),
  ) as BackendClient;
};
