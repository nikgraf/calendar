/* eslint-disable react/immutability -- Reanimated shared values are mutable
   refs by design (`.value =` is the API); the React Compiler lint cannot tell
   them from hook state. */
import {
  eventIdentity,
  type EventRecord,
  formatClockTime,
  formatZoneRange,
  heldHeadPin,
  type PositionedBox,
} from '@calendar/core';
import { useLayoutEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { blockTitle, BOX_FONT_SCALE, type EventColors, useEventColors } from './theme.ts';
import {
  headTravel,
  heldHeadWidth,
  heldHeadZ,
  layerZ,
  pxToMinutes,
  SNAP_PX,
} from './timelineLayout.ts';
import type { DayColumns } from './useDayColumns.ts';
import type { EdgeScroll } from './useEdgeScroll.ts';

/**
 * How long a dropped block waits for its write to redraw it before it goes
 * back: a failed write (a toast says so) changes nothing.
 */
const DROP_SETTLE_MS = 1500;

/** How long a moved block takes to slide into the next day's column. */
const DAY_SLIDE_MS = 120;

/** What a drag does: a hold on the bottom edge resizes the block, anywhere else moves it. */
const MOVE = 1;
const RESIZE = 2;
/** How far up from the block's bottom a hold resizes it. */
const RESIZE_EDGE = 16;

/** The title's line heights, before the text size setting scales them. */
const TITLE_LINE = 17;
const TITLE_LINE_COMPACT = 13;
/** A head's lines: two of title, one of time. */
const HEAD_TITLE_LINE = 13;
/** Below this width, in points, a head gives its time's line to the title. */
const NARROW_HEAD = 48;
/** A block has no head, so no rails it would be held under. */
const NO_ENDS: ReadonlyArray<number> = [];

/**
 * A rail's head in points, as the column places it: where the event's
 * words are, at the rail's top.
 */
export interface HeadPlace {
  /** How much of it, from its top, no later block lies over. */
  readonly clearHeight: number;
  /**
   * Where the day's rails that start before its own end, in points from
   * the grid's top: held, it sits under their heads while they run.
   */
  readonly earlierEnds: ReadonlyArray<number>;
  /** The column's own color: the line around a head that lies over others. */
  readonly ground: string;
  readonly height: number;
  /** It starts at its rail's left edge: head and line draw as one shape. */
  readonly joined: boolean;
  readonly layer: number;
  readonly left: number;
  /** The widest it may be, held: from the rail to the column's edge. */
  readonly most: number;
  /** Its place among the held heads it can meet (the layout's): the lowest is on top. */
  readonly rank: number;
  readonly width: number;
}

/**
 * How many lines of title fit in the `room` no later block covers, inside
 * the block's 2-pt padding. Always one: a block too short for it clips it.
 */
export const titleLines = (room: number, compact: boolean, fontScale: number): number =>
  Math.max(1, Math.floor((room - 4) / ((compact ? TITLE_LINE_COMPACT : TITLE_LINE) * fontScale)));

/** What the event's own view is filled with: a stripe is a line without words, a sliver a thin block. */
const groundOf = (tint: EventColors, kind: PositionedBox['kind']): string =>
  kind === 'stripe' ? tint.line : tint.fill;

const snapPx = (px: number): number => {
  'worklet';
  return Math.round(px / SNAP_PX) * SNAP_PX;
};

/**
 * A timed event in a timeline column: long-press-drag moves it (15-minute
 * snap, and to the visible day under the finger), a long press on the
 * bottom edge resizes it (on the day it ends), a tap opens it. Held
 * near the grid's top or bottom edge, either drag scrolls the grid, and the
 * block moves by the finger's travel plus the scroll since the press.
 *
 * The title wraps into the room no later block covers, and the time
 * follows only where it still fits. On a crowded day the layout hands a
 * long event a rail instead (`kind`): the same item with the same
 * gestures, a line as tall as its hours with its words in a head at its
 * start, or none where the rail is a stripe. The head is a view of its
 * own beside the line, so it can lie between the blocks' layers; scrolled
 * past the start it stays at the top of the view until the rail ends.
 * A sliver at the column's right edge is a declined event beside one the
 * user attends, where there is no room for its title: a block too thin
 * for words, with the same gestures.
 */
export function DraggableEventBlock({
  clearHeight,
  color,
  columnDate,
  columnIndex,
  columns,
  compact,
  edgeScroll,
  endsHere,
  event,
  head,
  height,
  kind,
  layer,
  layerGap,
  left,
  onCommitMove,
  onCommitResize,
  onPress,
  readOnly,
  secondaryZones,
  timeZone,
  top,
  width,
}: {
  /** How much of the block, from its top, no later block lies over. */
  clearHeight: number;
  color: string;
  /** The day of the column it is drawn in, and that column's place in the strip. */
  columnDate: string;
  columnIndex: number;
  columns: DayColumns;
  /** Seven columns on a phone, or a block in the slim column: smaller type, no time line. */
  compact: boolean;
  edgeScroll: EdgeScroll;
  /** Whether the event ends on this column's day: one over midnight is resized there only. */
  endsHere: boolean;
  event: EventRecord;
  /** A rail's head; none for a block or a stripe. */
  head: HeadPlace | null;
  height: number;
  kind: PositionedBox['kind'];
  /** How many blocks deep it lies over earlier ones: its place in the column's stacking. */
  layer: number;
  /** The column's color when the block lies over earlier ones: a line of it sets the block apart. */
  layerGap: string | null;
  left: DimensionValue;
  /** Resolves once the write is done (a failure has shown its toast). */
  onCommitMove: (deltaMinutes: number, deltaDays: number) => Promise<void>;
  onCommitResize: (deltaMinutes: number) => Promise<void>;
  onPress: () => void;
  /** In a calendar we cannot write: opens on tap, offers no move or resize. */
  readOnly: boolean;
  /** The non-primary zones; a tall block adds their start–end as a third line. */
  secondaryZones: ReadonlyArray<string>;
  timeZone: string;
  top: number;
  width: DimensionValue;
}) {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  // The whole days a move has taken it: `translateX` is on its way there.
  const dayShift = useSharedValue(0);
  const extraHeight = useSharedValue(0);
  const pressX = useSharedValue(0);
  const lifted = useSharedValue(0);
  // Bumped by every drag, so a drop's late fallback leaves a newer drag alone.
  const drags = useSharedValue(0);
  // 1 from a drop until the block is redrawn (or goes back): the block
  // shows a time its `event` does not have yet, so a drag then would start
  // from the wrong place and write a delta from the old time. It waits.
  const held = useSharedValue(0);
  // The drag under way, MOVE or RESIZE (0 for none, and while a hold waits
  // for `held`).
  const dragging = useSharedValue(0);
  // Whether the touch went down on the bottom edge: that picks the drag, as
  // a handle's hit test did, since a held finger may drift a few points
  // before the long press starts the pan.
  const onEdge = useSharedValue(false);
  // The grid's offset at the press, and the drag's last translation:
  // the block lives in the scrolled content, so a scroll under a still
  // finger moves it as far as the finger would.
  const startScroll = useSharedValue(0);
  const lastTranslation = useSharedValue(0);
  // The head stays in view while its rail runs past: how far below the
  // rail's top that puts it, on the UI thread, with the scroll. It is
  // held under the heads of the rails that started earlier, and moves up
  // as their ends scroll by.
  const headHeight = head?.height ?? 0;
  const earlierEnds = head?.earlierEnds ?? NO_ENDS;
  const travelled = useDerivedValue(() => {
    if (head === null) {
      return 0;
    }
    const scrollY = edgeScroll.scrollY.value;
    const pin = heldHeadPin(scrollY, headHeight, earlierEnds);
    return headTravel(scrollY, pin, { height, top }, headHeight);
  });
  // Where the head was when a drag took its event: it keeps that place on
  // its rail until the event is redrawn. The drag already moves the event
  // by what the grid scrolls under the finger; a head that followed the
  // scroll as well would travel twice as far.
  const grabbedTravel = useSharedValue(0);
  // Recurring instances drag too — the commit becomes a single-instance
  // override. Nothing in a calendar we cannot write moves.
  const draggable = !event.recurrence && !readOnly;

  // A drop stays where the finger left it until the block is drawn at its
  // new time: going back first and jumping forward when the write's
  // refetch lands read as a failed drop. New geometry lets go of it, and so
  // do new times: an event over several days can look the same in a column
  // after a move by whole days. One moved out of the column unmounts here.
  const raiseKey = `${columnDate}/${eventIdentity(event)}`;
  const { raised } = columns;
  useLayoutEffect(() => {
    translateX.value = 0;
    translateY.value = 0;
    dayShift.value = 0;
    extraHeight.value = 0;
    held.value = 0;
  }, [
    top,
    height,
    event.startUtc,
    event.endUtc,
    translateX,
    translateY,
    dayShift,
    extraHeight,
    held,
  ]);

  useLayoutEffect(
    () => () => {
      if (raised.value === raiseKey) {
        raised.value = '';
      }
    },
    [top, height, event.startUtc, event.endUtc, raised, raiseKey],
  );

  const goBack = (drag: number) => {
    'worklet';
    if (drags.value === drag) {
      held.value = 0;
      dayShift.value = 0;
      translateX.value = withTiming(0, { duration: 160 }, (finished) => {
        if (finished) {
          columns.lower(raiseKey);
        }
      });
      translateY.value = withTiming(0, { duration: 160 });
      extraHeight.value = withTiming(0, { duration: 160 });
    }
  };
  const begin = (kind: number, windowY: number) => {
    'worklet';
    if (held.value === 1 || dragging.value !== 0) {
      return;
    }
    dragging.value = kind;
    columns.raise(raiseKey);
    grabbedTravel.value = travelled.value;
    drags.value += 1;
    lifted.value = withTiming(1, { duration: 120 });
    startScroll.value = edgeScroll.scrollY.value;
    lastTranslation.value = 0;
    edgeScroll.begin();
    edgeScroll.follow(windowY);
  };
  const finish = () => {
    'worklet';
    if (dragging.value !== 0) {
      dragging.value = 0;
      lifted.value = withTiming(0, { duration: 120 });
      edgeScroll.end();
    }
  };
  /** How far the drag has moved the block: the finger's travel plus the scroll since the press. */
  const travel = (translationY: number): number => {
    'worklet';
    return translationY + edgeScroll.scrollY.value - startScroll.value;
  };
  /** Draws the drag at the finger's last translation. */
  const place = () => {
    'worklet';
    const shift = snapPx(travel(lastTranslation.value));
    if (dragging.value === MOVE) {
      translateY.value = shift;
    } else if (dragging.value === RESIZE) {
      extraHeight.value = shift;
    }
  };
  /** A move goes to the day under the finger: the block slides over by whole columns. */
  const placeDay = (windowX: number) => {
    'worklet';
    const days = columns.over(columnIndex, pressX.value, windowX) - columnIndex;
    if (dragging.value === MOVE && days !== dayShift.value) {
      dayShift.value = days;
      translateX.value = withTiming(days * columns.width, { duration: DAY_SLIDE_MS });
    }
  };
  const update = (translationY: number, windowX: number, windowY: number) => {
    'worklet';
    if (dragging.value !== 0) {
      lastTranslation.value = translationY;
      edgeScroll.follow(windowY);
      place();
      placeDay(windowX);
    }
  };
  // The edge scroll moved the grid under a still finger.
  useAnimatedReaction(
    () => edgeScroll.ticks.value,
    (tick, previous) => {
      if (previous !== null && tick !== previous) {
        place();
      }
    },
  );
  // The write resolves before its refetch redraws the block; a block still
  // displaced a moment later was not moved (the write failed or changed
  // nothing), so it goes back.
  const settle = (write: Promise<void>, drag: number) => {
    void write.then(() => {
      setTimeout(() => scheduleOnUI(goBack, drag), DROP_SETTLE_MS);
    });
  };

  const commitMove = (translationPx: number, deltaDays: number, drag: number) => {
    const deltaMinutes = pxToMinutes(translationPx);
    if (Math.round(deltaMinutes / 15) === 0 && deltaDays === 0) {
      scheduleOnUI(goBack, drag);
      return;
    }
    settle(onCommitMove(deltaMinutes, deltaDays), drag);
  };
  const commitResize = (translationPx: number, drag: number) => {
    const deltaMinutes = pxToMinutes(translationPx);
    if (Math.round(deltaMinutes / 15) === 0) {
      scheduleOnUI(goBack, drag);
      return;
    }
    settle(onCommitResize(deltaMinutes), drag);
  };

  // One pan for both drags, the touch-down picking which: a handle with
  // a pan of its own and the block's pan waiting on it both started, since
  // RNGH reports a long press active before UIKit lets a waiting pan begin,
  // and the waiting one, failed after it had started, never finalized —
  // the block stayed lifted and took no drag again. Held first, like a
  // move: a pan that took the bottom edge at once won the touch from the
  // ScrollView, and on a short block the edge is much of the block.
  const drawnHeight = Math.max(height - 2, SNAP_PX);
  // The handlers are named, and say they are worklets themselves: the
  // line's pan and the head's share them, and the worklets plugin only
  // marks functions written inside a gesture's own object (it refuses a
  // spread there).
  const onActivate = (start: { readonly absoluteY: number }) => {
    'worklet';
    begin(onEdge.value ? RESIZE : MOVE, start.absoluteY);
  };
  const onDeactivate = (end: { readonly canceled: boolean; readonly translationY: number }) => {
    'worklet';
    if (dragging.value === 0) {
      return;
    }
    // A cancelled pan (the system took the touch) changes nothing.
    if (end.canceled) {
      goBack(drags.value);
      return;
    }
    held.value = 1;
    if (dragging.value === MOVE) {
      scheduleOnRN(commitMove, travel(end.translationY), dayShift.value, drags.value);
    } else {
      scheduleOnRN(commitResize, travel(end.translationY), drags.value);
    }
  };
  const onFinalize = () => {
    'worklet';
    finish();
  };
  const onUpdate = (change: {
    readonly absoluteX: number;
    readonly absoluteY: number;
    readonly translationY: number;
  }) => {
    'worklet';
    update(change.translationY, change.absoluteX, change.absoluteY);
  };
  const pan = usePanGesture({
    activateAfterLongPress: 250,
    enabled: draggable,
    onActivate,
    onBegin: (down) => {
      pressX.value = down.absoluteX;
      onEdge.value = endsHere && down.y >= drawnHeight - RESIZE_EDGE;
    },
    onDeactivate,
    onFinalize,
    onUpdate,
  });
  // A head moves its event like the line does; it has no bottom edge to resize by.
  const headPan = usePanGesture({
    activateAfterLongPress: 250,
    enabled: draggable && head !== null,
    onActivate,
    onBegin: (down) => {
      pressX.value = down.absoluteX;
      onEdge.value = false;
    },
    onDeactivate,
    onFinalize,
    onUpdate,
  });

  const tint = useEventColors(event, color);
  const fontScale = Math.min(useWindowDimensions().fontScale, BOX_FONT_SCALE);
  // What the words have: the part nothing covers, less the line a block
  // lying over this one draws around itself.
  const room = Math.min(height - 2, clearHeight - (clearHeight < height ? 1 : 0));
  // A block lies in its layer; a rail's line under every block and head.
  const restZ = kind === 'block' ? layerZ(layer) : 0;
  const animatedStyle = useAnimatedStyle(() => ({
    height: Math.max(height - 2 + extraHeight.value, SNAP_PX),
    shadowOpacity: lifted.value * 0.3,
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: 1 + lifted.value * 0.02 },
    ],
    zIndex: translateX.value !== 0 || translateY.value !== 0 || lifted.value > 0 ? 20 : restZ,
  }));

  // React hears only that the head is held, to give it its held shape.
  const headLayer = layerZ(head?.layer ?? 0);
  const heldZ = heldHeadZ(head?.rank ?? 0);
  const [headHeld, setHeadHeld] = useState(false);
  useAnimatedReaction(
    () => travelled.value > 0.5,
    (now, before) => {
      if (now !== before) {
        scheduleOnRN(setHeadHeld, now);
      }
    },
  );
  const headStyle = useAnimatedStyle(() => ({
    shadowOpacity: lifted.value * 0.3,
    transform: [
      { translateX: translateX.value },
      {
        translateY:
          translateY.value +
          (dragging.value !== 0 || held.value === 1 ? grabbedTravel.value : travelled.value),
      },
      { scale: 1 + lifted.value * 0.02 },
    ],
    zIndex:
      translateX.value !== 0 || translateY.value !== 0 || lifted.value > 0
        ? 20
        : travelled.value > 0.5
          ? heldZ
          : headLayer,
  }));
  const lineWidth = typeof width === 'number' ? width : 0;
  const lineLeft = typeof left === 'number' ? left : 0;
  // What a rail says of itself; a block's own words say it.
  const label =
    kind === 'block'
      ? ''
      : `${event.title}, ${formatClockTime(event.startUtc, timeZone)} to ${formatClockTime(event.endUtc, timeZone)}`;

  return (
    <>
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[
            styles.eventBlock,
            kind === 'stripe' && styles.stripe,
            { backgroundColor: groundOf(tint, kind), left, top, width },
            layerGap !== null && { borderColor: layerGap, borderWidth: 1 },
            styles.eventShadow,
            animatedStyle,
          ]}
        >
          {kind === 'block' ? (
            // The whole block takes the tap, also where it shows again below
            // a block lying over it; only the words keep to the clear room.
            <Pressable
              onPress={onPress}
              style={[styles.eventPressable, compact && styles.eventPressableCompact]}
            >
              {/* A wrapping column: a line that no longer fits under the
                title wraps into a second column, which this clips, so no
                line is ever cut in half. */}
              <View style={[styles.eventText, { maxHeight: room - 4 }]}>
                <Text
                  maxFontSizeMultiplier={BOX_FONT_SCALE}
                  numberOfLines={titleLines(room, compact, fontScale)}
                  style={[
                    styles.eventTitle,
                    compact && styles.eventTitleCompact,
                    { color: tint.text },
                    tint.struck,
                  ]}
                >
                  {blockTitle(event.title, tint.awaiting)}
                </Text>
                {!compact && room > 32 ? (
                  <Text
                    maxFontSizeMultiplier={BOX_FONT_SCALE}
                    numberOfLines={1}
                    style={[styles.eventTime, { color: tint.text }]}
                  >
                    {formatClockTime(event.startUtc, timeZone)} –{' '}
                    {formatClockTime(event.endUtc, timeZone)}
                  </Text>
                ) : null}
                {!compact && secondaryZones.length > 0 && room > 50 ? (
                  <Text
                    maxFontSizeMultiplier={BOX_FONT_SCALE}
                    numberOfLines={1}
                    style={[styles.eventZones, { color: tint.text }]}
                    testID="event-secondary-times"
                  >
                    {formatZoneRange(event.startUtc, event.endUtc, secondaryZones)}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ) : (
            <Pressable
              accessibilityElementsHidden={head !== null}
              accessibilityLabel={label}
              accessibilityRole="button"
              hitSlop={kind === 'rail' ? 2 : 6}
              importantForAccessibility={head === null ? 'auto' : 'no-hide-descendants'}
              onPress={onPress}
              style={styles.railPressable}
            />
          )}
        </Animated.View>
      </GestureDetector>
      {head === null ? null : (
        <GestureDetector gesture={headPan}>
          <Animated.View
            style={[
              styles.head,
              head.joined ? styles.headJoined : null,
              {
                backgroundColor: tint.fill,
                // A point short of its minutes: the gap to what starts right after it.
                height: head.height - 1,
                // A head that stands apart from its line at the start comes
                // back to it once it is held.
                left: headHeld && !head.joined ? lineLeft + lineWidth + 2 : head.left,
                top,
                width: headHeld
                  ? heldHeadWidth(
                      blockTitle(event.title, tint.awaiting),
                      {
                        most: head.joined ? head.most : head.most - lineWidth - 2,
                        rest: head.joined ? head.width : 0,
                      },
                      fontScale,
                    )
                  : head.width,
              },
              styles.eventShadow,
              headStyle,
            ]}
            testID={`event-head-${event.id}`}
          >
            <HeadWords
              clear={headHeld ? head.height : head.clearHeight}
              color={tint.text}
              fontScale={fontScale}
              label={label}
              narrow={!headHeld && head.width < NARROW_HEAD}
              onPress={onPress}
              struck={tint.struck}
              time={`${formatClockTime(event.startUtc, timeZone)} – ${formatClockTime(event.endUtc, timeZone)}`}
              title={blockTitle(event.title, tint.awaiting)}
            />
            {head.layer > 0 || headHeld ? (
              // The gap to what it lies over, left out along its own line.
              <View
                pointerEvents="none"
                style={[
                  styles.headGap,
                  { borderColor: head.ground },
                  head.joined
                    ? { borderLeftWidth: 0, left: lineWidth }
                    : { borderBottomLeftRadius: 6, borderTopLeftRadius: 6 },
                ]}
              />
            ) : null}
          </Animated.View>
        </GestureDetector>
      )}
    </>
  );
}

