import { Temporal } from '@calendar/core';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

type Callback = (...args: Array<unknown>) => void;

/** The state setters of the hooks under test, by the order they were made. */
const setters = vi.hoisted(() => [] as Array<ReturnType<typeof vi.fn>>);
/** The last render's `useAnimatedReaction`s, to fire as the UI runtime would. */
const reactions = vi.hoisted(() => [] as Array<(value: unknown, previous: unknown) => void>);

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
  useAnimatedReaction: (_prepare: unknown, react: (value: unknown, previous: unknown) => void) => {
    reactions.push(react);
  },
  useSharedValue: <T>(value: T) => ({ value }),
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: Callback, ...args: Array<unknown>) => callback(...args),
}));

// Called as plain functions: with the mocks above there is no render.
const { useSlotDraft: slotDraft, useSlotDraftGesture: slotDraftGesture } =
  await import('./useSlotDraft.ts');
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
/** 10:00, an hour being 56 pt. */
const TEN = 560;

beforeEach(() => {
  setters.length = 0;
  reactions.length = 0;
});

const gridHold = (columns = dayColumns()) => {
  const edge = {
    begin: vi.fn(),
    end: vi.fn(),
    follow: vi.fn(),
    scrollY: { value: 400 },
    ticks: { value: 0 },
  };
  const onCreate = vi.fn();
  const draft = slotDraft({
    columns,
    edge: edge as never,
    onCreate,
    strip,
  });
  const pan = () => slotDraftGesture(draft) as unknown as Record<string, Callback>;
  return { draft, edge, onCreate, pan };
};
/** The finger `translationY` from where it went down, over `absoluteX`. */
const at = (translationY: number, absoluteX = 250) => ({
  absoluteX,
  absoluteY: 300 + translationY,
  translationY,
});

const laneHold = (columns = dayColumns()) => {
  const onCreate = vi.fn();
  const draft = laneDraft({ columns, onCreate, strip });
  const gesture = laneDraftGesture(draft) as unknown as Record<string, Callback>;
  return { gesture, onCreate, setDays: setters[0]! };
};

describe('a new event held in the grid', () => {
  it('moves with the finger while it is dragged, by less than its own hour too', () => {
    const { draft, onCreate, pan } = gridHold();
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 250, y: TEN + 3 });
    gesture['onActivate']!(at(0));
    expect(draft.active.value).toBe(true);
    expect([draft.startMinute.value, draft.endMinute.value]).toEqual([600, 660]);
    gesture['onUpdate']!(at(28));
    expect([draft.startMinute.value, draft.endMinute.value]).toEqual([630, 690]);
    gesture['onDeactivate']!({ canceled: false });
    gesture['onFinalize']!({});
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(strip[2], {
      endTime: '11:30',
      startTime: '10:30',
    });
    expect(draft.active.value).toBe(false);
  });

  it('goes to the day under the finger, and no further than the days on screen', () => {
    const { draft, onCreate, pan } = gridHold();
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 250, y: TEN });
    gesture['onActivate']!(at(0));
    gesture['onUpdate']!(at(0, 690));
    expect(draft.column.value).toBe(5);
    gesture['onUpdate']!(at(0, 410));
    gesture['onDeactivate']!({ canceled: false });
    expect(onCreate).toHaveBeenCalledWith(strip[4], { endTime: '11:00', startTime: '10:00' });
  });

  it('moves with the grid the edge scroll moves under a still finger', () => {
    const { draft, edge, pan } = gridHold();
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 250, y: TEN });
    gesture['onActivate']!(at(0));
    edge.scrollY.value += 112;
    for (const react of reactions) {
      react(1, 0);
    }
    expect(draft.startMinute.value).toBe(720);
    gesture['onFinalize']!({});
    expect(edge.end).toHaveBeenCalledOnce();
  });

  it('starts where the finger touched down, however the hold drifted', () => {
    const { draft, pan } = gridHold();
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 202, y: TEN });
    gesture['onActivate']!(at(0, 196));
    expect(draft.column.value).toBe(2);
    gesture['onUpdate']!(at(0, 190));
    expect(draft.column.value).toBe(1);
    gesture['onFinalize']!({});
    gesture['onBegin']!({ absoluteX: 250, y: TEN + 7 });
    gesture['onActivate']!(at(9));
    expect(draft.startMinute.value).toBe(600);
    gesture['onUpdate']!(at(-9));
    expect(draft.startMinute.value).toBe(600);
    gesture['onUpdate']!(at(10));
    expect(draft.startMinute.value).toBe(615);
  });

  it('waits for the page of a swipe to be drawn', () => {
    const { draft, onCreate, pan } = gridHold(dayColumns(-100));
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 250, y: TEN });
    gesture['onActivate']!(at(0));
    gesture['onDeactivate']!({ canceled: false });
    gesture['onFinalize']!({});
    expect(draft.active.value).toBe(false);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('makes nothing of a cancelled hold or of a touch that never became one', () => {
    const { edge, onCreate, pan } = gridHold();
    const gesture = pan();
    gesture['onBegin']!({ absoluteX: 250, y: TEN });
    gesture['onFinalize']!({});
    expect(edge.end).not.toHaveBeenCalled();
    gesture['onBegin']!({ absoluteX: 250, y: TEN });
    gesture['onActivate']!(at(0));
    gesture['onDeactivate']!({ canceled: true });
    gesture['onFinalize']!({});
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('is the first finger’s alone', () => {
    const { draft, onCreate, pan } = gridHold();
    const first = pan();
    const second = pan();
    first['onBegin']!({ absoluteX: 250, y: TEN });
    first['onActivate']!(at(0));
    second['onBegin']!({ absoluteX: 510, y: 0 });
    second['onActivate']!(at(0, 510));
    second['onUpdate']!(at(56, 510));
    second['onDeactivate']!({ canceled: false });
    second['onFinalize']!({});
    expect(onCreate).not.toHaveBeenCalled();
    expect(draft.active.value).toBe(true);
    expect([draft.column.value, draft.startMinute.value]).toEqual([2, 600]);
  });
});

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
