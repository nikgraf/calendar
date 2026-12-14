import type { Temporal } from '@calendar/core';
import type { ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { ALL_DAY_ROW_HEIGHT } from './timelineLayout.ts';
import { type LaneDraft, type LaneDraftDays, useLaneDraftGesture } from './useLaneDraft.ts';

/** What a draft leaves free at each side of its day, as the events do. */
const SIDE_GAP = 2;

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
      borderRadius: 5,
      borderWidth: 1,
      height: ALL_DAY_ROW_HEIGHT - 4,
      justifyContent: 'center',
      paddingHorizontal: 4,
      position: 'absolute',
    },
    label: {
      color: colors['primary-hover'],
      fontSize: 11,
      fontWeight: '600',
    },
  });
