import type { EventRecord } from '@calendar/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

type Callback = (...args: Array<unknown>) => void;

/** A `usePanGesture` config: its options and callbacks. */
type PanMock = Record<string, Callback>;

/** Every `usePanGesture` config the last render passed. */
const pans = vi.hoisted(() => [] as Array<Record<string, Callback>>);
/** The last render's `useAnimatedStyle`s, to read again as the UI runtime would after a change. */
const animatedStyles = vi.hoisted(() => [] as Array<() => Record<string, unknown>>);
/** The last render's `useAnimatedReaction`s, to fire as the UI runtime would. */
const reactions = vi.hoisted(() => [] as Array<(value: unknown, previous: unknown) => void>);

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useLayoutEffect: () => {},
  useState: <T,>(value: T) => [value, () => {}],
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
  useAnimatedStyle: (style: () => Record<string, unknown>) => {
    animatedStyles.push(style);
    return style();
  },
  // Live, as on the UI thread: read again whenever what it derives from changed.
  useDerivedValue: <T,>(derive: () => T) => ({
    get value() {
      return derive();
    },
  }),
  useSharedValue: <T,>(value: T) => ({ value }),
  withTiming: <T,>(value: T) => value,
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: Callback, ...args: Array<unknown>) => callback(...args),
  scheduleOnUI: (callback: Callback, ...args: Array<unknown>) => callback(...args),
}));
vi.mock('./theme.ts', () => ({
  blockTitle: (title: string) => title,
  BOX_FONT_SCALE: 1.35,
  useEventColors: () => ({ fill: '#ffffff', text: '#000000' }),
}));

const { DraggableEventBlock, titleLines } = await import('./DraggableEventBlock.tsx');
// Called as a plain function: with the mocks above there is no render.
const { useDayColumns: layoutColumns } = await import('./useDayColumns.ts');
const shared = <T,>(value: T) => ({ value }) as never;
type HeadPlace = import('./DraggableEventBlock.tsx').HeadPlace;

/** The timeline's edge scroll as a block sees it: the grid's offset and the drag's calls. */
const edgeScroll = () => ({
  begin: vi.fn(),
  end: vi.fn(),
  follow: vi.fn(),
  scrollY: { value: 400 },
  ticks: { value: 0 },
});

/** A strip of 100-pt columns from x 0, of which 1 to 7 are on screen: the block is in the second. */
const dayColumns = (stripOffset = 0) => {
  const columns = layoutColumns({
    buffer: 1,
    columnWidth: 100,
    containerX: shared(0),
    dayCount: 7,
    gutterWidth: 100,
    stripOffset: shared(stripOffset),
  });
  return { ...columns, lower: vi.fn(columns.lower), raise: vi.fn(columns.raise) };
};
const COLUMN = { columnDate: '2026-12-15', columnIndex: 2 };

