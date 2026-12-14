/* eslint-disable react/immutability -- Reanimated shared values are mutable
   refs by design (`.value =` is the API); the React Compiler lint cannot tell
   them from hook state. */
import { minuteOfDay, slotFromHold, slotTimes, type Temporal } from '@calendar/core';
import { usePanGesture } from 'react-native-gesture-handler';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { HOLD_DRIFT_PX, HOUR_HEIGHT, pxToMinutes } from './timelineLayout.ts';
import type { DayColumns } from './useDayColumns.ts';
import type { EdgeScroll } from './useEdgeScroll.ts';

/** Hold this long on empty space before a drag moves a new event instead of scrolling. */
export const HOLD_TO_CREATE_MS = 300;

/**
 * A new event drawn in the timed grid: holding on empty space shows an hour
 * there, dragging moves it with the finger, to another time and to another
 * visible day, and the release hands it to the editor. Where it is lives on
 * the UI thread (`SlotDraftBlock` draws it); held near the grid's top or
 * bottom edge, it scrolls the grid like an event's drag.
 */
export const useSlotDraft = ({
  columns,
  edge,
  onCreate,
  strip,
}: {
  columns: DayColumns;
  edge: EdgeScroll;
  onCreate: (
    date: Temporal.PlainDate,
    times: { readonly endTime: string; readonly startTime: string },
  ) => void;
  strip: ReadonlyArray<Temporal.PlainDate>;
}) => {
  // Not compiled, as `useTaskDrag`: the edge scroll's reaction hands
  // `place` to a hook.
  'use no memo';
  const active = useSharedValue(false);
  const column = useSharedValue(0);
  const startMinute = useSharedValue(0);
  const endMinute = useSharedValue(0);
  // The day and the minute the finger touched down on, where that was and
  // the grid's offset then, and the drag's last translation: the edge
  // scroll moves the grid under a finger that sends no updates.
  const anchor = useSharedValue(0);
  const homeColumn = useSharedValue(0);
  const pressX = useSharedValue(0);
  const startScroll = useSharedValue(0);
  const lastTranslation = useSharedValue(0);

  const place = () => {
    'worklet';
    const moved = Math.abs(lastTranslation.value) < HOLD_DRIFT_PX ? 0 : lastTranslation.value;
    const travel = moved + edge.scrollY.value - startScroll.value;
    const slot = slotFromHold(anchor.value, pxToMinutes(travel));
    startMinute.value = slot.startMinute;
    endMinute.value = slot.endMinute;
  };
  const follow = (translationY: number, windowX: number, windowY: number) => {
    'worklet';
    edge.follow(windowY);
    lastTranslation.value = translationY;
    column.value = columns.over(homeColumn.value, pressX.value, windowX);
    place();
  };
  /**
   * A hold completed, its finger down at `downX` of the window and `downY`
   * of the grid's content. False while another finger has a draft (there is
   * one at a time) or a swipe's page is not drawn yet.
   */
  const lift = (
    downX: number,
    downY: number,
    translationY: number,
    windowX: number,
    windowY: number,
  ): boolean => {
    'worklet';
    if (active.value || !columns.settled()) {
      return false;
    }
    anchor.value = minuteOfDay(downY, HOUR_HEIGHT);
    pressX.value = downX;
    homeColumn.value = columns.at(downX);
    startScroll.value = edge.scrollY.value;
    edge.begin();
    follow(translationY, windowX, windowY);
    active.value = true;
    return true;
  };
  const settle = () => {
    'worklet';
    active.value = false;
    edge.end();
  };
  const create = (dayIndex: number, slotStart: number, slotEnd: number) => {
    const date = strip[dayIndex];
    if (date !== undefined) {
      onCreate(date, slotTimes({ endMinute: slotEnd, startMinute: slotStart }));
    }
  };
  // Exactly the slot on screen, not one recomputed from where the finger
  // lifts: lifting drifts too.
  const drop = () => {
    'worklet';
    scheduleOnRN(create, column.value, startMinute.value, endMinute.value);
  };

  useAnimatedReaction(
    () => edge.ticks.value,
    (tick, previous) => {
      if (active.value && previous !== null && tick !== previous) {
        place();
      }
    },
  );

  return {
    active,
    column,
    columnWidth: columns.width,
    drop,
    endMinute,
    follow,
    lift,
    settle,
    startMinute,
  };
};

export type SlotDraft = ReturnType<typeof useSlotDraft>;

/**
 * The pan of one column's empty space. A finger that moves before the hold
 * completes fails it, so the timeline scrolls and the day swipe pages as
 * ever. Blocks are drawn above that layer, so a touch on an event never
 * reaches it.
 */
export const useSlotDraftGesture = ({ drop, follow, lift, settle }: SlotDraft) => {
  const pressX = useSharedValue(0);
  const pressY = useSharedValue(0);
  const mine = useSharedValue(false);
  return usePanGesture({
    activateAfterLongPress: HOLD_TO_CREATE_MS,
    onActivate: (start) => {
      mine.value = lift(
        pressX.value,
        pressY.value,
        start.translationY,
        start.absoluteX,
        start.absoluteY,
      );
    },
    // The slot starts where the finger touched down, not where it rests
    // once the hold completes.
    onBegin: (down) => {
      pressX.value = down.absoluteX;
      pressY.value = down.y;
    },
    onDeactivate: (end) => {
      if (mine.value && !end.canceled) {
        drop();
      }
    },
    onFinalize: () => {
      if (mine.value) {
        mine.value = false;
        settle();
      }
    },
    onUpdate: (update) => {
      if (mine.value) {
        follow(update.translationY, update.absoluteX, update.absoluteY);
      }
    },
  });
};
