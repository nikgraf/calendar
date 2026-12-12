import { describe, expect, it } from 'vite-plus/test';
import {
  answersInApp,
  appleInvitations,
  awaitsReply,
  endsAt,
  invitationKey,
  invitationOrganizer,
  invitationOverlaps,
  invitationWhen,
  isOver,
  nextOccurrence,
  overlapLine,
  ownAttendee,
} from './invitations.ts';
import { APPLE_CALENDAR_ACCOUNT_ID, Attendee, EventRecord } from './types.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.parse('2026-12-11T09:00:00Z');
const ME = 'me@example.com';

const guest = (responseStatus: Attendee['responseStatus'], extra: Partial<Attendee> = {}) =>
  Attendee.make({ email: ME, isSelf: true, responseStatus, ...extra });
const anna = Attendee.make({
  displayName: 'Anna Lee',
  email: 'anna@example.com',
  isOrganizer: true,
  responseStatus: 'accepted',
});

const event = (id: string, startOffsetH: number, overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: now + (startOffsetH + 1) * HOUR,
    etag: null,
    id,
    isAllDay: false,
    startUtc: now + startOffsetH * HOUR,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
    ...overrides,
  });

const mine = { accountEmail: ME, primary: true };

describe('awaitsReply', () => {
  it('holds for a guest who has not answered, on the account’s primary calendar', () => {
    expect(awaitsReply(event('sync', 2, { attendees: [anna, guest('needsAction')] }), mine)).toBe(
      true,
    );
  });

  it('finds the user by address while no guest carries Google’s mark', () => {
    const invited = event('sync', 2, {
      attendees: [anna, Attendee.make({ email: 'Me@Example.com', responseStatus: 'needsAction' })],
    });
    expect(awaitsReply(invited, mine)).toBe(true);
    expect(awaitsReply(invited, { accountEmail: undefined, primary: true })).toBe(false);
    expect(ownAttendee(invited, ME)?.email).toBe('Me@Example.com');
    // An alias of the user's, marked by Google, is the user.
    const alias = event('alias', 2, {
      attendees: [
        anna,
        Attendee.make({
          email: 'me.alias@example.com',
          isSelf: true,
          responseStatus: 'needsAction',
        }),
      ],
    });
    expect(awaitsReply(alias, mine)).toBe(true);
  });

  it('never holds on another calendar: Google’s `self` there is that calendar’s owner', () => {
    const kim = Attendee.make({
      email: 'kim@example.com',
      isSelf: true,
      responseStatus: 'needsAction',
    });
    const kimsMeeting = event('kim-1on1', 2, {
      attendees: [anna, kim],
      calendarId: 'kim@example.com',
    });
    expect(awaitsReply(kimsMeeting, { accountEmail: ME, primary: false })).toBe(false);
    // Kim's copy of a meeting the user is invited to as well: the user's
    // entry there is not marked, Kim's is, so it is not the user's.
    const both = event('team', 2, {
      attendees: [anna, kim, Attendee.make({ email: ME, responseStatus: 'needsAction' })],
      calendarId: 'kim@example.com',
    });
    expect(ownAttendee(both, ME)?.email).toBe('kim@example.com');
    expect(awaitsReply(both, { accountEmail: ME, primary: false })).toBe(false);
  });

  it('is over once answered, and never for an organizer or a cancelled event', () => {
    for (const status of ['accepted', 'declined', 'tentative'] as const) {
      expect(awaitsReply(event('sync', 2, { attendees: [anna, guest(status)] }), mine)).toBe(false);
    }
    expect(
      awaitsReply(
        event('own', 2, { attendees: [guest('needsAction', { isOrganizer: true })] }),
        mine,
      ),
    ).toBe(false);
    expect(
      awaitsReply(
        event('own', 2, { attendees: [guest('needsAction')], organizerEmail: 'ME@example.com' }),
        mine,
      ),
    ).toBe(false);
    expect(
      awaitsReply(
        event('gone', 2, { attendees: [anna, guest('needsAction')], status: 'cancelled' }),
        mine,
      ),
    ).toBe(false);
    expect(awaitsReply(event('alone', 2), mine)).toBe(false);
  });
});

