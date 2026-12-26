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
/** The UI thread's reactions, each run as Reanimated does: with what it prepared last time. */
const reactions = vi.hoisted(() => [] as Array<() => void>);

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
    let previous: T | null = null;
    reactions.push(() => {
      const now = prepare();
      react(now, previous);
      previous = now;
    });
  },
  useAnimatedRef: () => grid.ref,
  useAnimatedScrollHandler: (handlers: Pick<typeof grid, 'onScroll'>) => {
    grid.onScroll = handlers.onScroll;
    return handlers;
  },
  useAnimatedStyle: () => ({}),
  useDerivedValue: () => ({ value: 0 }),
  useSharedValue: <T,>(value: T) => ({ value }),
  // A glide is over at once here: these tests are about where it ends.
  withTiming: <T,>(value: T) => value,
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

const frame = () => {
  for (const reaction of reactions) {
    reaction();
  }
};

/** The day view opened on a revealed minute, before its grid is laid out. */
const mount = (revealMinute: number) => {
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
    revealKey: 'invitation',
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
  frame();
  return {
    layout: (height: number) => {
      call(scroller, 'onLayout', { nativeEvent: { layout: { height } } });
      frame();
    },
    /** The grid scrolls, by the person's finger or by VoiceOver. */
    scroll: (y: number) => {
      grid.y = y;
      grid.onScroll({ contentOffset: { y } });
      frame();
    },
    touch: () => call(root, 'onTouchStart'),
  };
};

beforeEach(() => {
  effects.length = 0;
  reactions.length = 0;
  grid.y = 0;
  grid.ref.current = {
    scrollTo: ({ y }: { readonly y: number }) => {
      grid.y = y;
    },
  };
});

describe('an evening hour revealed in the day grid', () => {
  it('stops at midnight in a view that just opened', () => {
    const { layout } = mount(19 * 60);
    layout(500);
    expect(grid.y).toBe(END - 500);
  });

  it('follows a grid that gets taller or shorter', () => {
    const { layout } = mount(19 * 60);
    layout(500);
    layout(560);
    expect(grid.y).toBe(END - 560);
    layout(480);
    expect(grid.y).toBe(END - 480);
  });

  it('leaves the grid alone once the person has touched it', () => {
    const { layout, scroll, touch } = mount(19 * 60);
    layout(500);
    touch();
    layout(560);
    expect(grid.y).toBe(END - 500);
    scroll(300);
    layout(480);
    expect(grid.y).toBe(300);
  });

  it('leaves the grid where VoiceOver scrolled it, without a touch', () => {
    const { layout, scroll } = mount(19 * 60);
    layout(500);
    scroll(300);
    layout(480);
    layout(560);
    expect(grid.y).toBe(300);
  });
});
