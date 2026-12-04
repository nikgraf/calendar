import { describe, expect, it } from 'vite-plus/test';
import { Attendee, Contact, EventRecord } from '../types.ts';
import { peopleMet, withPeopleMet } from './met.ts';

const event = (
  id: string,
  startUtc: number,
  attendees: ReadonlyArray<Partial<Attendee> & { readonly email: string }>,
  status: EventRecord['status'] = 'confirmed',
): EventRecord =>
  new EventRecord({
    accountId: 'acc',
    attendees: attendees.map((guest) => new Attendee({ responseStatus: 'accepted', ...guest })),
    calendarId: 'cal',
    endUtc: startUtc + 3_600_000,
    etag: null,
    id,
    isAllDay: false,
    startUtc,
    status,
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
  });

describe('peopleMet', () => {
  it('counts each event a person was on, with the latest start and name', () => {
    const met = peopleMet([
      event('a', 1000, [{ displayName: 'Anna', email: 'anna@example.com' }]),
      event('b', 3000, [{ displayName: 'Anna Lee', email: 'Anna@Example.com' }]),
      // An earlier event is counted, but its name does not replace a later one.
      event('c', 2000, [{ displayName: 'A. Lee', email: 'anna@example.com' }]),
      // Listed twice on one event: still one meeting.
      event('d', 500, [
        { email: 'bob@example.com' },
        { displayName: 'Bob', email: 'BOB@example.com' },
      ]),
    ]);
    expect(met.get('anna@example.com')).toEqual({
      displayName: 'Anna Lee',
      email: 'Anna@Example.com',
      last: 3000,
      meetings: 3,
    });
    expect(met.get('bob@example.com')).toMatchObject({ meetings: 1 });
  });

  it('keeps an earlier name when the latest event lists none', () => {
    const met = peopleMet([
      event('a', 1000, [{ displayName: ' Carol Diaz ', email: 'carol@example.com' }]),
      event('b', 2000, [{ displayName: ' ', email: 'carol@example.com' }]),
    ]);
    expect(met.get('carol@example.com')).toMatchObject({ displayName: 'Carol Diaz', last: 2000 });
  });

  it('leaves out the user, their other accounts, rooms and cancelled events', () => {
    const met = peopleMet(
      [
        event('a', 1000, [
          { email: 'me@example.com', isSelf: true },
          { email: 'Me@Work.example' },
          { email: 'room-1@resource.example', isResource: true },
          { email: 'dana@example.com' },
        ]),
        event('b', 2000, [{ email: 'erin@example.com' }], 'cancelled'),
      ],
      new Set(['me@work.example']),
    );
    expect([...met.keys()]).toEqual(['dana@example.com']);
  });
});

describe('withPeopleMet', () => {
  const met = peopleMet([
    event('a', 1000, [
      { displayName: 'Fran Guest', email: 'fran@example.com' },
      { displayName: 'Gil Named', email: 'gil@example.com' },
      { displayName: 'Hana Saved', email: 'Hana@Example.com' },
    ]),
  ]);

  it('adds the people met whom no address book holds, and names the unnamed', () => {
    const merged = withPeopleMet(
      [
        new Contact({
          email: 'gil@example.com',
          id: 'google:gil',
          isOtherContact: true,
          source: 'google',
        }),
        new Contact({
          displayName: 'Hana',
          email: 'hana@example.com',
          id: 'device:hana',
          source: 'device',
        }),
      ],
      met,
    );
    expect(merged).toEqual([
      // An unnamed contact takes the name the events give; a named one keeps its own.
      new Contact({
        displayName: 'Gil Named',
        email: 'gil@example.com',
        id: 'google:gil',
        isOtherContact: true,
        source: 'google',
      }),
      new Contact({
        displayName: 'Hana',
        email: 'hana@example.com',
        id: 'device:hana',
        source: 'device',
      }),
      new Contact({
        displayName: 'Fran Guest',
        email: 'fran@example.com',
        id: 'calendar:fran@example.com',
        source: 'calendar',
      }),
    ]);
  });
});
