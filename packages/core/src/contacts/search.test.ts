import { describe, expect, it } from 'vite-plus/test';
import { Contact } from '../types.ts';
import { isValidEmail, nameAndAddress, nameWithAddress } from './email.ts';
import { type MetPerson } from './met.ts';
import { contactsNamed, nameMatch, rankContacts } from './search.ts';

const contact = (overrides: Partial<Contact> & { readonly email: string }): Contact =>
  Contact.make({
    id: `test:${overrides.email}`,
    source: 'google',
    ...overrides,
  });

const emails = (rows: ReadonlyArray<Contact>) => rows.map((row) => row.email);

const metAt = (meetings: number, last: number, email: string): [string, MetPerson] => [
  email,
  { email, last, meetings },
];

describe('rankContacts', () => {
  it('prefers prefix hits, then saved over other contacts, then alphabetical', () => {
    const ranked = rankContacts(
      'al',
      [
        contact({ displayName: 'Salvador', email: 'sal@example.com' }),
        contact({ displayName: 'Alice Other', email: 'alice@other.example', isOtherContact: true }),
        contact({ displayName: 'Bob Alder', email: 'bob@example.com' }),
        contact({ displayName: 'Alice Saved', email: 'alice@saved.example' }),
        contact({ email: 'nomatch@example.com' }),
      ],
      10,
    );
    expect(emails(ranked)).toEqual([
      'alice@saved.example',
      'bob@example.com',
      'alice@other.example',
      'sal@example.com',
    ]);
  });

  it('dedupes by email, keeping the named / higher-tier row', () => {
    const ranked = rankContacts(
      'ali',
      [
        contact({ email: 'Alice@Example.com', isOtherContact: true }),
        contact({ displayName: 'Alice', email: 'alice@example.com', source: 'device' }),
      ],
      10,
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ displayName: 'Alice', source: 'device' });
  });

  it('puts the person met more often, then more lately, before the alphabet and the tier', () => {
    const met = new Map([
      metAt(1, 5000, 'dora@example.com'),
      metAt(3, 1000, 'dana@example.com'),
      metAt(1, 9000, 'dax@example.com'),
    ]);
    const candidates = [
      contact({ displayName: 'Dan Saved', email: 'dan@example.com' }),
      contact({ displayName: 'Dora Other', email: 'dora@example.com', isOtherContact: true }),
      contact({ displayName: 'Dana Guest', email: 'dana@example.com', source: 'calendar' }),
      contact({ displayName: 'Dax Guest', email: 'dax@example.com', source: 'calendar' }),
      contact({ displayName: 'Eddie', email: 'eddie@example.com' }),
    ];
    expect(emails(rankContacts('d', candidates, 10, met))).toEqual([
      'dana@example.com',
      'dax@example.com',
      'dora@example.com',
      'dan@example.com',
      // A substring hit stays below every prefix hit, however often met.
      'eddie@example.com',
    ]);
    // Without anyone met, the order is the address books' as before.
    expect(emails(rankContacts('d', candidates, 10))).toEqual([
      'dan@example.com',
      'dana@example.com',
      'dax@example.com',
      'dora@example.com',
      'eddie@example.com',
    ]);
  });

  it('returns nothing for an empty query and honours the limit', () => {
    const many = Array.from({ length: 5 }, (_, index) =>
      contact({ email: `a${index}@example.com` }),
    );
    expect(rankContacts('  ', many, 10)).toEqual([]);
    expect(rankContacts('a', many, 2)).toHaveLength(2);
  });
});

describe('isValidEmail', () => {
  it('accepts plain addresses and rejects fragments', () => {
    expect(isValidEmail(' bob@example.com ')).toBe(true);
    expect(isValidEmail('bob@example')).toBe(false);
    expect(isValidEmail('bob')).toBe(false);
    expect(isValidEmail('bob @example.com')).toBe(false);
  });
});

describe('nameWithAddress', () => {
  it('shows the address beside a name, and an address alone once', () => {
    expect(nameWithAddress({ displayName: 'Anna Lee', email: 'anna@example.com' })).toBe(
      'Anna Lee (anna@example.com)',
    );
    expect(nameWithAddress({ email: 'bob@example.com' })).toBe('bob@example.com');
    expect(nameWithAddress({ displayName: '', email: 'bob@example.com' })).toBe('bob@example.com');
    expect(nameWithAddress({ displayName: ' ', email: 'bob@example.com' })).toBe('bob@example.com');
    expect(nameWithAddress({ displayName: ' Anna Lee ', email: ' anna@example.com ' })).toBe(
      'Anna Lee (anna@example.com)',
    );
    expect(nameWithAddress({ displayName: 'Bob@Example.com', email: 'bob@example.com' })).toBe(
      'bob@example.com',
    );
  });
});

