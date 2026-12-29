import {
  type AddressBookPerson,
  type BirthdayPeople,
  BirthdayRecord,
  BirthdaySourceRef,
  contactsWithoutBirthday,
  googleContactUrl,
  mergeBirthdays,
} from '@calendar/core';
import { AccountRepo, BirthdayRepo, ContactRepo } from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { DeviceContacts } from './deviceContacts.ts';

/**
 * Every birthday the device knows, merged across sources: the Google
 * People cache (one record per account + contact, carrying the account's
 * email for the detail view) and the device address book. The range
 * query and the reminder planner both start here.
 */
export const loadMergedBirthdays: Effect.Effect<
  ReadonlyArray<BirthdayRecord>,
  SqlError,
  AccountRepo | BirthdayRepo | DeviceContacts
> = Effect.gen(function* () {
  const accounts = yield* (yield* AccountRepo).list;
  const emailOf = new Map(accounts.map((account) => [account.id, account.email]));
  const google = (yield* (yield* BirthdayRepo).listAll).map((row) => {
    const id = `google:${row.accountId}:${row.resourceName}`;
    return BirthdayRecord.make({
      day: row.day,
      displayName: row.displayName,
      id,
      month: row.month,
      sources: [
        BirthdaySourceRef.make({
          accountEmail: emailOf.get(row.accountId),
          accountId: row.accountId,
          id,
          source: 'google',
        }),
      ],
      year: row.year,
    });
  });
  const device = yield* (yield* DeviceContacts).birthdays;
  return mergeBirthdays([...google, ...device]);
});

/**
 * Everyone Settings lists under birthdays: the merged birthdays, and the
 * contacts that have none — saved Google contacts and the device address
 * book. Both caches hold only contacts with an email address, so a
 * contact with neither an address nor a birthday is not in the list.
 */
export const loadBirthdayPeople: Effect.Effect<
  BirthdayPeople,
  SqlError,
  AccountRepo | BirthdayRepo | ContactRepo | DeviceContacts
> = Effect.gen(function* () {
  const birthdays = yield* loadMergedBirthdays;
  const accounts = yield* (yield* AccountRepo).list;
  const emailOf = new Map(accounts.map((account) => [account.id, account.email]));
  const google: ReadonlyArray<AddressBookPerson> = (yield* (yield* ContactRepo)
    .listSavedPeople).map((person) => {
    const accountEmail = emailOf.get(person.accountId);
    return {
      accountEmail,
      displayName: person.displayName,
      id: `google:${person.accountId}:${person.resourceName}`,
      source: 'google',
      url: googleContactUrl(person.resourceName, accountEmail),
    };
  });
  const device: ReadonlyArray<AddressBookPerson> = (yield* (yield* DeviceContacts).people).map(
    (person) => ({
      displayName: person.displayName,
      id: `device:${person.contactId}`,
      source: 'device',
    }),
  );
  return { birthdays, without: contactsWithoutBirthday(birthdays, [...google, ...device]) };
});
