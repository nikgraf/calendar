import { describe, expect, it } from 'vite-plus/test';
import {
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
  EventReminders,
  ReminderOverride,
} from '../types.ts';
import {
  canonicalReminders,
  effectivePopupMinutes,
  planEventReminders,
  reminderLabel,
} from './eventReminders.ts';
import { parseNotificationTarget } from './planned.ts';

const utc = (iso: string): number => Date.parse(iso);

const popup = (minutes: number) => ReminderOverride.make({ method: 'popup', minutes });
const email = (minutes: number) => ReminderOverride.make({ method: 'email', minutes });

const calendar = (overrides: Partial<CalendarInfo> = {}): CalendarInfo =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#000000',
    defaultReminders: [popup(10), email(30)],
    id: 'cal',
    isPrimary: true,
    isVisible: true,
    provider: 'google',
    summary: 'Work',
    timeZone: 'Europe/Vienna',
    ...overrides,
  });

const event = (overrides: Partial<EventRecord> = {}): EventRecord =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: utc('2026-03-04T10:00:00Z'),
    etag: null,
    id: 'ev',
    isAllDay: false,
    startTimeZone: 'Europe/Vienna',
    startUtc: utc('2026-03-04T09:00:00Z'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Standup',
    updatedAt: 0,
    ...overrides,
  });

const window = {
  calendars: [calendar()],
  deviceTimeZone: 'UTC',
  from: utc('2026-03-01T00:00:00Z'),
  includeApple: false,
  until: utc('2026-03-08T00:00:00Z'),
};

describe('reminderLabel', () => {
  it('names timed offsets in the largest whole unit', () => {
    expect([0, 5, 60, 90, 1440, 10_080].map((m) => reminderLabel(m, false))).toEqual([
      'At time of event',
      '5 minutes before',
      '1 hour before',
      '90 minutes before',
      '1 day before',
      '1 week before',
    ]);
  });

  it('names all-day offsets from midnight, with the clock time of a partial day', () => {
    expect([0, 420, 900, 1440, 1860, 10_080].map((m) => reminderLabel(m, true))).toEqual([
      'At midnight',
      'The day before at 5:00 PM',
      'The day before at 9:00 AM',
      '1 day before',
      '2 days before at 5:00 PM',
      '7 days before',
    ]);
  });
});

describe('canonicalReminders', () => {
  it('drops invalid offsets, dedupes, sorts by method then offset and caps at five', () => {
    const result = canonicalReminders(
      EventReminders.make({
        overrides: [popup(30), popup(10.4), email(5), popup(10), popup(-1), popup(99_999)],
        useDefault: false,
      }),
    );
    expect(result.overrides.map((o) => [o.method, o.minutes])).toEqual([
      ['email', 5],
      ['popup', 10],
      ['popup', 30],
    ]);
    const many = canonicalReminders(
      EventReminders.make({ overrides: [1, 2, 3, 4, 5, 6].map(popup), useDefault: true }),
    );
    expect(many.overrides).toHaveLength(5);
    expect(many.useDefault).toBe(true);
  });
});

describe('effectivePopupMinutes', () => {
  it('resolves defaults, overrides and the not-yet-modelled case per provider', () => {
    const cal = calendar();
    expect(effectivePopupMinutes(event(), cal)).toEqual([10]);
    expect(
      effectivePopupMinutes(
        event({ reminders: EventReminders.make({ overrides: [popup(5)], useDefault: true }) }),
        cal,
      ),
    ).toEqual([10]);
    expect(
      effectivePopupMinutes(
        event({
          reminders: EventReminders.make({ overrides: [popup(30), email(5)], useDefault: false }),
        }),
        cal,
      ),
    ).toEqual([30]);
    expect(
      effectivePopupMinutes(
        event({ reminders: EventReminders.make({ overrides: [], useDefault: false }) }),
        cal,
      ),
    ).toEqual([]);
    expect(
      effectivePopupMinutes(event({ accountId: APPLE_CALENDAR_ACCOUNT_ID }), undefined),
    ).toEqual([]);
  });
});

