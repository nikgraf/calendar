import { EventRecord } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { rescheduledEventExclusion } from './findTimeModel.ts';

const event = (id: string, overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: 2000,
    etag: null,
    id,
    isAllDay: false,
    startUtc: 1000,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
    ...overrides,
  });

/** An occurrence as the window draws it: `<master>__<originalStart>`. */
const occurrence = (originalStartUtc: number, id = `series__${originalStartUtc}`) =>
  event(id, { originalStartUtc, recurringEventId: 'series', startUtc: originalStartUtc });

const MASTER = { recurrence: ['RRULE:FREQ=DAILY'], startUtc: 1000 };
const FIXED = { recurrence: ['RRULE:FREQ=WEEKLY', 'RDATE:20261013T090000Z'], startUtc: 1000 };
const PINNED = { recurrence: ['RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0'], startUtc: 1000 };

describe('rescheduledEventExclusion', () => {
  const first = occurrence(1000);
  const edited = occurrence(2000);
  const later = occurrence(3000);
  // Edited on their own under Google's id: a series edit keeps them where it still draws their slot.
  const earlierException = occurrence(500, 'series_x1');
  const laterException = occurrence(4000, 'series_x2');
  const other = event('plain', { startUtc: 2000 });
  const elsewhere = event('series__2000', {
    calendarId: 'other',
    originalStartUtc: 2000,
    recurringEventId: 'series',
  });
  const rows = [first, edited, later, earlierException, laterException, other, elsewhere];
  const freed = (exclude: (row: EventRecord) => boolean) =>
    rows.filter(exclude).map((row) => row.id);

  it('is nothing for a new event, and the row itself for a single event', () => {
    expect(rescheduledEventExclusion(undefined, 'instance')).toBeUndefined();
    expect(freed(rescheduledEventExclusion(other, 'series')!)).toEqual(['plain']);
  });

  it('frees only the edited row for one occurrence, by identity', () => {
    const exclude = rescheduledEventExclusion(edited, 'instance', MASTER)!;
    expect(freed(exclude)).toEqual(['series__2000']);
    // The same slot under Google's own instance id (a sync landed mid-edit).
    expect(exclude(occurrence(2000, 'series_20261013T090000Z'))).toBe(true);
  });

  it('frees every drawn occurrence for all events; stored exceptions stay busy', () => {
    expect(freed(rescheduledEventExclusion(edited, 'series', MASTER)!)).toEqual([
      'series__1000',
      'series__2000',
      'series__3000',
    ]);
    // Opened on an exception: the master shifts, and whether the exception goes is the new start's to say.
    expect(freed(rescheduledEventExclusion(laterException, 'series', MASTER)!)).toEqual([
      'series__1000',
      'series__2000',
      'series__3000',
    ]);
  });

  it('frees everything from the split for this and following, drawn or stored', () => {
    expect(freed(rescheduledEventExclusion(edited, 'following', MASTER)!)).toEqual([
      'series__2000',
      'series__3000',
      'series_x2',
    ]);
  });

  it('treats this and following from the first occurrence as all events', () => {
    expect(freed(rescheduledEventExclusion(first, 'following', MASTER)!)).toEqual([
      'series__1000',
      'series__2000',
      'series__3000',
    ]);
  });

  it('frees nothing of a series while its master is not here (an Apple series never is)', () => {
    expect(freed(rescheduledEventExclusion(edited, 'following')!)).toEqual([]);
    expect(freed(rescheduledEventExclusion(edited, 'series')!)).toEqual([]);
    // "This event" needs no master.
    expect(freed(rescheduledEventExclusion(edited, 'instance')!)).toEqual(['series__2000']);
  });

  it('frees nothing of a series with fixed dates, whichever edit', () => {
    // A drawn row does not say whether the rule or a fixed RDATE placed it,
    // and the fixed ones stay put through a shift and through a split.
    expect(freed(rescheduledEventExclusion(edited, 'series', FIXED)!)).toEqual([]);
    expect(freed(rescheduledEventExclusion(edited, 'following', FIXED)!)).toEqual([]);
    // A rule that pins the clock keeps its occurrences where they are too.
    expect(freed(rescheduledEventExclusion(edited, 'series', PINNED)!)).toEqual([]);
  });
});
