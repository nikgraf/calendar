import { Schema } from 'effect';
import { unsupportedRuleParts } from '../recurrence/structured.ts';
import { isMarkedFree } from '../scheduling/busy.ts';
import type { EventRecord, EventVisibility, TaskProvider } from '../types.ts';

/**
 * What moving an event to another calendar would drop. A move inside one
 * Google account is a server-side `events.move` and keeps everything;
 * every other move copies the event into the target and deletes the
 * source, which cannot carry guests (re-inviting them from a new event
 * would email everyone, and EventKit cannot invite at all), a Google
 * conference link into another Google calendar, modified occurrences of
 * a series, or rule parts and a "private" mark EventKit cannot store. Any
 * move into an Apple calendar can also lose the "free" mark: not every one
 * of them keeps it.
 */
export const MoveLoss = Schema.Struct({
  /** Guests (rooms excluded) that will not follow the event. */
  attendees: Schema.Finite,
  /** Email reminders set on the event; EventKit alarms can only pop up. */
  emailReminders: Schema.Finite,
  /** The event is marked free and the target calendar cannot say so: it blocks time there. */
  freeMark: Schema.Boolean,
  /** The Google conference link is dropped (a move to Apple keeps it as the event URL). */
  meetingLink: Schema.Boolean,
  /** Occurrences edited or cancelled on their own; the series moves as its rule only. */
  modifiedOccurrences: Schema.Finite,
  /**
   * The event is private and heads for an Apple calendar, which cannot say
   * so: whoever that calendar is shared with reads all of it. "Public" is
   * no loss there, for the same reason.
   */
  privateMark: Schema.Boolean,
  /** Recurrence parts (e.g. "EXDATE") an Apple calendar cannot store. */
  unsupportedRuleParts: Schema.Array(Schema.String),
});
export type MoveLoss = typeof MoveLoss.Type;

export interface MoveRoute {
  readonly sameAccount: boolean;
  readonly source: TaskProvider;
  readonly target: TaskProvider;
}

/** Google → Google inside one account is a server move; everything else copies. */
export const isServerMove = (route: MoveRoute): boolean =>
  route.sameAccount && route.source === 'google' && route.target === 'google';

const NO_LOSS: MoveLoss = {
  attendees: 0,
  emailReminders: 0,
  freeMark: false,
  meetingLink: false,
  modifiedOccurrences: 0,
  privateMark: false,
  unsupportedRuleParts: [],
};

/**
 * Marked private on Google: those the calendar is shared with see that the
 * time is taken, not what for. "Confidential" is Google's older word for it.
 */
export const isMarkedPrivate = (event: {
  readonly visibility?: EventVisibility | undefined;
}): boolean => event.visibility === 'private' || event.visibility === 'confidential';

/**
 * `targetKeepsFree`: whether an event in the target calendar can be marked
 * free. Google's always can; an Apple calendar says (`supportsFree`).
 */
export const moveLoss = (
  event: Pick<
    EventRecord,
    | 'attendees'
    | 'hangoutLink'
    | 'isAllDay'
    | 'recurrence'
    | 'reminders'
    | 'transparency'
    | 'visibility'
  >,
  route: MoveRoute,
  modifiedOccurrences: number,
  targetKeepsFree: boolean,
): MoveLoss => {
  if (isServerMove(route)) {
    return NO_LOSS;
  }
  const freeMark = isMarkedFree(event) && !targetKeepsFree;
  if (route.source === 'apple' && route.target === 'apple') {
    // Same EventKit store: the event keeps its identity and detached occurrences.
    return { ...NO_LOSS, freeMark };
  }
  return {
    attendees: (event.attendees ?? []).filter(
      (attendee) => !attendee.isResource && !attendee.isOrganizer && !attendee.isSelf,
    ).length,
    // Reminders the calendar defaults supply are the calendar's, not the event's.
    emailReminders:
      route.target === 'apple' && event.reminders && !event.reminders.useDefault
        ? event.reminders.overrides.filter((override) => override.method === 'email').length
        : 0,
    freeMark,
    meetingLink: route.source === 'google' && route.target === 'google' && !!event.hangoutLink,
    modifiedOccurrences,
    privateMark: route.target === 'apple' && isMarkedPrivate(event),
    unsupportedRuleParts:
      route.target === 'apple' ? unsupportedRuleParts(event.recurrence, event.isAllDay) : [],
  };
};

export const isLossy = (loss: MoveLoss): boolean =>
  loss.attendees > 0 ||
  loss.emailReminders > 0 ||
  loss.freeMark ||
  loss.meetingLink ||
  loss.modifiedOccurrences > 0 ||
  loss.privateMark ||
  loss.unsupportedRuleParts.length > 0;

export const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const joinList = (items: ReadonlyArray<string>): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The mark as Google's own editor names it, in a list of what is lost. */
export const PRIVATE_MARK = 'the “Private” mark';

/**
 * One sentence for the question a new event's Save asks, or null when its
 * calendar keeps all of it. Only a copy has a mark to lose, and no control
 * shows it: the sentence says where it came from.
 */
export const newEventLossSummary = (
  event: { readonly visibility?: EventVisibility | undefined },
  target: TaskProvider,
): string | null =>
  target === 'apple' && isMarkedPrivate(event)
    ? `Saving this event in an Apple calendar drops ${PRIVATE_MARK} it was copied with.`
    : null;

/** One sentence for the move confirmation, or null when nothing is lost. */
export const moveLossSummary = (loss: MoveLoss, sameAccount: boolean): string | null => {
  const items: Array<string> = [];
  if (loss.attendees > 0) {
    items.push(plural(loss.attendees, 'guest', 'guests'));
  }
  if (loss.meetingLink) {
    items.push('the meeting link');
  }
  if (loss.emailReminders > 0) {
    items.push(plural(loss.emailReminders, 'email reminder', 'email reminders'));
  }
  if (loss.freeMark) {
    items.push('the “Free” mark');
  }
  if (loss.privateMark) {
    items.push(PRIVATE_MARK);
  }
  if (loss.modifiedOccurrences > 0) {
    items.push(plural(loss.modifiedOccurrences, 'modified occurrence', 'modified occurrences'));
  }
  if (loss.unsupportedRuleParts.length > 0) {
    items.push(
      `repeat rules the target calendar cannot store (${loss.unsupportedRuleParts.join(', ')})`,
    );
  }
  return items.length === 0
    ? null
    : `Moving this event to ${sameAccount ? 'that calendar' : 'another account'} drops ${joinList(items)}.`;
};
