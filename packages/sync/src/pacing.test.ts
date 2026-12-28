import { describe, expect, it } from 'vite-plus/test';
import {
  afterPull,
  type Asked,
  askedAt,
  afterWrite,
  CALENDAR_LIST_SCOPE,
  DEFAULT_SYNC_PACES,
  isDue,
  NEVER_ASKED,
  type Pulled,
  scopesOfOp,
  TASKS_PACE_SCOPE,
  UNPACED,
} from './pacing.ts';

const MINUTE = 60_000;
const pace = DEFAULT_SYNC_PACES.calendars;

const NOW = 100 * 60 * MINUTE;

/** Whether a scope last pulled `age` ago and quiet for `quiet` is due. */
const due = (
  age: number,
  quiet: number,
  options: {
    readonly asked?: Partial<Asked>;
    readonly ceilingMs?: number;
    readonly everything?: boolean;
  } = {},
): boolean =>
  isDue({
    asked: { ...NEVER_ASKED, ...options.asked },
    ceilingMs: options.ceilingMs,
    everything: options.everything ?? false,
    nowMs: NOW,
    pace,
    pulled: { changedAt: NOW - quiet, pulledAt: NOW - age },
  });

describe('isDue', () => {
  it('a scope never pulled is due, whatever the pass is for', () => {
    for (const everything of [true, false]) {
      expect(
        isDue({
          asked: NEVER_ASKED,
          ceilingMs: undefined,
          everything,
          nowMs: 0,
          pace,
          pulled: undefined,
        }),
      ).toBe(true);
    }
  });

  it('one that just changed waits the shortest wait', () => {
    expect(due(1.5 * MINUTE - 1, 2 * MINUTE)).toBe(false);
    expect(due(1.5 * MINUTE, 2 * MINUTE)).toBe(true);
  });

  it('a quiet one waits a quarter of the time it has been quiet', () => {
    // Quiet for 20 minutes: five minutes between pulls.
    expect(due(5 * MINUTE - 1, 20 * MINUTE)).toBe(false);
    expect(due(5 * MINUTE, 20 * MINUTE)).toBe(true);
  });

  it('and never longer than the longest wait', () => {
    // Quiet for a day: a quarter of that is six hours, the pace says 15 minutes.
    expect(due(15 * MINUTE - 1, 24 * 60 * MINUTE)).toBe(false);
    expect(due(15 * MINUTE, 24 * 60 * MINUTE)).toBe(true);
  });

  it('coming back to the app asks whatever is older than the shortest wait', () => {
    const asked = { returned: NOW };
    expect(due(1.5 * MINUTE, 24 * 60 * MINUTE, { asked })).toBe(true);
    expect(due(1.5 * MINUTE - 1, 24 * 60 * MINUTE, { asked })).toBe(false);
  });

  it('and one too young then is asked once it is that old, by whichever pass comes', () => {
    // Pulled 40 seconds before the return, which is 50 seconds back.
    const asked = { returned: NOW - 50_000 };
    expect(due(1.5 * MINUTE, 24 * 60 * MINUTE, { asked })).toBe(true);
    // Pulled since the return: back at its pace.
    expect(due(1.5 * MINUTE, 24 * 60 * MINUTE, { asked: { returned: NOW - 2 * MINUTE } })).toBe(
      false,
    );
  });

  it('a pass that reads everything asks one pulled a moment ago too', () => {
    expect(due(0, 0, { everything: true })).toBe(true);
  });

  it('what such a pass did not get to is asked by the next, however young', () => {
    expect(due(10_000, 24 * 60 * MINUTE, { asked: { all: NOW - 5000 } })).toBe(true);
    // Pulled since: back at its pace.
    expect(due(5000, 24 * 60 * MINUTE, { asked: { all: NOW - 10_000 } })).toBe(false);
  });

  it('a ceiling shortens the wait and never lengthens it', () => {
    expect(due(2.5 * MINUTE, 24 * 60 * MINUTE, { ceilingMs: 2.5 * MINUTE })).toBe(true);
    expect(due(2.5 * MINUTE - 1, 24 * 60 * MINUTE, { ceilingMs: 2.5 * MINUTE })).toBe(false);
    expect(due(1.5 * MINUTE, 0, { ceilingMs: 60 * MINUTE })).toBe(true);
  });

  it('a pull stamped in the future is not waited on: the clock went back', () => {
    expect(due(-MINUTE, 0)).toBe(true);
  });

  it('a change of ours that was sent makes its scope due at the next pass', () => {
    expect(
      isDue({
        asked: NEVER_ASKED,
        ceilingMs: undefined,
        everything: false,
        nowMs: 10,
        pace,
        pulled: afterWrite(10),
      }),
    ).toBe(true);
  });
});

