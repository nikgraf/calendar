import { type TaskRecord, Temporal } from '@calendar/core';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { TaskDragLayout } from './useTaskDrag.ts';

type Callback = (...args: Array<unknown>) => void;

const commitTaskDrop = vi.hoisted(() => vi.fn());
/** The reactions the hook registered, run by hand: `[prepare, react]`. */
const reactions = vi.hoisted(
  () => [] as Array<[() => number, (now: number, before: number) => void]>,
);

vi.mock('@calendar/app-state', () => ({
  commitTaskDrop,
  useGuardedMutations: () => ({ updateTask: 'updateTask' }),
}));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: <T>(value: T) => [value, () => {}],
}));
vi.mock('react-native-gesture-handler', () => ({
  usePanGesture: (config: Record<string, Callback>) => config,
}));
vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: (
    prepare: () => number,
    react: (now: number, before: number) => void,
  ): void => {
    reactions.push([prepare, react]);
  },
  useAnimatedStyle: (style: () => unknown) => style,
  useSharedValue: <T>(value: T) => ({ value }),
  withTiming: <T>(value: T) => value,
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: Callback, ...args: Array<unknown>) => callback(...args),
}));

// Called as plain functions: with the mocks above there is no render.
const { useTaskDrag: taskDrag, useTaskDragGesture: taskDragGesture } =
  await import('./useTaskDrag.ts');
const shared = <T>(value: T) => ({ value });

const task = { accountId: 'a', id: 't', listId: 'l' } as unknown as TaskRecord;
const at = (absoluteX: number, absoluteY: number) => ({ absoluteX, absoluteY });
const opacity = (style: unknown) => (style as () => { opacity: number })().opacity;
const FIRST = Temporal.PlainDate.from('2026-12-13');

/**
 * A container at the window's origin, 56 pt of gutter, the lane from y 0 to
 * 28 and the grid under it, scrolled to 7 AM: 10 AM is at y 196.
 */
const hold = ({ buffer = 1, days = 1, stripOffset = 0, width = 336 } = {}) => {
  const ticks = shared(0);
  const scrollY = shared(7 * 56);
  const strip = Array.from({ length: days + 2 * buffer }, (_, index) => FIRST.add({ days: index }));
  const layout = {
    buffer,
    columnWidth: width / days,
    containerHeight: shared(600),
    containerX: shared(0),
    containerY: shared(0),
    edge: { begin: vi.fn(), end: vi.fn(), follow: vi.fn(), scrollY, ticks },
    gutterWidth: 56,
    laneHeight: 28,
    laneTop: shared(0),
    scrollY,
    strip,
    stripOffset: shared(stripOffset),
  };
  const drag = taskDrag(layout as unknown as TaskDragLayout);
  const gesture = taskDragGesture(drag, task, 'grid', false) as unknown as Record<string, Callback>;
  return {
    cancel: () => {
      gesture['onDeactivate']!({ ...at(0, 0), canceled: true });
      gesture['onFinalize']!({});
    },
    drop: (x: number, y: number) => {
      gesture['onDeactivate']!({ ...at(x, y), canceled: false });
      gesture['onFinalize']!({});
    },
    indicators: () => ({
      grid: opacity(drag.gridIndicatorStyle),
      lane: opacity(drag.laneIndicatorStyle),
    }),
    lift: (x: number, y: number) => gesture['onActivate']!(at(x, y)),
    move: (x: number, y: number) => gesture['onUpdate']!(at(x, y)),
    /** The grid scrolled `px` under the finger, as the edge scroll does. */
    scroll: (px: number) => {
      scrollY.value += px;
      ticks.value += 1;
      for (const [prepare, react] of reactions) {
        react(prepare(), ticks.value - 1);
      }
    },
  };
};

const dropped = () => commitTaskDrop.mock.calls.map(([, day, target]) => [day, target]);

beforeEach(() => {
  commitTaskDrop.mockClear();
  reactions.length = 0;
});

