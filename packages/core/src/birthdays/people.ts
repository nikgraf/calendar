import { Schema } from 'effect';
import { Temporal } from '../time/temporal.ts';
import { BirthdayRecord, BirthdaySource } from '../types.ts';
import { personNameKey } from './model.ts';
import { type BirthdayReminderOverrides, findBirthdayOverride } from './reminders.ts';

/** One address book that holds a contact with no birthday. */
export const BirthdaylessSource = Schema.Struct({
  /** Google only: the account whose address book holds the contact. */
  accountEmail: Schema.optional(Schema.String),
  source: BirthdaySource,
  /** Google only: the person's page in Google Contacts, where the birthday can be added. */
  url: Schema.optional(Schema.String),
});
export type BirthdaylessSource = typeof BirthdaylessSource.Type;

/**
 * A contact no address book gives a birthday: listed so a person can be
 * found before their birthday exists, and told where to add it. Maytide
 * only reads contacts, so it cannot add one itself.
 */
export class BirthdaylessContact extends Schema.Class<
  BirthdaylessContact,
  { readonly brand: unique symbol }
>('BirthdaylessContact')({
  displayName: Schema.String,
  /** The first source's contact id. */
  id: Schema.String,
  /** Google first, like a birthday's. */
  sources: Schema.Array(BirthdaylessSource),
}) {}

/** Everyone Settings can list under birthdays: the people with one, and the contacts without. */
export const BirthdayPeople = Schema.Struct({
  birthdays: Schema.Array(BirthdayRecord),
  without: Schema.Array(BirthdaylessContact),
});
export type BirthdayPeople = typeof BirthdayPeople.Type;

/**
 * Who Settings' list of everyone holds, said where a search comes back
 * empty: Maytide keeps a contact's name with a birthday or an email
 * address, so someone saved with a phone number alone is not in it.
 */
export const LISTED_CONTACTS_COPY =
  'Maytide lists contacts that have a birthday or an email address.';

/** A contact as an address book lists it, before anyone asked whether it has a birthday. */
export interface AddressBookPerson {
  readonly accountEmail?: string | undefined;
  readonly displayName: string | undefined;
  readonly id: string;
  readonly source: BirthdaySource;
  readonly url?: string | undefined;
}

/**
 * A saved Google contact's page in Google Contacts. `authuser` opens it
 * in the account that holds the contact when the browser is signed in to
 * several. Undefined for anything but a saved contact (`people/c…`).
 */
export const googleContactUrl = (
  resourceName: string,
  accountEmail: string | undefined,
): string | undefined => {
  const id = /^people\/(c\d+)$/.exec(resourceName)?.[1];
  if (id === undefined) {
    return undefined;
  }
  const account = accountEmail === undefined ? '' : `?authuser=${encodeURIComponent(accountEmail)}`;
  return `https://contacts.google.com/person/${id}${account}`;
};

const sourceOrder = (source: BirthdaylessSource): number => (source.source === 'google' ? 0 : 1);

/**
 * The contacts with no birthday, one per name (folded like a birthday's
 * merge key), by name. Someone whose name has a birthday in any address
 * book is left out: the same person in a second book that lacks the date
 * is not missing one. Contacts without a name have nothing to list. An
 * address book that holds the name twice is one source, the first with a
 * page to open: the same line twice says nothing more.
 */
