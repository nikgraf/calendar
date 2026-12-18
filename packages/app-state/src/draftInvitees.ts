import { Effect } from 'effect';
import {
  type AttendeeInput,
  type Contact,
  emailKey,
  foldSearchText,
  isValidEmail,
  nameMatch,
} from '@calendar/core';

/**
 * The people a phrase invites, as guests: each name looked up in the
 * contacts (`contactsNamed` — Google's cached address books, the
 * device's and the people on a year of events, every match, the person
 * met most first), taken when it names one person, else left as a
 * choice for the user — the contacts it might be, or none. An address is
 * a guest as it is. Nothing is sent before Save; the form shows every
 * guest a turn added, and a choice is picked by hand, or closed by a
 * later turn that names the person (`applyGuestChange`).
 */

/** A name the words invited that found no one contact: who it might be (none: nobody by that name). */
export interface InviteeChoice {
  readonly contacts: ReadonlyArray<Contact>;
  readonly name: string;
}

/** What a turn does to a draft's guests. */
export interface GuestChange {
  readonly add: ReadonlyArray<AttendeeInput>;
  /** Names still to pick from. */
  readonly choices: ReadonlyArray<InviteeChoice>;
  /** Every name the turn invited, as said: an older choice for one gives way to what the turn made of it. */
  readonly invited: ReadonlyArray<string>;
  /** Names or addresses said to take off: matched against the guests when the turn lands. */
  readonly remove: ReadonlyArray<string>;
}

/** Contacts offered for one name, at most. */
export const CHOICE_LIMIT = 5;

const fold = (text: string): string => foldSearchText(text).replaceAll('ß', 'ss').trim();

/**
 * The one person a name means, if it means one: the only one by exactly
 * that name or address, else the only one whose words it says whole ("Tom"
 * for Tom Baker, "T Baker" too) — never one it only begins ("Ann" is not
 * Anna Lee for sure). Two addresses for one person are two: the user
 * picks the address. Decided over every match (`contactsNamed`), never a
 * page of them.
 */
export const pickContact = <
  Person extends { readonly displayName?: string | undefined; readonly email: string },
>(
  name: string,
  people: ReadonlyArray<Person>,
): Person | undefined => {
  const exact = people.filter((person) => nameMatch(name, person) === 'exact');
  if (exact.length > 0) {
    return exact.length === 1 ? exact[0] : undefined;
  }
  const whole = people.filter((person) => nameMatch(name, person) === 'words');
  return whole.length === 1 ? whole[0] : undefined;
};

/**
 * The guests the names make and the names left to pick from, the guests
 * already on the list (`onList`) left out of those: the people met most
 * come first, and on a meeting's own draft they are its guests. A lookup
 * that fails reads as finding no one: the name is still offered, so the
 * user sees what was said and can type the address.
 */
export const resolveInvitees = <Failure>(
  names: ReadonlyArray<string>,
  lookup: (name: string) => Effect.Effect<ReadonlyArray<Contact>, Failure>,
  onList: ReadonlyArray<AttendeeInput> = [],
): Effect.Effect<Pick<GuestChange, 'add' | 'choices'>> =>
  Effect.gen(function* () {
    const taken = new Set(onList.map((attendee) => emailKey(attendee.email)));
    const add: Array<AttendeeInput> = [];
    const choices: Array<InviteeChoice> = [];
    for (const name of names) {
      if (isValidEmail(name)) {
        add.push({ email: name.trim() });
        continue;
      }
      const found = yield* lookup(name).pipe(
        Effect.orElseSucceed((): ReadonlyArray<Contact> => []),
      );
      const contact = pickContact(name, found);
      if (contact) {
        add.push({ displayName: contact.displayName, email: contact.email });
      } else {
        const open = found.filter((person) => !taken.has(emailKey(person.email)));
        choices.push({ contacts: open.slice(0, CHOICE_LIMIT), name });
      }
    }
    return { add, choices };
  });

/**
 * The guests a name takes off the list: those by exactly that name or
 * address, else the one guest it names word for word — two of those, or
 * a name that only begins one, and the name says nothing (the user
 * removes the right one).
 */
