import type {
  AttendeeInput,
  EventDraft,
  EventRecord,
  EventReminders,
  PendingOp,
  GeoLocation,
  RecurringScope,
  RsvpResponse,
  TaskLocationAlarm,
  TaskPriority,
  TaskRecord,
  TaskRecurrence,
} from '@calendar/core';
import { TaskProvider } from '@calendar/core';
import type { AppleCalendarError } from '@calendar/apple-calendar';
import type {
  ConflictChoice,
  ConvertEventToTaskParams,
  ConvertTaskToEventParams,
  EventToTaskPreview,
  MoveEventParams,
  MoveLoss,
  MoveTaskParams,
  PreviewEventToTaskParams,
  PreviewMoveTaskParams,
  ReorderTaskParams,
  TaskAddressParams,
  TaskDeletePreview,
  SeriesEditLoss,
  TaskMoveLoss,
  TaskToEventLoss,
} from '@calendar/core';
import type { GcalTask, GoogleRequestError } from '@calendar/google';
import type { RemindersError } from '@calendar/reminders';
import { type Effect, Schema } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

export class EventNotFoundError extends Schema.TaggedError<
  EventNotFoundError,
  { readonly brand: unique symbol }
>()('EventNotFoundError', { eventId: Schema.String }) {
  override readonly message = 'This event can no longer be found.';
}

/**
 * Raised when a plain edit targets a recurring master/override (those go
 * through updateRecurring/deleteRecurring) or a recurring edit targets a
 * non-recurring event.
 */
export class RecurringEditUnsupportedError extends Schema.TaggedError<
  RecurringEditUnsupportedError,
  { readonly brand: unique symbol }
>()('RecurringEditUnsupportedError', { eventId: Schema.String }) {
  override readonly message =
    "This change doesn't fit how the event repeats. Open the event again, then try once more.";
}

/** An extra date cannot reanchor the rule without risking a changed schedule. */
export class RecurringSplitUnsupportedError extends Schema.TaggedError<
  RecurringSplitUnsupportedError,
  { readonly brand: unique symbol }
>()('RecurringSplitUnsupportedError', { eventId: Schema.String }) {
  override readonly message =
    'Starting a new series on this date would change the repeat schedule. Choose this event only or the entire series.';
}

/**
 * A series that cannot switch between timed and all-day as a whole (or
 * from an occurrence on): its rule names dates or hours of its own
 * (`switchesKindAsWhole`), or, in Apple Calendar, some occurrence was
 * changed on its own (EventKit switches it too but leaves it off its
 * slot). One occurrence can still switch. The agent gateway passes the
 * message on.
 */
export class RecurringAllDaySwitchError extends Schema.TaggedError<
  RecurringAllDaySwitchError,
  { readonly brand: unique symbol }
>()('RecurringAllDaySwitchError', {
  eventId: Schema.String,
  reason: Schema.Literals(['changedOccurrences', 'ruleDatesOrHours']),
}) {
  override get message(): string {
    return this.reason === 'changedOccurrences'
      ? 'Some occurrences of this repeating event were changed on their own, so Apple Calendar can’t switch it between all-day and timed as a whole. Choose “This event”.'
      : 'This repeating event’s rule names dates or hours of its own, so it can’t switch between all-day and timed as a whole. Choose “This event”.';
  }
}

/**
 * An all-day series moves one occurrence at a time: shifting the whole
 * series' dates would leave its by-day rules behind, so a series or
 * this-and-following edit takes non-date fields only — and says so
 * rather than dropping the new date.
 */
export class RecurringAllDayMoveError extends Schema.TaggedError<
  RecurringAllDayMoveError,
  { readonly brand: unique symbol }
>()('RecurringAllDayMoveError', { eventId: Schema.String }) {
  override readonly message =
    'An all-day repeating event moves one occurrence at a time: choose “This event”.';
}

/** The signed-in account is not on the event's guest list. */
export class NotAttendeeError extends Schema.TaggedError<
  NotAttendeeError,
  { readonly brand: unique symbol }
>()('NotAttendeeError', { eventId: Schema.String }) {
  override readonly message = "You aren't on this event's guest list.";
}

export class InvalidColorError extends Schema.TaggedError<
  InvalidColorError,
  { readonly brand: unique symbol }
