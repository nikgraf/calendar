import { type EventRecord, eventTint, type EventTint, meetingUrl } from '@calendar/core';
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
  /** The user declined: drawn struck through and faded. */
  readonly declined: boolean;
  readonly hasMeeting: boolean;
  readonly repeats: boolean;
  /** Google's "tentative" status: a striped fill. */
  readonly tentative: boolean;
}

/** `awaiting`: `useAwaitingReply`'s answer for the event. */
export const eventLook = (event: EventRecord, awaiting: boolean): EventLook => ({
  awaiting,
  declined: event.attendees?.find((attendee) => attendee.isSelf)?.responseStatus === 'declined',
  hasMeeting: meetingUrl(event) !== undefined,
  repeats: event.recurrence !== undefined || event.recurringEventId !== undefined,
  tentative: event.status === 'tentative',
});

/** The striped fill of a tentative event, over the tint's edge color. */
export const stripes = (edge: string): string =>
  `repeating-linear-gradient(135deg, transparent 0 5px, ${edge}55 5px 7px)`;

/**
 * The fill of an invitation awaiting a reply: the calendar's, paler
 * toward the surface it lies on (a week column's `--day-surface`, else
 * the canvas behind the all-day lane and the month).
 */
export const awaitingFill = (fill: string): string =>
  `color-mix(in srgb, ${fill} 45%, var(--day-surface, var(--canvas)))`;
