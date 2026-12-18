import { Effect } from 'effect';
import { Contact, contactsNamed } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  applyGuestChange,
  guestLabel,
  guestsNamed,
  pickContact,
  resolveInvitees,
} from './draftInvitees.ts';

const contact = (displayName: string | undefined, email: string): Contact =>
  Contact.make({
    ...(displayName ? { displayName } : {}),
    email,
    id: `test:${email}`,
    source: 'google',
  });

const tomBaker = contact('Tom Baker', 'tom.baker@example.com');
const tomLee = contact('Tom Lee', 'tlee@example.com');
const jorg = contact('Jörg Müller', 'jm@example.com');

describe('pickContact', () => {
  it('takes the one contact by exactly that name, accents and case aside', () => {
    expect(pickContact('tom baker', [tomBaker, tomLee])).toBe(tomBaker);
    expect(pickContact('Jorg Muller', [jorg])).toBe(jorg);
  });

  it('takes the only contact whose words the name says whole', () => {
    expect(pickContact('Tom', [tomBaker])).toBe(tomBaker);
    expect(pickContact('T Baker', [tomBaker, tomLee])).toBe(tomBaker);
    // The address counts as a name when there is none.
    expect(pickContact('Lee', [contact(undefined, 'lee@example.com')])?.email).toBe(
      'lee@example.com',
    );
  });

  it('leaves it to the user when it could be several, or the name only begins one', () => {
    expect(pickContact('Tom', [tomBaker, tomLee])).toBeUndefined();
    // "Ann" begins Anna, but Ann may be someone else.
    expect(pickContact('Ann', [contact('Anna Lee', 'anna@example.com')])).toBeUndefined();
    // One person, two addresses: the user picks the address.
    const work = contact('Tom Baker', 'tom@work.example.com');
    expect(pickContact('Tom Baker', [tomBaker, work])).toBeUndefined();
  });
});

describe('resolveInvitees', () => {
  it('makes guests of addresses and names that mean one contact, and choices of the rest', async () => {
    const asked: Array<string> = [];
    const result = await Effect.runPromise(
      resolveInvitees(['Tom Baker', 'Anna', 'bo@example.com'], (name) =>
        Effect.sync(() => {
          asked.push(name);
          return name === 'Tom Baker' ? [tomBaker, tomLee] : [];
        }),
      ),
    );
    expect(result).toEqual({
      add: [
        { displayName: 'Tom Baker', email: 'tom.baker@example.com' },
        { email: 'bo@example.com' },
      ],
      choices: [{ contacts: [], name: 'Anna' }],
    });
    // An address is not looked up.
    expect(asked).toEqual(['Tom Baker', 'Anna']);
  });

  it('offers what the lookup found, at most five', async () => {
    const many = Array.from({ length: 7 }, (_, index) =>
      contact(`Tom ${String(index)}`, `tom${String(index)}@example.com`),
    );
    const result = await Effect.runPromise(resolveInvitees(['Tom'], () => Effect.succeed(many)));
    expect(result.choices[0]?.contacts).toEqual(many.slice(0, 5));
  });

  it('leaves the guests already on the list out of the choices', async () => {
    const many = Array.from({ length: 7 }, (_, index) =>
      contact(`Tom ${String(index)}`, `tom${String(index)}@example.com`),
    );
    const result = await Effect.runPromise(
      resolveInvitees(['Tom'], () => Effect.succeed(many), [
        { email: 'TOM0@example.com' },
        { email: 'tom1@example.com' },
      ]),
    );
    expect(result.choices[0]?.contacts).toEqual(many.slice(2, 7));
  });

  it('reads a failing lookup as finding no one', async () => {
    const result = await Effect.runPromise(resolveInvitees(['Tom'], () => Effect.fail('offline')));
    expect(result).toEqual({ add: [], choices: [{ contacts: [], name: 'Tom' }] });
  });
});

describe('guestsNamed and applyGuestChange', () => {
  const guests = [
    { displayName: 'Tom Baker', email: 'tom.baker@example.com' },
    { displayName: 'Tom Lee', email: 'tlee@example.com' },
    { email: 'anna@example.com' },
  ];

  it('finds the guests a name takes off, and none when it could be several', () => {
    expect(guestsNamed('Tom Baker', guests)).toEqual([guests[0]]);
    expect(guestsNamed('ANNA@example.com', guests)).toEqual([guests[2]]);
    expect(guestsNamed('Anna', guests)).toEqual([guests[2]]);
    expect(guestsNamed('Tom', guests)).toEqual([]);
  });

  it('takes guests off, adds new ones once, and settles choices said again', () => {
    const result = applyGuestChange(
      guests,
      [
        { contacts: [], name: 'Mia' },
        { contacts: [], name: 'Bo' },
      ],
      {
        add: [
          { email: 'TLEE@example.com' },
          { displayName: 'Jörg Müller', email: 'jm@example.com' },
        ],
        choices: [{ contacts: [tomBaker], name: 'mia' }],
        invited: ['TLEE@example.com', 'Jörg Müller', 'mia'],
        remove: ['Anna', 'Bo'],
      },
    );
    expect(result.removed).toEqual([guests[2]]);
    expect(result.added).toEqual([{ displayName: 'Jörg Müller', email: 'jm@example.com' }]);
    expect(result.attendees).toEqual([
      guests[0],
      guests[1],
      { displayName: 'Jörg Müller', email: 'jm@example.com' },
    ]);
    // Mia's old choice gives way to the new one; Bo's goes with the removal.
    expect(result.choices).toEqual([{ contacts: [tomBaker], name: 'mia' }]);
  });
});

