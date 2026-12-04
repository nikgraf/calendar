import { emailKey } from './email.ts';
import { Contact, type EventRecord } from '../types.ts';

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

/**
 * The people on `events` by address: the guests listed on them (the
 * organizer among them), counted once per event (an occurrence of a series is an event),
 * with the start of the latest and the name it lists them by (an earlier
 * one's when it gives none). The user (`isSelf`, and every address in
 * `own`), rooms and cancelled events are left out.
 */
export const peopleMet = (
  events: ReadonlyArray<EventRecord>,
  own: ReadonlySet<string> = new Set(),
): PeopleMet => {
  const met = new Map<string, MetPerson>();
  for (const event of events) {
    if (event.status === 'cancelled') {
      continue;
    }
    const seen = new Set<string>();
    for (const guest of event.attendees ?? []) {
      const key = emailKey(guest.email);
      if (guest.isSelf === true || guest.isResource === true || own.has(key) || seen.has(key)) {
        continue;
      }
      seen.add(key);
      met.set(key, metAgain(met.get(key), guest, event.startUtc));
    }
  }
  return met;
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
 * address book holds becomes a `calendar` contact, and a contact listed
 * without a name takes the one the events give: many people one invites
 * are in no address book, or only in Google's "other contacts" without a
 * name.
 */
export const withPeopleMet = (
  contacts: ReadonlyArray<Contact>,
  met: PeopleMet,
): ReadonlyArray<Contact> => {
  const held = new Set(contacts.map((contact) => emailKey(contact.email)));
  const named = contacts.map((contact) => {
    const name = met.get(emailKey(contact.email))?.displayName;
    return contact.displayName === undefined && name !== undefined
      ? new Contact({ ...contact, displayName: name })
      : contact;
  });
  const guests: Array<Contact> = [];
  for (const [key, person] of met) {
    if (!held.has(key)) {
      guests.push(
        new Contact({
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
