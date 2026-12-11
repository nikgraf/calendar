import { Schema } from 'effect';
import { formatClockTime } from './format.ts';
import { assembleWindow } from './recurrence/window.ts';
import { blocksTime } from './scheduling/busy.ts';
import { Temporal } from './time/temporal.ts';
import { type Attendee, EventRecord, isAppleCalendarAccount } from './types.ts';

/**
 * The user's own entry among an event's guests: Google marks it `self`;
 * a row written here before the next pull may carry only the address.
 */
export const ownAttendee = (
  event: Pick<EventRecord, 'attendees'>,
  accountEmail?: string,
): Attendee | undefined => {
  const own = accountEmail?.toLowerCase();
  return event.attendees?.find(
    (attendee) =>
      attendee.isSelf === true || (own !== undefined && attendee.email.toLowerCase() === own),
  );
};

/**
 * Whether `event` is an invitation the user has not answered: a Google
 * event they are a guest of, not its organizer, with their reply still
 * `needsAction`, and not cancelled. Apple events are left out: EventKit
 * cannot write an answer.
 */
export const awaitsReply = (
  event: Pick<EventRecord, 'accountId' | 'attendees' | 'organizerEmail' | 'status'>,
  accountEmail?: string,
): boolean => {
  if (event.status === 'cancelled' || isAppleCalendarAccount({ id: event.accountId })) {
    return false;
  }
  const own = ownAttendee(event, accountEmail);
  if (own?.responseStatus !== 'needsAction' || own.isOrganizer === true) {
    return false;
  }
  const organizer = event.organizerEmail?.toLowerCase();
  return organizer === undefined || organizer !== own.email.toLowerCase();
};

/**
 * One invitation awaiting a reply, as the calendar's card, the desktop's
 * rail and a notification show it. A series is one invitation, shown by
 * its next occurrence; an answer goes to the series.
 */
export const Invitation = Schema.Struct({
  /** The stored event an answer goes to: the series' master for an occurrence. */
  answerEventId: Schema.String,
  /** The occurrence shown and opened: the next one of a series. */
  event: EventRecord,
  /** Who sent it: the organizer's name, else their address. */
  organizer: Schema.optional(Schema.String),
  /** Titles of the user's other events that take the same time, in start order. */
  overlaps: Schema.Array(Schema.String),
  repeats: Schema.Boolean,
});
export type Invitation = typeof Invitation.Type;

/** An invitation's identity across passes and devices: its account, calendar and answered event. */
export const invitationKey = (
  invitation: Pick<Invitation, 'answerEventId'> & {
    readonly event: Pick<EventRecord, 'accountId' | 'calendarId'>;
  },
): string =>
  `${invitation.event.accountId}/${invitation.event.calendarId}/${invitation.answerEventId}`;

/** Who sent an invitation: the organizer guest's name or address, else the event's organizer. */
export const invitationOrganizer = (
  event: Pick<EventRecord, 'attendees' | 'organizerEmail'>,
): string | undefined => {
  const organizer = event.attendees?.find((attendee) => attendee.isOrganizer === true);
  return organizer?.displayName ?? organizer?.email ?? event.organizerEmail;
};

/** How far ahead a series' next occurrence is looked for. */
const NEXT_OCCURRENCE_HORIZON_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * A series' next occurrence that has not ended by `now`, its moved or
 * edited ones (`overrides`) included and its cancelled ones skipped; none
 * within a year and a month means nothing is left to answer for.
 */
export const nextOccurrence = (
  master: EventRecord,
  overrides: ReadonlyArray<EventRecord>,
  now: number,
): EventRecord | undefined => {
  const until = now + NEXT_OCCURRENCE_HORIZON_MS;
  return assembleWindow(
    {
      masters: [master],
      overrides,
      singles: overrides.filter((override) => override.endUtc > now && override.startUtc < until),
    },
    now,
    until,
  ).find((occurrence) => occurrence.status !== 'cancelled' && occurrence.endUtc > now);
};

/**
 * The titles of `events` that take the invitation's time — timed, busy,
 * not declined (`blocksTime`) — other than the invitation's own series.
 * An all-day invitation marks a day and overlaps nothing.
 */
export const invitationOverlaps = (
  invitation: Pick<Invitation, 'answerEventId' | 'event'>,
  events: ReadonlyArray<EventRecord>,
  accountEmails: ReadonlyMap<string, string>,
): ReadonlyArray<string> => {
  const { event } = invitation;
  if (event.isAllDay) {
    return [];
  }
  const own = (other: EventRecord) =>
    other.accountId === event.accountId &&
    other.calendarId === event.calendarId &&
    (other.id === invitation.answerEventId || other.recurringEventId === invitation.answerEventId);
  return events
    .filter(
      (other) =>
        !own(other) &&
        other.startUtc < event.endUtc &&
        other.endUtc > event.startUtc &&
        blocksTime(other, accountEmails.get(other.accountId)),
    )
    .sort((a, b) => a.startUtc - b.startUtc)
    .map((other) => other.title);
};

/** The line under an invitation that names what it collides with, or undefined when nothing. */
export const overlapLine = (overlaps: ReadonlyArray<string>): string | undefined => {
  const [first, ...rest] = overlaps;
  if (first === undefined) {
    return undefined;
  }
  return rest.length === 0
    ? `Overlaps ${first}`
    : `Overlaps ${first} and ${String(rest.length)} more`;
};

const dayLabel = (day: Temporal.PlainDate): string =>
  day.toLocaleString('en-US', { day: 'numeric', month: 'short', weekday: 'short' });

/**
 * When an invitation is, in one line: "Thu, Dec 17 · 2:00 PM – 3:00 PM",
 * "Thu, Dec 17 · All day", or with the end's day when it ends on another
 * ("Thu, Dec 17 · 10:00 PM – Fri, Dec 18 1:00 AM").
 */
export const invitationWhen = (
  event: Pick<EventRecord, 'endUtc' | 'isAllDay' | 'startDate' | 'startUtc'>,
  timeZone: string,
): string => {
  if (event.isAllDay && event.startDate !== undefined) {
    return `${dayLabel(Temporal.PlainDate.from(event.startDate))} · All day`;
  }
  const start = Temporal.Instant.fromEpochMilliseconds(event.startUtc)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const end = Temporal.Instant.fromEpochMilliseconds(event.endUtc)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const endDay = start.equals(end) ? '' : `${dayLabel(end)} `;
  return `${dayLabel(start)} · ${formatClockTime(event.startUtc, timeZone)} – ${endDay}${formatClockTime(event.endUtc, timeZone)}`;
};
