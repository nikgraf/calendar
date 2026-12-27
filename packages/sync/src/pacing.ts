/**
 * How often Google is asked whether a calendar, the task lists or the
 * contacts changed. Every install signs in through one Google Cloud
 * project and shares its request limits, so a scope that stays quiet is
 * asked less and less: a pull waits a quarter of the time since the scope
 * last changed, between its pace's `min` and `max`. One that just changed
 * (a pull brought something, or a change of ours was sent) is asked at
 * `min` again. The engine keeps these stamps in memory: after a launch
 * everything is due once, as it always was.
 */

import { eventsScope, type PendingOp } from '@calendar/core';

export interface Pace {
  /** The longest a quiet scope waits. */
  readonly max: number;
  /** The shortest wait, and the wait when the person comes back to the app. */
  readonly min: number;
}

export interface SyncPacesShape {
  /** The calendar list and each calendar's events. */
  readonly calendars: Pace;
  /** Saved and other contacts. Guest suggestions and birthdays can wait. */
  readonly contacts: Pace;
  /** The task lists with their tasks, as one: only the person's own devices change them. */
  readonly tasks: Pace;
}

const MINUTE_MS = 60_000;

export const DEFAULT_SYNC_PACES: SyncPacesShape = {
  calendars: { max: 15 * MINUTE_MS, min: 1.5 * MINUTE_MS },
  contacts: { max: 6 * 60 * MINUTE_MS, min: 15 * MINUTE_MS },
  tasks: { max: 30 * MINUTE_MS, min: 1.5 * MINUTE_MS },
};

/** Every scope at every pass, as before pacing: for a suite that watches a pull land. */
export const UNPACED: SyncPacesShape = {
  calendars: { max: 0, min: 0 },
  contacts: { max: 0, min: 0 },
  tasks: { max: 0, min: 0 },
};

/** A pull waits this share of the time its scope has been quiet. */
const QUIET_SHARE = 4;

/** What the engine remembers of a scope. */
export interface Pulled {
  /** When a pull last brought something, or a change of ours was last sent. */
  readonly changedAt: number;
  /** When it was last pulled. Null: a change of ours was sent since, so the next pass pulls. */
  readonly pulledAt: number | null;
}

/**
 * Why a pass runs: the timer (`paced`), the person coming back to the app
 * or the machine waking (`returned`: whatever is older than its `min`), or
 * a pass that must read everything (`all`: Sync Now, a new calendar, the
 * iPhone's background refresh).
 */
export type Urgency = 'all' | 'paced' | 'returned';

const URGENCY_RANK: Record<Urgency, number> = { all: 2, paced: 0, returned: 1 };

/** The one of two reasons for a pass that asks for more. */
export const stronger = (one: Urgency, other: Urgency): Urgency =>
  URGENCY_RANK[one] >= URGENCY_RANK[other] ? one : other;

export const isDue = (options: {
  /** A scope something needs fresher than its pace: never older than this. */
  readonly ceilingMs: number | undefined;
  readonly nowMs: number;
  readonly pace: Pace;
  readonly pulled: Pulled | undefined;
  readonly urgency: Urgency;
}): boolean => {
  const { ceilingMs, nowMs, pace, pulled, urgency } = options;
  const pulledAt = pulled?.pulledAt ?? null;
  if (urgency === 'all' || pulled === undefined || pulledAt === null) {
    return true;
  }
  const age = nowMs - pulledAt;
  // The clock went back: nothing says how old the pull is.
  if (age < 0) {
    return true;
  }
  const quiet = Math.max(0, nowMs - pulled.changedAt);
  const paced =
    urgency === 'returned' ? pace.min : Math.min(pace.max, Math.max(pace.min, quiet / QUIET_SHARE));
  return age >= Math.min(paced, ceilingMs ?? Number.POSITIVE_INFINITY);
};

/** A pull that succeeded. A first pull counts as a change: its scope starts at `min`. */
export const afterPull = (pulled: Pulled | undefined, nowMs: number, changed: boolean): Pulled => ({
  changedAt: changed || pulled === undefined ? nowMs : pulled.changedAt,
  pulledAt: nowMs,
});

/** A change of ours went to Google: the next pass reads what Google made of it. */
export const afterWrite = (nowMs: number): Pulled => ({ changedAt: nowMs, pulledAt: null });

/** The calendar list, as a scope: a queued color change is one of its entries. */
export const CALENDAR_LIST_SCOPE = 'calendarList';
/** The task lists and their tasks, paced as one (each list keeps its own sync state). */
export const TASKS_PACE_SCOPE = 'tasks';

/** Whether a queued change is of a task; a record, so a new kind has to say. */
const OF_TASK: Record<PendingOp['kind'], boolean> = {
  calendarColor: false,
  completeTask: true,
  create: false,
  createTask: true,
  delete: false,
  deleteTask: true,
  move: false,
  moveTask: true,
  reorderTask: true,
  rsvp: false,
  update: false,
  updateTask: true,
};

/** The paced scopes a queued change writes to. */
export const scopesOfOp = (
  op: Pick<PendingOp, 'calendarId' | 'kind' | 'targetCalendarId'>,
): ReadonlyArray<string> => {
  if (OF_TASK[op.kind]) {
    return [TASKS_PACE_SCOPE];
  }
  if (op.kind === 'calendarColor') {
    return [CALENDAR_LIST_SCOPE];
  }
  return op.targetCalendarId === undefined
    ? [eventsScope(op.calendarId)]
    : [eventsScope(op.calendarId), eventsScope(op.targetCalendarId)];
};
