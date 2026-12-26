import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { atClockTime, watchToday } from './wallClock.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Watches Vienna, where it is 22:00 on September 20. */
const watch = () => {
  const days: Array<string> = [];
  const stop = watchToday('Europe/Vienna', (day) => days.push(day));
  return { days, stop };
};

describe('watchToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-09-20T20:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says the day at once, and the next one at midnight', () => {
    const { days, stop } = watch();
    expect(days).toEqual(['2026-09-20']);
    vi.advanceTimersByTime(2 * HOUR - 1);
    expect(days.at(-1)).toBe('2026-09-20');
    vi.advanceTimersByTime(1);
    expect(days.at(-1)).toBe('2026-09-21');
    stop();
  });

  it('turns exactly at midnight when it began between two minutes', () => {
    vi.setSystemTime(Date.parse('2026-09-20T21:58:30Z'));
    const { days, stop } = watch();
    vi.advanceTimersByTime(90_000 - 1);
    expect(days.at(-1)).toBe('2026-09-20');
    vi.advanceTimersByTime(1);
    expect(days.at(-1)).toBe('2026-09-21');
    stop();
  });

  it('has the new day within a minute of a Mac waking the next morning', () => {
    const { days, stop } = watch();
    vi.advanceTimersByTime(10 * MINUTE);
    // Asleep the wall clock runs on, and a timer does not: Chromium's holds.
    vi.setSystemTime(Date.parse('2026-09-21T06:00:00Z'));
    vi.advanceTimersByTime(MINUTE);
    expect(days.at(-1)).toBe('2026-09-21');
    stop();
  });

  it('leaves no timer behind once stopped', () => {
    const { days, stop } = watch();
    vi.advanceTimersByTime(5 * MINUTE);
    stop();
    const said = days.length;
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3 * HOUR);
    expect(days).toHaveLength(said);
  });
});

describe('atClockTime', () => {
  const start = Date.parse('2026-09-20T20:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(start);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once, when the time has come', () => {
    const run = vi.fn();
    atClockTime(start + 90_000, run);
    vi.advanceTimersByTime(90_000 - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(HOUR);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs within a minute of a Mac waking after the time', () => {
    const run = vi.fn();
    atClockTime(start + 2 * HOUR, run);
    vi.advanceTimersByTime(10 * MINUTE);
    vi.setSystemTime(start + 10 * HOUR);
    vi.advanceTimersByTime(MINUTE);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs for a time already past, but not at once', () => {
    const run = vi.fn();
    atClockTime(start - 1, run);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits longer than one timer can hold (24.8 days)', () => {
    const run = vi.fn();
    atClockTime(start + 30 * 24 * HOUR, run);
    vi.advanceTimersByTime(30 * 24 * HOUR - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never runs once stopped', () => {
    const run = vi.fn();
    const stop = atClockTime(start + 2 * HOUR, run);
    vi.advanceTimersByTime(HOUR);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(2 * HOUR);
    expect(run).not.toHaveBeenCalled();
  });
});
