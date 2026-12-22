import { readFileSync } from 'node:fs';
import { APPLE_WRITE_REACH_MS, makeFakeAppleCalendarClient } from '@calendar/apple-calendar';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { hasAppleChangedOccurrence } from './appleOccurrence.ts';

describe('APPLE_WRITE_REACH_MS', () => {
  // The fake looks for a slot as far as the bridge does, and the client
  // reads as far around a slot for an occurrence its identifier no longer
  // names: one number, the bridge's.
  it("is the window of the bridge's lookup by slot", () => {
    const swift = readFileSync(
      new URL('../../apple-calendar/swift/AppleCalendarBridge.swift', import.meta.url),
      'utf8',
    );
    const lookup = swift.slice(
      swift.indexOf('private func occurrence(id: String, originalStartUtc: Double?)'),
    );
    const days = /let window: TimeInterval = (\d+) \* 24 \* 60 \* 60\n/u.exec(lookup)?.[1];
    expect(days).toBeDefined();
    expect(Number(days) * 24 * 60 * 60 * 1000).toBe(APPLE_WRITE_REACH_MS);
  });
});

describe('hasAppleChangedOccurrence', () => {
  const HOUR = 3_600_000;
  const WEEK = 7 * 24 * HOUR;
  const now = Date.UTC(2026, 6, 6, 9);

  // EventKit reads four years at a time. With 208 weeks behind it, the first
  // four of this series end four days from now.
  it('sees a change past the end of the four years that hold today', async () => {
    const first = now - 208 * WEEK;
    const { client } = makeFakeAppleCalendarClient({
      calendars: [
        {
          allowsModifications: true,
          id: 'ek-home',
          isDefault: true,
          sourceTitle: 'iCloud',
          sourceType: 'calDAV',
          title: 'Home',
          type: 'calDAV',
        },
      ],
    });
    const found = await Effect.runPromise(
      Effect.gen(function* () {
        const { id } = yield* client.create({
          calendarId: 'ek-home',
          event: {
            endUtc: first + HOUR,
            recurrence: [{ freq: 'weekly', interval: 1 }],
            startUtc: first,
            timeZone: 'UTC',
            title: 'Choir',
          },
        });
        const series = yield* client.series({ id });
        const before = yield* hasAppleChangedOccurrence(client, series.first, now);
        yield* client.update({
          changes: { title: 'Choir (concert)' },
          ref: { id, originalStartUtc: now + 2 * WEEK },
          span: 'thisEvent',
        });
        return [before, yield* hasAppleChangedOccurrence(client, series.first, now)];
      }),
    );
    expect(found).toEqual([false, true]);
  });
});
