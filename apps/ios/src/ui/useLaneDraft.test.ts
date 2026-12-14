import { Temporal } from '@calendar/core';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

type Callback = (...args: Array<unknown>) => void;

/** The state setters of the hooks under test, by the order they were made. */
const setters = vi.hoisted(() => [] as Array<ReturnType<typeof vi.fn>>);

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: <T>(value: T) => {
    const set = vi.fn();
    setters.push(set);
    return [value, set];
  },
}));
vi.mock('react-native-gesture-handler', () => ({
  usePanGesture: (config: Record<string, Callback>) => config,
}));
vi.mock('react-native-reanimated', () => ({
  useSharedValue: <T>(value: T) => ({ value }),
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: Callback, ...args: Array<unknown>) => callback(...args),
}));

// Called as plain functions: with the mocks above there is no render.
const { useLaneDraft: laneDraft, useLaneDraftGesture: laneDraftGesture } =
  await import('./useLaneDraft.ts');
const { useDayColumns: layoutColumns } = await import('./useDayColumns.ts');
const shared = <T>(value: T) => ({ value }) as never;

/** Seven days, the first and last off screen: 100-pt columns from x 0. */
const strip = Array.from({ length: 7 }, (_, index) =>
  Temporal.PlainDate.from('2026-12-14').add({ days: index }),
);
const dayColumns = (stripOffset = 0) =>
  layoutColumns({
    buffer: 1,
    columnWidth: 100,
    containerX: shared(0),
    dayCount: 5,
    gutterWidth: 100,
    stripOffset: shared(stripOffset),
  });

beforeEach(() => {
  setters.length = 0;
});

const laneHold = (columns = dayColumns()) => {
  const onCreate = vi.fn();
  const draft = laneDraft({ columns, onCreate, strip });
  const gesture = laneDraftGesture(draft) as unknown as Record<string, Callback>;
  return { gesture, onCreate, setDays: setters[0]! };
};

describe('a new event held in the all-day lane', () => {
  it('stretches from its day to the one under the finger', () => {
    const { gesture, onCreate, setDays } = laneHold();
    gesture['onBegin']!({ absoluteX: 250 });
    gesture['onActivate']!({ absoluteX: 252 });
    expect(setDays).toHaveBeenLastCalledWith({ first: 2, last: 2 });
    gesture['onUpdate']!({ absoluteX: 420 });
    gesture['onUpdate']!({ absoluteX: 430 });
    expect(setDays).toHaveBeenLastCalledWith({ first: 2, last: 4 });
    // Once per day, not per update.
    expect(setDays).toHaveBeenCalledTimes(2);
    gesture['onDeactivate']!({ canceled: false });
    gesture['onFinalize']!({});
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(strip[2], strip[4]);
    expect(setDays).toHaveBeenLastCalledWith(null);
  });

  it('stretches back, and stops at the first day on screen', () => {
    const { gesture, onCreate } = laneHold();
    gesture['onBegin']!({ absoluteX: 350 });
    gesture['onActivate']!({ absoluteX: 350 });
    gesture['onUpdate']!({ absoluteX: 10 });
    gesture['onDeactivate']!({ canceled: false });
    expect(onCreate).toHaveBeenCalledWith(strip[1], strip[3]);
  });

  it('covers one day while the finger is by its press', () => {
    const { gesture, setDays } = laneHold();
    gesture['onBegin']!({ absoluteX: 202 });
    gesture['onActivate']!({ absoluteX: 196 });
    expect(setDays).toHaveBeenLastCalledWith({ first: 2, last: 2 });
  });

  it('waits for the page of a swipe to be drawn', () => {
    const { gesture, onCreate, setDays } = laneHold(dayColumns(-100));
    gesture['onBegin']!({ absoluteX: 250 });
    gesture['onActivate']!({ absoluteX: 250 });
    gesture['onDeactivate']!({ canceled: false });
    expect(setDays).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('makes nothing of a cancelled hold', () => {
    const { gesture, onCreate, setDays } = laneHold();
    gesture['onBegin']!({ absoluteX: 250 });
    gesture['onActivate']!({ absoluteX: 250 });
    gesture['onDeactivate']!({ canceled: true });
    gesture['onFinalize']!({});
    expect(onCreate).not.toHaveBeenCalled();
    expect(setDays).toHaveBeenLastCalledWith(null);
  });
});
