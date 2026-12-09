import { describe, expect, it } from 'vite-plus/test';
import { APPLE_CALENDAR_ACCOUNT_ID, Attendee, Contact, EventRecord } from '../types.ts';
import { peopleMet, withPeopleMet } from './met.ts';

/** The user owns the calendar `event` puts its events on. */
const USER = { addresses: new Set<string>(), calendars: new Set(['acc:cal']) };

const event = (
  id: string,
  startUtc: number,
  attendees: ReadonlyArray<Partial<Attendee> & { readonly email: string }>,
  status: EventRecord['status'] = 'confirmed',
  more: Partial<EventRecord> = {},
): EventRecord =>
  EventRecord.make({
    accountId: 'acc',
    attendees: attendees.map((guest) => Attendee.make({ responseStatus: 'accepted', ...guest })),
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
    ...more,
  });

describe('peopleMet', () => {
  it('counts each event a person was on, with the latest start and name', () => {
    const met = peopleMet(
      [
        event('a', 1000, [{ displayName: 'Anna', email: 'anna@example.com' }]),
        event('b', 3000, [{ displayName: 'Anna Lee', email: 'Anna@Example.com' }]),
        // An earlier event is counted, but its name does not replace a later one.
        event('c', 2000, [{ displayName: 'A. Lee', email: 'anna@example.com' }]),
        // Listed twice on one event: still one meeting.
        event('d', 500, [
          { email: 'bob@example.com' },
          { displayName: 'Bob', email: 'BOB@example.com' },
        ]),
      ],
      USER,
    );
    expect(met.get('anna@example.com')).toEqual({
      displayName: 'Anna Lee',
      email: 'Anna@Example.com',
      last: 3000,
      meetings: 3,
    });
    expect(met.get('bob@example.com')).toMatchObject({ meetings: 1 });
  });

  it('keeps an earlier name when the latest event lists none', () => {
    const met = peopleMet(
      [
        event('a', 1000, [{ displayName: ' Carol Diaz ', email: 'carol@example.com' }]),
        event('b', 2000, [{ displayName: ' ', email: 'carol@example.com' }]),
      ],
      USER,
    );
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
      { ...USER, addresses: new Set(['me@work.example']) },
    );
    expect([...met.keys()]).toEqual(['dana@example.com']);
  });

  it("counts only the user's events, never those of a calendar they only see", () => {
    const met = peopleMet(
      [
        // A coworker's calendar: on its copies Google marks the coworker as self.
        event(
          'a',
          1000,
          [{ email: 'carla@example.com', isSelf: true }, { email: 'jane@example.com' }],
          'confirmed',
          { calendarId: 'carla@example.com' },
        ),
        // An Apple event on a shared calendar that does not list the user.
        event('b', 2000, [{ email: 'kai@example.com' }], 'confirmed', {
          accountId: APPLE_CALENDAR_ACCOUNT_ID,
          calendarId: 'family',
        }),
        event('c', 3000, [{ email: 'me@example.com', isSelf: true }, { email: 'lou@example.com' }]),
      ],
      USER,
    );
    expect([...met.keys()]).toEqual(['lou@example.com']);
  });

  it('counts a meeting seen through two accounts once, and each occurrence', () => {
    const met = peopleMet(
      [
        event('m', 1000, [{ email: 'mo@example.com' }]),
        event('m', 1000, [{ email: 'mo@example.com' }], 'confirmed', { accountId: 'acc-2' }),
        event('m', 2000, [{ email: 'mo@example.com' }]),
      ],
      { ...USER, calendars: new Set(['acc:cal', 'acc-2:cal']) },
    );
    expect(met.get('mo@example.com')).toMatchObject({ meetings: 2 });
  });

  it('counts an occurrence once whether an account holds it as an exception or draws it', () => {
    const slot = { originalStartUtc: 1000, recurringEventId: 'series' };
    const met = peopleMet(
      [
        // Moved in one account's copy: Google keeps it as an exception of its own id.
        event('series_1000', 1500, [{ email: 'mo@example.com' }], 'confirmed', slot),
        event('series__1000', 1000, [{ email: 'mo@example.com' }], 'confirmed', {
          ...slot,
          accountId: 'acc-2',
        }),
      ],
      { ...USER, calendars: new Set(['acc:cal', 'acc-2:cal']) },
    );
    expect(met.get('mo@example.com')).toMatchObject({ meetings: 1 });
  });

  it('leaves out the address EventKit marks as the user, also where a Google event lists it', () => {
    const met = peopleMet(
      [
        event(
          'a',
          1000,
          [{ email: 'me@icloud.example', isSelf: true }, { email: 'ned@example.com' }],
          'confirmed',
          {
            accountId: APPLE_CALENDAR_ACCOUNT_ID,
          },
        ),
        event('b', 2000, [{ email: 'Me@iCloud.example' }, { email: 'ned@example.com' }]),
      ],
      USER,
    );
    expect([...met.keys()]).toEqual(['ned@example.com']);
  });

  it("counts a meeting's organizer the guests leave out, never a calendar's own address", () => {
    const apple = { accountId: APPLE_CALENDAR_ACCOUNT_ID };
    const met = peopleMet(
      [
        // EventKit usually leaves the organizer out of the guests.
        event('a', 1000, [{ email: 'me@example.com', isSelf: true }], 'confirmed', {
          ...apple,
          organizerEmail: 'olga@example.com',
        }),
        // So does a Google event created through the API (a booking tool's).
        event('e', 5000, [{ email: 'me@example.com', isSelf: true }], 'confirmed', {
          organizerEmail: 'sam@example.com',
        }),
        event('f', 6000, [{ email: 'tia@example.com' }], 'confirmed', {
          organizerEmail: 'Holidays@import.calendar.google.com',
        }),
        // Organized by the user: the bridge lists them as the organizer and self.
        event(
          'b',
          2000,
          [
            { email: 'me@icloud.example', isOrganizer: true, isSelf: true },
            { email: 'pia@example.com' },
          ],
          'confirmed',
          { ...apple, organizerEmail: 'me@icloud.example' },
        ),
        // No guests: not a meeting, whoever the organizer is.
        event('c', 3000, [], 'confirmed', { ...apple, organizerEmail: 'quinn@example.com' }),
        // A secondary calendar organizes as itself: its address is no person.
        event('d', 4000, [{ email: 'rosa@example.com' }], 'confirmed', {
          organizerEmail: 'team@group.calendar.google.com',
        }),
      ],
      USER,
    );
    expect([...met.keys()].toSorted()).toEqual([
      'olga@example.com',
      'pia@example.com',
      'rosa@example.com',
      'sam@example.com',
      'tia@example.com',
    ]);
  });
});

