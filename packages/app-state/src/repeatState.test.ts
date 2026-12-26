import { taskRecurrenceFromLines } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  parseRepeatNumber,
  recurrenceKey,
  recurrenceKeyOn,
  repeatChangedSince,
  repeatDisplaySpec,
  repeatEndError,
  repeatNumberError,
  repeatSpecFrom,
  ruleOnDay,
  seedRepeatFields,
  shownOrdinal,
  shownWeekdays,
  toggleWeekdayIn,
} from './repeatState.ts';

describe('parseRepeatNumber', () => {
  it('reads a small positive integer as is', () => {
    expect(parseRepeatNumber('3')).toBe(3);
    expect(parseRepeatNumber(' 12 ')).toBe(12);
  });

  it('never yields something a trapping native cast could choke on', () => {
    // 1e20 parses as 1 (parseInt stops at "e"); huge digits clamp.
    expect(parseRepeatNumber('1e20')).toBe(1);
    expect(parseRepeatNumber('99999999999999999999')).toBe(999);
    expect(parseRepeatNumber('Infinity')).toBe(1);
    expect(parseRepeatNumber('NaN')).toBe(1);
    expect(parseRepeatNumber('')).toBe(1);
    expect(parseRepeatNumber('0')).toBe(1);
    expect(parseRepeatNumber('-4')).toBe(1);
    expect(parseRepeatNumber('3.5')).toBe(3);
  });
});

describe('repeatEndError', () => {
  it('asks for the day a repeat ends on only while the repeat has one', () => {
    const emptied = { ...seedRepeatFields({ freq: 'weekly' }), ends: 'on' as const };
    expect(repeatEndError(emptied)).toBe('Choose the day the repeat ends.');
    expect(repeatEndError({ ...emptied, until: '2027-03-01' })).toBeUndefined();
    expect(repeatEndError({ ...emptied, ends: 'never' })).toBeUndefined();
    expect(repeatEndError({ ...emptied, repeat: 'none' })).toBeUndefined();
  });
});

describe('repeatNumberError', () => {
  it('accepts whole numbers 1…999', () => {
    expect(repeatNumberError('1', 'The repeat interval')).toBeUndefined();
    expect(repeatNumberError('999', 'The repeat interval')).toBeUndefined();
  });

  it('refuses what the form should not send', () => {
    for (const text of ['', '0', '1000', '3.5', '1e20', '-1', 'two']) {
      expect(repeatNumberError(text, 'The repeat interval')).toBe(
        'The repeat interval must be a whole number between 1 and 999.',
      );
    }
  });
});

// 2026-09-20 is the third Sunday of September.
const SUNDAY = '2026-09-20';
// 2026-09-08 is the second Tuesday of September.
const TUESDAY = '2026-09-08';