export const contactsWithoutBirthday = (
  birthdays: ReadonlyArray<Pick<BirthdayRecord, 'displayName'>>,
  contacts: ReadonlyArray<AddressBookPerson>,
): ReadonlyArray<BirthdaylessContact> => {
  const known = new Set(birthdays.map((record) => personNameKey(record.displayName)));
  const byName = new Map<
    string,
    { displayName: string; id: string; sources: Array<BirthdaylessSource> }
  >();
  for (const contact of contacts) {
    const displayName = contact.displayName?.trim();
    if (!displayName) {
      continue;
    }
    const key = personNameKey(displayName);
    if (known.has(key)) {
      continue;
    }
    const source: BirthdaylessSource = {
      ...(contact.accountEmail === undefined ? {} : { accountEmail: contact.accountEmail }),
      source: contact.source,
      ...(contact.url === undefined ? {} : { url: contact.url }),
    };
    const entry = byName.get(key);
    if (entry === undefined) {
      byName.set(key, { displayName, id: contact.id, sources: [source] });
      continue;
    }
    if (contact.source === 'google' && entry.sources.every((held) => held.source !== 'google')) {
      entry.id = contact.id;
    }
    const sameBook = entry.sources.findIndex(
      (held) => held.source === source.source && held.accountEmail === source.accountEmail,
    );
    const held = entry.sources[sameBook];
    if (held === undefined) {
      entry.sources.push(source);
    } else if (held.url === undefined && source.url !== undefined) {
      entry.sources[sameBook] = source;
    }
  }
  return [...byName.values()]
    .map((entry) =>
      BirthdaylessContact.make({
        displayName: entry.displayName,
        id: entry.id,
        sources: [...entry.sources].sort((a, b) => sourceOrder(a) - sourceOrder(b)),
      }),
    )
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
};

/**
 * Where a missing birthday can be added, as the end of a sentence
 * ("Add the birthday in …"): Maytide reads contacts and never writes them.
 */
export const whereToAddBirthday = (contact: Pick<BirthdaylessContact, 'sources'>): string => {
  const google = contact.sources.some((source) => source.source === 'google');
  const device = contact.sources.some((source) => source.source === 'device');
  return google && device
    ? 'Google Contacts or the Contacts app'
    : google
      ? 'Google Contacts'
      : 'the Contacts app';
};

/** Which reminders a person with a birthday gets: the general ones, their own, or none. */
export type BirthdayPersonState = 'custom' | 'default' | 'off';

/** One row of Settings' list of everyone. */
export type BirthdayPersonRow =
  | {
      readonly kind: 'birthday';
      readonly record: BirthdayRecord;
      readonly state: BirthdayPersonState;
    }
  | { readonly contact: BirthdaylessContact; readonly kind: 'without' };

const rowName = (row: BirthdayPersonRow): string =>
  row.kind === 'birthday' ? row.record.displayName : row.contact.displayName;

/**
 * Everyone, by name: the people with a birthday and what reminds of it,
 * then (in the same alphabet) the contacts without one. `query` keeps
 * the names that contain it, folded like a merge key, so "zoe" finds
 * "Zoë".
 */
export const birthdayPeopleRows = (
  people: BirthdayPeople,
  overrides: BirthdayReminderOverrides,
  query = '',
): ReadonlyArray<BirthdayPersonRow> => {
  const needle = personNameKey(query);
  const rows: Array<BirthdayPersonRow> = [
    ...people.birthdays.map((record): BirthdayPersonRow => {
      const own = findBirthdayOverride(overrides, record)?.reminders;
      return {
        kind: 'birthday',
        record,
        state: own === undefined ? 'default' : own.length === 0 ? 'off' : 'custom',
      };
    }),
    ...people.without.map((contact): BirthdayPersonRow => ({ contact, kind: 'without' })),
  ];
  return rows
    .filter((row) => needle === '' || personNameKey(rowName(row)).includes(needle))
    .sort(
      (a, b) =>
        rowName(a).localeCompare(rowName(b)) ||
        (a.kind === b.kind ? 0 : a.kind === 'birthday' ? -1 : 1),
    );
};

/** The days each month has in a leap year: Feb 29 is a birthday. */
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * "March 16", or "Mar 16" where a list has no room — a birthday's month
 * and day. "Unknown date" for a date no calendar has: a stored exception
 * takes any number for both, and a list must still show it to be reset.
 */
export const birthdayMonthDay = (
  record: { readonly day: number; readonly month: number },
  month: 'long' | 'short' = 'long',
): string => {
  const days = DAYS_IN_MONTH[record.month - 1];
  if (days === undefined || !Number.isInteger(record.day) || record.day < 1 || record.day > days) {
    return 'Unknown date';
  }
  // Through a PlainDate in a leap year: the polyfill cannot localise a
  // PlainMonthDay ("cannot format PlainMonthDay with calendar iso8601"),
  // and 2000 keeps Feb 29 formattable.
  return Temporal.PlainDate.from({
    day: record.day,
    month: record.month,
    year: 2000,
  }).toLocaleString('en-US', { day: 'numeric', month });
};
