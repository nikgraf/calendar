import type { PendingOp } from '@calendar/core';

const KIND_LABEL: Record<PendingOp['kind'], string> = {
  calendarColor: 'Color',
  completeTask: 'Task',
  create: 'Create',
  createTask: 'New task',
  delete: 'Delete',
  deleteTask: 'Delete task',
  move: 'Move',
  moveTask: 'Move task',
  reorderTask: 'Reorder task',
  rsvp: 'RSVP',
  update: 'Update',
  updateTask: 'Edit task',
};

/** Long enough for a status and Google's message, short enough for one row. */
const REASON_MAX = 160;

/** The first line of a recorded failure, capped: a defect's stack is not for the list. */
const reasonLine = (lastError: string): string | null => {
  const line = lastError.trim().split('\n', 1)[0]?.trim() ?? '';
  if (line === '') {
    return null;
  }
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
};

/**
 * One line for the unsynced-changes list: "<kind> · <subject>", plus the
 * retry note when the op has failed before (or the conflict note while a
 * 412 has it parked, or that a discarded move still waits for Google's
 * word), and why the last attempt failed. Desktop had the
 * label map and iOS printed raw kinds ("createTask"); both use this now.
 * Without the reason, an op retrying forever said only that it was — the
 * cause sat in the database of a phone nobody can read.
 */
export const pendingOpLabel = (op: {
  readonly attempts: number;
  readonly calendarId: string;
  readonly conflict?: unknown;
  readonly discarded?: boolean | undefined;
  readonly eventId: string;
  readonly kind: PendingOp['kind'];
  readonly lastError?: string | undefined;
  readonly title?: string | undefined;
}): {
  readonly reason: string | null;
  readonly retry: string | null;
  readonly text: string;
} => ({
  reason:
    op.conflict === undefined &&
    op.discarded !== true &&
    op.attempts > 0 &&
    op.lastError !== undefined
      ? reasonLine(op.lastError)
      : null,
  retry:
    op.conflict !== undefined
      ? 'changed on Google — choose a version'
      : op.discarded === true
        ? op.kind === 'move' || op.kind === 'moveTask'
          ? 'discarded — asking Google whether it had moved'
          : 'discarded — asking Google what it has'
        : op.attempts > 0
          ? `retrying (${String(op.attempts)}×)`
          : null,
  text: `${KIND_LABEL[op.kind]} · ${op.title ?? (op.kind === 'calendarColor' ? op.calendarId : op.eventId)}`,
});

const counted = (count: number, noun: string): string =>
  `${String(count)} ${noun} ${count === 1 ? 'change' : 'changes'}`;

/**
 * What the way into the unsynced-changes list says it holds: the changes
 * still waiting for Google, the ones it turned down for good, or both —
 * "2 unsynced changes", "1 rejected change", "2 unsynced, 1 rejected".
 * Null when there is nothing to open it for.
 */
export const unsyncedLabel = (waiting: number, rejected: number): string | null => {
  if (waiting > 0 && rejected > 0) {
    return `${String(waiting)} unsynced, ${String(rejected)} rejected`;
  }
  if (waiting > 0) {
    return counted(waiting, 'unsynced');
  }
  return rejected > 0 ? counted(rejected, 'rejected') : null;
};

/**
 * What the iPhone's account button wears: the number of unsynced changes
 * while some still wait, as before there was a list of rejected ones;
 * else a dot when an account must sign in again; else the number of
 * rejected changes still kept. The dot is the tabs' only sign of a
 * signed-out account, and a kept rejection can stay a month: it never
 * hides the dot.
 */
export const accountBadge = (
  waiting: number,
  rejected: number,
  signInNeeded: boolean,
):
  | { readonly count: number; readonly kind: 'rejected' | 'waiting' }
  | { readonly kind: 'dot' }
  | null => {
  if (waiting > 0) {
    return { count: waiting + rejected, kind: 'waiting' };
  }
  if (signInNeeded) {
    return { kind: 'dot' };
  }
  return rejected > 0 ? { count: rejected, kind: 'rejected' } : null;
};
