import { type NonEmpty, Temporal } from '@calendar/core';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { HOUR_HEIGHT } from './timelineLayout.ts';

/** The effects the render left, in order. */
const effects = vi.hoisted(() => [] as Array<() => void>);
/** The grid's native side: where it stands, and whom it tells. */
const grid = vi.hoisted(
  (): {
    onScroll: (event: { readonly contentOffset: { readonly y: number } }) => void;
    readonly ref: { current: unknown };
    y: number;
  } => ({ onScroll: () => {}, ref: { current: null }, y: 0 }),
);
/** The UI thread: shared values and reactions outlive a render, by the order of their hooks. */
const ui = vi.hoisted(() => {
  /** A shared value: a timing takes it halfway in one frame and to its end in the next. */
  class Shared {
    glide: { readonly from: number; half: boolean; readonly to: number } | null = null;
    now: unknown;
    constructor(value: unknown) {
      this.now = value;
    }
    get value() {
      return this.now;
    }
    set value(next: unknown) {
      const to =
        typeof next === 'object' && next !== null && 'timingTo' in next
          ? Number(next.timingTo)
          : null;
      this.glide =
        to === null || ui.reduceMotion ? null : { from: Number(this.now), half: true, to };
      if (this.glide === null) {
        this.now = to ?? next;
      }
    }
    step() {
      if (this.glide !== null) {
        const { from, half, to } = this.glide;
        this.now = half ? (from + to) / 2 : to;
        this.glide = half ? { from, half: false, to } : null;
      }
    }
  }
  const ui = {
    hook: 0,
    reactions: [] as Array<{ previous: unknown; run: () => void }>,
    reduceMotion: false,
    Shared,
    values: [] as Array<Shared>,
  };
  return ui;
});

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: (effect: () => void) => {
    effects.push(effect);
  },
  useLayoutEffect: () => {},
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  usePanGesture: () => ({}),
}));
vi.mock('react-native-reanimated', () => ({
  cancelAnimation: () => {},
  default: { ScrollView: 'Animated.ScrollView', View: 'Animated.View' },
  scrollTo: (_ref: unknown, _x: number, y: number) => {
    grid.y = y;
  },
  useAnimatedReaction: <T,>(prepare: () => T, react: (now: T, previous: T | null) => void) => {
    const at = ui.hook++;
    const reaction = (ui.reactions[at] ??= { previous: null, run: () => {} });
    reaction.run = () => {
      const now = prepare();
      react(now, reaction.previous as T | null);
      reaction.previous = now;
    };
  },
  useAnimatedRef: () => grid.ref,
  useAnimatedScrollHandler: (handlers: Pick<typeof grid, 'onScroll'>) => {
    grid.onScroll = handlers.onScroll;
    return handlers;
  },
  useAnimatedStyle: () => ({}),
  useDerivedValue: () => ({ value: 0 }),
  useSharedValue: (value: unknown) => {
    const at = ui.hook++;
    return (ui.values[at] ??= new ui.Shared(value));
  },
  withTiming: (to: number) => ({ timingTo: to }),
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: () => {},
  scheduleOnUI: (work: () => void) => work(),
}));
vi.mock('@calendar/app-state', () => ({
  useGuardedMutations: () => ({}),
  useShadedWeekdays: () => new Set(),
  useUpdateViewPreferences: () => () => {},
  useViewPreferences: () => null,
}));
vi.mock('./AllDayColumn.tsx', () => ({ AllDayColumn: 'AllDayColumn' }));
vi.mock('./DayColumn.tsx', () => ({ DayColumn: 'DayColumn' }));
vi.mock('./LaneDraft.tsx', () => ({ LaneDraftChip: 'LaneDraftChip', LaneHold: 'LaneHold' }));
vi.mock('./WeekStrip.tsx', () => ({ WeekStripCell: 'WeekStripCell' }));
vi.mock('./ZoneCities.tsx', () => ({ ZoneCities: 'ZoneCities' }));
vi.mock('./useDayColumns.ts', () => ({ useDayColumns: () => ({}) }));
vi.mock('./useEdgeScroll.ts', () => ({ useEdgeScroll: () => ({}) }));
vi.mock('./useLaneDraft.ts', () => ({ useLaneDraft: () => ({ days: null }) }));
vi.mock('./useTaskDrag.ts', () => ({ useTaskDrag: () => ({ dragging: null }) }));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useStyles: () => ({}),
  useTheme: () => ({ colors: {} }),
  zoneColor: () => '',
}));

const { DayTimeline } = await import('./DayTimeline.tsx');

type Props = Readonly<Record<string, unknown>>;

