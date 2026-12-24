import { describe, expect, it } from 'vite-plus/test';
import { Attendee, EventReminders, ReminderOverride } from '../types.ts';
import {
  isLossy,
  isServerMove,
  moveLoss,
  moveLossSummary,
  newEventLossSummary,
} from './moveLoss.ts';

const invited = {
  attendees: [
    Attendee.make({
      email: 'me@example.com',
      isOrganizer: true,
      isSelf: true,
      responseStatus: 'accepted',
    }),
    Attendee.make({ email: 'ana@example.com', responseStatus: 'accepted' }),
    Attendee.make({ email: 'ben@example.com', responseStatus: 'needsAction' }),
    Attendee.make({ email: 'room@example.com', isResource: true, responseStatus: 'accepted' }),
  ],
  hangoutLink: 'https://meet.google.com/abc-defg-hij',
  isAllDay: false,
  recurrence: ['RRULE:FREQ=WEEKLY', 'EXDATE:20260714T090000Z'],
};

const free = { transparency: 'transparent' } as const;

describe('moveLoss', () => {
  it('loses nothing inside one Google account (server move)', () => {
    const route = { sameAccount: true, source: 'google', target: 'google' } as const;
    expect(isServerMove(route)).toBe(true);
    expect(isLossy(moveLoss({ ...invited, ...free }, route, 3, true))).toBe(false);
  });

  it('loses nothing between two Apple calendars', () => {
    const route = { sameAccount: true, source: 'apple', target: 'apple' } as const;
    expect(isLossy(moveLoss({ ...invited, ...free }, route, 2, true))).toBe(false);
  });

  it('drops guests, link and modified occurrences across Google accounts', () => {
    const loss = moveLoss(
      invited,
      { sameAccount: false, source: 'google', target: 'google' },
      2,
      true,
    );
    expect(loss).toEqual({
      attendees: 2,
      emailReminders: 0,
      freeMark: false,
      meetingLink: true,
      modifiedOccurrences: 2,
      privateMark: false,
      unsupportedRuleParts: [],
    });
    expect(moveLossSummary(loss, false)).toBe(
      'Moving this event to another account drops 2 guests, the meeting link and 2 modified occurrences.',
    );
  });

  it('keeps the link but names unsupported rule parts on Google → Apple', () => {
    const loss = moveLoss(
      invited,
      { sameAccount: false, source: 'google', target: 'apple' },
      0,
      true,
    );
    expect(loss.meetingLink).toBe(false);
    expect(loss.unsupportedRuleParts).toEqual(['EXDATE']);
    expect(moveLossSummary(loss, false)).toContain(
      'repeat rules the target calendar cannot store (EXDATE)',
    );
  });

  it('counts email reminders only towards Apple and only when set on the event', () => {
    const reminders = EventReminders.make({
      overrides: [
        ReminderOverride.make({ method: 'email', minutes: 60 }),
        ReminderOverride.make({ method: 'popup', minutes: 10 }),
      ],
      useDefault: false,
    });
    const toApple = { sameAccount: false, source: 'google', target: 'apple' } as const;
    const loss = moveLoss({ isAllDay: false, reminders }, toApple, 0, true);
    expect(loss.emailReminders).toBe(1);
    expect(isLossy(loss)).toBe(true);
    expect(moveLossSummary(loss, false)).toBe(
      'Moving this event to another account drops 1 email reminder.',
    );
    expect(
      moveLoss(
        { isAllDay: false, reminders: EventReminders.make({ ...reminders, useDefault: true }) },
        toApple,
        0,
        true,
      ).emailReminders,
    ).toBe(0);
    expect(
      moveLoss(
        { isAllDay: false, reminders },
        { sameAccount: false, source: 'google', target: 'google' },
        0,
        true,
      ).emailReminders,
    ).toBe(0);
  });

  it('names the “Private” mark only toward Apple, whichever word Google has for it', () => {
    const toApple = { sameAccount: false, source: 'google', target: 'apple' } as const;
    const toGoogle = { sameAccount: false, source: 'google', target: 'google' } as const;
    for (const visibility of ['private', 'confidential'] as const) {
      const loss = moveLoss({ isAllDay: false, visibility }, toApple, 0, true);
      expect(isLossy(loss)).toBe(true);
      expect(moveLossSummary(loss, false)).toBe(
        'Moving this event to another account drops the “Private” mark.',
      );
      expect(isLossy(moveLoss({ isAllDay: false, visibility }, toGoogle, 0, true))).toBe(false);
    }
    const both = moveLoss({ isAllDay: false, ...free, visibility: 'private' }, toApple, 0, false);
    expect(moveLossSummary(both, false)).toBe(
      'Moving this event to another account drops the “Free” mark and the “Private” mark.',
    );
    // Everyone an Apple calendar is shared with reads its events in full.
    for (const visibility of ['default', 'public', undefined] as const) {
      expect(isLossy(moveLoss({ isAllDay: false, visibility }, toApple, 0, true))).toBe(false);
    }
  });

  it('is empty for a plain event moving Apple → Google', () => {
    const loss = moveLoss(
      { isAllDay: false },
      { sameAccount: false, source: 'apple', target: 'google' },
      0,
      true,
    );
    expect(isLossy(loss)).toBe(false);
    expect(moveLossSummary(loss, false)).toBeNull();
  });

  it('names the “Free” mark only where the target calendar cannot keep it', () => {
    const marked = { isAllDay: false, ...free };
    const toApple = { sameAccount: false, source: 'google', target: 'apple' } as const;
    const withinApple = { sameAccount: true, source: 'apple', target: 'apple' } as const;
    for (const [route, where] of [
      [toApple, 'another account'],
      [withinApple, 'that calendar'],
    ] as const) {
      const loss = moveLoss(marked, route, 0, false);
      expect(isLossy(loss)).toBe(true);
      expect(moveLossSummary(loss, route.sameAccount)).toBe(
        `Moving this event to ${where} drops the “Free” mark.`,
      );
      expect(isLossy(moveLoss(marked, route, 0, true))).toBe(false);
      expect(isLossy(moveLoss({ isAllDay: false }, route, 0, false))).toBe(false);
    }
  });
});

describe('newEventLossSummary', () => {
  it('names the mark a copy came with where the new event goes to an Apple calendar', () => {
    for (const visibility of ['private', 'confidential'] as const) {
      expect(newEventLossSummary({ visibility }, 'apple')).toBe(
        'Saving this event in an Apple calendar drops the “Private” mark it was copied with.',
      );
      expect(newEventLossSummary({ visibility }, 'google')).toBeNull();
    }
    expect(newEventLossSummary({}, 'apple')).toBeNull();
  });
});
