import { EventRecord } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { drawsBeyond, drawsFrom } from './splitSeries.ts';

const at = (iso: string) => Date.parse(iso);

/** Daily at 10:00 UTC from July 2, an hour long unless `overrides` says. */
const series = (overrides: Partial<EventRecord> = {}): EventRecord =>
  EventRecord.make({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    endUtc: at('2026-07-02T11:00:00Z'),
    etag: null,
    id: 'evt-r',
    isAllDay: false,
    recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
    startTimeZone: 'UTC',
    startUtc: at('2026-07-02T10:00:00Z'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Daily',
    updatedAt: 0,
    ...overrides,
  });

describe('drawsFrom', () => {
  it('reads a COUNT rule up to its last occurrence', () => {
    expect(drawsFrom(series(), at('2026-07-06T10:00:00Z'))).toBe(true);
    expect(drawsFrom(series(), at('2026-07-06T10:00:01Z'))).toBe(false);
  });

  it('counts an occurrence with no duration at either end', () => {
    const instant = series({ endUtc: at('2026-07-02T10:00:00Z') });
    expect(drawsFrom(instant, at('2026-07-05T10:00:00Z'))).toBe(true);
    expect(drawsFrom(instant, at('2026-07-06T10:00:00Z'))).toBe(true);
    expect(drawsFrom(instant, at('2026-07-06T10:00:01Z'))).toBe(false);
  });

  it('ends a cut series just before the cut', () => {
    const cut = series({ recurrence: ['RRULE:FREQ=DAILY;UNTIL=20260703T095959Z'] });
    expect(drawsFrom(cut, at('2026-07-02T10:00:00Z'))).toBe(true);
    expect(drawsFrom(cut, at('2026-07-03T10:00:00Z'))).toBe(false);
  });

  it('reads an all-day UNTIL as its last day', () => {
    const allDay = series({
      endDate: '2026-07-03',
      endUtc: at('2026-07-03T00:00:00Z'),
      isAllDay: true,
      recurrence: ['RRULE:FREQ=DAILY;UNTIL=20260704'],
      startDate: '2026-07-02',
      startUtc: at('2026-07-02T00:00:00Z'),
    });
    expect(drawsFrom(allDay, at('2026-07-04T00:00:00Z'))).toBe(true);
    expect(drawsFrom(allDay, at('2026-07-05T00:00:00Z'))).toBe(false);
  });

  it('takes an endless rule to draw on', () => {
    expect(
      drawsFrom(series({ recurrence: ['RRULE:FREQ=WEEKLY'] }), at('2030-01-01T00:00:00Z')),
    ).toBe(true);
  });

  it('looks for an occurrence when the end of a long series cannot be told', () => {
    // Daily since 1990 with an RDATE: too long to enumerate for its end.
    const since1990 = (rule: string) =>
      series({
        endUtc: at('1990-01-01T11:00:00Z'),
        recurrence: [rule, 'RDATE:20200101T150000Z'],
        startUtc: at('1990-01-01T10:00:00Z'),
      });
    const from = at('2026-07-03T10:00:00Z');
    expect(drawsFrom(since1990('RRULE:FREQ=DAILY;UNTIL=20260703T095959Z'), from)).toBe(false);
    expect(drawsFrom(since1990('RRULE:FREQ=DAILY'), from)).toBe(true);
  });

  it('finds an hourly series one expansion of five years would overrun', () => {
    const from = at('2026-07-03T10:00:00Z');
    expect(drawsFrom(series({ recurrence: ['RRULE:FREQ=HOURLY'] }), from)).toBe(true);
    expect(
      drawsFrom(series({ recurrence: ['RRULE:FREQ=HOURLY;UNTIL=20260703T095959Z'] }), from),
    ).toBe(false);
  });

  it('draws nothing for a deleted series or a single event', () => {
    const from = at('2026-07-03T10:00:00Z');
    expect(drawsFrom(series({ status: 'cancelled' }), from)).toBe(false);
    expect(drawsFrom(series({ recurrence: undefined }), from)).toBe(false);
  });
});

describe('drawsBeyond', () => {
  // The series was cut at July 5: July 5 and 6 went to the series split off.
  const from = at('2026-07-05T10:00:00Z');
  const cut = series({ recurrence: ['RRULE:FREQ=DAILY;UNTIL=20260705T095959Z'] });

  it('is drawsFrom without a change of its own, or one that draws nothing from there', () => {
    expect(drawsBeyond(series(), from, undefined)).toBe(true);
    expect(drawsBeyond(cut, from, undefined)).toBe(false);
    expect(drawsBeyond(series(), from, cut)).toBe(true);
    expect(drawsBeyond(cut, from, cut)).toBe(false);
  });

  it('takes the occurrences the change itself sent for the change landed', () => {
    const own = series({ recurrence: ['RRULE:FREQ=DAILY;COUNT=4'], syncStatus: 'pending' });
    expect(drawsFrom(own, from)).toBe(true);
    expect(drawsBeyond(series({ recurrence: ['RRULE:FREQ=DAILY;COUNT=4'] }), from, own)).toBe(
      false,
    );
    // As Google may write the same rule.
    expect(
      drawsBeyond(series({ recurrence: ['RRULE:FREQ=DAILY;UNTIL=20260705T100000Z'] }), from, own),
    ).toBe(false);
  });

  it('takes any other occurrences from there for the cut undone', () => {
    const own = series({ recurrence: ['RRULE:FREQ=DAILY;COUNT=4'] });
    // The series as it was: a day more than the change drew.
    expect(drawsBeyond(series(), from, own)).toBe(true);
    // And a day less than a change that drew further, and never landed.
    expect(drawsBeyond(series(), from, series({ recurrence: ['RRULE:FREQ=DAILY;COUNT=9'] }))).toBe(
      true,
    );
    expect(drawsBeyond(series({ recurrence: ['RRULE:FREQ=DAILY'] }), from, own)).toBe(true);
  });

  it('takes a series of another kind than the change for not the change', () => {
    // An all-day series cut at July 5, then switched to 20:00 in Los
    // Angeles: July 4's evening there is July 5, 03:00 UTC.
    const day = at('2026-07-05T00:00:00Z');
    const allDay = series({
      endDate: '2026-07-03',
      endUtc: at('2026-07-03T00:00:00Z'),
      isAllDay: true,
      recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
      startDate: '2026-07-02',
      startUtc: at('2026-07-02T00:00:00Z'),
    });
    const timed = series({
      endUtc: at('2026-07-03T04:00:00Z'),
      recurrence: ['RRULE:FREQ=DAILY;UNTIL=20260705T065959Z'],
      startTimeZone: 'America/Los_Angeles',
      startUtc: at('2026-07-03T03:00:00Z'),
    });
    expect(drawsFrom(timed, day)).toBe(true);
    expect(drawsBeyond(timed, day, timed)).toBe(false);
    expect(drawsBeyond(allDay, day, timed)).toBe(true);
  });

  it('draws nothing where the series is gone or has no rule', () => {
    const own = series({ recurrence: ['RRULE:FREQ=DAILY;COUNT=4'] });
    expect(drawsBeyond(series({ status: 'cancelled' }), from, own)).toBe(false);
    expect(drawsBeyond(series({ recurrence: undefined }), from, own)).toBe(false);
  });

  it('finds no difference between two endless rules', () => {
    const hourly = series({ recurrence: ['RRULE:FREQ=HOURLY'] });
    expect(drawsBeyond(hourly, from, hourly)).toBe(false);
    expect(drawsBeyond(series({ recurrence: ['RRULE:FREQ=DAILY'] }), from, hourly)).toBe(true);
  });
});
