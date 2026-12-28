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
 * When more than the pace was last asked for: `all` by a pass that reads
 * everything (Sync Now, a new calendar, the iPhone's background refresh),
 * `returned` by the person coming back to the app or the machine waking.
 * A scope not pulled since is still owed that, by whichever pass comes
 * next: at once for `all`, and for `returned` once its last pull is `min`
 * old. So a pull that failed, a pass cut short and a scope that was too
 * young to ask again are not left to wait out their quiet time.
 */
export interface Asked {
  readonly all: number | null;
  readonly returned: number | null;
}

export const NEVER_ASKED: Asked = { all: null, returned: null };

/** A clock set back must not leave a stamp ahead of every pull to come. */
const notAfter = (at: number | null, nowMs: number): number | null =>
  at === null ? null : Math.min(at, nowMs);

/** `asked` as a pass starting now takes it: `everything` when it reads all. */
export const askedAt = (asked: Asked, nowMs: number, everything: boolean): Asked => ({
  all: everything ? nowMs : notAfter(asked.all, nowMs),
  returned: notAfter(asked.returned, nowMs),
});

export const isDue = (options: {
  readonly asked: Asked;
  /** A scope something needs fresher than its pace: never older than this. */
  readonly ceilingMs: number | undefined;
  /** The pass reads everything, one pulled a moment ago too. */
  readonly everything: boolean;
  readonly nowMs: number;
  readonly pace: Pace;
  readonly pulled: Pulled | undefined;
}): boolean => {
  const { asked, ceilingMs, everything, nowMs, pace, pulled } = options;
  const pulledAt = pulled?.pulledAt ?? null;
  if (everything || pulled === undefined || pulledAt === null) {
    return true;
  }
  const age = nowMs - pulledAt;
  // The clock went back: nothing says how old the pull is.
  if (age < 0) {
    return true;
  }
  if (asked.all !== null && pulledAt < asked.all) {
    return true;
  }
  const quiet = Math.max(0, nowMs - pulled.changedAt);
  const wait =
    asked.returned !== null && pulledAt < asked.returned
      ? pace.min
      : Math.min(pace.max, Math.max(pace.min, quiet / QUIET_SHARE));
  return age >= Math.min(wait, ceilingMs ?? Number.POSITIVE_INFINITY);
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
