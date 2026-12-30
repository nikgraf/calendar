import {
  type EventRecord,
  eventTint,
  type EventTint,
  isDeclinedBySelf,
  meetingUrl,
} from '@calendar/core';
import { useCallback } from 'react';
import { useColorScheme } from '../theme.ts';

/** `eventTint` for the window's current scheme: every calendar-colored block and chip goes through it. */
export const useTint = (): ((hex: string) => EventTint) => {
  const scheme = useColorScheme();
  return useCallback((hex: string) => eventTint(hex, scheme), [scheme]);
};

/** What an event's block or chip conveys beyond its calendar color. */
export interface EventLook {
  /**
   * An invitation the user has not answered: a paler fill and an envelope
   * before the title, at full text strength (it asks for attention, unlike
   * a declined one).
   */
  readonly awaiting: boolean;
  /**
   * The user declined: the same paler fill, the words in secondary text
   * and the title struck through.
   */
  readonly declined: boolean;
  readonly hasMeeting: boolean;
  readonly repeats: boolean;
  /** Google's "tentative" status: a striped fill. */
  readonly tentative: boolean;
}

/** `awaiting`: `useAwaitingReply`'s answer for the event. */
export const eventLook = (event: EventRecord, awaiting: boolean): EventLook => ({
  awaiting,
  declined: isDeclinedBySelf(event, undefined),
  hasMeeting: meetingUrl(event) !== undefined,
  repeats: event.recurrence !== undefined || event.recurringEventId !== undefined,
  tentative: event.status === 'tentative',
});

/** The striped fill of a tentative event, over the tint's edge color. */
export const stripes = (edge: string): string =>
  `repeating-linear-gradient(135deg, transparent 0 5px, ${edge}55 5px 7px)`;

/**
 * The fill of an invitation awaiting a reply, and of a declined one: the
 * calendar's color, paler toward the surface it lies on (a week column's
 * `--day-surface`, else the canvas behind the all-day lane and the month).
 */
const paleFill = (fill: string): string =>
  `color-mix(in srgb, ${fill} 45%, var(--day-surface, var(--canvas)))`;

/**
 * The fill and text an event's block or chip is drawn with. Colors of
 * their own for a declined one, not an opacity: nothing under the block
 * shows through, and an opacity on a rail would make it the stacking
 * context its head's z-index counts in. `line` is the fill of a line
 * without words (a stripe): a declined one has no title to strike
 * through, and the pale fill alone is lost on the canvas, so it is the
 * calendar's edge color made paler.
 */
export const lookColors = (
  tint: EventTint,
  look: EventLook,
): { readonly fill: string; readonly line: string; readonly text: string } => {
  const fill = look.awaiting || look.declined ? paleFill(tint.fill) : tint.fill;
  return {
    fill,
    line: look.declined ? paleFill(tint.edge) : fill,
    text: look.declined ? 'var(--text-secondary)' : tint.text,
  };
};
