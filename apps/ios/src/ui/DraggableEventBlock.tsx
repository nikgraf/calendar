/* eslint-disable react/immutability -- Reanimated shared values are mutable
   refs by design (`.value =` is the API); the React Compiler lint cannot tell
   them from hook state. */
import {
  type EventRecord,
  formatClockTime,
  formatZoneRange,
  type PositionedBox,
} from '@calendar/core';
import { useLayoutEffect } from 'react';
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
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { BOX_FONT_SCALE, useEventTint } from './theme.ts';
import { pxToMinutes, SNAP_PX } from './timelineLayout.ts';
import type { EdgeScroll } from './useEdgeScroll.ts';

/**
 * How long a dropped block waits for its write to redraw it before it goes
 * back: a failed write (a toast says so) changes nothing.
 */
const DROP_SETTLE_MS = 1500;

/** What a drag does: a hold on the bottom edge resizes the block, anywhere else moves it. */
const MOVE = 1;
const RESIZE = 2;
/** How far up from the block's bottom a hold resizes it. */
const RESIZE_EDGE = 16;

/** The title's line heights, before the text size setting scales them. */
const TITLE_LINE = 17;
const TITLE_LINE_COMPACT = 13;
/** The rail's title: its size, and the narrowest rail it is drawn in at that size. */
const RAIL_TEXT = 11;
const RAIL_TEXT_SMALL = 10;
const WIDE_RAIL = 20;

/**
 * How many lines of title fit in the `room` no later block covers, inside
 * the block's 2-pt padding. Always one: a block too short for it clips it.
 */
export const titleLines = (room: number, compact: boolean, fontScale: number): number =>
  Math.max(1, Math.floor((room - 4) / ((compact ? TITLE_LINE_COMPACT : TITLE_LINE) * fontScale)));

const snapPx = (px: number): number => {
  'worklet';
  return Math.round(px / SNAP_PX) * SNAP_PX;
};

/**
 * A timed event in a timeline column: long-press-drag moves it (15-minute
 * snap), a long press on the bottom edge resizes it, a tap opens it. Held
 * near the grid's top or bottom edge, either drag scrolls the grid, and the
 * block moves by the finger's travel plus the scroll since the press.
 *
 * The title wraps into the room no later block covers, and the time
 * follows only where it still fits. On a crowded day the layout hands a
 * long event a rail instead (`kind`): the same item with the same
 * gestures, as tall as its hours, its title on its side, or none where
 * the rail is a stripe.
 */
export function DraggableEventBlock({
  clearHeight,
  color,
  compact,
  edgeScroll,
  event,
  height,
  kind,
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
  /** Seven columns on a phone: smaller type, no time line. */
  compact: boolean;
  edgeScroll: EdgeScroll;
  event: EventRecord;
  height: number;
  kind: PositionedBox['kind'];
  /** The column's color when the block lies over earlier ones: a line of it sets the block apart. */
  layerGap: string | null;
  left: DimensionValue;
  /** Resolves once the write is done (a failure has shown its toast). */
  onCommitMove: (deltaMinutes: number) => Promise<void>;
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
  const translateY = useSharedValue(0);
  const extraHeight = useSharedValue(0);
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
  // Recurring instances drag too — the commit becomes a single-instance
  // override. Nothing in a calendar we cannot write moves.
  const draggable = !event.recurrence && !readOnly;

  // A drop stays where the finger left it until the block is drawn at its
  // new time: going back first and jumping forward when the write's
  // refetch lands read as a failed drop. New geometry lets go of it.
  useLayoutEffect(() => {
    translateY.value = 0;
    extraHeight.value = 0;
    held.value = 0;
  }, [top, height, translateY, extraHeight, held]);

  const goBack = (drag: number) => {
    'worklet';
    if (drags.value === drag) {
      held.value = 0;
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
  const update = (translationY: number, windowY: number) => {
    'worklet';
    if (dragging.value !== 0) {
      lastTranslation.value = translationY;
      edgeScroll.follow(windowY);
      place();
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

  const commitMove = (translationPx: number, drag: number) => {
    const deltaMinutes = pxToMinutes(translationPx);
    if (Math.round(deltaMinutes / 15) === 0) {
      scheduleOnUI(goBack, drag);
      return;
    }
    settle(onCommitMove(deltaMinutes), drag);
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
  const pan = usePanGesture({
    activateAfterLongPress: 250,
    enabled: draggable,
    onActivate: (start) => {
      begin(onEdge.value ? RESIZE : MOVE, start.absoluteY);
    },
    onBegin: (down) => {
      onEdge.value = down.y >= drawnHeight - RESIZE_EDGE;
    },
    onDeactivate: (end) => {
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
        scheduleOnRN(commitMove, travel(end.translationY), drags.value);
      } else {
        scheduleOnRN(commitResize, travel(end.translationY), drags.value);
      }
    },
    onFinalize: () => {
      finish();
    },
    onUpdate: (change) => {
      update(change.translationY, change.absoluteY);
    },
  });

  const tint = useEventTint(color);
  const fontScale = Math.min(useWindowDimensions().fontScale, BOX_FONT_SCALE);
  // What the words have: the part nothing covers, less the line a block
  // lying over this one draws around itself.
  const room = Math.min(height - 2, clearHeight - (clearHeight < height ? 1 : 0));
  const railWidth = typeof width === 'number' ? width : 0;
  const animatedStyle = useAnimatedStyle(() => ({
    height: Math.max(height - 2 + extraHeight.value, SNAP_PX),
    shadowOpacity: lifted.value * 0.3,
    transform: [{ translateY: translateY.value }, { scale: 1 + lifted.value * 0.02 }],
    zIndex: translateY.value !== 0 || lifted.value > 0 ? 10 : 0,
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.eventBlock,
          kind === 'stripe' && styles.stripe,
          { backgroundColor: tint.fill, left, top, width },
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
                ]}
              >
                {event.title}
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
            accessibilityLabel={`${event.title}, ${formatClockTime(event.startUtc, timeZone)} to ${formatClockTime(event.endUtc, timeZone)}`}
            accessibilityRole="button"
            hitSlop={kind === 'stripe' ? 6 : 2}
            onPress={onPress}
            style={styles.railPressable}
          >
            {kind === 'rail' ? (
              // A line as long as the rail is tall, turned a quarter about
              // its top left corner, which sits at the rail's top right.
              <Text
                maxFontSizeMultiplier={1}
                numberOfLines={1}
                style={[
                  styles.railTitle,
                  {
                    color: tint.text,
                    fontSize: railWidth >= WIDE_RAIL ? RAIL_TEXT : RAIL_TEXT_SMALL,
                    height: railWidth,
                    left: railWidth,
                    lineHeight: railWidth,
                    width: Math.max(height - 2, SNAP_PX),
                  },
                ]}
              >
                {event.title}
              </Text>
            ) : null}
          </Pressable>
        )}
      </Animated.View>
    </GestureDetector>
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
  railPressable: {
    flex: 1,
    overflow: 'hidden',
  },
  railTitle: {
    fontWeight: '600',
    paddingHorizontal: 5,
    position: 'absolute',
    top: 0,
    transform: [{ rotate: '90deg' }],
    transformOrigin: 'top left',
  },
  stripe: {
    borderRadius: 2,
  },
});
