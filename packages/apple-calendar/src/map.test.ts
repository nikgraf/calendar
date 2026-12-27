import {
  EventRecord,
  EventReminders,
  findFreeSlots,
  GeoLocation,
  ReminderOverride,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { draftToEventWrite, mapAppleCalendar, mapAppleEvent, toEventWrite } from './map.ts';
import type { AppleEventJson } from './protocol.ts';

const context = { deviceTimeZone: 'Europe/Vienna', now: 1000 };

const event = (overrides: Partial<AppleEventJson> = {}): AppleEventJson => ({
  calendarId: 'cal-home',
  endUtc: Date.UTC(2026, 6, 14, 10),
  hasRecurrence: false,
  id: 'ek-1',
  isAllDay: false,
  isDetached: false,
  startUtc: Date.UTC(2026, 6, 14, 9),
  status: 'confirmed',
  timeZone: 'America/New_York',
  title: 'Dentist',
  updatedAt: 500,
  ...overrides,
});

describe('mapAppleEvent', () => {
  it('maps a single event under the Apple Calendar account', () => {
    const record = mapAppleEvent(event(), context);
    expect(record).toBeInstanceOf(EventRecord);
    expect(record.accountId).toBe('apple-calendar');
    expect(record.id).toBe('ek-1');
    expect(record.recurringEventId).toBeUndefined();
    expect(record.startTimeZone).toBe('America/New_York');
    expect(record.etag).toBeNull();
    expect(record.syncStatus).toBe('synced');
  });

  it('reads a floating event in the device zone', () => {
    const { timeZone: _zone, ...floating } = event();
    expect(mapAppleEvent(floating, context).startTimeZone).toBe('Europe/Vienna');
  });

  it('names an occurrence by its series and its slot', () => {
    const slot = Date.UTC(2026, 6, 21, 9);
    const record = mapAppleEvent(
      event({ hasRecurrence: true, occurrenceStartUtc: slot, startUtc: slot + 3_600_000 }),
      context,
    );
    expect(record.id).toBe(`ek-1__${slot}`);
    expect(record.recurringEventId).toBe('ek-1');
    expect(record.originalStartUtc).toBe(slot);
  });

  it('keeps all-day days as dates with an exclusive end', () => {
    const record = mapAppleEvent(
      event({ endDate: '2026-07-16', isAllDay: true, startDate: '2026-07-14' }),
      context,
    );
    expect(record.startDate).toBe('2026-07-14');
    expect(record.endDate).toBe('2026-07-16');
    expect(record.startUtc).toBe(Date.UTC(2026, 6, 14));
    expect(record.endUtc).toBe(Date.UTC(2026, 6, 16));
    expect(record.startTimeZone).toBeUndefined();
  });

  it('shows a meeting URL as the join link and ignores other URLs', () => {
    expect(
      mapAppleEvent(event({ url: 'https://meet.google.com/abc-defg-hij' }), context).hangoutLink,
    ).toBe('https://meet.google.com/abc-defg-hij');
    expect(
      mapAppleEvent(event({ url: 'https://example.com/agenda' }), context).hangoutLink,
    ).toBeUndefined();
  });

  it('keeps coordinates only with location text', () => {
    const geo = { lat: 48.2, lng: 16.37, name: 'Stephansplatz' };
    expect(
      mapAppleEvent(event({ geo, location: 'Stephansplatz, Wien' }), context).geo?.source,
    ).toBe('Stephansplatz, Wien');
    expect(mapAppleEvent(event({ geo }), context).geo).toBeUndefined();
  });

  it('adds the organizer as self when EventKit says the user organizes', () => {
    const record = mapAppleEvent(
      event({
        attendees: [
          { email: 'ana@example.com', isOrganizer: false, isSelf: false, status: 'accepted' },
        ],
        organizerEmail: 'me@example.com',
        organizerIsSelf: true,
      }),
      context,
    );
    expect(record.attendees?.map((a) => [a.email, a.isOrganizer, a.isSelf])).toEqual([
      ['ana@example.com', undefined, undefined],
      ['me@example.com', true, true],
    ]);
    // Someone else's invitation: no self entry is invented.
    const invited = mapAppleEvent(
      event({ attendees: [], organizerEmail: 'boss@example.com' }),
      context,
    );
    expect(invited.attendees).toBeUndefined();
  });

  it('carries read-only attendees and a cancelled status', () => {
    const record = mapAppleEvent(
      event({
        attendees: [
          { email: 'ana@example.com', isOrganizer: true, isSelf: false, status: 'accepted' },
        ],
        status: 'cancelled',
      }),
      context,
    );
    expect(record.attendees?.[0]?.isOrganizer).toBe(true);
    expect(record.status).toBe('cancelled');
  });

  it('reads only “free” as not blocking time', () => {
    expect(mapAppleEvent(event({ availability: 'free' }), context).transparency).toBe(
      'transparent',
    );
    // Absent: a calendar that keeps no availability.
    for (const availability of ['busy', 'tentative', 'unavailable', undefined] as const) {
      const record = mapAppleEvent(
        event(availability === undefined ? {} : { availability }),
        context,
      );
      expect(record.transparency).toBeUndefined();
    }
  });

  it('leaves the time of an event marked free to find-a-time', () => {
    // The event is at 09:00 UTC, the first hour of the two looked at.
    for (const [availability, startTime] of [
      ['busy', '10:00'],
      ['free', '09:00'],
    ] as const) {
      const slots = findFreeSlots(
        [mapAppleEvent(event({ availability }), context)],
        {
          durationMinutes: 60,
          earliestTime: '09:00',
          latestTime: '11:00',
          windowEndDate: '2026-07-14',
          windowStartDate: '2026-07-14',
        },
        { nowUtc: Date.UTC(2026, 6, 13), timeZone: 'UTC' },
      );
      expect(slots.map((slot) => slot.startTime)).toEqual([startTime]);
    }
  });
});

describe('how an Apple calendar can be removed', () => {
  it.each([
    [{ isImmutable: false, type: 'calDAV' }, 'delete'],
    [{ isImmutable: false, type: 'subscription' }, 'unsubscribe'],
    [{ allowsModifications: false, isImmutable: false, type: 'subscription' }, 'unsubscribe'],
    // Shared with this person to look at.
    [{ allowsModifications: false, isImmutable: false, type: 'calDAV' }, undefined],
    [{ isImmutable: true, type: 'subscription' }, undefined],
    [{ isImmutable: true, type: 'exchange' }, undefined],
    // A bridge that does not say: not offered.
    [{ type: 'calDAV' }, undefined],
  ] as const)('%o', (calendar, expected) => {
    const mapped = mapAppleCalendar(
      {
        allowsModifications: true,
        id: 'cal',
        isDefault: false,
        sourceTitle: 'iCloud',
        sourceType: 'calDAV',
        title: 'Cal',
        ...calendar,
      },
      { deviceTimeZone: 'UTC' },
    );
    expect(mapped.removal).toBe(expected);
  });
});

describe('mapAppleCalendar', () => {
  it('maps writability, default and source', () => {
    const calendar = mapAppleCalendar(
      {
        allowsModifications: false,
        colorHex: '#FF2968',
        id: 'cal-holidays',
        isDefault: false,
        sourceTitle: 'Subscribed Calendars',
        sourceType: 'subscribed',
        title: 'Holidays',
        type: 'subscription',
      },
      { deviceTimeZone: 'Europe/Vienna' },
    );
    expect(calendar.accessRole).toBe('reader');
    expect(calendar.colorHex).toBe('#ff2968');
    expect(calendar.provider).toBe('apple');
    expect(calendar.sourceTitle).toBe('Subscribed Calendars');
    expect(calendar.isVisible).toBe(true);
  });
});

const popup = (minutes: number) => ReminderOverride.make({ method: 'popup', minutes });

describe('alarms', () => {
  it('reads relative alarms as explicit popup reminders, minutes-before positive', () => {
    expect(mapAppleEvent(event({ alarms: [-30, 0, -30, 15] }), context).reminders).toEqual(
      EventReminders.make({ overrides: [popup(0), popup(30)], useDefault: false }),
    );
    // No alarms is "none", never "calendar default": EventKit has no such thing.
    expect(mapAppleEvent(event(), context).reminders).toEqual(
      EventReminders.make({ overrides: [], useDefault: false }),
    );
  });

  it('writes popup reminders back as EventKit offsets', () => {
    const reminders = EventReminders.make({
      overrides: [popup(10), popup(1440)],
      useDefault: false,
    });
    expect(toEventWrite({ reminders })).toEqual({ alarms: [-10, -1440] });
    expect(toEventWrite({ title: 'T' })).toEqual({ title: 'T' });
    // An untitled EventKit event reads as the placeholder; writing it back
    // would name the event "(no title)" in Calendar.app.
    expect(toEventWrite({ location: 'Room 1', title: '(no title)' })).toEqual({
      location: 'Room 1',
    });
    const draft = draftToEventWrite(
      {
        accountId: 'apple-calendar',
        calendarId: 'cal-home',
        endUtc: 2,
        isAllDay: false,
        reminders,
        startUtc: 1,
        title: 'Standup',
      },
      'UTC',
    );
    expect(draft._tag === 'ok' && draft.write.alarms).toEqual([-10, -1440]);
  });
});

describe('writes', () => {
  it('turns emptied text into clears and passes coordinates', () => {
    expect(
      toEventWrite({
        description: '',
        geo: GeoLocation.make({ lat: 1, lng: 2, source: 'Here' }),
        location: 'Here',
        title: 'T',
      }),
    ).toEqual({ description: null, geo: { lat: 1, lng: 2 }, location: 'Here', title: 'T' });
    expect(toEventWrite({ geo: null, location: '' })).toEqual({ geo: null, location: null });
  });

  it('writes an availability only for a copy of an event marked free', () => {
    const draft = {
      accountId: 'apple-calendar',
      calendarId: 'cal-home',
      endUtc: 2,
      isAllDay: false,
      startUtc: 1,
      title: 'Focus',
    };
    const free = draftToEventWrite({ ...draft, transparency: 'transparent' }, 'UTC');
    expect(free._tag === 'ok' && free.write.availability).toBe('free');
    const plain = draftToEventWrite(draft, 'UTC');
    expect(plain._tag === 'ok' && 'availability' in plain.write).toBe(false);
  });

  it('converts a draft rule and refuses one EventKit cannot store', () => {
    const base = {
      accountId: 'apple-calendar',
      calendarId: 'cal-home',
      endUtc: 2,
      isAllDay: false,
      startTimeZone: 'Europe/Vienna',
      startUtc: 1,
      title: 'Standup',
    };
    const ok = draftToEventWrite({ ...base, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] }, 'UTC');
    expect(ok._tag).toBe('ok');
    if (ok._tag === 'ok') {
      expect(ok.write.recurrence).toEqual([
        { byDay: [{ weekday: 'MO' }], freq: 'weekly', interval: 1 },
      ]);
      expect(ok.write.timeZone).toBe('Europe/Vienna');
    }
    expect(
      draftToEventWrite({ ...base, recurrence: ['RRULE:FREQ=DAILY;BYHOUR=9,17'] }, 'UTC'),
    ).toEqual({ _tag: 'unsupported', parts: ['BYHOUR'] });
  });
});