describe('seedRepeatFields', () => {
  it('starts an unseeded form off, following the anchor for weekdays and ordinal', () => {
    const fields = seedRepeatFields(undefined);
    expect(fields).toMatchObject({
      monthly: 'dayOfMonth',
      ordinalExplicit: false,
      repeat: 'none',
      weekdays: [],
      weekdaysExplicit: false,
    });
    expect(shownWeekdays(fields, SUNDAY)).toEqual(['SU']);
    expect(shownOrdinal(fields, SUNDAY)).toEqual({ ordinal: 3, weekday: 'SU' });
    expect(shownOrdinal(fields, TUESDAY)).toEqual({ ordinal: 2, weekday: 'TU' });
  });

  it('survives a date field mid-edit', () => {
    const fields = seedRepeatFields(undefined);
    expect(shownWeekdays(fields, '')).toEqual(['MO']);
    expect(shownOrdinal(fields, '2026-0')).toEqual({ ordinal: 1, weekday: 'MO' });
    expect(repeatSpecFrom({ ...fields, repeat: 'weekly' }, '')).toEqual({
      freq: 'weekly',
      interval: 1,
    });
  });

  it('reads a weekly rule with named weekdays as explicit, Monday first', () => {
    expect(
      seedRepeatFields({
        byDay: [{ weekday: 'SU' }, { weekday: 'SA' }],
        freq: 'weekly',
        interval: 1,
      }),
    ).toMatchObject({ repeat: 'weekly', weekdays: ['SA', 'SU'], weekdaysExplicit: true });
    const scalar = seedRepeatFields({ freq: 'weekly', interval: 2 });
    expect(scalar).toMatchObject({ interval: '2', weekdays: [], weekdaysExplicit: false });
    expect(shownWeekdays(scalar, TUESDAY)).toEqual(['TU']);
  });

  it('reads a monthly ordinal rule into weekday mode', () => {
    expect(
      seedRepeatFields({ byDay: [{ ordinal: -1, weekday: 'FR' }], freq: 'monthly', interval: 1 }),
    ).toMatchObject({
      monthly: 'weekday',
      ordinal: -1,
      ordinalExplicit: true,
      ordinalWeekday: 'FR',
    });
    expect(seedRepeatFields({ count: 6, freq: 'monthly', interval: 1 })).toMatchObject({
      count: '6',
      ends: 'after',
      monthly: 'dayOfMonth',
      ordinalExplicit: false,
    });
  });
});

describe('toggleWeekdayIn', () => {
  it('adds in Monday-first order and never removes the last day', () => {
    expect(toggleWeekdayIn(['SU'], 'MO')).toEqual(['MO', 'SU']);
    expect(toggleWeekdayIn(['MO', 'SU'], 'SU')).toEqual(['MO']);
    expect(toggleWeekdayIn(['MO'], 'MO')).toEqual(['MO']);
  });
});

describe('repeatSpecFrom', () => {
  it('is undefined while repeat is off', () => {
    expect(repeatSpecFrom(seedRepeatFields(undefined), SUNDAY)).toBeUndefined();
  });

  it('keeps an untouched weekly rule scalar, whatever date it moves to', () => {
    const fresh = { ...seedRepeatFields(undefined), repeat: 'weekly' as const };
    expect(repeatSpecFrom(fresh, SUNDAY)).toEqual({ freq: 'weekly', interval: 1 });
    expect(repeatSpecFrom(fresh, TUESDAY)).toEqual({ freq: 'weekly', interval: 1 });
  });

  it('sends a seeded explicit rule back with its weekdays', () => {
    const explicit = seedRepeatFields({ byDay: [{ weekday: 'SU' }], freq: 'weekly', interval: 1 });
    expect(repeatSpecFrom(explicit, SUNDAY)).toEqual({
      byDay: [{ weekday: 'SU' }],
      freq: 'weekly',
      interval: 1,
    });
  });

  it('names the weekdays once the user toggled one', () => {
    const fields = { ...seedRepeatFields(undefined), repeat: 'weekly' as const };
    const toggled = {
      ...fields,
      weekdays: toggleWeekdayIn(shownWeekdays(fields, SUNDAY), 'SA'),
      weekdaysExplicit: true,
    };
    expect(repeatSpecFrom(toggled, SUNDAY)).toEqual({
      byDay: [{ weekday: 'SA' }, { weekday: 'SU' }],
      freq: 'weekly',
      interval: 1,
    });
  });

  it('names the ordinal weekday only in monthly weekday mode, following the date until picked', () => {
    const base = { ...seedRepeatFields(undefined), repeat: 'monthly' as const };
    expect(repeatSpecFrom(base, TUESDAY)).toEqual({ freq: 'monthly', interval: 1 });
    const weekdayMode = { ...base, monthly: 'weekday' as const };
    expect(repeatSpecFrom(weekdayMode, TUESDAY)).toEqual({
      byDay: [{ ordinal: 2, weekday: 'TU' }],
      freq: 'monthly',
      interval: 1,
    });
    expect(repeatSpecFrom(weekdayMode, SUNDAY)?.byDay).toEqual([{ ordinal: 3, weekday: 'SU' }]);
    const picked = {
      ...weekdayMode,
      ordinal: -1 as const,
      ordinalExplicit: true,
      ordinalWeekday: 'FR' as const,
    };
    expect(repeatSpecFrom(picked, SUNDAY)?.byDay).toEqual([{ ordinal: -1, weekday: 'FR' }]);
  });

  it('carries the end condition, and the display spec always shows weekdays', () => {
    const fields = {
      ...seedRepeatFields(undefined),
      count: '5',
      ends: 'after' as const,
      repeat: 'weekly' as const,
    };
    expect(repeatSpecFrom(fields, SUNDAY)).toEqual({ count: 5, freq: 'weekly', interval: 1 });
    expect(repeatDisplaySpec(fields, SUNDAY)).toEqual({
      byDay: [{ weekday: 'SU' }],
      count: 5,
      freq: 'weekly',
      interval: 1,
    });
  });
});

