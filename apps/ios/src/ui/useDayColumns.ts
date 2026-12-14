/* eslint-disable react/immutability -- Reanimated shared values are mutable
   refs by design (`.value =` is the API); the React Compiler lint cannot tell
   them from hook state. */
import { dayColumnAt } from '@calendar/core';
import { type SharedValue, useSharedValue } from 'react-native-reanimated';

/** Where the strip's day columns are, for a drag that goes from one to another. */
export interface DayColumnsLayout {
  readonly buffer: number;
  readonly columnWidth: number;
  /** The timeline container's window origin (measured on layout). */
  readonly containerX: SharedValue<number>;
  /** The visible columns. */
  readonly dayCount: number;
  /** The hour gutter's width: where the strip's columns start. */
  readonly gutterWidth: number;
  /** The strip's offset from its centred position (the swipe's pan). */
  readonly stripOffset: Readonly<SharedValue<number>>;
}

/**
 * How far sideways the finger goes before a drag changes day: as far as a
 * hold lets it drift. A press by a column's edge would change it otherwise.
 */
const DAY_SLOP_PX = 10;

/**
 * The day columns as an event's drag sees them. A drag takes the day under
 * the finger, and only a visible one: let go over a buffer column, an
 * event would leave the screen.
 */
export const useDayColumns = ({
  buffer,
  columnWidth,
  containerX,
  dayCount,
  gutterWidth,
  stripOffset,
}: DayColumnsLayout) => {
  // Not compiled: `at` reads shared values, which the compiler would read
  // during every render to key its memo (as in `useTaskDrag`).
  'use no memo';
  // The dragged block, as `<its column's date>/<its event>`: that column is
  // drawn over its neighbours, or a block moved right would pass under
  // their events. Empty for none.
  const raised = useSharedValue('');

  /** The strip index of the visible day under a window x. */
  const at = (windowX: number): number => {
    'worklet';
    return dayColumnAt(windowX - containerX.value, {
      columnWidth,
      first: buffer,
      last: buffer + dayCount - 1,
      stripLeft: gutterWidth - buffer * columnWidth + stripOffset.value,
    });
  };
  /**
   * Whether the days are drawn where the strip is. A swipe moves the strip
   * first, and until React has drawn its page, an index means another day
   * than it will a moment later.
   */
  const settled = (): boolean => {
    'worklet';
    return Math.abs(stripOffset.value) < 1;
  };
  /** The day of a drag that started on `home`: the one under the finger, once it has left its press. */
  const over = (home: number, pressX: number, windowX: number): number => {
    'worklet';
    return Math.abs(windowX - pressX) < DAY_SLOP_PX || !settled() ? home : at(windowX);
  };
  const raise = (key: string) => {
    'worklet';
    raised.value = key;
  };
  /** Only by the block that was raised: a later drag may have taken over. */
  const lower = (key: string) => {
    'worklet';
    if (raised.value === key) {
      raised.value = '';
    }
  };

  return { at, lower, over, raise, raised, settled, width: columnWidth };
};

export type DayColumns = ReturnType<typeof useDayColumns>;
