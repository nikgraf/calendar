import { EventRecord, type ParkedOpSummary, type RejectedChange } from '@calendar/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * Just enough of React's hook runtime to run the notice hooks render after
 * render: slots by call order, an effect that runs when its dependencies
 * change (its last cleanup first), an effect event that is the function
 * itself, state that the next render reads.
 */
const react = vi.hoisted(() => {
  let slots: Array<unknown> = [];
  let index = 0;
  return {
    render: <T>(run: () => T): T => {
      index = 0;
      return run();
    },
    reset: () => {
      slots = [];
    },
    useEffect: (effect: () => (() => void) | void, deps: ReadonlyArray<unknown>) => {
      const slot = index++;
      const previous = slots[slot] as
        | { cleanup: (() => void) | void; deps: ReadonlyArray<unknown> }
        | undefined;
      if (!previous || deps.some((dep, at) => dep !== previous.deps[at])) {
        previous?.cleanup?.();
        slots[slot] = { cleanup: effect(), deps };
      }
    },
    useEffectEvent: <F>(callback: F): F => callback,
    useRef: <T>(initial: T): { current: T } => {
      const slot = index++;
      if (!(slot in slots)) {
        slots[slot] = { current: initial };
      }
      return slots[slot] as { current: T };
    },
    useState: <T>(initial: T) => {
      const slot = index++;
      const own = slots;
      if (!(slot in own)) {
        own[slot] = initial;
      }
      const set = (next: T | ((now: T) => T)) => {
        own[slot] = typeof next === 'function' ? (next as (now: T) => T)(own[slot] as T) : next;
      };
      return [own[slot] as T, set] as const;
    },
  };
});
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: react.useEffect,
  useEffectEvent: react.useEffectEvent,
  useRef: react.useRef,
  useState: react.useState,
}));

const {
  conflictAnnouncement,
  firstToTell,
  freshConflicts,
  mutationNoticeText,
  NO_REJECTED_NOTICE,
  NOTICE_MS,
  REJECTED_NOTICE_MS,
  rejectedNoticeStep,
  useConflictAnnouncement,
  useMutationNotice,
  useRejectedNotice,
} = await import('./notices.ts');
const { publishMutationNotice } = await import('./mutationGuard.ts');

const TZ = 'Europe/Vienna';

