import type { EventRecord } from '@calendar/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

type Callback = (...args: Array<unknown>) => void;

/** A `usePanGesture` config: its options and callbacks. */
type PanMock = Record<string, Callback>;

/** Every `usePanGesture` config the last render passed. */
const pans = vi.hoisted(() => [] as Array<Record<string, Callback>>);
/** The last render's `useAnimatedReaction`s, to fire as the UI runtime would. */
const reactions = vi.hoisted(() => [] as Array<(value: unknown, previous: unknown) => void>);

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useLayoutEffect: () => {},
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: 'View',
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  usePanGesture: (config: Record<string, Callback>) => {
    pans.push(config);
    return config;
  },
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'Animated.View' },
  useAnimatedReaction: (_prepare: unknown, react: (value: unknown, previous: unknown) => void) => {
    reactions.push(react);
  },
  useAnimatedStyle: () => ({}),
  useSharedValue: <T,>(value: T) => ({ value }),
  withTiming: <T,>(value: T) => value,
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: Callback, ...args: Array<unknown>) => callback(...args),
  scheduleOnUI: (callback: Callback, ...args: Array<unknown>) => callback(...args),
}));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useEventTint: () => ({ fill: '#ffffff', text: '#000000' }),
}));

const { DraggableEventBlock, titleLines } = await import('./DraggableEventBlock.tsx');

/** The timeline's edge scroll as a block sees it: the grid's offset and the drag's calls. */
const edgeScroll = () => ({
  begin: vi.fn(),
  end: vi.fn(),
  follow: vi.fn(),
  scrollY: { value: 400 },
  ticks: { value: 0 },
});

/** Builds a 56-pt block once and hands back its pans and the commits it makes. */
const block = (edge: ReturnType<typeof edgeScroll> = edgeScroll()) => {
  pans.length = 0;
  reactions.length = 0;
  const onCommitMove = vi.fn((_deltaMinutes: number) => Promise.resolve());
  const onCommitResize = vi.fn((_deltaMinutes: number) => Promise.resolve());
  DraggableEventBlock({
    clearHeight: 56,
    color: '#3366ff',
    compact: true,
    edgeScroll: edge as never,
    event: { recurrence: null } as unknown as EventRecord,
    height: 56,
    kind: 'block',
    layerGap: null,
    left: 0,
    onCommitMove,
    onCommitResize,
    onPress: () => {},
    readOnly: false,
    secondaryZones: [],
    timeZone: 'UTC',
    top: 0,
    width: '100%',
  });
  return { onCommitMove, onCommitResize, pans: [...pans] };
};

/**
 * A touch at `y` in the block, held until the pan starts (at `startY`: a
 * held finger may drift a little first), dragged half an hour down and let
 * go (or cancelled).
 */
const drag = (pan: PanMock, y: number, options: { canceled?: boolean; startY?: number } = {}) => {
  const canceled = options.canceled ?? false;
  pan['onBegin']!({ y });
  pan['onActivate']!({ absoluteY: 300, y: options.startY ?? y });
  pan['onUpdate']!({ absoluteY: 328, translationY: 28 });
  pan['onDeactivate']!({ canceled, translationY: 28 });
  pan['onFinalize']!({ canceled });
};

/** What a block renders, as the mocks leave it: elements with a string type. */
interface Rendered {
  readonly props: { readonly children?: unknown; readonly style?: unknown };
  readonly type: string;
}

/** Every element of `type` under `node`, outermost first. */
const elementsOf = (node: unknown, type: string): Array<Rendered> => {
  if (Array.isArray(node)) {
    return node.flatMap((child) => elementsOf(child, type));
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return [];
  }
  const element = node as Rendered;
  return [...(element.type === type ? [element] : []), ...elementsOf(element.props.children, type)];
};

/** A style prop's entries merged, later ones winning. */
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : typeof style === 'object' && style !== null
      ? (style as Record<string, unknown>)
      : {};

/**
 * A block of an hour and a half, covered from half an hour in: it shows
 * again below the block lying over it.
 */
const covered = () =>
  DraggableEventBlock({
    clearHeight: 28,
    color: '#3366ff',
    compact: true,
    edgeScroll: edgeScroll() as never,
    event: { recurrence: null, title: 'Planning' } as unknown as EventRecord,
    height: 84,
    kind: 'block',
    layerGap: '#f8f7f4',
    left: 0,
    onCommitMove: () => Promise.resolve(),
    onCommitResize: () => Promise.resolve(),
    onPress: () => {},
    readOnly: false,
    secondaryZones: [],
    timeZone: 'UTC',
    top: 0,
    width: '100%',
  });

