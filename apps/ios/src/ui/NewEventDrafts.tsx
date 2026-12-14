import { formatPlainTime, type SlotRange, slotTimes, type Temporal } from '@calendar/core';
import { type ReactElement, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedReaction, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { ALL_DAY_ROW_HEIGHT, HOUR_HEIGHT } from './timelineLayout.ts';
import { type LaneDraft, type LaneDraftDays, useLaneDraftGesture } from './useLaneDraft.ts';
import type { SlotDraft } from './useSlotDraft.ts';

/** What a draft leaves free at each side of its day, as the events do. */
const SIDE_GAP = 2;

/**
 * The new event being placed in the timed grid, in the strip over the
 * columns. The UI thread moves it, so it never falls behind the finger;
 * React only hears of a new quarter hour, for the times it shows, and only
 * this component renders for it.
 */
export function SlotDraftBlock({ compact, draft }: { compact: boolean; draft: SlotDraft }) {
  const styles = useStyles(makeStyles);
  const { active, column, columnWidth, endMinute, startMinute } = draft;
  const [shown, setShown] = useState<SlotRange | null>(null);
  useAnimatedReaction(
    () => (active.value ? startMinute.value : null),
    (now, before) => {
      if (now !== before) {
        scheduleOnRN(
          setShown,
          now === null ? null : { endMinute: endMinute.value, startMinute: now },
        );
      }
    },
  );
  const place = useAnimatedStyle(() => ({
    height: ((endMinute.value - startMinute.value) / 60) * HOUR_HEIGHT,
    transform: [
      { translateX: column.value * columnWidth },
      { translateY: (startMinute.value / 60) * HOUR_HEIGHT },
    ],
  }));
  if (shown === null) {
    return null;
  }
  const times = slotTimes(shown);
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.draft, styles.slot, { width: columnWidth - 2 * SIDE_GAP }, place]}
      testID="slot-selection"
    >
      {/* A week-narrow day has room for the start alone, its AM or PM under
          it: the no-break space between them would break the number instead. */}
      <Text
        maxFontSizeMultiplier={BOX_FONT_SCALE}
        numberOfLines={compact ? 2 : 1}
        style={styles.label}
      >
        {compact
          ? formatPlainTime(times.startTime).replace(/\s/u, '\n')
          : `${formatPlainTime(times.startTime)} – ${formatPlainTime(times.endTime)}`}
      </Text>
    </Animated.View>
  );
}

const dayLabel = (date: Temporal.PlainDate): string =>
  date.toLocaleString('en-US', { day: 'numeric', month: 'short' });

/** "Dec 14", "Dec 14 – 16", "Dec 30 – Jan 2". */
const daysLabel = (first: Temporal.PlainDate, last: Temporal.PlainDate): string => {
  if (first.equals(last)) {
    return dayLabel(first);
  }
  const sameMonth = first.month === last.month && first.year === last.year;
  return `${dayLabel(first)} – ${sameMonth ? String(last.day) : dayLabel(last)}`;
};

/** The new all-day event being drawn, over the days it covers. */
export function LaneDraftChip({
  columnWidth,
  compact,
  days,
  firstColumn,
  row,
  strip,
}: {
  columnWidth: number;
  compact: boolean;
  days: LaneDraftDays;
  /** The strip index of the first visible day: the chip is placed in the visible lane. */
  firstColumn: number;
  row: number;
  strip: ReadonlyArray<Temporal.PlainDate>;
}) {
  const styles = useStyles(makeStyles);
  const first = strip[days.first];
  const last = strip[days.last];
  return (
    <View
      style={[
        styles.draft,
        styles.laneChip,
        {
          left: (days.first - firstColumn) * columnWidth + SIDE_GAP,
          top: row * ALL_DAY_ROW_HEIGHT + 2,
          width: (days.last - days.first + 1) * columnWidth - 2 * SIDE_GAP,
        },
      ]}
      testID="lane-draft"
    >
      {/* One week-narrow day has no room for its date, and needs none. */}
      {first === undefined || last === undefined || (compact && days.first === days.last) ? null : (
        <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.label}>
          {daysLabel(first, last)}
        </Text>
      )}
    </View>
  );
}

/** A place in the all-day lane that a hold draws a new event from. */
export function LaneHold({ children, draft }: { children: ReactElement; draft: LaneDraft }) {
  const gesture = useLaneDraftGesture(draft);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    draft: {
      backgroundColor: colors.selection,
      borderColor: colors.primary,
      borderWidth: 1,
      paddingHorizontal: 4,
      position: 'absolute',
    },
    label: {
      color: colors['primary-hover'],
      fontSize: 11,
      fontWeight: '600',
    },
    laneChip: {
      borderRadius: 5,
      height: ALL_DAY_ROW_HEIGHT - 4,
      justifyContent: 'center',
    },
    slot: {
      borderRadius: 6,
      left: SIDE_GAP,
      top: 0,
      zIndex: 20,
    },
  });
