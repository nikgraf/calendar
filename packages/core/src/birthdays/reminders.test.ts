import { describe, expect, it } from 'vite-plus/test';
import { BirthdayRecord, BirthdaySourceRef } from '../types.ts';
import { Schema } from 'effect';
import {
  addBirthdayReminder,
  BirthdayLeadDays,
  birthdayLeadOf,
  birthdayLeadParts,
  birthdayRemindersSummary,
  canonicalBirthdayReminders,
  clampBirthdayLead,
  findBirthdayOverride,
  firstFreeBirthdayLead,
  isCustomBirthdayLead,
  leadDaysLabel,
  leadDaysShortLabel,
  MAX_BIRTHDAY_LEAD_DAYS,
  moveBirthdayReminder,
  newBirthdayReminderTime,
  nextFreeBirthdayLead,
  planBirthdayReminders,
  removeBirthdayReminder,
  setBirthdayReminderTime,
  withBirthdayOverride,
} from './reminders.ts';

const record = (overrides: Partial<BirthdayRecord> = {}): BirthdayRecord =>
  BirthdayRecord.make({
    day: 4,
    displayName: 'Alice',
    id: 'device:a',
    month: 3,
    sources: [BirthdaySourceRef.make({ id: 'device:a', source: 'device' })],
    year: 1994,
    ...overrides,
  });

const utc = (iso: string): number => Date.parse(iso);

const at = (leadDays: BirthdayLeadDays, time = '09:00') => ({ leadDays, time });

const keys = (plans: ReadonlyArray<{ readonly key: string }>) => plans.map((plan) => plan.key);

describe('planBirthdayReminders', () => {
  it("dates a person's own reminders from the later of the two settings, everyone else's from the general one", () => {
    const bob = record({ displayName: 'Bob', id: 'device:b' });
    const plan = (stamps: { overridesSince?: number; since?: number }) =>
      planBirthdayReminders(
        [record(), bob],
        { enabled: true, reminders: [at(0)] },
        { fromDate: '2026-02-20', horizonDays: 30, timeZone: 'UTC', ...stamps },
        [{ day: 4, displayName: 'Alice', month: 3, reminders: [at(1)] }],
      ).map((planned) => [planned.title, planned.since]);
    expect(plan({ overridesSince: 9, since: 5 })).toEqual([
      ['🎂 Alice', 9],
      ['🎂 Bob', 5],
    ]);
    expect(plan({ overridesSince: 5, since: 9 })).toEqual([
      ['🎂 Alice', 9],
      ['🎂 Bob', 9],
    ]);
    expect(plan({ overridesSince: 5 })).toEqual([
      ['🎂 Alice', 5],
      ['🎂 Bob', undefined],
    ]);
    expect(plan({ since: 5 })).toEqual([
      ['🎂 Alice', 5],
      ['🎂 Bob', 5],
    ]);
  });

  it('plans one notification per lead at the chosen time, sorted by delivery', () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(0), at(7)] },
      { fromDate: '2026-02-20', horizonDays: 30, timeZone: 'UTC' },
    );
    expect(plans.map((plan) => [plan.key, plan.fireAt, plan.body])).toEqual([
      [
        'birthday:device:a:2026-03-04:7',
        utc('2026-02-25T09:00:00Z'),
        'Birthday in a week — turns 32 (Wed, Mar 4)',
      ],
      ['birthday:device:a:2026-03-04:0', utc('2026-03-04T09:00:00Z'), 'Birthday today — turns 32'],
    ]);
    expect(plans[0]!.title).toBe('🎂 Alice');
  });

  it('is empty when disabled or without lead days, and drops fire dates before fromDate', () => {
    const disabled = { enabled: false, reminders: [at(0)] };
    expect(
      planBirthdayReminders([record()], disabled, {
        fromDate: '2026-03-01',
        horizonDays: 30,
        timeZone: 'UTC',
      }),
    ).toEqual([]);
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(0), at(7)] },
      { fromDate: '2026-03-01', horizonDays: 30, timeZone: 'UTC' },
    );
    expect(plans.map((plan) => plan.key)).toEqual(['birthday:device:a:2026-03-04:0']);
  });

  it('reaches into the next year for a lead that fires before the horizon ends', () => {
    const plans = planBirthdayReminders(
      [record({ day: 3, month: 1, year: undefined })],
      { enabled: true, reminders: [at(14, '08:30')] },
      { fromDate: '2026-12-20', horizonDays: 7, timeZone: 'Europe/Vienna' },
    );
    expect(plans.map((plan) => [plan.key, plan.fireAt])).toEqual([
      ['birthday:device:a:2027-01-03:14', utc('2026-12-20T07:30:00Z')],
    ]);
    expect(plans[0]!.body).toBe('Birthday in two weeks (Sun, Jan 3)');
  });

  it('handles Feb 29 in common years and a delivery time inside a DST gap', () => {
    const leap = planBirthdayReminders(
      [record({ day: 29, month: 2 })],
      { enabled: true, reminders: [at(0)] },
      { fromDate: '2027-02-01', horizonDays: 40, timeZone: 'UTC' },
    );
    expect(leap.map((plan) => plan.key)).toEqual(['birthday:device:a:2027-02-28:0']);
    // 02:30 does not exist on 2027-03-28 in Vienna; the clock skips forward.
    const gap = planBirthdayReminders(
      [record({ day: 28, month: 3 })],
      { enabled: true, reminders: [at(0, '02:30')] },
      { fromDate: '2027-03-20', horizonDays: 10, timeZone: 'Europe/Vienna' },
    );
    expect(gap[0]!.fireAt).toBe(utc('2027-03-28T01:30:00Z'));
  });

  it('falls back to 09:00 for a malformed time', () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(0, 'noon')] },
      { fromDate: '2026-03-01', horizonDays: 10, timeZone: 'UTC' },
    );
    expect(plans[0]!.fireAt).toBe(utc('2026-03-04T09:00:00Z'));
  });
});

