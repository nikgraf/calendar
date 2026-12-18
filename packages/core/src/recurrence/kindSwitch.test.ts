import { describe, expect, it } from 'vite-plus/test';
import { kindSwitchedRecurrence, kindSwitchedSeries, switchesKindAsWhole } from './kindSwitch.ts';

describe('kindSwitchedRecurrence', () => {
  it('ends a timed series turned all-day on the last day it occurred', () => {
    // 10:00 in Vienna is 09:00Z; the bound is that day's 23:59:59Z.
    expect(
      kindSwitchedRecurrence(['RRULE:FREQ=WEEKLY;UNTIL=20270201T235959Z;BYDAY=MO'], {
        startTime: '10:00',
        timeZone: 'Europe/Vienna',
        toAllDay: true,
      }),
    ).toEqual(['RRULE:FREQ=WEEKLY;UNTIL=20270201;BYDAY=MO']);
  });

  it('reads a bound east of UTC on the day the series still occurred', () => {
    // The bound is Feb 2, 08:59:59 in Tokyo: Feb 2's 09:30 occurrence is past it.
    expect(
      kindSwitchedRecurrence(['RRULE:FREQ=DAILY;UNTIL=20270201T235959Z'], {
        startTime: '09:30',
        timeZone: 'Asia/Tokyo',
        toAllDay: true,
      }),
    ).toEqual(['RRULE:FREQ=DAILY;UNTIL=20270201']);
  });

  it('reads a bound by the start’s seconds too', () => {
    // Review (Codex): a split leaves the bound a second before the cut
    // slot, 09:00:29 for a 09:00:30 series; read at 09:00 it took Jan 4 in.
    expect(
      kindSwitchedRecurrence(['RRULE:FREQ=DAILY;UNTIL=20270104T090029Z'], {
        startTime: '09:00:30',
        timeZone: 'UTC',
        toAllDay: true,
      }),
    ).toEqual(['RRULE:FREQ=DAILY;UNTIL=20270103']);
  });

  it('ends an all-day series turned timed at the last second of its last day in the zone', () => {
    // Feb 8, 23:59:59 in Los Angeles is Feb 9, 07:59:59Z: an evening occurrence still counts.
    expect(
      kindSwitchedRecurrence(['RRULE:FREQ=WEEKLY;UNTIL=20270208'], {
        startTime: '20:00',
        timeZone: 'America/Los_Angeles',
        toAllDay: false,
      }),
    ).toEqual(['RRULE:FREQ=WEEKLY;UNTIL=20270209T075959Z']);
  });

  it('keeps COUNT and open rules as they are', () => {
    const lines = ['RRULE:FREQ=WEEKLY;COUNT=6', 'RRULE:FREQ=MONTHLY;BYDAY=1MO'];
    expect(
      kindSwitchedRecurrence(lines, { startTime: '10:00', timeZone: 'UTC', toAllDay: true }),
    ).toEqual(lines);
    expect(
      kindSwitchedRecurrence(lines, { startTime: '10:00', timeZone: 'UTC', toAllDay: false }),
    ).toEqual(lines);
  });

  it('refuses a series with RDATE or EXDATE lines', () => {
    expect(
      kindSwitchedRecurrence(['RRULE:FREQ=WEEKLY', 'EXDATE:20270111T100000Z'], {
        startTime: '10:00',
        timeZone: 'UTC',
        toAllDay: true,
      }),
    ).toBeUndefined();
  });
});

describe('kindSwitchedSeries', () => {
  // Monday 2027-01-04, 10:00 in Vienna (09:00Z).
  const timed = {
    endUtc: Date.parse('2027-01-04T10:00:00Z'),
    isAllDay: false,
    recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270201T235959Z'],
    startTimeZone: 'Europe/Vienna',
    startUtc: Date.parse('2027-01-04T09:00:00Z'),
  };
  const allDay = {
    endDate: '2027-01-05',
    endUtc: Date.parse('2027-01-05T00:00:00Z'),
    isAllDay: true,
    recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270201'],
    startDate: '2027-01-04',
    startUtc: Date.parse('2027-01-04T00:00:00Z'),
  };

  it('turns a timed series all-day on the days it fell on in its zone', () => {
    expect(kindSwitchedSeries(timed, { endDate: '2027-01-12', startDate: '2027-01-11' })).toEqual({
      endDate: '2027-01-05',
      endUtc: Date.parse('2027-01-05T00:00:00Z'),
      isAllDay: true,
      recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270201'],
      startDate: '2027-01-04',
      startTimeZone: undefined,
      startUtc: Date.parse('2027-01-04T00:00:00Z'),
    });
  });

  it('keeps a late-evening series on its own day, not the UTC one', () => {
    // 23:30 in Los Angeles on Jan 4 is Jan 5 in UTC.
    const late = {
      ...timed,
      endUtc: Date.parse('2027-01-05T08:30:00Z'),
      recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3'],
      startTimeZone: 'America/Los_Angeles',
      startUtc: Date.parse('2027-01-05T07:30:00Z'),
    };
    expect(kindSwitchedSeries(late, {})?.startDate).toBe('2027-01-04');
  });

  it('takes a multi-day span from the edit', () => {
    expect(
      kindSwitchedSeries(timed, { endDate: '2027-01-14', startDate: '2027-01-11' })?.endDate,
    ).toBe('2027-01-07');
  });

  it('turns an all-day series timed at the picked time in the picked zone', () => {
    // The edit picked 14:00–15:30 in Los Angeles on the second occurrence.
    expect(
      kindSwitchedSeries(allDay, {
        endUtc: Date.parse('2027-01-11T23:30:00Z'),
        startTimeZone: 'America/Los_Angeles',
        startUtc: Date.parse('2027-01-11T22:00:00Z'),
      }),
    ).toEqual({
      endDate: undefined,
      endUtc: Date.parse('2027-01-04T23:30:00Z'),
      isAllDay: false,
      recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270202T075959Z'],
      startDate: undefined,
      startTimeZone: 'America/Los_Angeles',
      startUtc: Date.parse('2027-01-04T22:00:00Z'),
    });
  });

  it('refuses a rule with dates of its own', () => {
    expect(
      kindSwitchedSeries(
        { ...timed, recurrence: ['RRULE:FREQ=WEEKLY', 'RDATE:20270106T090000Z'] },
        {},
      ),
    ).toBeUndefined();
  });
});

describe('switchesKindAsWhole', () => {
  it('takes rules by days', () => {
    expect(switchesKindAsWhole(['RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'])).toBe(true);
    expect(switchesKindAsWhole(['RRULE:FREQ=MONTHLY;BYDAY=2TU'])).toBe(true);
  });

  it('refuses listed dates, hours, and rules more often than daily', () => {
    // Review (Codex): carried onto an all-day series, BYHOUR drew one
    // day several times.
    for (const lines of [
      ['RRULE:FREQ=DAILY', 'EXDATE:20260704T090000Z'],
      ['RRULE:FREQ=DAILY', 'RDATE:20260704T090000Z'],
      ['RRULE:FREQ=DAILY;BYHOUR=10,14;COUNT=4'],
      ['RRULE:FREQ=WEEKLY;BYMINUTE=30'],
      ['RRULE:FREQ=HOURLY;INTERVAL=6'],
    ]) {
      expect(switchesKindAsWhole(lines)).toBe(false);
    }
  });
});