/** The props of the first element under `node` that `wanted` picks. */
const find = (node: unknown, wanted: (props: Props) => boolean): Props | undefined => {
  if (Array.isArray(node)) {
    return node.map((child) => find(child, wanted)).find((found) => found !== undefined);
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return undefined;
  }
  const { props } = node as { readonly props: Props };
  return wanted(props) ? props : find(props['children'], wanted);
};

const DAYS: NonEmpty<Temporal.PlainDate> = [Temporal.PlainDate.from('2026-12-28')];
const END = 24 * HOUR_HEIGHT;

const none: ReadonlyArray<never> = [];
const nothing = () => {};

const call = (props: Props | undefined, name: string, event?: unknown) =>
  (props?.[name] as ((event: unknown) => void) | undefined)?.(event);

const react = () => {
  for (const reaction of Object.values(ui.reactions)) {
    reaction.run();
  }
};

const frame = () => {
  for (const value of Object.values(ui.values)) {
    value.step();
  }
  react();
};

/** The day view drawn with a revealed minute: opened first, then drawn again. */
const reveal = (revealMinute: number, revealKey = 'invitation') => {
  effects.length = 0;
  ui.hook = 0;
  const timeline = DayTimeline({
    birthdays: none,
    buffer: 1,
    colorOf: () => '',
    days: DAYS,
    events: none,
    isEventReadOnly: () => false,
    isTaskReadOnly: () => false,
    listColorOf: () => undefined,
    onBirthdayPress: nothing,
    onCreateAllDay: nothing,
    onCreateSlot: nothing,
    onEventPress: nothing,
    onFoldPress: nothing,
    onNavigate: nothing,
    onSelectDay: nothing,
    onTaskPress: nothing,
    onToggleTask: nothing,
    overdue: none,
    revealKey,
    revealMinute,
    secondaryZones: none,
    selected: DAYS[0],
    tasks: none,
    timeZone: 'UTC',
    today: '2026-12-26',
  });
  const root = find(timeline, (props) => props['testID'] === 'day-timeline');
  const scroller = find(timeline, (props) => props['scrollToOverflowEnabled'] === true);
  for (const effect of effects) {
    effect();
  }
  react();
  return {
    layout: (height: number) => {
      call(scroller, 'onLayout', { nativeEvent: { layout: { height } } });
      react();
    },
    /** The grid scrolls, by the person's finger or by VoiceOver. */
    scroll: (y: number) => {
      grid.y = y;
      grid.onScroll({ contentOffset: { y } });
      react();
    },
    /** The glide runs to its end. */
    settle: () => {
      frame();
      frame();
    },
    touch: () => call(root, 'onTouchStart'),
  };
};

beforeEach(() => {
  ui.reactions.length = 0;
  ui.reduceMotion = false;
  ui.values.length = 0;
  grid.y = 0;
  grid.ref.current = {
    scrollTo: ({ y }: { readonly y: number }) => {
      grid.y = y;
    },
  };
});

describe('an evening hour revealed in the day grid', () => {
  it('stops at midnight in a view that just opened', () => {
    const { layout, settle } = reveal(19 * 60);
    layout(500);
    settle();
    expect(grid.y).toBe(END - 500);
  });

  it('follows a grid that gets taller or shorter', () => {
    const { layout, settle } = reveal(19 * 60);
    layout(500);
    settle();
    layout(560);
    expect(grid.y).toBe(END - 560);
    layout(480);
    expect(grid.y).toBe(END - 480);
  });

  it('glides on when the grid was pulled back on the way', () => {
    const { layout, scroll, settle } = reveal(19 * 60);
    layout(500);
    frame();
    scroll(300);
    settle();
    expect(grid.y).toBe(END - 500);
  });

  it('leaves the grid alone once the person has touched it', () => {
    const { layout, scroll, settle, touch } = reveal(19 * 60);
    layout(500);
    settle();
    touch();
    layout(560);
    expect(grid.y).toBe(END - 500);
    scroll(300);
    layout(480);
    expect(grid.y).toBe(300);
  });

  it('leaves the grid where VoiceOver scrolled it, without a touch', () => {
    const { layout, scroll, settle } = reveal(19 * 60);
    layout(500);
    settle();
    scroll(300);
    layout(480);
    layout(560);
    expect(grid.y).toBe(300);
  });

  it.each([false, true])('shows the next hour after such a scroll (Reduce Motion: %s)', (on) => {
    ui.reduceMotion = on;
    const { layout, scroll, settle } = reveal(19 * 60);
    layout(500);
    settle();
    scroll(0);
    reveal(9 * 60, 'another').settle();
    expect(grid.y).toBe(8 * HOUR_HEIGHT);
    scroll(0);
    reveal(9 * 60, 'the same hour on another day').settle();
    expect(grid.y).toBe(8 * HOUR_HEIGHT);
  });
});