>()('InvalidColorError', { colorHex: Schema.String }) {
  override readonly message = "This color can't be used.";
}

export class TaskNotFoundError extends Schema.TaggedError<
  TaskNotFoundError,
  { readonly brand: unique symbol }
>()('TaskNotFoundError', { taskId: Schema.String }) {
  override readonly message = 'This to-do can no longer be found.';
}

export class TaskListNotFoundError extends Schema.TaggedError<
  TaskListNotFoundError,
  { readonly brand: unique symbol }
>()('TaskListNotFoundError', { taskListId: Schema.String }) {
  override readonly message = 'This list can no longer be found.';
}

/**
 * A copy toward Google will not land (refused, discarded, its account
 * going), and EventKit would not make its Apple source again (access
 * revoked, the helper down). The copy stays queued, and with it what it
 * holds of the source: released, the item was in neither place.
 */
export class SourceNotRestoredError extends Schema.TaggedError<
  SourceNotRestoredError,
  { readonly brand: unique symbol }
>()('SourceNotRestoredError', { message: Schema.String }) {}

/**
 * As `SourceNotRestoredError`, but EventKit has no calendar (or Reminders
 * list) at the source's identifier: deleted, it is never found again
 * (probed, `docs/google-sync-and-testing.md`), and Apple says a full sync
 * can also give a calendar a new one. Hence "can no longer be found", not
 * "deleted". The copy stays queued until the user deletes it, or agrees to
 * lose the item (`confirmSourceLoss`). Never made in another calendar, nor
 * one matched by title: it could be shared, and the item private.
 */
export class SourceGoneError extends Schema.TaggedError<
  SourceGoneError,
  { readonly brand: unique symbol }
>()('SourceGoneError', {
  container: Schema.Literals(['calendar', 'list']),
  title: Schema.String,
}) {}

/**
 * What the queued copy is, for the words: a conversion queues a to-do
 * from a calendar, or an event from a list.
 */
const copyNoun = (op: PendingOp | undefined): string =>
  op?.kind === 'createTask' ? 'to-do' : 'event';

/** The reason a gone source's copy stays queued, for its row. */
export const goneSourceText = (error: SourceGoneError, op: PendingOp): string =>
  `${error.container === 'calendar' ? 'Its Apple calendar' : 'Its Reminders list'} can no longer be found. Delete this ${copyNoun(op)} to finish.`;

/** The question before a discard loses a gone source's item for good. */
export const sourceLossQuestion = (error: SourceGoneError, op: PendingOp | undefined): string =>
  `The original ${error.container} can no longer be found, so this ${copyNoun(op)} will be deleted for good.`;

/**
 * A discard or an account removal would lose items for good, their Apple
 * calendar or list deleted (`SourceGoneError`): those items stay queued,
 * and the message is the question to ask. A discard changed nothing; an
 * account removal already released its other copies (their sources made
 * again), and the account stays. Asked again with `confirmSourceLoss`,
 * it goes ahead.
 */
export class ConfirmSourceLossError extends Schema.TaggedError<
  ConfirmSourceLossError,
  { readonly brand: unique symbol }
>()('ConfirmSourceLossError', { message: Schema.String }) {}

/** The user agreed to lose the items whose Apple calendar or list is gone. */
export interface SourceLossOptions {
  readonly confirmSourceLoss?: boolean | undefined;
}

/**
 * A Google task cannot move yet: its create (or a subtask's) went out and
 * Google has not answered, so where it will land is not known.
 */
export class TaskCreatePendingError extends Schema.TaggedError<
  TaskCreatePendingError,
  { readonly brand: unique symbol }
>()('TaskCreatePendingError', { message: Schema.String, taskId: Schema.String }) {}

/**
 * A reorder Google Tasks would draw more than one level deep: a task with
 * subtasks under another task, or a task under a subtask.
 */
export class TaskHierarchyError extends Schema.TaggedError<
  TaskHierarchyError,
  { readonly brand: unique symbol }
>()('TaskHierarchyError', { message: Schema.String, taskId: Schema.String }) {}

