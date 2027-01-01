import { Schema } from 'effect';
import { formatClockTime } from './format.ts';
import { assembleWindow } from './recurrence/window.ts';
import { blocksTime } from './scheduling/busy.ts';
import { Temporal } from './time/temporal.ts';
import { type Attendee, EventRecord, isAppleCalendarAccount } from './types.ts';
import { DAY_MS } from './time/units.ts';

/**
 * Where an event sits, as `awaitsReply` reads it: whether its calendar is
 * the account's primary one, and the account's address.
 */
export interface InvitationCalendar {
  readonly accountEmail: string | undefined;
  readonly primary: boolean;
}

/**
 * The user's own entry among the guests of an event on their primary
 * calendar: the one Google marks `self` (on that calendar, the user; an
 * address that is an alias of theirs too), else, on a row written here
 * before Google answered with the mark, the one with the account's address.
 */
export const ownAttendee = (
  event: Pick<EventRecord, 'attendees'>,
  accountEmail: string | undefined,
): Attendee | undefined => {
  const attendees = event.attendees ?? [];
  const marked = attendees.find((attendee) => attendee.isSelf === true);
  if (marked || accountEmail === undefined) {
    return marked;
  }
  const own = accountEmail.toLowerCase();
  return attendees.find((attendee) => attendee.email.toLowerCase() === own);
};

/**
 * Whether `event` is an invitation the user has not answered. A Google
 * event counts on the account's primary calendar, where Google puts every
 * invitation (on any other calendar, a coworker's, Google's `self` is that
 * calendar's owner), with the user's own guest entry still `needsAction`
 * and not the organizer's. An Apple event counts when EventKit marks a
 * guest as the current user (`isCurrentUser`, the user whatever the
 * calendar) whose reply is pending; it is answered in Apple's own UI,
 * since EventKit cannot write the reply (`answersInApp`). Never a
 * cancelled event.
 */
export const awaitsReply = (
  event: Pick<EventRecord, 'accountId' | 'attendees' | 'organizerEmail' | 'status'>,
  calendar: InvitationCalendar,
): boolean => {
  if (event.status === 'cancelled') {
    return false;
  }
  const apple = isAppleCalendarAccount({ id: event.accountId });
  if (!apple && !calendar.primary) {
    return false;
  }
  const own = apple
    ? event.attendees?.find((attendee) => attendee.isSelf === true)
    : ownAttendee(event, calendar.accountEmail);
  if (own?.responseStatus !== 'needsAction' || own.isOrganizer === true) {
    return false;
  }
  const organizer = event.organizerEmail?.toLowerCase();
  return organizer === undefined || organizer !== own.email.toLowerCase();
};

/**
 * Whether the app answers an invitation itself (Google, through its API)
 * rather than handing it to Apple's own UI (an Apple calendar's: EventKit
 * keeps the reply read-only).
 */
export const answersInApp = (event: Pick<EventRecord, 'accountId'>): boolean =>
  !isAppleCalendarAccount({ id: event.accountId });

/**
 * Whether an event is over by `now`: a timed one at its end, an all-day
 * one once its last day has passed on `timeZone`'s clock (its stored end
 * is UTC midnight, hours off a day's end anywhere else).
 */
export const isOver = (
  event: Pick<EventRecord, 'endDate' | 'endUtc' | 'isAllDay' | 'startDate'>,
  now: number,
  timeZone: string,
): boolean => endsAt(event, timeZone) <= now;

/** When an event ends: a timed one at its end, an all-day one at midnight after its last day in `timeZone`. */
export const endsAt = (
  event: Pick<EventRecord, 'endDate' | 'endUtc' | 'isAllDay' | 'startDate'>,
  timeZone: string,
): number => {
  if (!event.isAllDay || event.startDate === undefined) {
    return event.endUtc;
  }
  const start = Temporal.PlainDate.from(event.startDate);
  const end = event.endDate === undefined ? undefined : Temporal.PlainDate.from(event.endDate);
  const last =
    end !== undefined && Temporal.PlainDate.compare(end, start) > 0 ? end : start.add({ days: 1 });
  return last.toZonedDateTime({ timeZone }).epochMilliseconds;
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
 * A series' next occurrence that is not over by `now` (`isOver`), its moved or
 * edited ones (`overrides`) included and its cancelled ones skipped; none
 * within a year and a month means nothing is left to answer for.
 */
export const nextOccurrence = (
  master: EventRecord,
  overrides: ReadonlyArray<EventRecord>,
  now: number,
  timeZone: string,
): EventRecord | undefined => {
  // A day back too: an all-day occurrence of today starts at UTC midnight,
  // which can be hours before `now` and still not over here.
  const from = now - DAY_MS;
  const until = now + NEXT_OCCURRENCE_HORIZON_MS;
  return assembleWindow(
    {
      masters: [master],
      overrides,
      singles: overrides.filter((override) => override.endUtc > from && override.startUtc < until),
    },
    from,
    until,
  ).find((occurrence) => occurrence.status !== 'cancelled' && !isOver(occurrence, now, timeZone));
};

/**
 * The invitations among Apple Calendar events (read through EventKit,
 * already expanded): one per series, by its soonest occurrence not over on
 * `timeZone`'s clock, answered by the series' EventKit identifier
 * (`recurringEventId` for an occurrence), soonest first.
 */
export const appleInvitations = (
  events: ReadonlyArray<EventRecord>,
  now: number,
  timeZone: string,
): ReadonlyArray<Omit<Invitation, 'overlaps'>> => {
  const soonest = new Map<string, EventRecord>();
  for (const event of [...events].sort((a, b) => a.startUtc - b.startUtc)) {
    const series = `${event.calendarId}/${event.recurringEventId ?? event.id}`;
    if (
      !soonest.has(series) &&
      isAppleCalendarAccount({ id: event.accountId }) &&
      awaitsReply(event, { accountEmail: undefined, primary: false }) &&
      !isOver(event, now, timeZone)
    ) {
      soonest.set(series, event);
    }
  }
  return [...soonest.values()].map((event) => ({
    answerEventId: event.recurringEventId ?? event.id,
    event,
    organizer: invitationOrganizer(event),
    repeats: event.recurringEventId !== undefined,
  }));
};

/**
 * The titles of `events` that take the invitation's time — timed, busy,
 * not declined (`blocksTime`) — other than the invitation's own meeting
 * on any Google calendar that shows a copy of it (one id for every
 * guest's copy). A copy EventKit reads through (the same Google account
 * added to Apple Calendar) has an id of its own and still counts.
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
  // Its own copies too: Google gives every guest's copy of a meeting the
  // same id, so a coworker's calendar or another account shows it again.
  const own = (other: EventRecord) =>
    other.id === invitation.answerEventId ||
    other.id === event.id ||
    other.recurringEventId === invitation.answerEventId;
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