describe('withPeopleMet', () => {
  const met = peopleMet(
    [
      event('a', 1000, [
        { displayName: 'Fran Guest', email: 'fran@example.com' },
        { displayName: 'Gil Named', email: 'gil@example.com' },
        { displayName: 'Hana Saved', email: 'Hana@Example.com' },
      ]),
    ],
    USER,
  );

  it('adds the people met whom no address book holds, and names the unnamed', () => {
    const merged = withPeopleMet(
      [
        Contact.make({
          email: 'gil@example.com',
          id: 'google:gil',
          isOtherContact: true,
          source: 'google',
        }),
        Contact.make({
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
      Contact.make({
        displayName: 'Gil Named',
        email: 'gil@example.com',
        id: 'google:gil',
        isOtherContact: true,
        source: 'google',
      }),
      Contact.make({
        displayName: 'Hana',
        email: 'hana@example.com',
        id: 'device:hana',
        source: 'device',
      }),
      Contact.make({
        displayName: 'Fran Guest',
        email: 'fran@example.com',
        id: 'calendar:fran@example.com',
        source: 'calendar',
      }),
    ]);
  });

  it("never names an address another address book names: the user's own name stays", () => {
    const merged = withPeopleMet(
      [
        Contact.make({ email: 'gil@example.com', id: 'google:gil', source: 'google' }),
        Contact.make({
          displayName: 'Gilbert',
          email: 'Gil@example.com',
          id: 'device:gil',
          source: 'device',
        }),
      ],
      met,
    );
    expect(merged.map((contact) => contact.displayName)).toEqual([
      undefined,
      'Gilbert',
      'Fran Guest',
      'Hana Saved',
    ]);
  });
});