const event = (title: string) =>
  EventRecord.make({
    accountId: 'a',
    calendarId: 'c',
    endUtc: Date.parse('2026-09-22T08:00:00Z'),
    etag: null,
    id: `e-${title}`,
    isAllDay: false,
    startUtc: Date.parse('2026-09-22T07:00:00Z'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'pending',
    title,
    updatedAt: 0,
  });

const parked = (id: string, title: string): ParkedOpSummary => ({
  accountId: 'a',
  attempts: 0,
  calendarId: 'c',
  conflict: { at: 1, mine: event(title), theirs: event(`${title} (Google)`) },
  createdAt: 1,
  eventId: `e-${title}`,
  id,
  kind: 'update',
  nextAttemptAt: 0,
  title,
});

describe('freshConflicts', () => {
  it('returns what is new and remembers only what is still parked', () => {
    const budget = parked('op-1', 'Budget');
    const offsite = parked('op-2', 'Offsite');
    const first = freshConflicts(new Set(), [budget]);
    expect(first.fresh).toEqual([budget]);

    const second = freshConflicts(first.told, [budget, offsite]);
    expect(second.fresh).toEqual([offsite]);

    // Budget resolved: forgotten, so the set stays the size of the queue.
    const third = freshConflicts(second.told, [offsite]);
    expect(third.fresh).toEqual([]);
    expect([...third.told]).toEqual(['op-2']);
  });
});

describe('conflictAnnouncement', () => {
  it('reads the first new change the way the banner words it', () => {
    expect(conflictAnnouncement([parked('op-1', 'Budget')], TZ)).toBe(
      'Sync conflict: “Budget” changed on Google while your edit waited.',
    );
  });

  it('counts the others that parked with it', () => {
    const three = [parked('op-1', 'Budget'), parked('op-2', 'Offsite'), parked('op-3', 'Lunch')];
    expect(conflictAnnouncement(three.slice(0, 2), TZ)).toBe(
      'Sync conflict: “Budget” changed on Google while your edit waited. 1 more change also conflicts.',
    );
    expect(conflictAnnouncement(three, TZ)).toMatch(/ 2 more changes also conflict\.$/);
  });

  it('has nothing to say when nothing is new', () => {
    expect(conflictAnnouncement([], TZ)).toBeUndefined();
  });
});

describe('useConflictAnnouncement', () => {
  it('announces each parked change once, however often the queue re-renders', () => {
    react.reset();
    const heard: Array<string> = [];
    const render = (queue: ReadonlyArray<ParkedOpSummary>) =>
      react.render(() => useConflictAnnouncement(queue, TZ, (text) => heard.push(text)));
    const budget = parked('op-1', 'Budget');
    const offsite = parked('op-2', 'Offsite');

    // Already parked when the banner mounts: told once.
    render([budget]);
    expect(heard).toEqual(['Sync conflict: “Budget” changed on Google while your edit waited.']);
    // A re-render with an equal queue (a new array) says nothing.
    render([{ ...budget }]);
    expect(heard).toHaveLength(1);
    // A second change parks: only it is told.
    render([budget, offsite]);
    expect(heard.at(-1)).toBe('Sync conflict: “Offsite” changed on Google while your edit waited.');
    // Resolving one is not news.
    render([offsite]);
    render([]);
    expect(heard).toHaveLength(2);
    // The same event parking again later is a new conflict.
    render([parked('op-3', 'Budget')]);
    expect(heard).toHaveLength(3);
  });
});

const rejected = (id: string, at: number): RejectedChange => ({
  accountId: 'a',
  at,
  calendarId: 'c',
  cause: 'refused',
  eventId: `e-${id}`,
  id,
  kind: 'update',
  outcome: 'undone',
  title: id,
});

const raise = () => publishMutationNotice({ action: 'reschedule the event', detail: '' });
const renderFailed = () => react.render<unknown>(() => useMutationNotice());

describe('a failed write’s notice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    react.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts the clock again for a second one', () => {
    renderFailed();
    raise();
    const first = renderFailed();
    expect(first).not.toBeNull();
    vi.advanceTimersByTime(NOTICE_MS - 1000);
    raise();
    const second = renderFailed();
    expect(second).not.toEqual(first);
    vi.advanceTimersByTime(NOTICE_MS - 1);
    expect(renderFailed()).toEqual(second);
    vi.advanceTimersByTime(1);
    expect(renderFailed()).toBeNull();
  });

  // The timer fires between the second notice and the render that would
  // have cleared it.
  it('leaves a second one up when the first one’s timer fires', () => {
    renderFailed();
    raise();
    const first = renderFailed();
    raise();
    vi.advanceTimersByTime(NOTICE_MS);
    const second = renderFailed();
    expect(second).not.toBeNull();
    expect(second).not.toEqual(first);
    vi.advanceTimersByTime(NOTICE_MS);
    expect(renderFailed()).toBeNull();
  });
});

describe('rejectedNoticeStep', () => {
  const dentist = rejected('Dentist', 10);
  const lunch = rejected('Lunch', 20);
  const read = rejectedNoticeStep(NO_REJECTED_NOTICE, [dentist]);

  it('waits for the list, and takes what the first read holds as told', () => {
    expect(rejectedNoticeStep(NO_REJECTED_NOTICE, undefined)).toBe(NO_REJECTED_NOTICE);
    expect(read.shown).toBeNull();
    expect([...(read.seen ?? [])]).toEqual(['Dentist']);
    // Nothing kept yet is a read too: the first rejection after it is news.
    const empty = rejectedNoticeStep(NO_REJECTED_NOTICE, []);
    expect(rejectedNoticeStep(empty, [dentist]).shown?.value).toEqual([dentist]);
  });

  it('shows a change that joined the list, numbered by when it was rejected', () => {
    const next = rejectedNoticeStep(read, [lunch, dentist]);
    expect(next.shown).toEqual({ id: 20, value: [lunch] });
    // The same list again, a failed refresh, one taken off: nothing new.
    expect(rejectedNoticeStep(next, [lunch, dentist])).toBe(next);
    expect(rejectedNoticeStep(next, undefined)).toBe(next);
    expect(rejectedNoticeStep(next, [dentist])).toBe(next);
  });

  it('adds one rejected while the toast is up to the ones it shows', () => {
    const first = rejectedNoticeStep(read, [lunch, dentist]);
    const walk = rejected('Walk', 30);
    expect(rejectedNoticeStep(first, [walk, lunch, dentist]).shown).toEqual({
      id: 30,
      value: [walk, lunch],
    });
  });

  it('does not tell again of one that left the list and is read once more', () => {
    const gone = rejectedNoticeStep(read, []);
    expect(rejectedNoticeStep(gone, [dentist])).toBe(gone);
  });
});