describe('an open choice and the turns after it', () => {
  const annaLee = contact('Anna Lee', 'anna.lee@example.com');
  const annaBerger = contact('Anna Berger', 'anna.berger@example.com');
  const maxWork = contact('Max Huber', 'max.huber@example.com');
  const maxHome = contact('Max Huber', 'max@example.com');
  const book = [tomBaker, annaLee, annaBerger, maxWork, maxHome];

  /** A turn that invites these names, on the draft's guests and choices as they stand. */
  const invite = async (
    names: ReadonlyArray<string>,
    before: Pick<ReturnType<typeof applyGuestChange>, 'attendees' | 'choices'> = {
      attendees: [],
      choices: [],
    },
    people: ReadonlyArray<Contact> = book,
  ) => {
    const found = await Effect.runPromise(
      resolveInvitees(
        names,
        (name) => Effect.succeed(contactsNamed(name, people)),
        before.attendees,
      ),
    );
    return applyGuestChange(before.attendees, before.choices, {
      ...found,
      invited: names,
      remove: [],
    });
  };

  it('a first name two contacts share is a choice, and the full name closes it with that contact', async () => {
    const asked = await invite(['Anna']);
    expect(asked.attendees).toEqual([]);
    expect(asked.choices).toEqual([{ contacts: [annaBerger, annaLee], name: 'Anna' }]);
    const answered = await invite(['Anna Lee'], asked);
    expect(answered.attendees).toEqual([
      { displayName: 'Anna Lee', email: 'anna.lee@example.com' },
    ]);
    expect(answered.choices).toEqual([]);
  });

  it('a full name nobody has keeps the choice open, beside its own note', async () => {
    const asked = await invite(['Anna']);
    const unknown = await invite(['Anna Schmidt'], asked);
    expect(unknown.attendees).toEqual([]);
    expect(unknown.choices).toEqual([
      { contacts: [annaBerger, annaLee], name: 'Anna' },
      { contacts: [], name: 'Anna Schmidt' },
    ]);
  });

  it('a turn that invites other people leaves the choice open', async () => {
    const asked = await invite(['Anna']);
    const others = await invite(['Tom Baker', 'jo@example.com'], asked);
    expect(others.attendees.map((guest) => guest.email)).toEqual([
      'tom.baker@example.com',
      'jo@example.com',
    ]);
    expect(others.choices).toEqual(asked.choices);
  });

  it('an address the choice offered closes it: one person, two addresses', async () => {
    const asked = await invite(['Max Huber']);
    expect(asked.choices).toEqual([{ contacts: [maxWork, maxHome], name: 'Max Huber' }]);
    const answered = await invite(['max@example.com'], asked);
    expect(answered.attendees).toEqual([{ email: 'max@example.com' }]);
    expect(answered.choices).toEqual([]);
  });

  it('closes a choice the offer cut short, or one whose lookup found nobody', async () => {
    const annas = Array.from({ length: 7 }, (_, index) =>
      contact(`Anna ${String.fromCodePoint(65 + index)}`, `anna${String(index)}@example.com`),
    );
    const asked = await invite(['Anna'], undefined, annas);
    expect(asked.choices[0]?.contacts).toHaveLength(5);
    // The seventh Anna was not among the five offered.
    const answered = await invite(['Anna G'], asked, annas);
    expect(answered.attendees).toEqual([{ displayName: 'Anna G', email: 'anna6@example.com' }]);
    expect(answered.choices).toEqual([]);
    // The contacts were not there yet when "Sam" was said: the address answers it.
    const note = await invite(['Sam'], undefined, []);
    expect(note.choices).toEqual([{ contacts: [], name: 'Sam' }]);
    expect((await invite(['sam.jones@example.com'], note, [])).choices).toEqual([]);
  });

  it('closes a choice with a guest who is on the list already', async () => {
    // Anna Lee was typed into the form; "invite Anna" still asks, offering the other Anna.
    const guest = { displayName: 'Anna Lee', email: 'anna.lee@example.com' };
    const asked = await invite(['Anna'], { attendees: [guest], choices: [] });
    expect(asked.choices).toEqual([{ contacts: [annaBerger], name: 'Anna' }]);
    const answered = await invite(['Anna Lee'], asked);
    expect(answered.added).toEqual([]);
    expect(answered.attendees).toEqual([guest]);
    expect(answered.choices).toEqual([]);
  });

  it('keeps a choice whose name a new guest only begins with', async () => {
    // "Jo" may be someone else than john@…: the note stays until the user settles it.
    const note = await invite(['Jo'], undefined, []);
    const other = await invite(['john@example.com'], note, []);
    expect(other.choices).toEqual([{ contacts: [], name: 'Jo' }]);
  });

  it('keeps the choice a turn opens beside the guest the same turn names', async () => {
    // Two names said together are two people: the turn's own question stays.
    const both = await invite(['Anna', 'Anna Lee']);
    expect(both.attendees).toEqual([{ displayName: 'Anna Lee', email: 'anna.lee@example.com' }]);
    expect(both.choices.map((choice) => choice.name)).toEqual(['Anna']);
  });
});

describe('guestLabel', () => {
  it('names a guest by the contact’s name, else by the address', () => {
    expect(guestLabel({ displayName: 'Tom Baker', email: 'tom.baker@example.com' })).toBe(
      'Tom Baker',
    );
    expect(guestLabel({ email: ' bob@example.com ' })).toBe('bob@example.com');
    expect(guestLabel({ displayName: ' ', email: 'bob@example.com' })).toBe('bob@example.com');
  });
});
