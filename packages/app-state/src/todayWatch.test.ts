import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { watchToday } from './todayWatch.ts';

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
