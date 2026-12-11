import { describe, expect, it } from 'vite-plus/test';
import {
  awaitsReply,
  invitationKey,
  invitationOrganizer,
  invitationOverlaps,
  invitationWhen,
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

describe('awaitsReply', () => {
  it('holds for a guest who has not answered', () => {
    expect(awaitsReply(event('sync', 2, { attendees: [anna, guest('needsAction')] }), ME)).toBe(
      true,
    );
  });

  it('finds the user by address when Google has not marked them yet', () => {
    const invited = event('sync', 2, {
      attendees: [anna, Attendee.make({ email: 'Me@Example.com', responseStatus: 'needsAction' })],
    });
    expect(awaitsReply(invited, ME)).toBe(true);
    expect(awaitsReply(invited, undefined)).toBe(false);
    expect(ownAttendee(invited, ME)?.email).toBe('Me@Example.com');
  });

  it('is over once answered, and never for an organizer, a cancelled or an Apple event', () => {
    for (const status of ['accepted', 'declined', 'tentative'] as const) {
      expect(awaitsReply(event('sync', 2, { attendees: [anna, guest(status)] }), ME)).toBe(false);
    }
    expect(
      awaitsReply(
        event('own', 2, { attendees: [guest('needsAction', { isOrganizer: true })] }),
        ME,
      ),
    ).toBe(false);
    expect(
      awaitsReply(
        event('own', 2, { attendees: [guest('needsAction')], organizerEmail: 'ME@example.com' }),
        ME,
      ),
    ).toBe(false);
    expect(
      awaitsReply(
        event('gone', 2, { attendees: [anna, guest('needsAction')], status: 'cancelled' }),
        ME,
      ),
    ).toBe(false);
    expect(
      awaitsReply(
        event('apple', 2, {
          accountId: APPLE_CALENDAR_ACCOUNT_ID,
          attendees: [anna, guest('needsAction')],
        }),
        ME,
      ),
    ).toBe(false);
    expect(awaitsReply(event('alone', 2), ME)).toBe(false);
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
    const next = nextOccurrence(weekly, [], now);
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
    expect(nextOccurrence(weekly, [cancelled], now)?.startUtc).toBe(today + DAY);
    const moved = event('series_today', 5, {
      originalStartUtc: today,
      recurringEventId: 'series',
    });
    expect(nextOccurrence(weekly, [moved], now)?.id).toBe('series_today');
  });

  it('is nothing once the series is over', () => {
    expect(nextOccurrence(weekly, [], now + 10 * DAY)).toBeUndefined();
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
