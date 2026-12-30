import { NEXT_ANSWER_MS } from '@calendar/app-state';

/**
 * How far apart two taps in one place land, in points: half a task row, so
 * the row below is another place.
 */
const SAME_PLACE = 22;

/** A press as both Pressables report it. One made by VoiceOver may have no place. */
interface TapEvent {
  readonly nativeEvent: { readonly pageX: number; readonly pageY: number };
}

export interface SecondTap {
  /** This tap changes the list: a second one in its place is not meant for what comes up there. */
  readonly acted: (tap: TapEvent) => void;
  /** Whether the tap is the second of a double tap whose first changed the list. */
  readonly isSecond: (tap: TapEvent) => boolean;
}

/**
 * For a list whose rows move when one is tapped: ticked off, a row is gone
 * and the next one comes up under the finger, and an indented one brings
 * its own checkbox there. The second tap of a double tap would tick off a
 * task nobody meant. Only the same place is refused, for as long as after
 * an invitation's answer: ticking one row after the other stays as fast as
 * the fingers are.
 */
export const createSecondTap = (): SecondTap => {
  let last: { readonly at: number; readonly x: number; readonly y: number } | undefined;
  return {
    acted: ({ nativeEvent }) => {
      last = { at: performance.now(), x: nativeEvent.pageX, y: nativeEvent.pageY };
    },
    isSecond: ({ nativeEvent }) =>
      last !== undefined &&
      performance.now() - last.at < NEXT_ANSWER_MS &&
      Math.hypot(nativeEvent.pageX - last.x, nativeEvent.pageY - last.y) < SAME_PLACE,
  };
};
