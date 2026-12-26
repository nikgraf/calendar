import {
  sameByDay,
  Temporal,
  type TaskListInfo,
  type TaskPriority,
  type TaskProvider,
  type TaskRecord,
  type TaskRecurrence,
} from '@calendar/core';

/**
 * The lists the editor's picker offers: every list of every account and
 * provider, since the choice decides the provider on create and moves the
 * task on edit (a Reminders list re-homes in place; anything else is a
 * copy into the target and a delete of the source). Read-only lists
 * (EventKit refuses writes) are never a target — except the list the task
 * is already in, so the picker can still show where it lives.
 */
export const offeredTaskLists = (
  taskLists: ReadonlyArray<TaskListInfo>,
  existing: TaskRecord | undefined,
): ReadonlyArray<TaskListInfo> =>
  taskLists.filter(
    (list) =>
      !list.readOnly || (existing?.listId === list.id && existing.accountId === list.accountId),
  );

/**
 * Why Save refuses a to-do's due day as typed, or undefined. The Mac's
 * field for a Google task is plain text: a day the month does not have
 * ("2027-11-31") was saved, and the calendar could not draw the task.
 */
export const dueDateError = (date: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return 'A due date is required.';
  }
  try {
    Temporal.PlainDate.from(date);
    return undefined;
  } catch {
    return 'That due date is not valid.';
  }
};

/** The editor's fields in their submitted form (trimmed, timed-or-not resolved). */
export interface TaskEditorValues {
  /**
   * Every relative alert (minutes, negative before the due time), the
   * form's own first: the form edits that one, a turn of the Assistant may
   * add or take off others. Empty: none.
   */
  readonly alarms: ReadonlyArray<number>;
  /** Undefined while the task has no due day. */
  readonly dueDate: string | undefined;
  /** Undefined when the reminder is all-day. */
  readonly dueTime: string | undefined;
  readonly listId: string;
  readonly notes: string;
  readonly priority: TaskPriority | undefined;
  readonly recurrence: TaskRecurrence | undefined;
  readonly title: string;
  readonly url: string;
}

/**
 * The stored task as the form reads it, trimmed like the form's own values:
 * a title stored with a space at its end is no edit, and sending it could
 * overwrite one made elsewhere meanwhile.
 */
export const openedTaskValues = (task: TaskRecord): TaskEditorValues => ({
  alarms: task.alarms ?? [],
  dueDate: task.dueDate,
  dueTime: task.dueTime,
  listId: task.listId,
  notes: (task.notes ?? '').trim(),
  priority: task.priority,
  recurrence: task.recurrence,
  title: task.title.trim(),
  url: (task.url ?? '').trim(),
});

/** What `updateTask` accepts — mirrors the rpc payload in @calendar/core. */
export interface TaskEditorChanges {
  readonly alarms?: ReadonlyArray<number> | null;
  readonly dueDate?: string | null;
  readonly dueTime?: string | null;
  readonly moveToListId?: string;
  readonly notes?: string;
  readonly priority?: TaskPriority | null;
  readonly recurrence?: TaskRecurrence | null;
  readonly title?: string;
  readonly url?: string | null;
}

/** Alerts as a set: the same ones in another order are the same. */
const alarmsKey = (alarms: ReadonlyArray<number>): string =>
  [...alarms].sort((a, b) => a - b).join(',');

const sameRecurrence = (a: TaskRecurrence | undefined, b: TaskRecurrence | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.freq === b.freq &&
    a.interval === b.interval &&
    a.count === b.count &&
    a.untilDate === b.untilDate &&
    sameByDay(a.byDay, b.byDay));

/**
 * The fields to send on Save: only those that differ from what the editor
 * opened with. Reminders are edited from other apps too (Reminders.app,
 * Siri, another device) and the change push lands those edits in the
 * mirror within seconds — resending an untouched field would overwrite
 * such an edit with the stale value the form was seeded with. The
 * comparison is against the *opening* snapshot, not the live row: a
 * field the user never touched stays untouched whatever happened to it
 * meanwhile.
 *
 * The alerts compare as the whole list: one the form never showed (a
 * second alert set in Reminders.app) is sent again only when the list
 * changed — by the form's first, or by a turn that added or took one off.
 */
export const taskEditorChanges = ({
  current,
  initial,
  provider,
  recurrenceUnsupported,
}: {
  readonly current: TaskEditorValues;
  readonly initial: TaskEditorValues;
  readonly provider: TaskProvider;
  readonly recurrenceUnsupported: boolean;
}): TaskEditorChanges => {
  const changes: {
    -readonly [K in keyof TaskEditorChanges]: TaskEditorChanges[K];
  } = {};
  if (current.title !== initial.title) {
    changes.title = current.title;
  }
  if (current.notes !== initial.notes) {
    changes.notes = current.notes;
  }
  // A due day can be given, changed or taken away (null: back to "No due
  // date"); an undated task stays undated until it gets a day.
  if (current.dueDate !== initial.dueDate) {
    changes.dueDate = current.dueDate ?? null;
  }
  if (provider !== 'apple') {
    return changes;
  }
  const undated = current.dueDate === undefined;
  const dayTakenAway = undated && initial.dueDate !== undefined;
  // The same alerts in another order are no change (a turn takes one off and adds it back).
  if (alarmsKey(current.alarms) !== alarmsKey(initial.alarms)) {
    changes.alarms = current.alarms.length === 0 ? null : current.alarms;
  }
  // The time goes with the day.
  if (!undated && current.dueTime !== initial.dueTime) {
    changes.dueTime = current.dueTime ?? null;
  }
  if (current.listId !== initial.listId) {
    changes.moveToListId = current.listId;
  }
  if (current.priority !== initial.priority) {
    changes.priority = current.priority ?? null;
  }
  // Never overwrite a rule the form could not show. An undated reminder
  // does not repeat (EventKit refuses one): the hidden rule is never
  // sent, and a day taken away takes the stored rule with it.
  const recurrence = !undated ? current.recurrence : dayTakenAway ? undefined : initial.recurrence;
  if (!recurrenceUnsupported && !sameRecurrence(recurrence, initial.recurrence)) {
    changes.recurrence = recurrence ?? null;
  }
  if (current.url !== initial.url) {
    changes.url = current.url || null;
  }
  return changes;
};
