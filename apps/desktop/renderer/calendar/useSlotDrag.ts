import { minuteOfDay, slotFromDrag, slotTimes, type SlotRange, Temporal } from '@calendar/core';
import { useEffect, useRef, useState } from 'react';
import { DRAG_THRESHOLD_PX } from './dragThreshold.ts';

/** The slot being drawn, and the day column it is drawn in. */
export interface SlotSelection extends SlotRange {
  readonly day: Temporal.PlainDate;
}

interface SlotOrigin {
  active: boolean;
  readonly anchorMinute: number;
  readonly column: HTMLElement;
  readonly day: Temporal.PlainDate;
  /** The days on screen at the press. */
  readonly days: ReadonlyArray<Temporal.PlainDate>;
  readonly pointerId: number;
  readonly startClientY: number;
}

/**
 * Press on empty grid space and drag up or down to draw a new event's slot
 * (15-minute snap, one column); the release hands the slot to `onCreate`.
 * Only vertical travel counts toward the threshold: a click that drifts
 * sideways (a trackpad click often does) stays the column's hour click.
 * Presses on event blocks never arrive: the blocks stop propagation in
 * their own pointerdown (useEventDrag).
 *
 * A drawing is given up by Escape, by a page turned to days without its
 * own, and by a pointer capture lost before the release.
 */
export const useSlotDrag = ({
  days,
  hourHeight,
  onCreate,
}: {
  /** The days on screen. */
  days: ReadonlyArray<Temporal.PlainDate>;
  hourHeight: number;
  onCreate: (day: Temporal.PlainDate, times: { endTime: string; startTime: string }) => void;
}) => {
  const [selection, setSelection] = useState<SlotSelection | null>(null);
  const originRef = useRef<SlotOrigin | null>(null);
  // Suppresses the column's hour click that follows a drawn slot's release.
  const suppressClickRef = useRef(false);

  /** Ends a press without creating anything. */
  const abandon = () => {
    if (originRef.current) {
      // The abandoned release still clicks; keep it from opening the editor.
      suppressClickRef.current = true;
    }
    originRef.current = null;
    setSelection(null);
  };

  useEffect(() => {
    // Captured, ahead of the app's own Escape: the drawing ends, and an
    // editor or an event open beside it stays.
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape' && originRef.current) {
        if (originRef.current.active) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
        }
        abandon();
      }
    };
    // The button went up where the column never heard it (a second mouse or
    // trackpad moving mid-drag takes the capture), or the column left the
    // page. A release ends the press before its capture goes, so only an
    // abandoned press gets here.
    const onLostCapture = (pointerEvent: PointerEvent) => {
      if (originRef.current?.pointerId === pointerEvent.pointerId) {
        abandon();
      }
    };
    // A release no column handled: the pressed one left the page before the
    // mouse moved at all (an arrow key or "t" navigated away), and a capture
    // that never came into force is not reported lost. Column handlers run
    // first and clear a live press; anything still here is stale.
    const onWindowPointerUp = () => {
      if (originRef.current) {
        originRef.current = null;
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('lostpointercapture', onLostCapture, true);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('lostpointercapture', onLostCapture, true);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, []);

  /**
   * Gives up a drawing whose day a turned page took off the screen, where
   * its slot could not be seen; true when it did. The column may still be
   * there, off screen beside the days shown; or the day is back in a new
   * column, and the pressed one measures nothing.
   */
  const dropIfPaged = (origin: SlotOrigin): boolean => {
    if (
      origin.column.isConnected &&
      (origin.days === days || days.some((day) => day.equals(origin.day)))
    ) {
      return false;
    }
    abandon();
    return true;
  };

  // The column rect is read per move: the grid can scroll mid-drag.
  const slotAt = (origin: SlotOrigin, clientY: number): SlotRange =>
    slotFromDrag(
      origin.anchorMinute,
      minuteOfDay(clientY - origin.column.getBoundingClientRect().top, hourHeight),
    );

  const onPointerDown = (day: Temporal.PlainDate, domEvent: React.PointerEvent<HTMLElement>) => {
    if (domEvent.button !== 0) {
      return;
    }
    // An abandoned press whose click never came must not eat this one's.
    suppressClickRef.current = false;
    const column = domEvent.currentTarget;
    // No text selection while drawing; the click still fires on release.
    domEvent.preventDefault();
    column.setPointerCapture(domEvent.pointerId);
    originRef.current = {
      active: false,
      anchorMinute: minuteOfDay(domEvent.clientY - column.getBoundingClientRect().top, hourHeight),
      column,
      day,
      days,
      pointerId: domEvent.pointerId,
      startClientY: domEvent.clientY,
    };
  };

  const onPointerMove = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    if (!origin.active && Math.abs(domEvent.clientY - origin.startClientY) < DRAG_THRESHOLD_PX) {
      return;
    }
    if (dropIfPaged(origin)) {
      return;
    }
    origin.active = true;
    const slot = slotAt(origin, domEvent.clientY);
    setSelection((current) =>
      current &&
      current.startMinute === slot.startMinute &&
      current.endMinute === slot.endMinute &&
      Temporal.PlainDate.compare(current.day, origin.day) === 0
        ? current
        : { ...slot, day: origin.day },
    );
  };

  const onPointerUp = (domEvent: React.PointerEvent) => {
    const origin = originRef.current;
    if (!origin || origin.pointerId !== domEvent.pointerId) {
      return;
    }
    // Judge by the release distance too: moves can be coalesced away under
    // load, and a fast flick can land press and release in one frame.
    const movedFar = Math.abs(domEvent.clientY - origin.startClientY) >= DRAG_THRESHOLD_PX;
    if (!origin.active && !movedFar) {
      originRef.current = null;
      return;
    }
    if (dropIfPaged(origin)) {
      return;
    }
    originRef.current = null;
    suppressClickRef.current = true;
    setSelection(null);
    onCreate(origin.day, slotTimes(slotAt(origin, domEvent.clientY)));
  };

  const onPointerCancel = () => {
    originRef.current = null;
    setSelection(null);
  };

  /** True exactly once after a release that drew a slot (or was cancelled). */
  const consumeSuppressedClick = (): boolean => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;
    return suppressed;
  };

  return {
    consumeSuppressedClick,
    onPointerCancel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    /** The slot being drawn, or null. */
    selection,
  };
};