describe('planEventReminders', () => {
  it('plans popup offsets before a timed start with the event as copy, sorted by delivery', () => {
    const plans = planEventReminders(
      [
        event({
          location: 'Room 4B',
          reminders: EventReminders.make({ overrides: [popup(30), popup(0)], useDefault: false }),
        }),
      ],
      window,
    );
    const start = utc('2026-03-04T09:00:00Z');
    expect(plans.map((plan) => [plan.key, plan.fireAt, plan.body, plan.expiresAt])).toEqual([
      [
        `event:acc/cal/ev:${String(start)}:30`,
        start - 30 * 60_000,
        'In 30 minutes · 9:00 AM · Room 4B',
        start + 5 * 60_000,
      ],
      [
        `event:acc/cal/ev:${String(start)}:0`,
        start,
        'Starting now · 9:00 AM · Room 4B',
        start + 5 * 60_000,
      ],
    ]);
    expect(plans[0]!.title).toBe('Standup');
    // A tap opens this occurrence.
    expect(plans[0]!.target).toEqual({
      accountId: 'acc',
      calendarId: 'cal',
      eventId: 'ev',
      kind: 'event',
      startUtc: start,
    });
  });

  it("an occurrence's target also names its series and original start", () => {
    const start = utc('2026-03-04T09:00:00Z');
    const [plan] = planEventReminders(
      [
        event({
          id: `ev__${String(start)}`,
          originalStartUtc: start,
          recurringEventId: 'ev',
          reminders: EventReminders.make({ overrides: [popup(10)], useDefault: false }),
        }),
      ],
      window,
    );
    expect(plan!.target).toEqual({
      accountId: 'acc',
      calendarId: 'cal',
      eventId: `ev__${String(start)}`,
      kind: 'event',
      originalStartUtc: start,
      recurringEventId: 'ev',
      startUtc: start,
    });
  });

  it('names the day when the delivery falls on an earlier one', () => {
    const plans = planEventReminders(
      [
        event({
          reminders: EventReminders.make({
            overrides: [popup(30), popup(1440), popup(2880)],
            useDefault: false,
          }),
          startUtc: utc('2026-03-04T00:15:00Z'),
        }),
      ],
      window,
    );
    // The device is in UTC: 00:15 there, and the 30-minute reminder goes
    // off the evening before.
    expect(plans.map((plan) => plan.body)).toEqual([
      'In 2 days · Wed, Mar 4 12:15 AM',
      'In 1 day · Tomorrow 12:15 AM',
      'In 30 minutes · Tomorrow 12:15 AM',
    ]);
  });

  it("tells the time on the reader's clock, not the organizer's", () => {
    const plans = planEventReminders(
      [
        event({
          reminders: EventReminders.make({ overrides: [popup(10)], useDefault: false }),
          // 15:00 in Berlin, made by a colleague in New York.
          startTimeZone: 'America/New_York',
          startUtc: utc('2026-03-04T14:00:00Z'),
        }),
      ],
      { ...window, deviceTimeZone: 'Europe/Berlin' },
    );
    expect(plans.map((plan) => plan.body)).toEqual(['In 10 minutes · 3:00 PM']);
  });

  it('adds the start on the grid when the primary zone reads another clock', () => {
    const timed = event({
      location: 'Room 4B',
      reminders: EventReminders.make({ overrides: [popup(10), popup(1440)], useDefault: false }),
      // 09:00 in New York, 15:00 in Vienna.
      startUtc: utc('2026-03-04T14:00:00Z'),
    });
    const plans = planEventReminders([timed], {
      ...window,
      deviceTimeZone: 'America/New_York',
      primaryTimeZone: 'Europe/Vienna',
    });
    expect(plans.map((plan) => plan.body)).toEqual([
      'In 1 day · Tomorrow 9:00 AM (3:00 PM Vienna) · Room 4B',
      'In 10 minutes · 9:00 AM (3:00 PM Vienna) · Room 4B',
    ]);
  });

  it("names the primary zone's weekday once its date differs", () => {
    const plans = planEventReminders(
      [
        event({
          reminders: EventReminders.make({ overrides: [popup(10)], useDefault: false }),
          // Wednesday 21:00 in New York is already Thursday 03:00 in Vienna.
          startUtc: utc('2026-03-05T02:00:00Z'),
        }),
      ],
      { ...window, deviceTimeZone: 'America/New_York', primaryTimeZone: 'Europe/Vienna' },
    );
    expect(plans.map((plan) => plan.body)).toEqual([
      'In 10 minutes · 9:00 PM (Thu 3:00 AM Vienna)',
    ]);
  });

  it('adds nothing when the primary reads the same clock, cannot be loaded, or the event is all day', () => {
    const timed = event({
      reminders: EventReminders.make({ overrides: [popup(10)], useDefault: false }),
    });
    const allDay = event({
      endDate: '2026-03-05',
      id: 'all-day',
      isAllDay: true,
      reminders: EventReminders.make({ overrides: [popup(0)], useDefault: false }),
      startDate: '2026-03-04',
      startTimeZone: 'UTC',
      startUtc: utc('2026-03-04T00:00:00Z'),
    });
    const bodies = (primaryTimeZone: string) =>
      planEventReminders([timed, allDay], {
        ...window,
        deviceTimeZone: 'Europe/Vienna',
        primaryTimeZone,
      }).map((plan) => plan.body);
    // Berlin keeps Vienna's offset: another name, the same clock.
    expect(bodies('Europe/Berlin')).toEqual(['All day today', 'In 10 minutes · 10:00 AM']);
    expect(bodies('Mars/Olympus_Mons')).toEqual(['All day today', 'In 10 minutes · 10:00 AM']);
    expect(bodies('Asia/Tokyo')).toEqual([
      'All day today',
      'In 10 minutes · 10:00 AM (6:00 PM Tokyo)',
    ]);
  });

  it('a zone or date this engine cannot read costs that event its reminder, not the pass', () => {
    const plans = planEventReminders(
      [
        event({
          endDate: '2026-03-05',
          id: 'unknown-zone',
          isAllDay: true,
          reminders: EventReminders.make({ overrides: [popup(0)], useDefault: false }),
          startDate: '2026-03-04',
          // Counted from the device's midnight instead.
          startTimeZone: 'Mars/Olympus_Mons',
          startUtc: utc('2026-03-04T00:00:00Z'),
        }),
        event({ id: 'unreadable', isAllDay: true, startDate: 'not a date' }),
        event({ id: 'fine' }),
      ],
      window,
    );
    expect(plans.map((plan) => [plan.key.split(':')[1]!.split('/')[2], plan.fireAt])).toEqual([
      ['unknown-zone', utc('2026-03-04T00:00:00Z')],
      ['fine', utc('2026-03-04T08:50:00Z')],
    ]);
  });

  it('uses the calendar defaults for an event that defers to them', () => {
    const plans = planEventReminders([event()], window);
    expect(plans.map((plan) => plan.fireAt)).toEqual([utc('2026-03-04T08:50:00Z')]);
  });

  it('counts all-day offsets from local midnight in the calendar zone', () => {
    const plans = planEventReminders(
      [
        event({
          endDate: '2026-03-05',
          isAllDay: true,
          reminders: EventReminders.make({ overrides: [popup(900), popup(0)], useDefault: false }),
          startDate: '2026-03-04',
          startTimeZone: undefined,
          startUtc: utc('2026-03-04T00:00:00Z'),
        }),
      ],
      window,
    );
    // Vienna is UTC+1 in March: midnight local = 23:00Z the day before.
    expect(plans.map((plan) => [plan.fireAt, plan.body])).toEqual([
      [utc('2026-03-03T08:00:00Z'), 'All day tomorrow'],
      [utc('2026-03-03T23:00:00Z'), 'All day today'],
    ]);
    expect(plans[1]!.expiresAt).toBe(utc('2026-03-04T11:00:00Z'));
  });

  it('a delivered reminder is dismissed once the event is over, never before its grace', () => {
    expect(planEventReminders([event()], window)[0]!.dismissAt).toBe(utc('2026-03-04T10:00:00Z'));
    // A two-minute event: "Starting now" keeps the five minutes a missed one would show.
    const short = planEventReminders(
      [
        event({
          endUtc: utc('2026-03-04T09:01:00Z'),
          reminders: EventReminders.make({ overrides: [popup(0)], useDefault: false }),
        }),
      ],
      window,
    );
    expect(short[0]!.dismissAt).toBe(short[0]!.expiresAt);
    expect(short[0]!.dismissAt).toBe(utc('2026-03-04T09:05:00Z'));

    const allDay = (endDate: string | undefined, deviceTimeZone = 'UTC') =>
      planEventReminders(
        [
          event({
            endDate,
            isAllDay: true,
            reminders: EventReminders.make({ overrides: [popup(0)], useDefault: false }),
            startDate: '2026-03-04',
            startTimeZone: undefined,
            startUtc: utc('2026-03-04T00:00:00Z'),
          }),
        ],
        { ...window, deviceTimeZone },
      )[0]!;
    // Midnight after the last day on the device's clock, though it fires at
    // the calendar's (Vienna) midnight: the grid draws the event by date.
    expect(allDay('2026-03-05').fireAt).toBe(utc('2026-03-03T23:00:00Z'));
    expect(allDay('2026-03-05').dismissAt).toBe(utc('2026-03-05T00:00:00Z'));
    expect(allDay('2026-03-07').dismissAt).toBe(utc('2026-03-07T00:00:00Z'));
    // A phone west of the calendar keeps it through its own March 4th.
    expect(allDay('2026-03-05', 'America/Los_Angeles').dismissAt).toBe(utc('2026-03-05T08:00:00Z'));
    // No end, or an end equal to the start: one day, not noon of it.
    expect(allDay(undefined).dismissAt).toBe(utc('2026-03-05T00:00:00Z'));
    expect(allDay('2026-03-04').dismissAt).toBe(utc('2026-03-05T00:00:00Z'));
  });

  it('skips cancelled and declined events and keeps delivery inside the window', () => {
    const declined = event({
      attendees: [
        Attendee.make({ email: 'me@example.com', isSelf: true, responseStatus: 'declined' }),
      ],
      id: 'declined',
    });
    const cancelled = event({ id: 'cancelled', status: 'cancelled' });
    const late = event({
      endUtc: utc('2026-03-09T10:00:00Z'),
      id: 'late',
      startUtc: utc('2026-03-09T09:00:00Z'),
    });
    const early = event({
      endUtc: utc('2026-03-01T10:00:00Z'),
      id: 'early',
      reminders: EventReminders.make({ overrides: [popup(1440)], useDefault: false }),
      startUtc: utc('2026-03-01T09:00:00Z'),
    });
    expect(planEventReminders([declined, cancelled, late, early], window)).toEqual([]);
  });

  it('includes Apple Calendar events only when asked, in the device zone', () => {
    const apple = event({
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      calendarId: 'ek',
      reminders: EventReminders.make({ overrides: [popup(15)], useDefault: false }),
    });
    expect(planEventReminders([apple], window)).toEqual([]);
    const plans = planEventReminders([apple], { ...window, includeApple: true });
    expect(plans.map((plan) => [plan.fireAt, plan.body])).toEqual([
      [utc('2026-03-04T08:45:00Z'), 'In 15 minutes · 9:00 AM'],
    ]);
  });
});

describe('parseNotificationTarget', () => {
  it('reads back a target and refuses anything else', () => {
    const target = {
      accountId: 'acc',
      calendarId: 'cal',
      eventId: 'ev',
      kind: 'event',
      startUtc: 1,
    } as const;
    expect(parseNotificationTarget(target)).toEqual(target);
    expect(parseNotificationTarget({ ...target, startUtc: '1' })).toBeUndefined();
    // A task target names the task by its stored identity, nothing of an event's.
    const task = {
      accountId: 'acc',
      dueDate: '2026-03-04',
      kind: 'task',
      listId: 'inbox',
      taskId: 't1',
    } as const;
    expect(parseNotificationTarget(task)).toEqual(task);
    expect(parseNotificationTarget({ ...target, kind: 'task' })).toBeUndefined();
    expect(parseNotificationTarget({ ...task, listId: undefined })).toBeUndefined();
    expect(parseNotificationTarget({ ...task, dueDate: undefined })).toBeUndefined();
    expect(parseNotificationTarget(null)).toBeUndefined();
    expect(parseNotificationTarget('event:acc/cal/ev')).toBeUndefined();
  });
});
