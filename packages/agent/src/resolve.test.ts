import { EventRecord } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { slotTimes } from './resolve.ts';

describe('slotTimes', () => {
  // A weekly all-day series from Monday, January 4 2027.
  const master = EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endDate: '2027-01-05',
    endUtc: Date.parse('2027-01-05T00:00:00Z'),
    etag: '"1"',
    id: 'weekly',
    isAllDay: true,
    recurrence: ['RRULE:FREQ=WEEKLY'],
    startDate: '2027-01-04',
    startUtc: Date.parse('2027-01-04T00:00:00Z'),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: 'Planning day',
    updatedAt: 1,
  });

  it('reads a Google all-day slot as its UTC date', () => {
    expect(slotTimes(master, Date.parse('2027-01-11T00:00:00Z'))).toMatchObject({
      endDate: '2027-01-12',
      startDate: '2027-01-11',
    });
  });

  it('reads an EventKit all-day slot, a device-local midnight, in the device’s zone', () => {
    // Review (Opus): Monday's slot in Vienna is Sunday 23:00 UTC, which
    // read as UTC put the occurrence on Sunday.
    expect(slotTimes(master, Date.parse('2027-01-10T23:00:00Z'), 'Europe/Vienna')).toMatchObject({
      endDate: '2027-01-12',
      startDate: '2027-01-11',
    });
  });
});
