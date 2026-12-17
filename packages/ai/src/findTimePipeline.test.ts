import {
  Attendee,
  EventRecord,
  plainDateToUtcMs,
  Temporal,
  type BackendClient,
} from '@calendar/core';
import { Effect, Schema } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { findSlotsFor } from './findTimePipeline.ts';

const TZ = 'Europe/Vienna';

// The pipeline bakes nowUtc = Date.now(), so fixed test dates DECAY: the
// original 2026-08-25 window fell into the past a day after this file was
// written and broke main's gate. Everything is tomorrow-relative now, and
// busy times are built from Vienna WALL CLOCK (not UTC-offset literals),
// so the assertions also survive DST flips.
const tomorrow = Temporal.Now.plainDateISO(TZ).add({ days: 1 });
const dayAfter = tomorrow.add({ days: 1 });
const atWallClock = (date: Temporal.PlainDate, hour: number): number =>
  date.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour, 0), timeZone: TZ }).toInstant()
    .epochMilliseconds;

class DbLocked extends Schema.TaggedError<DbLocked, { readonly brand: unique symbol }>()(
  'DbLocked',
  {},
) {}

// Only getEventsInRange and listAccounts are consulted; the rest of the
// client is irrelevant to the pipeline.
const backendWith = (
  getEventsInRange: BackendClient['getEventsInRange'],
  calls?: Array<{ rangeEndUtc: number; rangeStartUtc: number }>,
): BackendClient =>
  ({
    getEventsInRange: (payload: { rangeEndUtc: number; rangeStartUtc: number }) => {
      calls?.push(payload);
      return getEventsInRange(payload);
    },
    listAccounts: () => Effect.succeed([{ email: 'me@example.com', id: 'a' }]),
  }) as unknown as BackendClient;

const busyEvent = (startUtc: number, endUtc: number) =>
  EventRecord.make({
    accountId: 'a',
    calendarId: 'c',
    endUtc,
    etag: null,
    id: `${startUtc}`,
    isAllDay: false,
    startUtc,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'busy',
    updatedAt: 0,
  });

const window = (start: Temporal.PlainDate, end: Temporal.PlainDate) => ({
  durationMinutes: 60,
  windowEndDate: end.toString(),
  windowStartDate: start.toString(),
});

describe('findSlotsFor', () => {
  it('solves over the fetched window', async () => {
    const found = await Effect.runPromise(
      findSlotsFor(
        backendWith(() =>
          // Busy 08:00–11:00 Vienna wall clock tomorrow.
          Effect.succeed([busyEvent(atWallClock(tomorrow, 8), atWallClock(tomorrow, 11))]),
        ),
        { ...window(tomorrow, tomorrow), earliestTime: '08:00' },
        TZ,
      ),
    );
    if ('reason' in found) {
      throw new Error(found.reason);
    }
    expect(found[0]).toMatchObject({ date: tomorrow.toString(), startTime: '11:00' });
  });

  it('pads the fetch window a day past the local date bounds', async () => {
    const calls: Array<{ rangeEndUtc: number; rangeStartUtc: number }> = [];
    await Effect.runPromise(
      findSlotsFor(
        backendWith(() => Effect.succeed([]), calls),
        window(tomorrow, dayAfter),
        TZ,
      ),
    );
    const day = 24 * 60 * 60 * 1000;
    expect(calls[0]?.rangeStartUtc).toBe(plainDateToUtcMs(tomorrow.toString()) - day);
    expect(calls[0]?.rangeEndUtc).toBe(plainDateToUtcMs(dayAfter.toString()) + 2 * day);
  });

  it('maps a backend failure to a human reason, not a crash', async () => {
    const found = await Effect.runPromise(
      findSlotsFor(
        backendWith(() => Effect.fail(DbLocked.make({})) as never),
        window(tomorrow, tomorrow),
        TZ,
      ),
    );
    expect(found).toEqual({ reason: "Couldn't load your calendar — try again." });
  });
});

describe('findSlotsFor, what is not busy time', () => {
  it('leaves out the rows the caller excludes — the event being rescheduled', async () => {
    const constraints = {
      durationMinutes: 60,
      earliestTime: '09:00',
      latestTime: '11:00',
      windowEndDate: tomorrow.toString(),
      windowStartDate: tomorrow.toString(),
    };
    const own = busyEvent(atWallClock(tomorrow, 9), atWallClock(tomorrow, 10));
    const other = busyEvent(atWallClock(tomorrow, 10), atWallClock(tomorrow, 11));
    const backend = backendWith(() => Effect.succeed([own, other]));
    expect(await Effect.runPromise(findSlotsFor(backend, constraints, TZ))).toEqual([]);
    expect(
      await Effect.runPromise(
        findSlotsFor(backend, constraints, TZ, { exclude: (event) => event.id === own.id }),
      ),
    ).toEqual([{ date: tomorrow.toString(), endTime: '10:00', startTime: '09:00' }]);
  });

  it('reads the account emails, so a declined invitation leaves its time free', async () => {
    const constraints = {
      durationMinutes: 60,
      earliestTime: '09:00',
      latestTime: '10:00',
      windowEndDate: tomorrow.toString(),
      windowStartDate: tomorrow.toString(),
    };
    // The guest list does not mark the user's entry: only the account's email finds it.
    const declined = EventRecord.make({
      ...busyEvent(atWallClock(tomorrow, 9), atWallClock(tomorrow, 10)),
      attendees: [Attendee.make({ email: 'ME@example.com', responseStatus: 'declined' })],
    });
    expect(
      await Effect.runPromise(
        findSlotsFor(
          backendWith(() => Effect.succeed([declined])),
          constraints,
          TZ,
        ),
      ),
    ).toEqual([{ date: tomorrow.toString(), endTime: '10:00', startTime: '09:00' }]);
  });
});