describe('a block another lies over', () => {
  it('takes a tap over its whole height, not only on its clear head', () => {
    const [pressable] = elementsOf(covered(), 'Pressable');
    expect(flat(pressable!.props.style)).toMatchObject({ flex: 1 });
    expect(flat(pressable!.props.style)).not.toHaveProperty('maxHeight');
  });

  it('keeps its words to the clear head', () => {
    const [words] = elementsOf(covered(), 'View');
    // 28 pt clear, less the line the covering block draws around itself
    // and the block's padding above and below the words.
    expect(flat(words!.props.style)['maxHeight']).toBe(23);
    // Nothing may show in the clipping view's own padding.
    expect(flat(words!.props.style)).not.toHaveProperty('paddingHorizontal');
    expect(elementsOf(words, 'Text')).toHaveLength(1);
  });

  it('draws the line around itself in the color of its column', () => {
    const [frame] = elementsOf(covered(), 'Animated.View');
    expect(flat(frame!.props.style)).toMatchObject({ borderColor: '#f8f7f4', borderWidth: 1 });
  });
});

describe('titleLines', () => {
  it('fills the room no later block covers, inside the padding', () => {
    // 17-pt lines: an hour (54 pt drawn) holds two, with 4 pt of padding.
    expect(titleLines(54, false, 1)).toBe(2);
    expect(titleLines(55, false, 1)).toBe(3);
    // Half an hour clear above a block lying over this one: one line.
    expect(titleLines(27, false, 1)).toBe(1);
  });

  it('takes the week view’s smaller lines and the text size setting into account', () => {
    expect(titleLines(54, true, 1)).toBe(3);
    expect(titleLines(54, true, 1.35)).toBe(2);
  });

  it('always keeps one line', () => {
    expect(titleLines(12, false, 1.35)).toBe(1);
  });
});

describe('DraggableEventBlock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Two pans (the bottom edge's own and the block's, waiting on it) both
  // started on a hold on the edge; when the block's started first, it never
  // finalized and the block took no drag again.
  it('drags with one pan, so a hold on the bottom edge has nothing to race', () => {
    expect(block().pans).toHaveLength(1);
  });

  it('resizes from a hold on the bottom edge', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block();
    drag(pan!, 50);
    expect(onCommitResize).toHaveBeenCalledWith(30);
    expect(onCommitMove).not.toHaveBeenCalled();
  });

  it('moves from a hold above the bottom edge', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block();
    drag(pan!, 20);
    expect(onCommitMove).toHaveBeenCalledWith(30);
    expect(onCommitResize).not.toHaveBeenCalled();
  });

  // The touch-down picks the drag, as a handle's hit test did: a finger
  // drifting a few points during the hold must not swap move and resize.
  it('picks the drag where the finger touched down, not where the hold ended', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block();
    drag(pan!, 35, { startY: 40 });
    expect(onCommitMove).toHaveBeenCalledWith(30);
    expect(onCommitResize).not.toHaveBeenCalled();
  });

  it('commits nothing for a cancelled drag, and takes the next one', () => {
    const edge = edgeScroll();
    const {
      onCommitResize,
      pans: [pan],
    } = block(edge);
    drag(pan!, 50, { canceled: true });
    expect(onCommitResize).not.toHaveBeenCalled();
    drag(pan!, 50);
    expect(onCommitResize).toHaveBeenCalledWith(30);
    // Each drag ended the edge scroll it started.
    expect(edge.begin).toHaveBeenCalledTimes(2);
    expect(edge.end).toHaveBeenCalledTimes(2);
  });

  it("moves by the finger's travel plus the grid the edge scroll moved under it", () => {
    const edge = edgeScroll();
    const {
      onCommitMove,
      pans: [pan],
    } = block(edge);
    const handlers = pan!;

    handlers['onBegin']!({ y: 20 });
    handlers['onActivate']!({ absoluteY: 300, y: 20 });
    expect(edge.begin).toHaveBeenCalledOnce();
    handlers['onUpdate']!({ absoluteY: 728, translationY: 28 });
    expect(edge.follow).toHaveBeenLastCalledWith(728);
    // Two hours scrolled while the finger held still at the bottom edge.
    edge.scrollY.value += 112;
    for (const react of reactions) {
      react(1, 0);
    }
    handlers['onDeactivate']!({ canceled: false, translationY: 28 });
    handlers['onFinalize']!({ canceled: false });

    expect(onCommitMove).toHaveBeenCalledWith(150);
    expect(edge.end).toHaveBeenCalledOnce();
  });

  it('leaves the edge scroll alone when a touch never became a drag', () => {
    const edge = edgeScroll();
    const {
      pans: [pan],
    } = block(edge);
    pan!['onBegin']!({ y: 20 });
    pan!['onFinalize']!({ canceled: true });
    expect(edge.begin).not.toHaveBeenCalled();
    expect(edge.end).not.toHaveBeenCalled();
  });
});