const trip = (startDate: string, endDate: string) =>
  event('trip', 0, {
    endDate,
    endUtc: Date.parse(`${endDate}T00:00:00Z`),
    isAllDay: true,
    startDate,
    startUtc: Date.parse(`${startDate}T00:00:00Z`),
  });

const apple = (id: string, startOffsetH: number, overrides: Partial<EventRecord> = {}) =>
  event(id, startOffsetH, {
    accountId: APPLE_CALENDAR_ACCOUNT_ID,
    attendees: [anna, guest('needsAction')],
    calendarId: 'icloud-work',
    ...overrides,
  });

describe('invitations on an Apple calendar', () => {
  const notPrimary = { accountEmail: undefined, primary: false };

  it('await a reply by EventKit’s mark alone, on any calendar, and are answered outside the app', () => {
    expect(awaitsReply(apple('meet', 2), notPrimary)).toBe(true);
    expect(answersInApp(apple('meet', 2))).toBe(false);
    expect(answersInApp(event('google', 2))).toBe(true);
    // No marked guest: nothing is the user's, whatever the addresses.
    expect(
      awaitsReply(
        apple('meet', 2, {
          attendees: [anna, Attendee.make({ email: ME, responseStatus: 'needsAction' })],
        }),
        { accountEmail: ME, primary: false },
      ),
    ).toBe(false);
    expect(
      awaitsReply(apple('meet', 2, { attendees: [anna, guest('accepted')] }), notPrimary),
    ).toBe(false);
  });

  it('list a series once, by its soonest occurrence not over, answered by the series', () => {
    const listed = appleInvitations(
      [
        apple('series__3', 50, { originalStartUtc: 3, recurringEventId: 'series' }),
        apple('series__1', -5, { originalStartUtc: 1, recurringEventId: 'series' }),
        apple('series__2', 26, { originalStartUtc: 2, recurringEventId: 'series' }),
        apple('single', 4),
        apple('answered', 3, { attendees: [anna, guest('declined')] }),
        event('google', 1, { attendees: [anna, guest('needsAction')] }),
      ],
      now,
      'UTC',
    );
    expect(listed.map((invitation) => [invitation.answerEventId, invitation.event.id])).toEqual([
      ['single', 'single'],
      ['series', 'series__2'],
    ]);
    expect(listed.map((invitation) => invitation.repeats)).toEqual([false, true]);
    expect(listed[0]?.organizer).toBe('Anna Lee');
  });
});

describe('isOver', () => {
  it('ends an all-day event at midnight after its last day on the given clock', () => {
    // Fri, Dec 11 all day; `now` is 09:00 UTC on it.
    const today = trip('2026-12-11', '2026-12-12');
    expect(isOver(today, now, 'America/Los_Angeles')).toBe(false);
    // 4 PM in Los Angeles is UTC midnight: still Dec 11 there.
    expect(isOver(today, Date.parse('2026-12-12T01:00:00Z'), 'America/Los_Angeles')).toBe(false);
    expect(isOver(today, Date.parse('2026-12-12T08:00:00Z'), 'America/Los_Angeles')).toBe(true);
    // Tokyo is past midnight at 15:00 UTC.
    expect(isOver(today, Date.parse('2026-12-11T16:00:00Z'), 'Asia/Tokyo')).toBe(true);
    expect(endsAt(today, 'Europe/Vienna')).toBe(Date.parse('2026-12-11T23:00:00Z'));
  });

  it('ends a timed event at its end', () => {
    expect(isOver(event('sync', -2), now, 'UTC')).toBe(true);
    expect(isOver(event('sync', 2), now, 'UTC')).toBe(false);
  });
});