/** As React does for a state set while rendering: render again until it settles. */
const renderRejected = (changes: ReadonlyArray<RejectedChange> | undefined) => {
  react.render(() => useRejectedNotice(changes));
  return react.render(() => useRejectedNotice(changes));
};

describe('useRejectedNotice', () => {
  const dentist = rejected('Dentist', 10);
  const lunch = rejected('Lunch', 20);
  const walk = rejected('Walk', 30);

  beforeEach(() => {
    vi.useFakeTimers();
    react.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows nothing for what was rejected before it mounted', () => {
    expect(renderRejected(undefined).shown).toBeNull();
    expect(renderRejected([dentist]).shown).toBeNull();
    vi.advanceTimersByTime(REJECTED_NOTICE_MS);
    expect(renderRejected([dentist]).shown).toBeNull();
  });

  it('shows a new one until its time is up', () => {
    renderRejected([dentist]);
    const up = renderRejected([lunch, dentist]).shown;
    expect(up).toEqual({ id: 20, value: [lunch] });
    vi.advanceTimersByTime(REJECTED_NOTICE_MS - 1);
    // The same notice, not a copy: a toast keyed or announced by it stays put.
    expect(renderRejected([lunch, dentist]).shown).toBe(up);
    vi.advanceTimersByTime(1);
    expect(renderRejected([lunch, dentist]).shown).toBeNull();
  });

  it('starts the clock again when another joins, and the first one’s timer leaves both up', () => {
    renderRejected([dentist]);
    renderRejected([lunch, dentist]);
    vi.advanceTimersByTime(REJECTED_NOTICE_MS - 1000);
    expect(renderRejected([walk, lunch, dentist]).shown).toEqual({ id: 30, value: [walk, lunch] });
    vi.advanceTimersByTime(1000);
    expect(renderRejected([walk, lunch, dentist]).shown?.value).toEqual([walk, lunch]);
    vi.advanceTimersByTime(REJECTED_NOTICE_MS - 1000);
    expect(renderRejected([walk, lunch, dentist]).shown).toBeNull();
  });

  it('hides at once when asked, and stays hidden', () => {
    renderRejected([dentist]);
    renderRejected([lunch, dentist]).hide();
    expect(renderRejected([lunch, dentist]).shown).toBeNull();
    vi.advanceTimersByTime(REJECTED_NOTICE_MS);
    expect(renderRejected([lunch, dentist]).shown).toBeNull();
  });

  it('drops a change that was taken off the list while the toast is up', () => {
    renderRejected([dentist]);
    renderRejected([walk, lunch, dentist]);
    expect(renderRejected([walk, dentist]).shown).toEqual({ id: 30, value: [walk] });
    expect(renderRejected([dentist]).shown).toBeNull();
  });
});

describe('firstToTell', () => {
  it('lets one of several toasts announce a publish, and none an older one', () => {
    expect(firstToTell('test', 4)).toBe(true);
    // The other mounted toasts offering the same publish.
    expect(firstToTell('test', 4)).toBe(false);
    expect(firstToTell('test', 3)).toBe(false);
    expect(firstToTell('test', 5)).toBe(true);
    // Kinds count apart: a broadcast and a mutation notice may share a number.
    expect(firstToTell('other', 4)).toBe(true);
  });
});

describe('mutationNoticeText', () => {
  it('says what failed and that nothing changed', () => {
    expect(mutationNoticeText({ action: 'reschedule the event', detail: '' })).toBe(
      'Couldn’t reschedule the event — the change was not applied.',
    );
  });
});
