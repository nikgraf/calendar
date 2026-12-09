import { emailKey } from './email.ts';
import { calendarKey } from '../color.ts';
import { Attendee, Contact, isAppleCalendarAccount, type EventRecord } from '../types.ts';

/** One person on the user's events: how often, how lately, and a name they were listed by. */
export interface MetPerson {
  readonly displayName?: string | undefined;
  /** As the latest event that lists them writes it. */
  readonly email: string;
  /** The start of the latest event they were on. */
  readonly last: number;
  /** The events they were on: each occurrence of a series counts. */
  readonly meetings: number;
}

/** The people on a set of events, by `emailKey`. */
export type PeopleMet = ReadonlyMap<string, MetPerson>;

export const NO_ONE_MET: PeopleMet = new Map();

/** Who the user is, to tell their meetings from those of a calendar they only see. */
export interface TheUser {
  /** Their accounts' addresses, by `emailKey`. */
  readonly addresses: ReadonlySet<string>;
  /** The Google calendars they own (`calendarKey`): their primary and secondary calendars. */
  readonly calendars: ReadonlySet<string>;
}

/**
 * The people on the user's `events` by address: the guests listed on
 * them, and a meeting's organizer when not listed (`organizerOf`),
 * counted once per meeting (an occurrence of a series is one, by its slot
 * in the series; a meeting seen through two accounts is one), with the
 * start of the latest and the name it lists them by (an earlier one's
 * when it gives none). The user (`isSelf`, every address of theirs and
 * every address EventKit marks as theirs), rooms, cancelled events and
 * the events of calendars they only see (`theUsers`) are left out.
 */
export const peopleMet = (events: ReadonlyArray<EventRecord>, user: TheUser): PeopleMet => {
  const theirs = events.filter((event) => event.status !== 'cancelled' && theUsers(event, user));
  const addresses = new Set([...user.addresses, ...eventKitSelves(theirs)]);
  const met = new Map<string, MetPerson>();
  const counted = new Set<string>();
  for (const event of theirs) {
    // Event ids are Google-global: two accounts' copies share one. An
    // occurrence is named by its slot, which an exception one account
    // holds and the occurrence another draws share.
    const meeting = `${event.recurringEventId ?? event.id} ${String(event.originalStartUtc ?? event.startUtc)}`;
    if (counted.has(meeting)) {
      continue;
    }
    counted.add(meeting);
    const seen = new Set<string>();
    for (const guest of [...(event.attendees ?? []), ...organizerOf(event)]) {
      const key = emailKey(guest.email);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (guest.isSelf === true || guest.isResource === true || addresses.has(key)) {
        continue;
      }
      met.set(key, metAgain(met.get(key), guest, event.startUtc));
    }
  }
  return met;
};

/**
 * The addresses EventKit marks as the user's (an iCloud or Exchange
 * address): the synthetic Apple account holds none, and a Google event
 * may list one as a guest.
 */
const eventKitSelves = (events: ReadonlyArray<EventRecord>): ReadonlyArray<string> =>
  events
    .filter((event) => isAppleCalendarAccount({ id: event.accountId }))
    .flatMap((event) => event.attendees ?? [])
    .filter((guest) => guest.isSelf === true)
    .map((guest) => emailKey(guest.email));

/**
 * Whether an event is one of the user's: an Apple event that lists them
 * (EventKit's `isSelf` is the user), or a Google one on a calendar they
 * own. Google's `self` marks the calendar a copy sits on, so on a
 * coworker's calendar it is the coworker, and its guests are people the
 * user never met; the user's own copy of a meeting is on their calendar.
 */
const theUsers = (event: EventRecord, user: TheUser): boolean =>
  isAppleCalendarAccount({ id: event.accountId })
    ? (event.attendees ?? []).some((guest) => guest.isSelf === true)
    : user.calendars.has(calendarKey({ accountId: event.accountId, id: event.calendarId }));

/** A Google calendar's own address (a secondary, imported or holiday calendar's), never a person's. */
const CALENDAR_ADDRESS = /\.calendar\.google\.com$/u;

/**
 * The organizer of a meeting (an event with guests), who may be missing
 * from its `attendees`: EventKit usually leaves them out, and a Google
 * event created through the API never lists them (the web UI does).
 * Listed after the guests, so a guest entry for the same address (the
 * user's own, `isSelf`) is the one that counts. An event on a Google
 * secondary calendar is organized by the calendar itself, whose address
 * is no person's.
 */
const organizerOf = (event: EventRecord): ReadonlyArray<Attendee> => {
  const email = event.organizerEmail?.trim() ?? '';
  return (event.attendees ?? []).length > 0 &&
    email !== '' &&
    !CALENDAR_ADDRESS.test(emailKey(email))
    ? [Attendee.make({ email, isOrganizer: true, responseStatus: 'accepted' })]
    : [];
};

const metAgain = (
  known: MetPerson | undefined,
  guest: { readonly displayName?: string | undefined; readonly email: string },
  at: number,
): MetPerson => {
  const trimmed = guest.displayName?.trim();
  const name = trimmed === undefined || trimmed === '' ? undefined : trimmed;
  if (known === undefined) {
    return { displayName: name, email: guest.email.trim(), last: at, meetings: 1 };
  }
  const later = at >= known.last;
  return {
    displayName: later ? (name ?? known.displayName) : (known.displayName ?? name),
    email: later ? guest.email.trim() : known.email,
    last: later ? at : known.last,
    meetings: known.meetings + 1,
  };
};

/**
 * The address books with the people met added: someone met whom no
 * address book holds becomes a `calendar` contact, and an address no
 * address book names takes the name the events give: many people one
 * invites are in no address book, or only in Google's "other contacts"
 * without a name. A name the user's own address book gives always stays.
 */
export const withPeopleMet = (
  contacts: ReadonlyArray<Contact>,
  met: PeopleMet,
): ReadonlyArray<Contact> => {
  const held = new Set(contacts.map((contact) => emailKey(contact.email)));
  const titled = new Set(
    contacts
      .filter((contact) => contact.displayName !== undefined)
      .map((contact) => emailKey(contact.email)),
  );
  const named = contacts.map((contact) => {
    const key = emailKey(contact.email);
    const name = met.get(key)?.displayName;
    return contact.displayName === undefined && name !== undefined && !titled.has(key)
      ? Contact.make({ ...contact, displayName: name })
      : contact;
  });
  const guests: Array<Contact> = [];
  for (const [key, person] of met) {
    if (!held.has(key)) {
      guests.push(
        Contact.make({
          ...(person.displayName === undefined ? {} : { displayName: person.displayName }),
          email: person.email,
          id: `calendar:${key}`,
          source: 'calendar',
        }),
      );
    }
  }
  return [...named, ...guests];
};