/** What an unsupported field is called in front of the user. */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  alarms: 'alerts',
  attendees: 'guests',
  dueTime: 'a time',
  locationAlarms: 'alerts at a place',
  moveToListId: 'a move to another list',
  position: 'an order of its own',
  priority: 'a priority',
  'reminders.email': 'email notifications',
  'reminders.useDefault': "a calendar's default notifications",
  rsvp: 'an answer to an invitation',
  url: 'a link',
  visibility: 'the “Private” mark',
};

/**
 * A field the target provider cannot store: a Reminders-only task field
 * sent to a Google list, or on an Apple calendar event guests, an RSVP, a
 * private mark or a repeat rule EventKit cannot express (`field` names it).
 */
export class UnsupportedForProviderError extends Schema.TaggedError<
  UnsupportedForProviderError,
  { readonly brand: unique symbol }
>()('UnsupportedForProviderError', { field: Schema.String, provider: TaskProvider }) {
  override get message(): string {
    // A repeat rule names its unsupported parts too: `recurrence (BYSETPOS)`.
    const what = this.field.startsWith('recurrence')
      ? 'this repeat rule'
      : (FIELD_WORDS[this.field] ?? 'this change');
    return `${this.provider === 'apple' ? 'Apple' : 'Google'} can't store ${what}.`;
  }
}

/**
 * updateTask changes: `undefined` leaves a field alone; `null` clears it
 * (the due day on any provider, the rest on Reminders only); `moveToListId`
 * moves a reminder to another list.
 */
export interface TaskWriteChanges {
  readonly alarms?: ReadonlyArray<number> | null | undefined;
  readonly dueDate?: string | null | undefined;
  readonly dueTime?: string | null | undefined;
  readonly moveToListId?: string | undefined;
  readonly notes?: string | undefined;
  readonly priority?: TaskPriority | null | undefined;
  readonly recurrence?: TaskRecurrence | null | undefined;
  readonly title?: string | undefined;
  readonly url?: string | null | undefined;
}

export type TaskProviderError = RemindersError | UnsupportedForProviderError;

/** Failures only an Apple Calendar (EventKit) event write can produce. */
export type EventProviderError = AppleCalendarError | UnsupportedForProviderError;

/** Moving or converting needs the organizer: an invitation cannot be re-homed by a guest. */
export class NotOrganizerError extends Schema.TaggedError<
  NotOrganizerError,
  { readonly brand: unique symbol }
>()('NotOrganizerError', { eventId: Schema.String }) {
  override readonly message = 'Only the organizer can move or convert this event.';
}

/**
 * The calendar an event is to move to holds an event of the same id
 * already: Google's ids repeat across calendars (an event with another
 * calendar of the user's as its guest), and a move would write over that
 * one here.
 */
export class EventAlreadyThereError extends Schema.TaggedError<
  EventAlreadyThereError,
  { readonly brand: unique symbol }
>()('EventAlreadyThereError', {
  calendarId: Schema.String,
  eventId: Schema.String,
  message: Schema.String,
}) {}

/** The move target is unknown or read-only. */
export class CalendarNotWritableError extends Schema.TaggedError<
  CalendarNotWritableError,
  { readonly brand: unique symbol }
>()('CalendarNotWritableError', { calendarId: Schema.String }) {
  override readonly message = "You can't add or change events in this calendar.";
}

export class CopyDestinationUnavailableError extends Schema.TaggedError<
  CopyDestinationUnavailableError,
  { readonly brand: unique symbol }
>()('CopyDestinationUnavailableError', {}) {
  override readonly message = 'The destination account is being removed or is no longer available.';
}

type MoveError =
  | CalendarNotWritableError
  | CopyDestinationUnavailableError
  | EventAlreadyThereError
  | EventNotFoundError
  | EventProviderError
  | NotOrganizerError
  | RecurringEditUnsupportedError
  | SqlError;

/** A conversion touches both stores: an event-side and a task-side failure can each stop it. */
type ConvertError = MoveError | TaskListNotFoundError | TaskNotFoundError | TaskProviderError;

/**
 * Take-theirs refused: a move of the same series is queued ahead, so
 * Google does not have the event where the parked op now points yet.
 */
export class ConflictNotResolvableError extends Schema.TaggedError<
  ConflictNotResolvableError,
  { readonly brand: unique symbol }
>()('ConflictNotResolvableError', { message: Schema.String }) {}