describe('askedAt', () => {
  it('a pass that reads everything stamps its start', () => {
    expect(askedAt({ all: 1000, returned: 2000 }, 5000, true)).toEqual({
      all: 5000,
      returned: 2000,
    });
  });

  it('any other pass leaves the stamps as they are', () => {
    expect(askedAt({ all: 1000, returned: null }, 5000, false)).toEqual({
      all: 1000,
      returned: null,
    });
  });

  it('a stamp ahead of the clock comes back to it: the clock went back', () => {
    expect(askedAt({ all: 9000, returned: 8000 }, 5000, false)).toEqual({
      all: 5000,
      returned: 5000,
    });
  });
});

describe('afterPull', () => {
  const before: Pulled = { changedAt: 1000, pulledAt: 2000 };

  it('a pull that brought nothing leaves the scope as quiet as it was', () => {
    expect(afterPull(before, 5000, false)).toEqual({ changedAt: 1000, pulledAt: 5000 });
  });

  it('one that brought something starts the quiet time again', () => {
    expect(afterPull(before, 5000, true)).toEqual({ changedAt: 5000, pulledAt: 5000 });
  });

  it('a first pull counts as a change', () => {
    expect(afterPull(undefined, 5000, false)).toEqual({ changedAt: 5000, pulledAt: 5000 });
  });

  it('a pull after a change of ours keeps the scope asked often for a while', () => {
    expect(afterPull(afterWrite(4000), 5000, false)).toEqual({ changedAt: 4000, pulledAt: 5000 });
  });
});

describe('scopesOfOp', () => {
  it('an event’s change is of its calendar, a move of both', () => {
    expect(
      scopesOfOp({ calendarId: 'cal-1', kind: 'update', targetCalendarId: undefined }),
    ).toEqual(['events:cal-1']);
    expect(scopesOfOp({ calendarId: 'cal-1', kind: 'move', targetCalendarId: 'cal-2' })).toEqual([
      'events:cal-1',
      'events:cal-2',
    ]);
  });

  it('a task’s change is of the task lists, which are paced as one', () => {
    for (const kind of [
      'completeTask',
      'createTask',
      'deleteTask',
      'moveTask',
      'reorderTask',
      'updateTask',
    ] as const) {
      expect(scopesOfOp({ calendarId: 'list-1', kind, targetCalendarId: undefined })).toEqual([
        TASKS_PACE_SCOPE,
      ]);
    }
  });

  it('a calendar’s color is an entry of the calendar list', () => {
    expect(
      scopesOfOp({ calendarId: 'cal-1', kind: 'calendarColor', targetCalendarId: undefined }),
    ).toEqual([CALENDAR_LIST_SCOPE]);
  });
});

describe('UNPACED', () => {
  it('asks every scope at every pass, one read a moment ago too', () => {
    for (const each of [UNPACED.calendars, UNPACED.contacts, UNPACED.tasks]) {
      expect(
        isDue({
          asked: NEVER_ASKED,
          ceilingMs: undefined,
          everything: false,
          nowMs: NOW,
          pace: each,
          pulled: { changedAt: 0, pulledAt: NOW - 1000 },
        }),
      ).toBe(true);
    }
  });
});
