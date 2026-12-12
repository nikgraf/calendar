import type { TaskRecord } from './types.ts';
import { toZonedDateTime } from './time/convert.ts';
import { snapMinutes } from './time/dragMath.ts';
import { Temporal } from './time/temporal.ts';

/**
 * Timed reminders are points; this synthetic span only reserves overlap
 * space in a day column. Three quarters of an hour is two lines of title
 * at both apps' hour heights: one line said too little of a reminder
 * that shares its row.
 */
export const TIMED_TASK_LAYOUT_MINUTES = 45;

export const calendarTaskKey = (task: Pick<TaskRecord, 'accountId' | 'id' | 'listId'>): string =>
  `task:${task.accountId}:${task.listId}:${task.id}`;

/** An open task whose due day has passed (both dates are 'YYYY-MM-DD', so string order is date order). */
export const isOverdue = (task: Pick<TaskRecord, 'dueDate' | 'status'>, today: string): boolean =>
  task.status === 'needsAction' && task.dueDate !== undefined && task.dueDate < today;

/**
 * The one day a task is drawn on — in the app's views and in a calendar
 * mirror's copies alike. An open task sits on its due day, or on today
 * once that day has passed or when it has none: it stays in view until it
 * is done. A completed task sits on its due day, or on the day it was
 * completed when it has no due day or was completed late — ticking an
 * overdue task must not send it back into the past, out of sight.
 */
export const taskCalendarDate = (
  task: Pick<TaskRecord, 'completedAt' | 'dueDate' | 'status' | 'updatedAt'>,
  today: string,
  timeZone: string,
): string => {
  if (task.status !== 'completed') {
    return task.dueDate !== undefined && task.dueDate >= today ? task.dueDate : today;
  }
  const done = toZonedDateTime(task.completedAt ?? task.updatedAt, timeZone)
    .toPlainDate()
    .toString();
  return task.dueDate !== undefined && done <= task.dueDate ? task.dueDate : done;
};

/**
 * Splits the calendar's tasks by where they are drawn. Given `today` and
 * the zone it is in, every task lands on its `taskCalendarDate`:
 * `overdue` (open, due before today) and `undated` (open, no due day) are
 * drawn on today; `allDay` and `timed` on their own day — group `allDay`
 * by `taskCalendarDate`, since a late or undated completion sits on the
 * day it was completed (in the lane: its due time belongs to another day).
 * Without `today` and `timeZone` tasks stay on their due day and undated
 * ones are dropped. The in-range and overdue queries overlap when a past
 * due day is inside the rendered strip, so tasks are de-duplicated by key
 * first.
 */
export const partitionCalendarTasks = (
  tasks: ReadonlyArray<TaskRecord>,
  today?: string,
  timeZone?: string,
): {
  readonly allDay: Array<TaskRecord>;
  readonly overdue: Array<TaskRecord>;
  readonly timed: Array<TaskRecord>;
  readonly undated: Array<TaskRecord>;
} => {
  const allDay: Array<TaskRecord> = [];
  const overdue: Array<TaskRecord> = [];
  const timed: Array<TaskRecord> = [];
  const undated: Array<TaskRecord> = [];
  const seen = new Set<string>();
  for (const task of tasks) {
    const day =
      today !== undefined && timeZone !== undefined
        ? taskCalendarDate(task, today, timeZone)
        : task.dueDate;
    if (day === undefined) {
      continue;
    }
    const key = calendarTaskKey(task);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (task.dueDate === undefined && task.status === 'needsAction') {
      undated.push(task);
    } else if (today !== undefined && isOverdue(task, today)) {
      overdue.push(task);
    } else if (task.dueTime === undefined || day !== task.dueDate) {
      allDay.push(task);
    } else {
      timed.push(task);
    }
  }
  overdue.sort(
    (a, b) =>
      (a.dueDate ?? '').localeCompare(b.dueDate ?? '') ||
      (a.dueTime ?? '').localeCompare(b.dueTime ?? '') ||
      a.title.localeCompare(b.title),
  );
  undated.sort((a, b) => a.title.localeCompare(b.title));
  return { allDay, overdue, timed, undated };
};

/** A group of today's backlog that the all-day lane can fold into one chip. */
export type TaskFold = 'overdue' | 'undated';

/** The lane's id for a fold's chip, apart from every task's `calendarTaskKey`. */
export const taskFoldKey = (fold: TaskFold): string => `fold:${fold}`;

/** One entry of today's backlog in the lane: a folded group, or a task drawn as its own chip. */
export type TaskBacklogEntry =
  | { readonly fold: TaskFold; readonly kind: 'fold'; readonly tasks: ReadonlyArray<TaskRecord> }
  | { readonly kind: 'task'; readonly task: TaskRecord };

const backlogEntries = (
  fold: TaskFold,
  tasks: ReadonlyArray<TaskRecord>,
): Array<TaskBacklogEntry> =>
  tasks.length > 1
    ? [{ fold, kind: 'fold', tasks }]
    : tasks.map((task) => ({ kind: 'task', task }));

