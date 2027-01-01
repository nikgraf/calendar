import { dayColumnAt, Temporal } from '@calendar/core';
import { useEffect, useRef, useState } from 'react';
import type { VisibleColumns } from './useEventDrag.ts';
import { DRAG_THRESHOLD_PX } from './dragThreshold.ts';

/** The days being drawn, first and last. */
export interface LaneSelection {
  readonly first: Temporal.PlainDate;
  readonly last: Temporal.PlainDate;
}

interface LaneOrigin {
  active: boolean;
  readonly day: Temporal.PlainDate;
  readonly pointerId: number;
  readonly startClientX: number;
  /** The lane's strip: its rect says where the days are. */
  readonly strip: HTMLElement;
}

/** The days from the pressed one to the one under the pointer, either way. */
const daysBetween = (pressed: Temporal.PlainDate, pointed: Temporal.PlainDate): LaneSelection =>
  Temporal.PlainDate.compare(pressed, pointed) <= 0
    ? { first: pressed, last: pointed }
    : { first: pointed, last: pressed };

/**
 * A new all-day event drawn in the all-day lane, as `useSlotDrag` draws a
 * timed one in the grid: a press on the lane's empty space is that day, a
 * drag stretches it over the days on screen, and the release hands them to
 * `onCreate`. A press that never moved waits for its click, which the week
 * view drops when it is the second of a double click. Escape abandons it, and
 * so do other days coming on screen.
 * A press on a chip is the chip's.
 */
export const useLaneDrag = ({
  days: strip,
  onCreate,
  visible,
}: {
  /** The rendered day columns, buffer included. */
  days: ReadonlyArray<Temporal.PlainDate>;
  onCreate: (first: Temporal.PlainDate, last: Temporal.PlainDate) => void;
  visible: VisibleColumns;
}) => {
  const [selection, setSelection] = useState<LaneSelection | null>(null);
  const originRef = useRef<LaneOrigin | null>(null);
  /** The day a press that never moved was let go on, until its click. */
  const clickedRef = useRef<Temporal.PlainDate | null>(null);

  const abandon = () => {
    originRef.current = null;
    setSelection(null);
  };

  useEffect(() => {
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape' && originRef.current) {
        // The drawing ends; an editor open beside it stays.
        if (originRef.current.active) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
        }
        abandon();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // The pressed day is of the days that were on screen: an arrow key that
  // pages mid-draw would leave the pointer over days a week from it.
  const firstShown = strip[visible.first]?.toString();
  useEffect(() => abandon, [firstShown]);

  const dayAt = (lane: HTMLElement, clientX: number): Temporal.PlainDate | undefined => {
    const { left, width } = lane.getBoundingClientRect();
    return strip[
      dayColumnAt(clientX, { columnWidth: width / strip.length, ...visible, stripLeft: left })
    ];
  };

  /** The days drawn with the pointer at `clientX`: the pressed one alone until it has moved. */
  const drawnAt = (origin: LaneOrigin, clientX: number): LaneSelection => {
    const pointed = origin.active ? dayAt(origin.strip, clientX) : undefined;
    return daysBetween(origin.day, pointed ?? origin.day);
  };

  const follow = (origin: LaneOrigin, clientX: number) => {
    origin.active ||= Math.abs(clientX - origin.startClientX) >= DRAG_THRESHOLD_PX;
  };

  const onPointerDown = (domEvent: React.PointerEvent<HTMLElement>) => {
    const lane = domEvent.currentTarget;
    if (domEvent.button !== 0 || domEvent.target !== lane) {
      return;
    }
    const day = dayAt(lane, domEvent.clientX);
    if (day === undefined) {
      return;
    }
    domEvent.preventDefault();
    lane.setPointerCapture(domEvent.pointerId);
    originRef.current = {
      active: false,
      day,
      pointerId: domEvent.pointerId,
      startClientX: domEvent.clientX,
      strip: lane,
    };
  };

  const onPointerMove = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    follow(origin, domEvent.clientX);
    if (!origin.active) {
      return;
    }
    const next = drawnAt(origin, domEvent.clientX);
    setSelection((current) =>
      current && current.first.equals(next.first) && current.last.equals(next.last)
        ? current
        : next,
    );
  };

  const onPointerUp = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    // Moves can be coalesced away: the release says how far it went too.
    follow(origin, domEvent.clientX);
    const { first, last } = drawnAt(origin, domEvent.clientX);
    abandon();
    if (origin.active) {
      onCreate(first, last);
    } else {
      clickedRef.current = origin.day;
    }
  };

  // Every press in the lane, a chip's too, which keeps its own to itself: one
  // that slides off a checkbox clicks the lane, and must not find a day whose
  // own click was dropped.
  const onPointerDownCapture = () => {
    clickedRef.current = null;
  };

  const onClick = (click: React.MouseEvent<HTMLElement>) => {
    const day = clickedRef.current;
    clickedRef.current = null;
    if (day && click.target === click.currentTarget) {
      onCreate(day, day);
    }
  };

  return {
    /** The lane strip's pointer handlers. */
    handlers: {
      onClick,
      onLostPointerCapture: abandon,
      onPointerCancel: abandon,
      onPointerDown,
      onPointerDownCapture,
      onPointerMove,
      onPointerUp,
    },
    /** The days being drawn, or null. */
    selection,
  };
};