describe('ruleOnDay', () => {
  // Friday, August 28 is the last one; Monday, August 24 the fourth.
  const days = { from: '2026-08-28', to: '2026-08-24' };

  it('moves a monthly weekday that was the form’s own day to the new one', () => {
    const rule = {
      byDay: [{ ordinal: -1, weekday: 'FR' as const }],
      count: 3,
      freq: 'monthly' as const,
    };
    expect(ruleOnDay(rule, days)).toEqual({
      byDay: [{ ordinal: 4, weekday: 'MO' }],
      count: 3,
      freq: 'monthly',
    });
  });

  it('leaves a weekday that was picked, and every other rule', () => {
    const picked = { byDay: [{ ordinal: 2, weekday: 'FR' as const }], freq: 'monthly' as const };
    const weekly = { byDay: [{ weekday: 'FR' as const }], freq: 'weekly' as const };
    const daily = { freq: 'daily' as const };
    for (const rule of [picked, weekly, daily]) {
      expect(ruleOnDay(rule, days)).toBe(rule);
    }
  });
});

describe('recurrenceKeyOn', () => {
  it('reads a weekly rule’s one weekday as none on that weekday, and keeps any other', () => {
    // 2026-08-31 is a Monday.
    const monday = '2026-08-31';
    const onMonday = { byDay: [{ weekday: 'MO' as const }], freq: 'weekly' as const };
    expect(recurrenceKeyOn(onMonday, monday)).toBe(recurrenceKeyOn({ freq: 'weekly' }, monday));
    expect(recurrenceKeyOn(onMonday, '2026-09-01')).not.toBe(
      recurrenceKeyOn({ freq: 'weekly' }, '2026-09-01'),
    );
    const twoDays = {
      byDay: [{ weekday: 'MO' as const }, { weekday: 'WE' as const }],
      freq: 'weekly' as const,
    };
    expect(recurrenceKeyOn(twoDays, monday)).toBe(recurrenceKey(twoDays));
    // A monthly rule's weekday is no day of its own date.
    const firstMonday = {
      byDay: [{ ordinal: 1, weekday: 'MO' as const }],
      freq: 'monthly' as const,
    };
    expect(recurrenceKeyOn(firstMonday, monday)).toBe(recurrenceKey(firstMonday));
    expect(recurrenceKeyOn(undefined, monday)).toBe('none');
  });
});