/**
 * The overdue and undated tasks today's column carries, as the all-day
 * lane draws them: a group of two or more folds into one chip that opens
 * its list — a backlog is a to-do list, not the day's agenda, and a chip
 * per task pushed the timed grid off the screen — while a group of one
 * stays that task's own chip. Overdue first, each group in
 * `partitionCalendarTasks`' order.
 */
export const foldTaskBacklog = (
  overdue: ReadonlyArray<TaskRecord>,
  undated: ReadonlyArray<TaskRecord>,
): Array<TaskBacklogEntry> => [
  ...backlogEntries('overdue', overdue),
  ...backlogEntries('undated', undated),
];

const DAY_MINUTES = 24 * 60;

const minutesOf = (time: string): number => {
  const parsed = Temporal.PlainTime.from(time);
  return parsed.hour * 60 + parsed.minute;
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

/**
 * Projects a point-in-time reminder into the ordinary overlap layout. A
 * reminder's due date and time are wall-clock values (EventKit stores them
 * as date components), so this never goes through a time zone. Near
 * midnight the synthetic interval shifts upward so its compact block
 * remains wholly visible on the reminder's due day.
 */
export const timedTaskSlot = (
  task: Pick<TaskRecord, 'dueDate' | 'dueTime'>,
): { readonly endMinute: number; readonly startMinute: number } | undefined => {
  if (task.dueDate === undefined || task.dueTime === undefined) {
    return undefined;
  }
  const startMinute = Math.min(minutesOf(task.dueTime), DAY_MINUTES - TIMED_TASK_LAYOUT_MINUTES);
  return { endMinute: startMinute + TIMED_TASK_LAYOUT_MINUTES, startMinute };
};

/**
 * Move a timed reminder with the calendar's 15-minute drag rules. A time
 * move starts from where the block is drawn — not the stored time, which
 * differs near midnight — so the reminder lands where it was dropped. A
 * day-only move keeps the stored time.
 */
export const moveTimedTask = (
  task: Pick<TaskRecord, 'dueDate' | 'dueTime'>,
  deltaMinutes: number,
  deltaDays = 0,
): { readonly dueDate?: string; readonly dueTime?: string } | undefined => {
  const slot = timedTaskSlot(task);
  if (slot === undefined || task.dueDate === undefined || task.dueTime === undefined) {
    return undefined;
  }
  const minutes = snapMinutes(deltaMinutes);
  const from =
    minutes === 0
      ? Temporal.PlainTime.from(task.dueTime)
      : new Temporal.PlainTime(Math.floor(slot.startMinute / 60), slot.startMinute % 60);
  // Apart: one duration cannot mix signs (a day right, an hour up).
  const moved = Temporal.PlainDate.from(task.dueDate)
    .toPlainDateTime(from)
    .add({ days: deltaDays })
    .add({ minutes });
  const dueDate = moved.toPlainDate().toString();
  const dueTime = `${pad2(moved.hour)}:${pad2(moved.minute)}`;
  if (dueDate === task.dueDate && dueTime === task.dueTime) {
    return undefined;
  }
  return {
    ...(dueDate === task.dueDate ? {} : { dueDate }),
    ...(dueTime === task.dueTime ? {} : { dueTime }),
  };
};

/** A drop from a chip drag: a day in the all-day lane, or a day and a minute in the grid. */
export type TaskDrop =
  | { readonly dueDate: string; readonly kind: 'allDay' }
  | { readonly dueDate: string; readonly kind: 'timed'; readonly minute: number };

export type TaskDropResult =
  | { readonly changes: { readonly dueDate?: string; readonly dueTime?: string | null } }
  /** The target needs a field this task's provider cannot hold — refuse visibly, never silently. */
  | { readonly unsupported: 'dueTime' };

/**
 * The changes a drop asks for, or undefined when it asks for nothing. A grid
 * drop gives the task that day and time; a lane drop gives it that day and
 * clears the time (also when an overdue timed reminder is dragged along the
 * lane it is drawn in). Google Tasks are date-only, so a grid drop on one is
 * reported as unsupported rather than turned into a day-only move.
 */
export const dropTaskChanges = (
  task: Pick<TaskRecord, 'dueDate' | 'dueTime' | 'provider'>,
  drop: TaskDrop,
): TaskDropResult | undefined => {
  if (drop.kind === 'timed') {
    if (task.provider === 'google') {
      return { unsupported: 'dueTime' };
    }
    const dueTime = `${pad2(Math.floor(drop.minute / 60))}:${pad2(drop.minute % 60)}`;
    const changes = {
      ...(drop.dueDate === task.dueDate ? {} : { dueDate: drop.dueDate }),
      ...(dueTime === task.dueTime ? {} : { dueTime }),
    };
    return Object.keys(changes).length === 0 ? undefined : { changes };
  }
  const changes = {
    ...(drop.dueDate === task.dueDate ? {} : { dueDate: drop.dueDate }),
    ...(task.dueTime === undefined ? {} : { dueTime: null }),
  };
  return Object.keys(changes).length === 0 ? undefined : { changes };
};
