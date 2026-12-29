import { describe, expect, it } from 'vite-plus/test';
import { BirthdayRecord, BirthdaySourceRef } from '../types.ts';
import {
  type AddressBookPerson,
  birthdayMonthDay,
  birthdayPeopleRows,
  contactsWithoutBirthday,
  googleContactUrl,
  whereToAddBirthday,
} from './people.ts';

const record = (displayName: string, month = 3, day = 4): BirthdayRecord =>
  BirthdayRecord.make({
    day,
    displayName,
    id: `device:${displayName}`,
    month,
    sources: [BirthdaySourceRef.make({ id: `device:${displayName}`, source: 'device' })],
  });

const google = (displayName: string | undefined, id: string): AddressBookPerson => ({
  accountEmail: 'me@example.com',
  displayName,
  id: `google:acc-1:people/${id}`,
  source: 'google',
  url: googleContactUrl(`people/${id}`, 'me@example.com'),
});

const device = (displayName: string | undefined, id: string): AddressBookPerson => ({
  displayName,
  id: `device:${id}`,
  source: 'device',
});

describe('googleContactUrl', () => {
  it('opens a saved contact in the account that holds it', () => {
    expect(googleContactUrl('people/c123', 'me+work@example.com')).toBe(
      'https://contacts.google.com/person/c123?authuser=me%2Bwork%40example.com',
    );
    expect(googleContactUrl('people/c123', undefined)).toBe(
      'https://contacts.google.com/person/c123',
    );
  });

  it('has no page for anything that is not a saved contact', () => {
    expect(googleContactUrl('otherContacts/c123', 'me@example.com')).toBeUndefined();
    expect(googleContactUrl('people/../c123', 'me@example.com')).toBeUndefined();
  });
});

describe('contactsWithoutBirthday', () => {
  it('lists each name once, by name, Google first among its sources', () => {
    const without = contactsWithoutBirthday(
      [],
      [device('Zoë Quinn', 'd1'), google('Tom Brandt', 'c1'), google('zoe  quinn', 'c2')],
    );
    expect(without.map((contact) => [contact.displayName, contact.id])).toEqual([
      ['Tom Brandt', 'google:acc-1:people/c1'],
      ['Zoë Quinn', 'google:acc-1:people/c2'],
    ]);
    expect(without[1]?.sources).toEqual([
      {
        accountEmail: 'me@example.com',
        source: 'google',
        url: 'https://contacts.google.com/person/c2?authuser=me%40example.com',
      },
      { source: 'device' },
    ]);
  });

  it('names an address book once when it holds the name twice, with a page to open', () => {
    const unsaved: AddressBookPerson = { ...google('Tom Brandt', 'c1'), url: undefined };
    const [tom] = contactsWithoutBirthday(
      [],
      [
        device('Tom Brandt', 'd1'),
        unsaved,
        google('tom brandt', 'c2'),
        google('Tom Brandt', 'c3'),
        {
          ...google('Tom Brandt', 'c4'),
          accountEmail: 'work@example.com',
          url: googleContactUrl('people/c4', 'work@example.com'),
        },
        device('Tom Brandt', 'd2'),
      ],
    );
    expect(tom?.id).toBe('google:acc-1:people/c1');
    expect(tom?.sources).toEqual([
      {
        accountEmail: 'me@example.com',
        source: 'google',
        url: 'https://contacts.google.com/person/c2?authuser=me%40example.com',
      },
      {
        accountEmail: 'work@example.com',
        source: 'google',
        url: 'https://contacts.google.com/person/c4?authuser=work%40example.com',
      },
      { source: 'device' },
    ]);
  });

  it('says where the birthday can be added', () => {
    const [both, googleOnly] = contactsWithoutBirthday(
      [],
      [device('Ann', 'd1'), google('ann', 'c1'), google('Bea', 'c2')],
    );
    expect(whereToAddBirthday(both!)).toBe('Google Contacts or the Contacts app');
    expect(whereToAddBirthday(googleOnly!)).toBe('Google Contacts');
    expect(whereToAddBirthday({ sources: [{ source: 'device' }] })).toBe('the Contacts app');
  });

  it('leaves out a name that has a birthday in any address book, and contacts without a name', () => {
    const without = contactsWithoutBirthday(
      [record('Tom Brandt')],
      [
        google('tom brandt', 'c1'),
        device(undefined, 'd1'),
        device('  ', 'd2'),
        device('Ann', 'd3'),
      ],
    );
    expect(without.map((contact) => contact.displayName)).toEqual(['Ann']);
  });
});

describe('birthdayPeopleRows', () => {
  const people = {
    birthdays: [record('Mom', 3, 16), record('Ben Okafor', 7, 2), record('Anna Keller', 2, 3)],
    without: contactsWithoutBirthday([], [device('Elif Demir', 'd1')]),
  };
  const overrides = [
    { day: 2, displayName: 'ben okafor', month: 7, reminders: [] },
    { day: 16, displayName: 'Mom', month: 3, reminders: [{ leadDays: 4, time: '18:00' }] },
  ];

  const names = (query: string) =>
    birthdayPeopleRows(people, overrides, query).map((row) =>
      row.kind === 'birthday' ? row.record.displayName : row.contact.displayName,
    );

  it('lists everyone by name with what reminds of their birthday', () => {
    expect(
      birthdayPeopleRows(people, overrides).map((row) =>
        row.kind === 'birthday' ? [row.record.displayName, row.state] : [row.contact.displayName],
      ),
    ).toEqual([
      ['Anna Keller', 'default'],
      ['Ben Okafor', 'off'],
      ['Elif Demir'],
      ['Mom', 'custom'],
    ]);
  });

  it('keeps the names a search contains, whatever their case and accents', () => {
    expect(names(' KELL')).toEqual(['Anna Keller']);
    expect(names('e')).toEqual(['Anna Keller', 'Ben Okafor', 'Elif Demir']);
    expect(names('nobody')).toEqual([]);
  });
});

describe('birthdayMonthDay', () => {
  it('names the month and day, Feb 29 included', () => {
    expect(birthdayMonthDay({ day: 16, month: 3 })).toBe('March 16');
    expect(birthdayMonthDay({ day: 29, month: 2 })).toBe('February 29');
    expect(birthdayMonthDay({ day: 16, month: 3 }, 'short')).toBe('Mar 16');
  });

  it('says so for a date no calendar has, as a stored exception may carry', () => {
    // The settings file takes any number for an exception's month and day.
    for (const date of [
      { day: 0, month: 0 },
      { day: 16, month: 13 },
      { day: 31, month: 2 },
      { day: 1.5, month: 3 },
      { day: -1, month: 3 },
    ]) {
      expect(birthdayMonthDay(date)).toBe('Unknown date');
      expect(birthdayMonthDay(date, 'short')).toBe('Unknown date');
    }
  });
});