/**
 * A head's words: the title on up to two lines, then the time. A wrapping
 * column, like a block's: a line that no longer fits wraps into a second
 * column, which this clips. A head a few letters wide gives the time's
 * line to the title.
 */
function HeadWords({
  clear,
  color,
  fontScale,
  label,
  narrow,
  onPress,
  struck,
  time,
  title,
}: {
  /** How much of the head shows, from its top. */
  clear: number;
  color: string;
  fontScale: number;
  label: string;
  narrow: boolean;
  onPress: () => void;
  /** A declined event's title style. */
  struck: EventColors['struck'];
  time: string;
  title: string;
}) {
  // Inside the head's point of gap and its padding, a point above and below.
  const room = clear - 3;
  const lines = Math.floor(room / (HEAD_TITLE_LINE * fontScale));
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.headPressable}
    >
      <View style={[styles.eventText, { maxHeight: room }]}>
        <Text
          maxFontSizeMultiplier={BOX_FONT_SCALE}
          numberOfLines={Math.max(1, Math.min(narrow ? 3 : 2, lines))}
          style={[styles.headTitle, { color }, struck]}
        >
          {title}
        </Text>
        {narrow ? null : (
          <Text
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={1}
            style={[styles.headTime, { color }]}
          >
            {time}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  eventBlock: {
    borderRadius: 6,
    position: 'absolute',
  },
  // The padding is here, outside the view that clips the words: a line
  // wrapped into the second column would show in a clipping view's own
  // padding.
  eventPressable: {
    flex: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  // A week's column is a few letters wide: they get the width, not the padding.
  eventPressableCompact: {
    paddingHorizontal: 3,
  },
  eventShadow: {
    shadowColor: '#000000',
    shadowOffset: { height: 4, width: 0 },
    shadowRadius: 8,
  },
  eventText: {
    alignContent: 'flex-start',
    flex: 1,
    flexWrap: 'wrap',
    overflow: 'hidden',
  },
  eventTime: {
    fontSize: 11,
    opacity: 0.85,
    width: '100%',
  },
  eventTitle: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: TITLE_LINE,
    width: '100%',
  },
  eventTitleCompact: {
    fontSize: 11,
    lineHeight: TITLE_LINE_COMPACT,
  },
  eventZones: {
    fontSize: 9,
    opacity: 0.7,
    width: '100%',
  },
  head: {
    borderRadius: 6,
    position: 'absolute',
  },
  headGap: {
    borderBottomRightRadius: 6,
    borderTopRightRadius: 6,
    borderWidth: 1,
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  // One shape with its line: the line runs on from its bottom left corner.
  headJoined: {
    borderBottomLeftRadius: 0,
    borderTopLeftRadius: 3,
  },
  // A point above and below: three lines are 38 points of the head's 41.
  headPressable: {
    flex: 1,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  headTime: {
    fontSize: 10,
    lineHeight: 12,
    opacity: 0.85,
    width: '100%',
  },
  headTitle: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: HEAD_TITLE_LINE,
    width: '100%',
  },
  railPressable: {
    flex: 1,
  },
  stripe: {
    borderRadius: 2,
  },
});