/** Builds a 56-pt block once and hands back its pans and the commits it makes. */
const block = (
  edge: ReturnType<typeof edgeScroll> = edgeScroll(),
  columns: ReturnType<typeof dayColumns> = dayColumns(),
  endsHere = true,
) => {
  pans.length = 0;
  reactions.length = 0;
  animatedStyles.length = 0;
  const onCommitMove = vi.fn((_deltaMinutes: number, _deltaDays: number) => Promise.resolve());
  const onCommitResize = vi.fn((_deltaMinutes: number) => Promise.resolve());
  DraggableEventBlock({
    clearHeight: 56,
    color: '#3366ff',
    ...COLUMN,
    columns,
    compact: true,
    edgeScroll: edge as never,
    endsHere,
    event: { recurrence: null } as unknown as EventRecord,
    head: null,
    height: 56,
    kind: 'block',
    layer: 0,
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
 * go (or cancelled). `toX` takes it to another day's column.
 */
const drag = (
  pan: PanMock,
  y: number,
  options: {
    canceled?: boolean;
    fromX?: number;
    startY?: number;
    toX?: number;
    translationY?: number;
  } = {},
) => {
  const translationY = options.translationY ?? 28;
  const canceled = options.canceled ?? false;
  pan['onBegin']!({ absoluteX: options.fromX ?? 250, y });
  pan['onActivate']!({ absoluteY: 300, y: options.startY ?? y });
  pan['onUpdate']!({
    absoluteX: options.toX ?? options.fromX ?? 250,
    absoluteY: 300 + translationY,
    translationY,
  });
  pan['onDeactivate']!({ canceled, translationY });
  pan['onFinalize']!({ canceled });
};

/** What a block renders, as the mocks leave it: elements with a string type. */
interface Rendered {
  readonly props: { readonly children?: unknown; readonly style?: unknown };
  readonly type: string;
}

/** Every element of `type` under `node`, outermost first; a component among them is rendered. */
const elementsOf = (node: unknown, type: string): Array<Rendered> => {
  if (Array.isArray(node)) {
    return node.flatMap((child) => elementsOf(child, type));
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return [];
  }
  const element = node as Rendered & { readonly type: unknown };
  if (typeof element.type === 'function') {
    return elementsOf((element.type as (props: unknown) => unknown)(element.props), type);
  }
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
    ...COLUMN,
    columns: dayColumns(),
    compact: true,
    edgeScroll: edgeScroll() as never,
    endsHere: true,
    event: { recurrence: null, title: 'Planning' } as unknown as EventRecord,
    head: null,
    height: 84,
    kind: 'block',
    layer: 1,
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

/**
 * A four-hour rail in the second lane, from 9:00, with its head: 42 pt
 * tall, as wide as the column leaves, and held under the head of a rail
 * that runs until 16:00.
 */
const rail = (
  head: Partial<HeadPlace> = {},
  edge: ReturnType<typeof edgeScroll> = edgeScroll(),
) => {
  pans.length = 0;
  reactions.length = 0;
  animatedStyles.length = 0;
  const onCommitMove = vi.fn((_deltaMinutes: number, _deltaDays: number) => Promise.resolve());
  const onCommitResize = vi.fn((_deltaMinutes: number) => Promise.resolve());
  const onPress = vi.fn();
  const rendered = DraggableEventBlock({
    clearHeight: 224,
    color: '#3366ff',
    ...COLUMN,
    columns: dayColumns(),
    compact: false,
    edgeScroll: edge as never,
    endsHere: true,
    event: { endUtc: 0, recurrence: null, startUtc: 0, title: 'Offsite' } as unknown as EventRecord,
    head: {
      clearHeight: 42,
      earlierEnds: [896],
      ground: '#f8f7f4',
      height: 42,
      joined: true,
      layer: 0,
      left: 15,
      most: 150,
      rank: 1,
      width: 150,
      ...head,
    },
    height: 224,
    kind: 'rail',
    layer: 0,
    layerGap: null,
    left: 15,
    onCommitMove,
    onCommitResize,
    onPress,
    readOnly: false,
    secondaryZones: [],
    timeZone: 'UTC',
    top: 504,
    width: 13,
  });
  return { onCommitMove, onCommitResize, onPress, pans: [...pans], rendered };
};

/** How far down its rail the head is drawn with the grid scrolled to `scrollY`. */
const offsetAt = (scrollY: number, earlierEnds: ReadonlyArray<number>) => {
  const edge = edgeScroll();
  edge.scrollY.value = scrollY;
  rail({ earlierEnds }, edge);
  return (animatedStyles[1]!()['transform'] as Array<{ translateY?: number }>)[1]!.translateY;
};

describe('a rail with its head', () => {
  it('draws the line and, beside it, the head with the words', () => {
    const { rendered } = rail();
    const [line, head] = elementsOf(rendered, 'Animated.View');
    expect(flat(line!.props.style)).toMatchObject({ left: 15, top: 504, width: 13 });
    expect(elementsOf(line, 'Text')).toHaveLength(0);
    // The head starts where its line does: one shape with it.
    expect(flat(head!.props.style)).toMatchObject({ height: 41, left: 15, top: 504, width: 150 });
    const words = elementsOf(head, 'Text').map((text) => text.props.children);
    expect(words[0]).toBe('Offsite');
    expect(words).toHaveLength(2);
  });

  it('opens its event from a tap on the head', () => {
    const { onPress, rendered } = rail();
    const [, head] = elementsOf(rendered, 'Animated.View');
    const [pressable] = elementsOf(head, 'Pressable');
    (pressable!.props as { onPress?: () => void }).onPress?.();
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('moves its event from a hold on the head, and never resizes it', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [, headPan],
    } = rail();
    vi.useFakeTimers();
    // Low in the head: on a block that would be the resize edge.
    drag(headPan!, 40);
    vi.useRealTimers();
    expect(onCommitMove).toHaveBeenCalledWith(30, 0);
    expect(onCommitResize).not.toHaveBeenCalled();
  });

  it('writes what a later block leaves clear', () => {
    // Half an hour clear: two lines of title, the time wrapped away.
    const { rendered } = rail({ clearHeight: 28 });
    const [, head] = elementsOf(rendered, 'Animated.View');
    const [words] = elementsOf(head, 'View');
    expect(flat(words!.props.style)['maxHeight']).toBe(25);
  });

  it('gives a head a few letters wide all its lines for the title', () => {
    const { rendered } = rail({ width: 40 });
    const [, head] = elementsOf(rendered, 'Animated.View');
    const texts = elementsOf(head, 'Text');
    expect(texts).toHaveLength(1);
    expect((texts[0]!.props as { numberOfLines?: number }).numberOfLines).toBe(3);
  });

  it('draws the gap of a head that lies over others, but not along its own line', () => {
    const { rendered } = rail({ layer: 1 });
    const [, head] = elementsOf(rendered, 'Animated.View');
    const gap = elementsOf(head, 'View').find(
      (view) => flat(view.props.style)['borderColor'] === '#f8f7f4',
    );
    expect(flat(gap!.props.style)).toMatchObject({ borderLeftWidth: 0, left: 13 });
  });

  it('draws the head over every line, its own layer on the column included', () => {
    // Another rail's line may start under a head that reaches across its lane.
    const { rendered } = rail();
    const [line, head] = elementsOf(rendered, 'Animated.View');
    expect(flat(line!.props.style)['zIndex']).toBe(0);
    expect(flat(head!.props.style)['zIndex']).toBeGreaterThan(0);
  });

  it('keeps a held head under the finger while the grid scrolls under the drag', () => {
    // Scrolled two hours past the rail's start: the head is held 138 pt down its rail.
    const edge = edgeScroll();
    edge.scrollY.value = 600;
    const {
      pans: [, headPan],
    } = rail({}, edge);
    const headStyle = animatedStyles[1]!;
    const offset = () =>
      (headStyle()['transform'] as Array<{ translateY?: number }>)[1]!.translateY;
    expect(offset()).toBe(138);
    headPan!['onBegin']!({ absoluteX: 250, y: 10 });
    headPan!['onActivate']!({ absoluteY: 300, y: 10 });
    // An hour scrolls under a still finger: the drag takes the event along
    // by that hour, once. The head must not add the scroll a second time.
    edge.scrollY.value += 56;
    for (const react of reactions) {
      react(1, 0);
    }
    expect(offset()).toBe(138 + 56);
    headPan!['onFinalize']!({ canceled: true });
  });

  it('holds the head under one that is still held, and at the top once that rail has ended', () => {
    // Scrolled to 600, the rail starts at 504: a row (42 pt) under the top
    // while the earlier rail runs on.
    expect(offsetAt(600, [896])).toBe(96 + 42);
    // The earlier rail ends at 616: 16 pt of its head still show, this one is right under them.
    expect(offsetAt(600, [616])).toBe(96 + 16);
    // It has ended: at the top, not a row under it.
    expect(offsetAt(620, [616])).toBe(116);
    expect(offsetAt(600, [])).toBe(96);
  });

  it('has no head to draw for a block', () => {
    expect(elementsOf(covered(), 'Animated.View')).toHaveLength(1);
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
    // The second is a rail's head's, off for a block.
    expect(block().pans.filter((pan) => pan['enabled'])).toHaveLength(1);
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

  it('moves an event over midnight from the bottom edge of a day it does not end on', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block(edgeScroll(), dayColumns(), false);
    drag(pan!, 50);
    expect(onCommitMove).toHaveBeenCalledWith(30, 0);
    expect(onCommitResize).not.toHaveBeenCalled();
  });

  it('moves from a hold above the bottom edge', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block();
    drag(pan!, 20);
    expect(onCommitMove).toHaveBeenCalledWith(30, 0);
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
    expect(onCommitMove).toHaveBeenCalledWith(30, 0);
    expect(onCommitResize).not.toHaveBeenCalled();
  });

  it('moves to the day under the finger, at its time or another', () => {
    const {
      onCommitMove,
      pans: [pan],
    } = block();
    drag(pan!, 20, { toX: 510, translationY: 0 });
    expect(onCommitMove).toHaveBeenLastCalledWith(0, 3);
    // A dropped block takes no drag until it is redrawn, so a new one.
    const back = block();
    drag(back.pans[0]!, 20, { toX: 40 });
    expect(back.onCommitMove).toHaveBeenLastCalledWith(30, -1);
  });

  it('keeps its day for a press just outside its column', () => {
    // A week's rail is 4 pt wide and takes touches 6 pt to its left.
    const {
      onCommitMove,
      pans: [pan],
    } = block();
    drag(pan!, 20, { fromX: 197, toX: 195 });
    expect(onCommitMove).toHaveBeenCalledExactlyOnceWith(30, 0);
  });

  it('keeps its day while the page of a swipe is not drawn yet', () => {
    const {
      onCommitMove,
      pans: [pan],
    } = block(edgeScroll(), dayColumns(-700));
    drag(pan!, 20, { toX: 510 });
    expect(onCommitMove).toHaveBeenCalledExactlyOnceWith(30, 0);
  });

  it('draws the move over the other days', () => {
    const columns = dayColumns();
    const {
      pans: [pan],
    } = block(edgeScroll(), columns);
    pan!['onBegin']!({ absoluteX: 250, y: 20 });
    pan!['onActivate']!({ absoluteY: 300, y: 20 });
    expect(columns.raise).toHaveBeenCalledWith(expect.stringMatching(/^2026-12-15\//));
    pan!['onUpdate']!({ absoluteX: 410, absoluteY: 328, translationY: 28 });
    expect(animatedStyles[0]!()['transform']).toEqual([
      { translateX: 200 },
      { translateY: 28 },
      { scale: 1.02 },
    ]);
    pan!['onFinalize']!({ canceled: true });
  });

  it('resizes on its own day, wherever the finger goes', () => {
    const {
      onCommitMove,
      onCommitResize,
      pans: [pan],
    } = block();
    drag(pan!, 50, { toX: 510 });
    expect(onCommitResize).toHaveBeenCalledWith(30);
    expect(onCommitMove).not.toHaveBeenCalled();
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

    handlers['onBegin']!({ absoluteX: 250, y: 20 });
    handlers['onActivate']!({ absoluteY: 300, y: 20 });
    expect(edge.begin).toHaveBeenCalledOnce();
    handlers['onUpdate']!({ absoluteX: 250, absoluteY: 728, translationY: 28 });
    expect(edge.follow).toHaveBeenLastCalledWith(728);
    // Two hours scrolled while the finger held still at the bottom edge.
    edge.scrollY.value += 112;
    for (const react of reactions) {
      react(1, 0);
    }
    handlers['onDeactivate']!({ canceled: false, translationY: 28 });
    handlers['onFinalize']!({ canceled: false });

    expect(onCommitMove).toHaveBeenCalledWith(150, 0);
    expect(edge.end).toHaveBeenCalledOnce();
  });

  it('leaves the edge scroll alone when a touch never became a drag', () => {
    const edge = edgeScroll();
    const {
      pans: [pan],
    } = block(edge);
    pan!['onBegin']!({ absoluteX: 250, y: 20 });
    pan!['onFinalize']!({ canceled: true });
    expect(edge.begin).not.toHaveBeenCalled();
    expect(edge.end).not.toHaveBeenCalled();
  });
});