/** Sentinel eventId keying calendar-color ops for coalescing. */
export const CALENDAR_COLOR_EVENT_ID = '__calendar_color__';

export interface UpdateEventParams {
  readonly accountId: string;
  readonly calendarId: string;
  readonly changes: {
    /** Full replacement guest list: undefined leaves it alone, [] removes everyone. */
    readonly attendees?: ReadonlyArray<AttendeeInput> | undefined;
    readonly description?: string | undefined;
    readonly endDate?: string | undefined;
    readonly endUtc?: number | undefined;
    /** Coordinates for the location: null clears, undefined leaves them alone. */
    readonly geo?: GeoLocation | null | undefined;
    readonly isAllDay?: boolean | undefined;
    readonly location?: string | undefined;
    /** The series' new rule lines, or null for "does not repeat"; undefined leaves it alone. */
    readonly recurrence?: ReadonlyArray<string> | null | undefined;
    /** Full replacement (see UpdateEventChanges): undefined leaves the reminders alone. */
    readonly reminders?: EventReminders | undefined;
    readonly startDate?: string | undefined;
    /** The zone a timed start is read in (see UpdateEventChanges). */
    readonly startTimeZone?: string | undefined;
    readonly startUtc?: number | undefined;
    readonly title?: string | undefined;
  };
  readonly eventId: string;
}

/** Identifies one occurrence of a recurring series and the edit's reach. */
export interface RecurringTargetParams {
  readonly accountId: string;
  readonly calendarId: string;
  readonly masterId: string;
  readonly originalStartUtc: number;
  readonly scope: RecurringScope;
}

export interface UpdateRecurringParams extends RecurringTargetParams {
  readonly changes: UpdateEventParams['changes'];
}

type RecurringEditError =
  | CalendarNotWritableError
  | EventNotFoundError
  | EventProviderError
  | RecurringEditUnsupportedError
  | SqlError;

/** A recurring update can also refuse the edit's times or an off-rule split. */
type RecurringUpdateError =
  | RecurringAllDayMoveError
  | RecurringAllDaySwitchError
  | RecurringEditError
  | RecurringSplitUnsupportedError;

