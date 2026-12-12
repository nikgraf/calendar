import {
  appleDetachedId,
  makeFakeAppleCalendarClient,
  unavailableAppleCalendarClient,
} from '@calendar/apple-calendar';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { calendarOpenArgs, occurrenceId } from './calendarLink.ts';

const link = (id: string) => [`ical://ekevent/${id}?method=show&options=more`];
const bare = ['-b', 'com.apple.iCal'];

describe('calendarOpenArgs', () => {
  it('opens the event for every identifier shape EventKit gives', () => {
    // A local event (the probed shape).
    const local = '6C01F667-CD8B-45B5-82F0-A21CB9C429A4:7851B982-D332-47FE-B54F-50A0C7779C97';
    expect(calendarOpenArgs(local)).toEqual(link(local));
    // An invitation's own UID, from Google or a booking service.
    const google = 'E1A2:7k3abc9xyz_20261211T100000Z@google.com';
    expect(calendarOpenArgs(google)).toEqual(link(google));
    // An occurrence changed on its own.
    expect(calendarOpenArgs(`${local}/RID=819547200`)).toEqual(link(`${local}/RID=819547200`));
    // A long Exchange id.
    const exchange = `B2C4:${'040000008200E00074C5B7101A82E008'.repeat(6)}`;
    expect(calendarOpenArgs(exchange)).toEqual(link(exchange));
  });

  it('opens Calendar alone for anything that would change the URL, or no identifier', () => {
    for (const id of ['a?b', 'a#b', 'a%20b', 'a b', '', 'x'.repeat(513), 'a\nb']) {
      expect(calendarOpenArgs(id)).toEqual(bare);
    }
    expect(calendarOpenArgs(undefined)).toEqual(bare);
    expect(calendarOpenArgs(42)).toEqual(bare);
  });
});

describe('occurrenceId', () => {
  const HOUR = 3_600_000;
  const first = Date.UTC(2026, 6, 6, 9);
  const slot = first + 7 * 24 * HOUR;
  const weekly = () =>
    makeFakeAppleCalendarClient({
      calendars: [
        {
          allowsModifications: true,
          id: 'cal-work',
          isDefault: true,
          sourceTitle: 'iCloud',
          sourceType: 'calDAV',
          title: 'Work',
          type: 'calDAV',
        },
      ],
      events: [
        {
          event: {
            calendarId: 'cal-work',
            endUtc: first + HOUR,
            hasRecurrence: true,
            id: 'ek-series',
            isAllDay: false,
            isDetached: false,
            occurrenceStartUtc: first,
            startUtc: first,
            status: 'confirmed',
            timeZone: 'UTC',
            title: 'Standup',
            updatedAt: 1,
          },
          recurrence: ['RRULE:FREQ=WEEKLY;COUNT=6'],
        },
      ],
    }).client;

  it("opens an occurrence moved on its own by its own identifier, not the series'", async () => {
    const client = weekly();
    // The organizer moved one occurrence: EventKit detaches it.
    await Effect.runPromise(
      client.update({
        changes: { endUtc: slot + 3 * HOUR, startUtc: slot + 2 * HOUR },
        ref: { id: 'ek-series', originalStartUtc: slot },
        span: 'thisEvent',
      }),
    );
    expect(await occurrenceId(client, 'ek-series', slot)).toBe(appleDetachedId('ek-series', slot));
    // One the rule draws, and a single event, keep the identifier given.
    expect(await occurrenceId(client, 'ek-series', first)).toBe('ek-series');
    expect(await occurrenceId(client, 'ek-single', undefined)).toBe('ek-single');
  });

  it('keeps the identifier given when the occurrence is gone or EventKit cannot be read', async () => {
    expect(await occurrenceId(weekly(), 'ek-series', slot + 1)).toBe('ek-series');
    expect(await occurrenceId(unavailableAppleCalendarClient('test'), 'ek-series', slot)).toBe(
      'ek-series',
    );
  });
});
