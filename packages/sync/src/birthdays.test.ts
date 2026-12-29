import { ContactsClient, makeFakeContactsClient } from '@calendar/contacts';
import { Account, birthdaysInRange, GoogleBirthday, GoogleContact } from '@calendar/core';
import { AccountRepo, BirthdayRepo, ContactRepo, reposLayer, runMigrations } from '@calendar/db';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { loadBirthdayPeople, loadMergedBirthdays } from './birthdays.ts';
import { DeviceContacts } from './deviceContacts.ts';

const testLayer = (client: ContactsClient['Service']) =>
  DeviceContacts.layer.pipe(
    Layer.provideMerge(Layer.succeed(ContactsClient, client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const seed = Effect.gen(function* () {
  yield* (yield* AccountRepo).upsert(
    Account.make({
      contactsEnabled: true,
      createdAt: 1,
      email: 'nik@example.com',
      id: 'acc-1',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  );
  yield* (yield* BirthdayRepo).upsertMany(
    [
      GoogleBirthday.make({
        accountId: 'acc-1',
        day: 4,
        displayName: 'Alice Example',
        month: 3,
        resourceName: 'people/c1',
        year: 1994,
      }),
      GoogleBirthday.make({
        accountId: 'acc-1',
        day: 20,
        displayName: 'Only Google',
        month: 3,
        resourceName: 'people/c2',
      }),
    ],
    1,
  );
});

describe('loadMergedBirthdays', () => {
  it.effect(
    'merges Google and device rows into one record per person, with the account email',
    () => {
      const { client } = makeFakeContactsClient({
        birthdays: [
          { contactId: 'ABC', day: 4, displayName: 'alice example', month: 3 },
          { contactId: 'DEF', day: 9, displayName: 'Only Device', month: 3, year: 1970 },
        ],
      });
      return Effect.gen(function* () {
        yield* seed;
        const records = yield* loadMergedBirthdays;
        expect(
          records.map((record) => [
            record.id,
            record.displayName,
            record.year,
            record.sources.map((source) => `${source.source}:${source.accountEmail ?? '-'}`),
          ]),
        ).toEqual([
          ['google:acc-1:people/c1', 'Alice Example', 1994, ['google:nik@example.com', 'device:-']],
          ['google:acc-1:people/c2', 'Only Google', undefined, ['google:nik@example.com']],
          ['device:DEF', 'Only Device', 1970, ['device:-']],
        ]);
        // The range query, as the handler runs it: one chip for Alice.
        const march = birthdaysInRange(records, '2026-03-01', '2026-03-31');
        expect(march.map((occurrence) => [occurrence.date, occurrence.record.displayName])).toEqual(
          [
            ['2026-03-04', 'Alice Example'],
            ['2026-03-09', 'Only Device'],
            ['2026-03-20', 'Only Google'],
          ],
        );
      }).pipe(Effect.provide(testLayer(client)));
    },
  );

  it.effect('device birthdays are absent without Contacts access', () => {
    const { client } = makeFakeContactsClient({
      authorization: 'denied',
      birthdays: [{ contactId: 'DEF', day: 9, displayName: 'Only Device', month: 3 }],
    });
    return Effect.gen(function* () {
      yield* seed;
      const records = yield* loadMergedBirthdays;
      expect(records.map((record) => record.displayName)).toEqual(['Alice Example', 'Only Google']);
    }).pipe(Effect.provide(testLayer(client)));
  });
});

const googleContact = (displayName: string | undefined, id: string, isOther = false) =>
  GoogleContact.make({
    accountId: 'acc-1',
    displayName,
    email: `${id}@example.com`,
    isOther,
    resourceName: isOther ? `otherContacts/${id}` : `people/${id}`,
  });

describe('loadBirthdayPeople', () => {
  it.effect('lists the contacts no address book gives a birthday, with where to add one', () => {
    const { client } = makeFakeContactsClient({
      birthdays: [{ contactId: 'DEF', day: 9, displayName: 'Only Device', month: 3 }],
      contacts: [
        { contactId: 'DEF', displayName: 'Only Device', email: 'device@example.com' },
        { contactId: 'GHI', displayName: 'No Date', email: 'nodate@example.com' },
        { contactId: 'GHI', displayName: 'No Date', email: 'nodate@work.example' },
        { contactId: 'JKL', email: 'nameless@example.com' },
      ],
    });
    return Effect.gen(function* () {
      yield* seed;
      yield* (yield* ContactRepo).upsertMany(
        [
          // Has a birthday (the seed's people/c1), under a second address too.
          googleContact('Alice Example', 'c1'),
          googleContact('Tom Brandt', 'c7'),
          googleContact('no date', 'c8'),
          googleContact('Mailed Once', 'o1', true),
        ],
        1,
      );
      const people = yield* loadBirthdayPeople;
      expect(people.birthdays.map((record) => record.displayName)).toEqual([
        'Alice Example',
        'Only Google',
        'Only Device',
      ]);
      expect(people.without.map((contact) => [contact.displayName, contact.id])).toEqual([
        ['no date', 'google:acc-1:people/c8'],
        ['Tom Brandt', 'google:acc-1:people/c7'],
      ]);
      expect(people.without[0]?.sources).toEqual([
        {
          accountEmail: 'nik@example.com',
          source: 'google',
          url: 'https://contacts.google.com/person/c8?authuser=nik%40example.com',
        },
        { source: 'device' },
      ]);
    }).pipe(Effect.provide(testLayer(client)));
  });
});