export interface EventMutationsShape {
  /** Toggles a task's completion locally and writes it back (Google queue / EventKit). */
  readonly completeTask: (params: {
    readonly accountId: string;
    readonly status: TaskRecord['status'];
    readonly taskId: string;
    readonly taskListId: string;
  }) => Effect.Effect<void, SqlError | TaskNotFoundError | TaskProviderError>;
  /**
   * Turns an event (the whole series for a recurring one) into a task:
   * creates the task in the target list from `draft`, then deletes the
   * event. A failure between the two leaves both, never neither.
   */
  readonly convertEventToTask: (
    params: ConvertEventToTaskParams,
  ) => Effect.Effect<TaskRecord, ConvertError>;
  /**
   * Turns a task into an event: creates the event from `draft`, then
   * deletes the task — and its subtasks, as Google does with a parent.
   */
  readonly convertTaskToEvent: (
    params: ConvertTaskToEventParams,
  ) => Effect.Effect<EventRecord, ConvertError>;
  readonly createEvent: (
    draft: EventDraft,
  ) => Effect.Effect<EventRecord, EventProviderError | SqlError>;
  /**
   * Google: optimistic temp-id row + queued insert (ids are server-assigned).
   * Apple: written to EventKit synchronously; the returned record is final.
   */
  readonly createTask: (params: {
    readonly accountId: string;
    readonly alarms?: ReadonlyArray<number> | undefined;
    /** Absent = no due day. */
    readonly dueDate?: string | undefined;
    readonly dueTime?: string | undefined;
    /**
     * Reminders only, and only from a reminder's own copy (a source made
     * again): no form or turn edits an alarm at a place.
     */
    readonly locationAlarms?: ReadonlyArray<TaskLocationAlarm> | undefined;
    readonly notes?: string | undefined;
    readonly priority?: TaskPriority | undefined;
    readonly recurrence?: TaskRecurrence | undefined;
    readonly taskListId: string;
    readonly title: string;
    readonly url?: string | undefined;
  }) => Effect.Effect<TaskRecord, SqlError | TaskListNotFoundError | TaskProviderError>;
  readonly deleteEvent: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly eventId: string;
  }) => Effect.Effect<void, RecurringEditError>;
  readonly deleteRecurring: (
    params: RecurringTargetParams,
  ) => Effect.Effect<void, RecurringEditError>;
  /** A Google task's subtasks go with it, each a delete of its own: Google deletes them with their parent. */
  readonly deleteTask: (params: {
    readonly accountId: string;
    readonly taskId: string;
    readonly taskListId: string;
  }) => Effect.Effect<void, SqlError | TaskProviderError>;
  /**
   * Removes a queued change the user gave up on and hands its local row
   * back to sync (a dropped create takes its row with it). A copy whose
   * Apple source's calendar or list is gone asks first
   * (`ConfirmSourceLossError`), and goes without it once agreed.
   */
  readonly discardPendingOp: (
    opId: string,
    options?: SourceLossOptions,
  ) => Effect.Effect<void, ConfirmSourceLossError | SourceNotRestoredError | SqlError>;
  /**
   * A pull's page proved these queued writes landed, their answers lost:
   * it brought the event a queued create inserts, or an event in the
   * calendar a queued move takes it to. Each is settled with that record
   * as its answer and leaves the queue, so a discard made later has
   * nothing left to take back. Run inside `whileQueueHeld`, as the pull
   * is: no request is out.
   */
  readonly landedInPull: (
    landed: ReadonlyArray<{ readonly opId: string; readonly record: EventRecord }>,
  ) => Effect.Effect<void>;
  /**
   * The same for to-dos, before a list's page is written: a task in it
   * that a sent create of that list made settles the create, so the page
   * finds the task's row here instead of writing a second one.
   */
  readonly landedTasksInPull: (
    accountId: string,
    taskListId: string,
    items: ReadonlyArray<GcalTask>,
  ) => Effect.Effect<void>;
  /**
   * Moves an event (the whole series for a recurring one) to another
   * calendar: a server move inside one Google account, EventKit's own
   * calendar change between Apple calendars, otherwise a copy into the
   * target followed by a delete of the source.
   */
  readonly moveEvent: (params: MoveEventParams) => Effect.Effect<void, MoveError>;
  /**
   * Moves a task to another list: EventKit's own list change between
   * Reminders lists and Google's `tasks.move` inside one Google account
   * (identity kept, subtasks along), otherwise a create in the target
   * from `draft` — and of each subtask, nested again on Google — followed
   * by a delete of the source. Completion follows the task. Returns the
   * record now in the target list.
   */
  readonly moveTask: (
    params: MoveTaskParams,
  ) => Effect.Effect<
    TaskRecord,
    | CopyDestinationUnavailableError
    | SqlError
    | TaskCreatePendingError
    | TaskListNotFoundError
    | TaskNotFoundError
    | TaskProviderError
  >;
  /** What deleteTask takes with it: the task's subtasks. */
  readonly previewDeleteTask: (
    params: TaskAddressParams,
  ) => Effect.Effect<TaskDeletePreview, SqlError>;
  /** What convertEventToTask with this source and target would drop (see core eventToTaskLoss). */
  readonly previewEventToTask: (
    params: PreviewEventToTaskParams,
  ) => Effect.Effect<EventToTaskPreview, MoveError>;
  /** What moveEvent with these params would drop (see core moveLoss). */
  readonly previewMove: (params: MoveEventParams) => Effect.Effect<MoveLoss, MoveError>;
  /** What moveTask with this source and target would drop (see core taskMoveLoss). */
  readonly previewMoveTask: (
    params: PreviewMoveTaskParams,
  ) => Effect.Effect<TaskMoveLoss, SqlError | TaskNotFoundError>;
  /**
   * What the same `updateRecurring` would take from the occurrences
   * changed on their own; writes nothing. None where the edit keeps
   * their slots or takes their day away, for one occurrence, and for a
   * split later in the series (which replaces what follows by its nature).
   */
  readonly previewSeriesEdit: (
    params: UpdateRecurringParams,
  ) => Effect.Effect<SeriesEditLoss, SqlError>;
  /** What convertTaskToEvent would drop, from the stored task (see core taskToEventLoss). */
  readonly previewTaskToEvent: (
    params: TaskAddressParams,
  ) => Effect.Effect<TaskToEventLoss, SqlError | TaskNotFoundError>;
  /** Drains due pending ops (serialized); safe to call concurrently. */
  readonly processPendingOps: Effect.Effect<void>;
  /**
   * Before an account is removed, which takes its queued ops with it: a
   * copy a move or a conversion queued there will never land, so what it
   * was copied from stays — put back on Google, or made again in Apple.
   * An Apple source EventKit will not take back keeps the account, its
   * copy and all (`SourceNotRestoredError`); the other copies go. One
   * whose calendar or list is gone asks first (`ConfirmSourceLossError`).
   */
  readonly releaseAccountCopies: (
    accountId: string,
    options?: SourceLossOptions,
  ) => Effect.Effect<void, ConfirmSourceLossError | SourceNotRestoredError | SqlError>;
  /**
   * Places a Google task inside its list (`tasks.move` with `parent` /
   * `previous`): the row takes its new parent and a provisional position
   * at once, the move is queued, and once it lands the list's order is
   * read back from Google. A task Google has not created yet cannot be
   * placed or be a parent. Reminders have no order or subtasks.
   */
  readonly reorderTask: (
    params: ReorderTaskParams,
  ) => Effect.Effect<
    void,
    | SqlError
    | TaskCreatePendingError
    | TaskHierarchyError
    | TaskNotFoundError
    | UnsupportedForProviderError
  >;
  /**
   * Settles an op a 412 parked. 'mine' re-sends it without If-Match (a
   * change whose event Google deleted is re-created); 'theirs' fetches
   * Google's current version into the local row and drops the change. A
   * no-op when the op is gone or no longer parked.
   */
  readonly resolveConflict: (params: {
    readonly choice: ConflictChoice;
    readonly opId: string;
  }) => Effect.Effect<void, ConflictNotResolvableError | GoogleRequestError | SqlError>;
  /**
   * Updates the caller's own attendee responseStatus (series-wide).
   * `occurrenceId`: the stored occurrence answered from, which answers
   * for itself when the series `eventId` names is not stored (an
   * invitation to that one occurrence).
   */
  readonly respondToEvent: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly eventId: string;
    readonly occurrenceId?: string | undefined;
    readonly response: RsvpResponse;
  }) => Effect.Effect<void, EventNotFoundError | EventProviderError | NotAttendeeError | SqlError>;
  /**
   * Makes queued changes waiting out a backoff due now (see
   * PendingOpRepo.retryNow): the user did something that is a reason to
   * try again — reconnected, came back to the app, woke the machine.
   */
  readonly retryPendingOps: Effect.Effect<void>;
  /** Recolors a calendar locally and writes it back to Google. */
  readonly setCalendarColor: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly colorHex: string;
  }) => Effect.Effect<void, EventProviderError | InvalidColorError | SqlError>;
  /**
   * Discards a change that was never sent, as `discardPendingOp` does.
   * Run inside `whileQueueHeld`, whose hold that one would wait for.
   */
  readonly takeBackUnsent: (
    opId: string,
  ) => Effect.Effect<void, SourceGoneError | SourceNotRestoredError | SqlError>;
  /**
   * The queued changes the drain sent to Google since this was last asked,
   * whatever Google answered. The sync engine's: their calendars and lists
   * are pulled at its next pass, however quiet they were (pacing.ts).
   */
  readonly takeSent: Effect.Effect<ReadonlyArray<PendingOp>>;
  readonly updateEvent: (params: UpdateEventParams) => Effect.Effect<void, RecurringEditError>;
  readonly updateRecurring: (
    params: UpdateRecurringParams,
  ) => Effect.Effect<void, RecurringUpdateError>;
  /** Edits a task; Google gets title/notes/due, Reminders the full field set. */
  readonly updateTask: (params: {
    readonly accountId: string;
    readonly changes: TaskWriteChanges;
    readonly taskId: string;
    readonly taskListId: string;
  }) => Effect.Effect<void, SqlError | TaskNotFoundError | TaskProviderError>;
  /**
   * Runs `effect` while no drain can push: a task list's pull, which a
   * move landing while its request is out would make stale (Google sends
   * no tombstone for a task that left a list).
   */
  readonly whileQueueHeld: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/** Backoff for transient op failures: 30s · 2^attempts, capped at 30min. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** attempts, 30 * 60 * 1000);