describe('recurrenceKey', () => {
  it('reads a rule by its values, whatever order or default its parts were written with', () => {
    expect(recurrenceKey({ freq: 'weekly' })).toBe(recurrenceKey({ freq: 'weekly', interval: 1 }));
    expect(recurrenceKey({ byDay: [{ weekday: 'WE' }, { weekday: 'MO' }], freq: 'weekly' })).toBe(
      recurrenceKey({ byDay: [{ weekday: 'MO' }, { weekday: 'WE' }], freq: 'weekly' }),
    );
    expect(recurrenceKey({ freq: 'weekly' })).not.toBe(recurrenceKey({ freq: 'daily' }));
    expect(recurrenceKey({ freq: 'weekly' })).not.toBe(
      recurrenceKey({ freq: 'weekly', interval: 2 }),
    );
    expect(recurrenceKey({ count: 5, freq: 'daily' })).not.toBe(recurrenceKey({ freq: 'daily' }));
  });

  it('reads no rule as none', () => {
    expect(recurrenceKey(undefined)).toBe('none');
    expect(recurrenceKey({})).toBe('none');
  });

  // Save tells an unchanged rule from a changed one by reading both through
  // the form's fields: a rule the form gave out and took back in must read
  // as the same rule, or an untouched series would be re-sent (and lose its
  // exceptions).
  it.each([
    { freq: 'daily' as const },
    { freq: 'weekly' as const, interval: 2 },
    { byDay: [{ weekday: 'MO' as const }, { weekday: 'TH' as const }], freq: 'weekly' as const },
    { byDay: [{ ordinal: 2, weekday: 'TU' as const }], freq: 'monthly' as const },
    { freq: 'monthly' as const },
    { count: 5, freq: 'weekly' as const },
    { freq: 'yearly' as const, untilDate: '2027-03-01' },
  ])('a rule keeps its key through the form and back: %o', (rule) => {
    const anchor = '2026-08-28';
    const once = repeatSpecFrom(seedRepeatFields(rule), anchor);
    const twice = repeatSpecFrom(seedRepeatFields(once), anchor);
    expect(recurrenceKey(once)).toBe(recurrenceKey(rule));
    expect(recurrenceKey(twice)).toBe(recurrenceKey(once));
  });

  it('a rule the form cannot hold in full still reads the same on both sides of it', () => {
    // Weekdays on a daily rule have no control: both the opened rule and the
    // one read back go through the fields, so they agree.
    const rule = { byDay: [{ weekday: 'MO' as const }], freq: 'daily' as const };
    const anchor = '2026-08-28';
    const once = repeatSpecFrom(seedRepeatFields(rule), anchor);
    expect(recurrenceKey(repeatSpecFrom(seedRepeatFields(once), anchor))).toBe(recurrenceKey(once));
  });
});

describe('repeatChangedSince', () => {
  const weekly = seedRepeatFields({ freq: 'weekly' });

  it('is false while the fields make the rule they were seeded with', () => {
    expect(repeatChangedSince(weekly, weekly, '2026-11-12')).toBe(false);
    // Changed and changed back is the same rule.
    expect(repeatChangedSince(weekly, { ...weekly, interval: '2' }, '2026-11-12')).toBe(true);
    expect(repeatChangedSince(weekly, { ...weekly, interval: '1' }, '2026-11-12')).toBe(false);
    // Another day, the same untouched rule.
    expect(repeatChangedSince(weekly, weekly, '2026-11-17')).toBe(false);
  });

  it('measures against the fields as seeded, not the lines read again at another hour', () => {
    // An end written as a UTC instant falls on another day once the start
    // moves past it: read again with the edited hour, the baseline itself
    // would change under a rule nobody touched (Codex on #308).
    const lines = ['RRULE:FREQ=DAILY;UNTIL=20261130T090000Z'];
    const read = (startTime: string) =>
      seedRepeatFields(
        taskRecurrenceFromLines(lines, { isAllDay: false, startTime, timeZone: 'UTC' }),
      );
    const seeded = read('09:00');
    expect(read('10:00').until).not.toBe(seeded.until);
    // The form's fields are still the seeded ones after the hour moved.
    expect(repeatChangedSince(seeded, seeded, '2026-11-12')).toBe(false);
    expect(repeatChangedSince(read('10:00'), seeded, '2026-11-12')).toBe(true);
  });
});
