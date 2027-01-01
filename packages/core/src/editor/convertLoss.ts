import { Schema } from 'effect';
import { taskRecurrenceFromLines } from '../recurrence/taskRecurrence.ts';
import {
  type EventReminders,
  type EventVisibility,
  type TaskPriority,
  type TaskProvider,
  type TaskRecord,
  TaskRecurrence,
} from '../types.ts';
import { isMarkedPrivate, joinList, PRIVATE_MARK } from './moveLoss.ts';
import { plural } from '../words.ts';

/**
 * What turning an event into a task, or a task into an event, would drop.
 * Only fields that are actually set count, so a plain "title, day and
 * time" converts without a question. The end time is never a loss (a
 * task has no duration), nor are reminders the calendar's defaults supply,
 * nor links: a meeting link becomes the reminder's URL or is appended to
 * a Google task's notes, and a reminder's URL becomes an Apple event's
 * URL or is appended to a Google event's description.
 */
export const EventToTaskLoss = Schema.Struct({
  /** Guests (rooms excluded); tasks have none. */
  attendees: Schema.Finite,
  /** A timed event heading for Google Tasks, which are date-only. */
  dueTime: Schema.Boolean,
  location: Schema.Boolean,
  /** Occurrences edited or cancelled on their own; the series converts as its rule. */
  modifiedOccurrences: Schema.Finite,
  /**
   * A private event heading for a Reminders list, which others may share
   * and read. Nobody else sees a Google task that has only a day, as all
   * the app makes do (docs/google-sync-and-testing.md).
   */
  privateMark: Schema.Boolean,
  /** A rule Google Tasks cannot repeat at all, or a Reminder cannot express. */
  recurrence: Schema.Boolean,
  /** Explicit reminders that cannot become alarms: every one on Google Tasks, email ones on Reminders. */
  reminders: Schema.Finite,
});
export type EventToTaskLoss = typeof EventToTaskLoss.Type;

/** The event as a record or as the editor's fields: both fit. */
export interface EventConvertSource {
  readonly attendees?:
    | ReadonlyArray<{
        readonly email: string;
        readonly isOrganizer?: boolean | undefined;
        readonly isResource?: boolean | undefined;
        readonly isSelf?: boolean | undefined;
      }>
    | undefined;
  readonly isAllDay: boolean;
  readonly location?: string | undefined;
  /** RFC 5545 lines. */
  readonly recurrence?: ReadonlyArray<string> | undefined;
  readonly reminders?: EventReminders | undefined;
  readonly startTimeZone?: string | undefined;
  /**
   * Whether the time was chosen (a stored event, a drawn slot, a quick-add
   * phrase, an edit) rather than the editor's untouched slot default;
   * absent = chosen. Only a chosen time is carried or counted.
   */
  readonly timeChosen?: boolean | undefined;
  /** A stored Google event's, or the one a new draft was copied with. */
  readonly visibility?: EventVisibility | undefined;
}

/**
 * The preview of an event → task conversion: what it drops, and the
 * series' rule as a reminder can hold it (absent when there is none or
 * it cannot be expressed). The rule rides along because the editor only
 * has the occurrence it was opened from, never the master's lines.
 */
export const EventToTaskPreview = Schema.Struct({
  carriedRecurrence: Schema.optional(TaskRecurrence),
  /** An Apple event's URL: the record only shows a meeting URL (as `hangoutLink`). */
  carriedUrl: Schema.optional(Schema.String),
  loss: EventToTaskLoss,
});
export type EventToTaskPreview = typeof EventToTaskPreview.Type;

export const eventToTaskLoss = (
  source: EventConvertSource,
  target: TaskProvider,
  modifiedOccurrences: number,
): EventToTaskLoss => ({
  attendees: (source.attendees ?? []).filter(
    (attendee) => !attendee.isResource && !attendee.isOrganizer && !attendee.isSelf,
  ).length,
  dueTime: !source.isAllDay && (source.timeChosen ?? true) && target === 'google',
  location: (source.location ?? '').trim() !== '',
  modifiedOccurrences,
  privateMark: target === 'apple' && isMarkedPrivate(source),
  recurrence:
    source.recurrence !== undefined &&
    source.recurrence.length > 0 &&
    (target === 'google' ||
      taskRecurrenceFromLines(source.recurrence, {
        isAllDay: source.isAllDay,
        timeZone: source.startTimeZone ?? 'UTC',
      }) === undefined),
  // Reminders the calendar defaults supply are the calendar's, not the event's.
  reminders:
    source.reminders && !source.reminders.useDefault
      ? source.reminders.overrides.filter(
          (override) => target === 'google' || override.method === 'email',
        ).length
      : 0,
});

/**
 * A loss with what was typed on the to-do since the switch: an event has
 * no priority, the reminder it was to become can.
 */