describe('per-person overrides', () => {
  const on = { enabled: true, reminders: [at(0)] };
  const window = { fromDate: '2026-02-01', horizonDays: 60, timeZone: 'UTC' };
  const bob = record({ day: 10, displayName: 'Bob', id: 'device:b', month: 3 });

  it('replaces the general lead days for that person only, matched by name and date', () => {
    // A different id and different case/diacritics: still the same person.
    const overrides = [{ day: 4, displayName: 'ALICE', month: 3, reminders: [at(1), at(14)] }];
    expect(
      keys(
        planBirthdayReminders([record({ id: 'google:acc:people/c1' }), bob], on, window, overrides),
      ),
    ).toEqual([
      'birthday:google:acc:people/c1:2026-03-04:14',
      'birthday:google:acc:people/c1:2026-03-04:1',
      'birthday:device:b:2026-03-10:0',
    ]);
  });

  it('an empty list mutes the person; the general switch still gates everything', () => {
    const muted = [{ day: 4, displayName: 'Alice', month: 3, reminders: [] }];
    expect(keys(planBirthdayReminders([record(), bob], on, window, muted))).toEqual([
      'birthday:device:b:2026-03-10:0',
    ]);
    const extra = [{ day: 4, displayName: 'Alice', month: 3, reminders: [at(7)] }];
    expect(planBirthdayReminders([record()], { ...on, enabled: false }, window, extra)).toEqual([]);
  });

  it("reads far enough ahead for an override's longer lead", () => {
    // General [0] alone would stop at Jan 10; Alice's two weeks reach Jan 20.
    const plans = planBirthdayReminders(
      [record({ day: 20, month: 1 })],
      on,
      { fromDate: '2026-01-01', horizonDays: 9, timeZone: 'UTC' },
      [{ day: 20, displayName: 'Alice', month: 1, reminders: [at(14)] }],
    );
    expect(keys(plans)).toEqual(['birthday:device:a:2026-01-20:14']);
  });

  it('runs with no general lead days when an override has some', () => {
    expect(
      keys(
        planBirthdayReminders([record(), bob], { ...on, reminders: [] }, window, [
          { day: 10, displayName: 'Bob', month: 3, reminders: [at(0)] },
        ]),
      ),
    ).toEqual(['birthday:device:b:2026-03-10:0']);
  });

  it('withBirthdayOverride replaces, removes and keeps a canonical order', () => {
    const alice = { day: 4, displayName: 'Alice', month: 3 };
    let overrides = withBirthdayOverride([], bob, [at(7, '18:00'), at(0), at(7, '20:00')]);
    overrides = withBirthdayOverride(overrides, alice, [at(14)]);
    expect(overrides).toEqual([
      { day: 4, displayName: 'Alice', month: 3, reminders: [at(14)] },
      { day: 10, displayName: 'Bob', month: 3, reminders: [at(0), at(7, '20:00')] },
    ]);
    overrides = withBirthdayOverride(overrides, { ...alice, displayName: 'alice' }, []);
    expect(findBirthdayOverride(overrides, alice)?.reminders).toEqual([]);
    expect(overrides).toHaveLength(2);
    expect(withBirthdayOverride(overrides, alice, null)).toEqual([
      { day: 10, displayName: 'Bob', month: 3, reminders: [at(0), at(7, '20:00')] },
    ]);
  });

  it('a rename or another date is another person', () => {
    const overrides = [{ day: 4, displayName: 'Alice', month: 3, reminders: [at(14)] }];
    expect(findBirthdayOverride(overrides, { day: 4, displayName: 'Alice Smith', month: 3 })).toBe(
      undefined,
    );
    expect(findBirthdayOverride(overrides, { day: 5, displayName: 'Alice', month: 3 })).toBe(
      undefined,
    );
  });

  it('summarises a list the way Settings shows it', () => {
    expect(birthdayRemindersSummary([at(14, '18:30'), at(0)])).toBe(
      'On the day at 9:00 AM, 2 weeks before at 6:30 PM',
    );
    expect(birthdayRemindersSummary([at(1, 'noon')])).toBe('1 day before at 9:00 AM');
    expect(birthdayRemindersSummary([])).toBe('No reminder');
  });
});

