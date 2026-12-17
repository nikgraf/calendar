/* eslint-disable react/immutability -- Reanimated shared values are mutable
   refs by design (`.value =` is the API); the React Compiler lint cannot tell
   them from hook state. */
import type { Temporal } from '@calendar/core';
import { useState } from 'react';
import { usePanGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { HOLD_TO_CREATE_MS } from './timelineLayout.ts';
import type { DayColumns } from './useDayColumns.ts';

/** The strip columns a new all-day event covers, both included. */
export interface LaneDraftDays {
  readonly first: number;
  readonly last: number;
}

/**
 * A new all-day event drawn in the all-day lane: a hold starts it on the
 * day under the finger, dragging stretches it over the days between there
 * and the finger, either way, and the release hands it to the editor.
 * React draws it: it changes only when the finger crosses into another day,
 * and the lane grows a row for it.
 */
export const useLaneDraft = ({
  columns,
  onCreate,
  strip,
}: {
  columns: DayColumns;
  onCreate: (first: Temporal.PlainDate, last: Temporal.PlainDate) => void;
  strip: ReadonlyArray<Temporal.PlainDate>;
}) => {
  // Not compiled, as `useDayColumns`.
  'use no memo';
  const [days, setDays] = useState<LaneDraftDays | null>(null);
  const active = useSharedValue(false);
  const anchor = useSharedValue(0);
  const current = useSharedValue(0);
  const pressX = useSharedValue(0);

  const show = (from: number, to: number) =>
    setDays({ first: Math.min(from, to), last: Math.max(from, to) });
  const clear = () => setDays(null);
  const create = (from: number, to: number) => {
    const first = strip[Math.min(from, to)];
    const last = strip[Math.max(from, to)];
    if (first !== undefined && last !== undefined) {
      onCreate(first, last);
    }
  };

  /**
   * A hold completed, its finger down at `downX`. False while another
   * finger has a draft (there is one at a time) or a swipe's page is not
   * drawn yet.
   */
  const lift = (downX: number, windowX: number): boolean => {
    'worklet';
    if (active.value || !columns.settled()) {
      return false;
    }
    active.value = true;
    pressX.value = downX;
    anchor.value = columns.at(downX);
    current.value = columns.over(anchor.value, downX, windowX);
    scheduleOnRN(show, anchor.value, current.value);
    return true;
  };
  const follow = (windowX: number) => {
    'worklet';
    const next = columns.over(anchor.value, pressX.value, windowX);
    if (next !== current.value) {
      current.value = next;
      scheduleOnRN(show, anchor.value, next);
    }
  };
  const drop = () => {
    'worklet';
    scheduleOnRN(create, anchor.value, current.value);
  };
  const settle = () => {
    'worklet';
    active.value = false;
    scheduleOnRN(clear);
  };

  return { days, drop, follow, lift, settle };
};

export type LaneDraft = ReturnType<typeof useLaneDraft>;

/** The pan of one place in the lane that a hold draws a new event from (`LaneHold`). */
export const useLaneDraftGesture = ({ drop, follow, lift, settle }: LaneDraft) => {
  const pressX = useSharedValue(0);
  const mine = useSharedValue(false);
  return usePanGesture({
    activateAfterLongPress: HOLD_TO_CREATE_MS,
    onActivate: (start) => {
      mine.value = lift(pressX.value, start.absoluteX);
    },
    onBegin: (down) => {
      pressX.value = down.absoluteX;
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
        follow(update.absoluteX);
      }
    },
  });
};
