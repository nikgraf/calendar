import { type GoogleApi, googleDayAt, type GoogleDay, googleRequestDays } from '@calendar/core';
import { GoogleRequestCountRepo } from '@calendar/db';
import { GoogleRequestCounter } from '@calendar/google';
import { Clock, Effect, Layer } from 'effect';

/**
 * Keeps how many answers Google gave this device, per API and per day of
 * Google's, so the diagnostics can say what one install costs of the
 * request limits every install shares (docs/architecture.md → Sync
 * engine). One row is written with every answer: a pass asks tens of
 * times, never thousands, and a count kept in memory would lose the day
 * of an app that was closed. A count that cannot be written is logged and
 * never fails the request it belongs to.
 */
export const googleRequestCountsLayer: Layer.Layer<never, never, GoogleRequestCountRepo> =
  Layer.effect(GoogleRequestCounter)(
    Effect.gen(function* () {
      const repo = yield* GoogleRequestCountRepo;
      // The day last counted on: its name is worked out once, not per answer.
      let current: GoogleDay | undefined;
      return (api: GoogleApi) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          if (!current || now < current.startsAt || now >= current.endsAt) {
            const day = googleDayAt(now);
            yield* repo.keepBetween(day.firstKept, day.day);
            current = day;
          }
          yield* repo.add(current.day, api);
        }).pipe(
          Effect.catchCause((cause) => Effect.logWarning('google request not counted', { cause })),
        );
    }),
  );

/** The counts as the diagnostics show them (`getGoogleRequestCounts`). */
export const loadGoogleRequestCounts = Effect.gen(function* () {
  const rows = yield* (yield* GoogleRequestCountRepo).list;
  const now = yield* Clock.currentTimeMillis;
  return googleRequestDays(rows, googleDayAt(now));
});