describe('each reminder at its own time', () => {
  it('fires every lead at its own time of day', () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(3, '18:00'), at(0, '07:15')] },
      { fromDate: '2026-02-20', horizonDays: 30, timeZone: 'Europe/Vienna' },
    );
    expect(plans.map((plan) => [plan.key, plan.fireAt])).toEqual([
      ['birthday:device:a:2026-03-04:3', utc('2026-03-01T17:00:00Z')],
      ['birthday:device:a:2026-03-04:0', utc('2026-03-04T06:15:00Z')],
    ]);
  });

  it("gives a person's own reminders their own times", () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(0)] },
      { fromDate: '2026-02-20', horizonDays: 30, timeZone: 'UTC' },
      [{ day: 4, displayName: 'Alice', month: 3, reminders: [at(0, '20:00'), at(1, '08:00')] }],
    );
    expect(plans.map((plan) => [plan.key, plan.fireAt])).toEqual([
      ['birthday:device:a:2026-03-04:1', utc('2026-03-03T08:00:00Z')],
      ['birthday:device:a:2026-03-04:0', utc('2026-03-04T20:00:00Z')],
    ]);
  });

  it('plans one notification per lead even from a list that repeats one', () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(0, '08:00'), at(0, '10:00')] },
      { fromDate: '2026-03-01', horizonDays: 10, timeZone: 'UTC' },
    );
    expect(plans.map((plan) => plan.fireAt)).toEqual([utc('2026-03-04T10:00:00Z')]);
  });

  it('keeps one reminder per lead, soonest lead first, the last one given winning', () => {
    expect(canonicalBirthdayReminders([at(7, '18:00'), at(0), at(7, '20:00')])).toEqual([
      at(0),
      at(7, '20:00'),
    ]);
  });

  it('starts a new lead at the nearest reminder’s time, 09:00 for the first', () => {
    expect(newBirthdayReminderTime([], 3)).toBe('09:00');
    expect(newBirthdayReminderTime([at(0, '07:00'), at(14, '19:00')], 3)).toBe('07:00');
    expect(newBirthdayReminderTime([at(0, '07:00'), at(14, '19:00')], 7)).toBe('07:00');
    expect(newBirthdayReminderTime([at(1, '07:00'), at(14, '19:00')], 7)).toBe('07:00');
    expect(newBirthdayReminderTime([at(3, '07:00'), at(14, '19:00')], 7)).toBe('07:00');
    expect(newBirthdayReminderTime([at(0, '07:00'), at(7, '19:00')], 14)).toBe('19:00');
  });

  it('adds, moves and removes one reminder, keeping the list canonical', () => {
    const added = addBirthdayReminder([at(7, '18:00')], 1);
    expect(added).toEqual([at(1, '18:00'), at(7, '18:00')]);
    expect(addBirthdayReminder(added, 1)).toEqual(added);
    expect(setBirthdayReminderTime(added, 1, '06:45')).toEqual([at(1, '06:45'), at(7, '18:00')]);
    expect(removeBirthdayReminder(added, 7)).toEqual([at(1, '18:00')]);
  });
});