export const guestsNamed = (
  name: string,
  attendees: ReadonlyArray<AttendeeInput>,
): ReadonlyArray<AttendeeInput> => {
  const exact = attendees.filter((attendee) => nameMatch(name, attendee) === 'exact');
  if (exact.length > 0) {
    return exact;
  }
  const one = pickContact(name, attendees);
  return one === undefined ? [] : [one];
};

/** A choice by its name, as said: the same person said twice is one choice. */
export const sameChoice = (a: string, b: string): boolean => fold(a) === fold(b);

/**
 * A guest a turn named answers an open choice: one of the contacts it
 * offers (whichever of their addresses was said), or anyone its name
 * says whole — "Anna" for Anna Lee, "Sam" for sam.jones@… — since the
 * offer is cut to `CHOICE_LIMIT`, leaves out the guests already on the
 * list, and is empty where the lookup found nobody. Never one the name
 * only begins: "Jo" is not john@… for sure (`pickContact`).
 */
const answers = (guest: AttendeeInput, choice: InviteeChoice): boolean => {
  const key = emailKey(guest.email);
  if (choice.contacts.some((contact) => emailKey(contact.email) === key)) {
    return true;
  }
  const match = nameMatch(choice.name, guest);
  return match === 'exact' || match === 'words';
};

/**
 * A draft's guests and open choices after a turn: the guests the turn
 * took off go, then its new ones join (each address once, the order
 * kept); a choice for a name the turn said again — to invite (found this
 * time or not) or to take off — gives way to what the turn made of it,
 * and so does every older one a guest the turn named answers (`answers`:
 * "Anna Lee" after "Which Anna?"), on the list already or not. One guest
 * may close several: "Anna", then "Anna L", then "Anna Lee" narrows one
 * person down, and so "invite Tom and Lee", then "invite Tom Lee" closes
 * both of its questions too, though they may have meant two people. The
 * choices the turn itself opens stay: a name said beside a full name is
 * someone else.
 */
export const applyGuestChange = (
  attendees: ReadonlyArray<AttendeeInput>,
  choices: ReadonlyArray<InviteeChoice>,
  change: GuestChange,
): {
  /** The guests that joined (not already on the list), for the turn's summary. */
  readonly added: ReadonlyArray<AttendeeInput>;
  readonly attendees: ReadonlyArray<AttendeeInput>;
  readonly choices: ReadonlyArray<InviteeChoice>;
  /** The guests that went, for the turn's summary. */
  readonly removed: ReadonlyArray<AttendeeInput>;
} => {
  const gone = new Set(
    change.remove
      .flatMap((name) => guestsNamed(name, attendees))
      .map((attendee) => emailKey(attendee.email)),
  );
  const kept = attendees.filter((attendee) => !gone.has(emailKey(attendee.email)));
  const taken = new Set(kept.map((attendee) => emailKey(attendee.email)));
  const added: Array<AttendeeInput> = [];
  for (const attendee of change.add) {
    const key = emailKey(attendee.email);
    if (!taken.has(key)) {
      taken.add(key);
      added.push(attendee);
    }
  }
  const said = [
    ...change.invited,
    ...change.remove,
    ...change.choices.map((choice) => choice.name),
  ];
  return {
    added,
    attendees: [...kept, ...added],
    choices: [
      ...choices.filter(
        (choice) =>
          !said.some((name) => sameChoice(name, choice.name)) &&
          !change.add.some((guest) => answers(guest, choice)),
      ),
      ...change.choices,
    ],
    removed: attendees.filter((attendee) => gone.has(emailKey(attendee.email))),
  };
};

/**
 * A guest by name, for a summary: the name the contact gave, else the
 * address. The form and the card show the address too (`nameWithAddress`).
 */
export const guestLabel = (attendee: AttendeeInput): string =>
  attendee.displayName?.trim() || attendee.email.trim();

/** What a choice asks: which of the contacts, or that none has the name. */
export const choiceQuestion = (choice: InviteeChoice): string =>
  choice.contacts.length > 0
    ? `Which ${choice.name}?`
    : `No contact named “${choice.name}” — add an address under Invitees.`;
