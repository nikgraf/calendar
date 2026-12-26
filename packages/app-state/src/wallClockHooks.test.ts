import type { SearchResults } from '@calendar/core';
import { EventRecord, EventSearchHit } from '@calendar/core';
import { AsyncResult } from 'effect/reactivity';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';

// The hooks are called without a renderer: state is kept here, and an
// effect runs at once.
const page = vi.hoisted(() => ({
  refresh: vi.fn(),
  result: undefined as unknown,
  sets: [] as Array<unknown>,
  stops: [] as Array<() => void>,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useContext: () => ({ search: () => null }),
  useEffect: (run: () => (() => void) | undefined) => {
    const stop = run();
    if (stop) {
      page.stops.push(stop);
    }
  },
  useState: (initial: unknown) => [
    typeof initial === 'function' ? initial() : initial,
    (next: unknown) => page.sets.push(next),
  ],
}));
vi.mock('@effect/atom-react', async (original) => ({
  ...(await original<typeof import('@effect/atom-react')>()),
  useAtomRefresh: () => page.refresh,
  useAtomValue: () => page.result,
}));

const { useToday } = await import('./hooks.ts');
const { useSearch } = await import('./search.ts');

const HOUR = 3_600_000;
const evening = Date.parse('2026-09-20T20:00:00Z');

/** Ten hours asleep, then a minute awake: only the wall clock ran on. */
const sleepOvernight = () => {
  vi.setSystemTime(evening + 10 * HOUR);
  vi.advanceTimersByTime(60_000);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(evening);
  page.refresh.mockClear();
  page.sets = [];
  page.stops = [];
});
afterEach(() => {
  for (const stop of page.stops) {
    stop();
  }
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

it('useToday has the new day once a Mac has slept through midnight', () => {
  expect(useToday('Europe/Vienna')).toBe('2026-09-20');
  sleepOvernight();
  expect(page.sets.at(-1)).toBe('2026-09-21');
});

it('useSearch looks again once a Mac has slept past the end of a result', () => {
  const event = EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: evening + 2 * HOUR,
    etag: null,
    id: 'dinner',
    isAllDay: false,
    startUtc: evening + HOUR,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Dinner',
    updatedAt: 0,
  });
  const results: SearchResults = {
    best: [],
    near: [],
    past: { hits: [], total: 0 },
    suggestions: [],
    tasks: { tasks: [], total: 0 },
    upcoming: { hits: [EventSearchHit.make({ event, repeating: false })], total: 1 },
  };
  page.result = AsyncResult.success(results);
  useSearch({ terms: ['dinner'] }, 'Europe/Vienna');
  vi.advanceTimersByTime(60_000);
  expect(page.refresh).not.toHaveBeenCalled();
  sleepOvernight();
  expect(page.refresh).toHaveBeenCalledTimes(1);
});