const accepts = (value: unknown) => Schema.decodeUnknownOption(BirthdayLeadDays)(value)._tag;

describe('custom leads', () => {
  it('accepts any whole number of days up to eight weeks, and nothing else', () => {
    expect([0, 4, 21, MAX_BIRTHDAY_LEAD_DAYS].map(accepts)).toEqual([
      'Some',
      'Some',
      'Some',
      'Some',
    ]);
    expect([-1, 2.5, MAX_BIRTHDAY_LEAD_DAYS + 1, '4'].map(accepts)).toEqual([
      'None',
      'None',
      'None',
      'None',
    ]);
  });

  it('names a lead in days, and in weeks when it is whole weeks', () => {
    expect([0, 1, 4, 7, 10, 21, 56].map(leadDaysLabel)).toEqual([
      'On the day',
      '1 day before',
      '4 days before',
      '1 week before',
      '10 days before',
      '3 weeks before',
      '8 weeks before',
    ]);
    expect([1, 4, 14].map(leadDaysShortLabel)).toEqual(['1 day', '4 days', '2 weeks']);
    expect(birthdayLeadParts(21)).toEqual({ count: 3, unit: 'weeks' });
    expect(birthdayLeadParts(0)).toEqual({ count: 0, unit: 'days' });
    expect([0, 3, 4, 21].map(isCustomBirthdayLead)).toEqual([false, false, true, true]);
  });

  it('plans a custom lead and says how far off the birthday is', () => {
    const plans = planBirthdayReminders(
      [record()],
      { enabled: true, reminders: [at(4, '18:00'), at(21)] },
      { fromDate: '2026-02-01', horizonDays: 40, timeZone: 'UTC' },
    );
    expect(plans.map((plan) => [plan.key, plan.fireAt, plan.body])).toEqual([
      [
        'birthday:device:a:2026-03-04:21',
        utc('2026-02-11T09:00:00Z'),
        'Birthday in 3 weeks — turns 32 (Wed, Mar 4)',
      ],
      [
        'birthday:device:a:2026-03-04:4',
        utc('2026-02-28T18:00:00Z'),
        'Birthday in 4 days — turns 32 (Wed, Mar 4)',
      ],
    ]);
  });

  it('holds a typed number to a whole lead within the cap', () => {
    expect([4.4, -3, 400, Number.NaN].map(clampBirthdayLead)).toEqual([
      4,
      0,
      MAX_BIRTHDAY_LEAD_DAYS,
      0,
    ]);
    expect(birthdayLeadOf(3, 'weeks')).toBe(21);
    expect(birthdayLeadOf(4, 'days')).toBe(4);
    expect(birthdayLeadOf(9, 'weeks')).toBe(MAX_BIRTHDAY_LEAD_DAYS);
  });

  it('steps to the next lead no reminder has, and stops at the ends', () => {
    const list = [at(0), at(4), at(5), at(MAX_BIRTHDAY_LEAD_DAYS)];
    expect(nextFreeBirthdayLead(list, 4, 1)).toBe(6);
    expect(nextFreeBirthdayLead(list, 6, -1)).toBe(3);
    expect(nextFreeBirthdayLead(list, 1, -1)).toBeUndefined();
    expect(nextFreeBirthdayLead(list, MAX_BIRTHDAY_LEAD_DAYS - 1, 1)).toBeUndefined();
  });

  it('starts a new reminder at the first named lead not taken, then the first free day', () => {
    expect(firstFreeBirthdayLead([])).toBe(0);
    expect(firstFreeBirthdayLead([at(0), at(1)])).toBe(3);
    expect(firstFreeBirthdayLead([at(0), at(1), at(3), at(7), at(14)])).toBe(2);
    const full = Array.from({ length: MAX_BIRTHDAY_LEAD_DAYS + 1 }, (_, lead) => at(lead));
    expect(firstFreeBirthdayLead(full)).toBeUndefined();
  });

  it('moves a reminder to another lead with its time, never onto a taken one', () => {
    const list = [at(0, '08:00'), at(7, '18:00')];
    expect(moveBirthdayReminder(list, 7, 4)).toEqual([at(0, '08:00'), at(4, '18:00')]);
    // Nothing to save: a taken lead, no such reminder, the lead it has.
    expect(moveBirthdayReminder(list, 7, 0)).toBeUndefined();
    expect(moveBirthdayReminder(list, 3, 4)).toBeUndefined();
    expect(moveBirthdayReminder(list, 7, 7)).toBeUndefined();
  });
});