describe('nextOccurrence', () => {
  const weekly = event('series', -48, {
    attendees: [anna, guest('needsAction')],
    recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
    startTimeZone: 'UTC',
  });

  it('is the first occurrence that has not ended', () => {
    // Started two days ago at 07:00: today's is the third, still ahead.
    const next = nextOccurrence(weekly, [], now, 'UTC');
    expect(next?.startUtc).toBe(now - 48 * HOUR + 2 * DAY);
    expect(next?.recurringEventId).toBe('series');
  });

  it('takes a moved occurrence and skips a cancelled one', () => {
    const today = now - 48 * HOUR + 2 * DAY;
    const cancelled = event('series_today', 0, {
      originalStartUtc: today,
      recurringEventId: 'series',
      startUtc: today,
      status: 'cancelled',
    });
    expect(nextOccurrence(weekly, [cancelled], now, 'UTC')?.startUtc).toBe(today + DAY);
    const moved = event('series_today', 5, {
      originalStartUtc: today,
      recurringEventId: 'series',
    });
    expect(nextOccurrence(weekly, [moved], now, 'UTC')?.id).toBe('series_today');
  });

  it('is nothing once the series is over', () => {
    expect(nextOccurrence(weekly, [], now + 10 * DAY, 'UTC')).toBeUndefined();
  });
});

describe('invitationOverlaps', () => {
  const invitation = {
    answerEventId: 'sync',
    event: event('sync', 2, { attendees: [anna, guest('needsAction')] }),
  };

  it('names what takes the same time, soonest first', () => {
    const titles = invitationOverlaps(
      invitation,
      [
        event('Budget review', 2.5),
        event('Earlier', 1.5),
        event('After', 3),
        event('Before', 1),
        invitation.event,
      ],
      new Map([['acc', ME]]),
    );
    expect(titles).toEqual(['Earlier', 'Budget review']);
  });

  it('leaves out its own copies on other calendars and accounts', () => {
    const kimsCopy = event('sync', 2, { calendarId: 'kim@example.com' });
    const otherAccount = event('sync', 2, { accountId: 'acc-2' });
    expect(
      invitationOverlaps(
        invitation,
        [kimsCopy, otherAccount, event('Budget review', 2.5)],
        new Map(),
      ),
    ).toEqual(['Budget review']);
  });

  it('leaves out what blocks no time and the invitation’s own series', () => {
    const titles = invitationOverlaps(
      { answerEventId: 'series', event: event('series__1', 2, { recurringEventId: 'series' }) },
      [
        event('Free', 2, { transparency: 'transparent' }),
        event('Declined', 2, { attendees: [guest('declined')] }),
        event('Holiday', 2, { isAllDay: true }),
        event('series__2', 2, { recurringEventId: 'series' }),
      ],
      new Map([['acc', ME]]),
    );
    expect(titles).toEqual([]);
  });

  it('is nothing for an all-day invitation', () => {
    expect(
      invitationOverlaps(
        { answerEventId: 'trip', event: event('trip', 2, { isAllDay: true }) },
        [event('Busy', 2)],
        new Map(),
      ),
    ).toEqual([]);
  });
});

describe('the lines an invitation shows', () => {
  it('names the sender, the time and the first overlap', () => {
    expect(invitationOrganizer(event('sync', 2, { attendees: [anna] }))).toBe('Anna Lee');
    expect(invitationOrganizer(event('sync', 2, { organizerEmail: 'tom@example.com' }))).toBe(
      'tom@example.com',
    );
    expect(invitationWhen(event('sync', 5), 'Europe/Vienna')).toBe(
      'Fri, Dec 11 · 3:00 PM – 4:00 PM',
    );
    expect(invitationWhen(event('late', 14), 'Europe/Vienna')).toBe(
      'Sat, Dec 12 · 12:00 AM – 1:00 AM',
    );
    expect(invitationWhen(event('night', 12, { endUtc: now + 15 * HOUR }), 'Europe/Vienna')).toBe(
      'Fri, Dec 11 · 10:00 PM – Sat, Dec 12 1:00 AM',
    );
    expect(
      invitationWhen(event('trip', 0, { isAllDay: true, startDate: '2026-12-17' }), 'UTC'),
    ).toBe('Thu, Dec 17 · All day');
    expect(overlapLine([])).toBeUndefined();
    expect(overlapLine(['Budget review'])).toBe('Overlaps Budget review');
    expect(overlapLine(['Budget review', 'Lunch', 'Gym'])).toBe(
      'Overlaps Budget review and 2 more',
    );
    expect(invitationKey({ answerEventId: 'series', event: event('series__1', 2) })).toBe(
      'acc/cal/series',
    );
  });
});