type EventToTaskFormLoss = EventToTaskLoss & { readonly priority?: boolean };

export const isEventToTaskLossy = (loss: EventToTaskFormLoss): boolean =>
  loss.attendees > 0 ||
  loss.dueTime ||
  loss.location ||
  loss.modifiedOccurrences > 0 ||
  loss.priority === true ||
  loss.privateMark ||
  loss.recurrence ||
  loss.reminders > 0;

/**
 * One sentence for the confirmation, or null when nothing is lost. `verb`
 * names the action ("Converting this event to a reminder", "Switching to
 * a task") so the create-mode flip and the Save-time conversion read right.
 */
export const eventToTaskLossSummary = (loss: EventToTaskFormLoss, verb: string): string | null => {
  const items: Array<string> = [];
  if (loss.attendees > 0) {
    items.push(plural(loss.attendees, 'guest', 'guests'));
  }
  if (loss.dueTime) {
    items.push('the time');
  }
  if (loss.location) {
    items.push('the location');
  }
  if (loss.reminders > 0) {
    items.push(plural(loss.reminders, 'notification', 'notifications'));
  }
  if (loss.priority === true) {
    items.push('the priority');
  }
  if (loss.privateMark) {
    items.push(PRIVATE_MARK);
  }
  if (loss.recurrence) {
    items.push('the repeat rule');
  }
  if (loss.modifiedOccurrences > 0) {
    items.push(plural(loss.modifiedOccurrences, 'modified occurrence', 'modified occurrences'));
  }
  return items.length === 0 ? null : `${verb} drops ${joinList(items)}.`;
};

export const TaskToEventLoss = Schema.Struct({
  /** Alerts after the due time; event notifications only fire before the start. */
  alarmsAfterDue: Schema.Finite,
  completed: Schema.Boolean,
  /** Alerts on arriving at or leaving a place: an event alerts only at times. */
  locationAlarms: Schema.Finite,
  priority: Schema.Boolean,
  /** A repeat rule the app cannot express (it is never carried). */
  recurrence: Schema.Boolean,
  /**
   * A Google task's subtasks: the conversion deletes the task, and Google
   * deletes a parent's subtasks with it. An event cannot hold them.
   */
  subtasks: Schema.Finite,
});
export type TaskToEventLoss = typeof TaskToEventLoss.Type;

export interface TaskConvertSource {
  readonly alarms?: ReadonlyArray<number> | undefined;
  readonly locationAlarms?: ReadonlyArray<unknown> | undefined;
  readonly priority?: TaskPriority | undefined;
  readonly recurrenceUnsupported?: boolean | undefined;
  readonly status?: TaskRecord['status'] | undefined;
}

/** `subtasks`: how many subtasks the task has (the backend counts them, see `previewTaskToEvent`). */
export const taskToEventLoss = (source: TaskConvertSource, subtasks = 0): TaskToEventLoss => ({
  alarmsAfterDue: (source.alarms ?? []).filter((offset) => offset > 0).length,
  completed: source.status === 'completed',
  locationAlarms: source.locationAlarms?.length ?? 0,
  priority: source.priority !== undefined,
  recurrence: source.recurrenceUnsupported === true,
  subtasks,
});

export const isTaskToEventLossy = (loss: TaskToEventLoss): boolean =>
  loss.alarmsAfterDue > 0 ||
  loss.completed ||
  loss.locationAlarms > 0 ||
  loss.priority ||
  loss.recurrence ||
  loss.subtasks > 0;

/**
 * One sentence for the confirmation, or null when nothing is lost (see
 * eventToTaskLossSummary). Deleted subtasks come first: they are the
 * one loss that takes whole tasks.
 */
export const taskToEventLossSummary = (loss: TaskToEventLoss, verb: string): string | null => {
  const items: Array<string> = [];
  if (loss.priority) {
    items.push('the priority');
  }
  if (loss.alarmsAfterDue > 0) {
    items.push(
      plural(loss.alarmsAfterDue, 'alert after the due time', 'alerts after the due time'),
    );
  }
  if (loss.locationAlarms > 0) {
    items.push(plural(loss.locationAlarms, 'alert at a place', 'alerts at a place'));
  }
  if (loss.recurrence) {
    items.push('the repeat rule');
  }
  if (loss.completed) {
    items.push('the completed status');
  }
  const clauses: Array<string> = [];
  if (loss.subtasks > 0) {
    clauses.push(
      loss.subtasks === 1 ? 'deletes its subtask' : `deletes its ${String(loss.subtasks)} subtasks`,
    );
  }
  if (items.length > 0) {
    clauses.push(`drops ${joinList(items)}`);
  }
  return clauses.length === 0 ? null : `${verb} ${clauses.join(' and ')}.`;
};
