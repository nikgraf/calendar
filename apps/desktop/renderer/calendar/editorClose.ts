import type { TaskRecord } from '@calendar/core';

/**
 * An editor's close after its write (Save, Delete), waiting for the grid
 * to hold the write (`CalendarApp`): the editor's opening, and what lets
 * its write go. Until then Save and Delete stay taken.
 */
export interface PendingClose {
  readonly done: () => void;
  readonly opening: number;
}

/**
 * Whether an editor's close waits for the grid: only while its editor is
 * on the panel (`shown`, the opening the panel holds). A late reply, its
 * editor replaced since, waits for nothing and leaves the close of the
 * editor opened meanwhile as it is. Ending that one left the newer editor
 * up after its own Save, with Save free to write it again.
 */
export const closeWaits = (shown: number | undefined, opening: number): boolean =>
  shown === opening;

/**
 * The waiting close once `ended` is over (the grid holds its write, or
 * the wait ran out): it ends only itself. A close asked meanwhile by the
 * editor opened since waits on. An older close's timer firing just after
 * it used to clear it, and that editor never went.
 */
export const closeEnded = (
  waiting: PendingClose | null,
  ended: PendingClose,
): PendingClose | null => (waiting === ended ? null : waiting);

/**
 * Whether a write of `written` may have changed or removed `task` too: the
 * to-do itself, or a subtask, which moves and goes with it. The row it was
 * asked for from is older than the write, and an editor opened on it would
 * write the old values back.
 */
export const writeTakes = (written: TaskRecord, task: TaskRecord): boolean =>
  task.accountId === written.accountId &&
  task.listId === written.listId &&
  (task.id === written.id || task.parentId === written.id);