describe('a task held in the timeline', () => {
  it('lands on the day and time under the finger', () => {
    const { drop, indicators, lift, move } = hold();
    lift(200, 196);
    move(200, 252);
    expect(indicators()).toEqual({ grid: 1, lane: 0 });
    drop(200, 252);
    expect(dropped()).toEqual([['2026-12-14', { dayIndex: 1, kind: 'timed', minute: 11 * 60 }]]);
  });

  it('stays as it is when let go where it was held', () => {
    for (const y of [14, 220]) {
      const { drop, indicators, lift, move } = hold();
      lift(200, y);
      expect(indicators()).toEqual({ grid: 0, lane: 0 });
      move(204, y + 5);
      drop(204, y + 5);
    }
    expect(dropped()).toEqual([]);
  });

  it('stays as it is when brought back to where it was held', () => {
    const { drop, indicators, lift, move } = hold();
    lift(200, 220);
    move(200, 300);
    move(201, 222);
    expect(indicators()).toEqual({ grid: 0, lane: 0 });
    drop(201, 222);
    expect(dropped()).toEqual([]);
  });

  it('lands under a finger that came back once the grid has scrolled there', () => {
    const { drop, indicators, lift, scroll } = hold();
    lift(200, 196);
    scroll(56);
    expect(indicators()).toEqual({ grid: 1, lane: 0 });
    drop(200, 196);
    expect(dropped()).toEqual([['2026-12-14', { dayIndex: 1, kind: 'timed', minute: 11 * 60 }]]);
  });

  it('stays as it is when brought back to its chip in the lane, the grid scrolled or not', () => {
    const { drop, indicators, lift, move, scroll } = hold();
    lift(200, 14);
    move(200, 90);
    scroll(-56);
    move(202, 15);
    expect(indicators()).toEqual({ grid: 0, lane: 0 });
    drop(202, 15);
    expect(dropped()).toEqual([]);
  });

  it('stays as it is when brought back to its slot where the grid has scrolled it to', () => {
    const { drop, indicators, lift, move, scroll } = hold();
    lift(200, 220);
    move(200, 300);
    scroll(56);
    move(200, 166);
    expect(indicators()).toEqual({ grid: 0, lane: 0 });
    drop(200, 166);
    expect(dropped()).toEqual([]);
  });

  it('goes to the lane when let go there, its slot scrolled under it', () => {
    const { drop, lift, move, scroll } = hold();
    lift(200, 60);
    move(200, 120);
    scroll(46);
    move(200, 14);
    drop(200, 14);
    expect(dropped()).toEqual([['2026-12-14', { dayIndex: 1, kind: 'allDay' }]]);
  });

  it('lands across the edge of lane and grid from where it was held once the grid has scrolled', () => {
    const fromGrid = hold();
    fromGrid.lift(200, 32);
    fromGrid.move(200, 120);
    fromGrid.scroll(56);
    fromGrid.move(200, 24);
    expect(fromGrid.indicators()).toEqual({ grid: 0, lane: 1 });
    fromGrid.drop(200, 24);
    const fromLane = hold();
    fromLane.lift(200, 24);
    fromLane.move(200, 120);
    fromLane.scroll(56);
    fromLane.move(200, 32);
    expect(fromLane.indicators()).toEqual({ grid: 1, lane: 0 });
    fromLane.drop(200, 32);
    expect(dropped()).toEqual([
      ['2026-12-14', { dayIndex: 1, kind: 'allDay' }],
      ['2026-12-14', { dayIndex: 1, kind: 'timed', minute: 8 * 60 }],
    ]);
  });

  it('lands in the grid as far from its chip in the lane as the grid has scrolled', () => {
    const { drop, lift, move, scroll } = hold();
    lift(200, 14);
    move(200, 90);
    scroll(-56);
    drop(200, 70);
    expect(dropped()).toEqual([
      ['2026-12-14', { dayIndex: 1, kind: 'timed', minute: 6 * 60 + 45 }],
    ]);
  });

  it('stays as it is just across the edge of lane and grid when nothing scrolled', () => {
    const { drop, lift } = hold();
    lift(200, 32);
    drop(200, 24);
    lift(200, 24);
    drop(200, 32);
    expect(dropped()).toEqual([]);
  });

  it('stays on a day on screen when let go over the hour gutter or the right edge', () => {
    // 338 / 7 is no round number of points: the first column's own edge is not either.
    for (const layout of [{}, { buffer: 7, days: 7, width: 338 }]) {
      const { drop, lift, move } = hold(layout);
      lift(200, 14);
      move(20, 14);
      drop(20, 14);
      lift(200, 14);
      move(399, 14);
      drop(399, 14);
    }
    expect(dropped().map(([day]) => day)).toEqual([
      '2026-12-14',
      '2026-12-14',
      '2026-12-20',
      '2026-12-26',
    ]);
  });

  it('goes by the days on screen while a swipe’s page is not drawn yet', () => {
    // The strip has moved a day on: the day on screen is the strip's last.
    const { drop, lift, move } = hold({ stripOffset: -336 });
    lift(200, 14);
    move(20, 14);
    drop(20, 14);
    expect(dropped().map(([day]) => day)).toEqual(['2026-12-15']);
  });

  it('makes nothing of a cancelled drag', () => {
    const { cancel, indicators, lift, move } = hold();
    lift(200, 196);
    move(200, 252);
    cancel();
    expect(indicators()).toEqual({ grid: 0, lane: 0 });
    expect(dropped()).toEqual([]);
  });
});
