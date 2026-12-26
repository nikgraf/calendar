import { msUntilNextMidnight, Temporal } from '@calendar/core';

/**
 * The longest wait between two looks at the date. While a Mac sleeps
 * Chromium's timers hold: one set for midnight the evening before would
 * run hours into the next day.
 */
const MAX_WAIT_MS = 60_000;

/**
 * Says today's ISO date in `timeZone` at once, at each local midnight and
 * once a minute besides, so it is right within a minute of a wake or a
 * changed clock. The same day is said again and again: `onDay` must take
 * that lightly. Returns the way to stop.
 */
export const watchToday = (timeZone: string, onDay: (today: string) => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    onDay(Temporal.Now.plainDateISO(timeZone).toString());
    timer = setTimeout(look, Math.min(msUntilNextMidnight(timeZone, Date.now()), MAX_WAIT_MS));
  };
  look();
  return () => clearTimeout(timer);
};