describe('nameAndAddress', () => {
  it('gives a name only when it says more than the address', () => {
    expect(nameAndAddress({ displayName: ' Anna Lee ', email: ' anna@example.com ' })).toEqual({
      address: 'anna@example.com',
      name: 'Anna Lee',
    });
    expect(nameAndAddress({ email: 'bob@example.com' }).name).toBeUndefined();
    expect(nameAndAddress({ displayName: ' ', email: 'bob@example.com' }).name).toBeUndefined();
    expect(
      nameAndAddress({ displayName: 'Bob@Example.com', email: 'bob@example.com' }).name,
    ).toBeUndefined();
  });
});

describe('nameMatch', () => {
  const jorg = { displayName: 'Jörg Müller', email: 'jm@example.com' };
  const tom = { displayName: 'Tom Baker', email: 'tom.baker@example.com' };

  it('reads a whole name or address as exact, accents and case aside', () => {
    expect(nameMatch('Jorg Muller', jorg)).toBe('exact');
    expect(nameMatch('JM@example.com', jorg)).toBe('exact');
  });

  it('reads whole words and initials as words, the start of a word as a prefix', () => {
    expect(nameMatch('Tom', tom)).toBe('words');
    expect(nameMatch('T Baker', tom)).toBe('words');
    expect(nameMatch('baker', tom)).toBe('words');
    expect(nameMatch('Ba', tom)).toBe('prefix');
    expect(nameMatch('To Ba', tom)).toBe('prefix');
    expect(nameMatch('Tim', tom)).toBeUndefined();
    expect(nameMatch('  ', tom)).toBeUndefined();
  });
});

describe('contactsNamed', () => {
  it('finds every contact a name could mean, best first, one row per address, none left out', () => {
    // Review: the typeahead's page of eight could hide a second exact "Tom".
    const toms = Array.from({ length: 8 }, (_, index) =>
      contact({
        displayName: `Tom ${String.fromCharCode(65 + index)}`,
        email: `t${String(index)}@example.com`,
      }),
    );
    const exact = contact({ displayName: 'Tom', email: 'tom@example.com' });
    const otherExact = contact({
      displayName: 'Tom',
      email: 'tom@other.example',
      isOtherContact: true,
    });
    const tommy = contact({ displayName: 'Tommy Lee', email: 'tommy@example.com' });
    const named = contactsNamed('tom', [
      ...toms,
      tommy,
      otherExact,
      exact,
      contact({ email: 'x@example.com' }),
    ]);
    expect(named).toHaveLength(11);
    expect(emails(named.slice(0, 2))).toEqual(['tom@example.com', 'tom@other.example']);
    expect(named.at(-1)?.email).toBe('tommy@example.com');
  });

  it('puts the person met more often first among equal matches, never above a better match', () => {
    const met = new Map([metAt(4, 1000, 'tom.guest@example.com')]);
    const named = contactsNamed(
      'tom',
      [
        contact({ displayName: 'Tom Adams', email: 'tom.adams@example.com' }),
        contact({ displayName: 'Tom Guest', email: 'tom.guest@example.com', source: 'calendar' }),
        contact({ displayName: 'Tom', email: 'tom@example.com', isOtherContact: true }),
      ],
      met,
    );
    expect(emails(named)).toEqual([
      'tom@example.com',
      'tom.guest@example.com',
      'tom.adams@example.com',
    ]);
  });

  it('matches accents and initials the typeahead query does not', () => {
    const jorg = contact({ displayName: 'Jörg Müller', email: 'jm@example.com', source: 'device' });
    expect(emails(contactsNamed('Jorg Muller', [jorg]))).toEqual(['jm@example.com']);
    expect(rankContacts('Jorg Muller', [jorg], 10)).toEqual([]);
    const tom = contact({ displayName: 'Tom Baker', email: 'tb@example.com' });
    expect(emails(contactsNamed('T Baker', [tom]))).toEqual(['tb@example.com']);
  });
});
