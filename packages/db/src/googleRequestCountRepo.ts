import { Context, Effect, Layer } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { GoogleRequestCountRow } from './rows.ts';
import { rowsOf } from './sqlRows.ts';

/**
 * How many answers each Google API gave on each day, for the diagnostics
 * (sync's googleRequestCounts.ts names the days and the APIs).
 * Device-local like device_settings: no account guard, never synced.
 * Writes notify nobody: one lands with every answer from Google, and the
 * diagnostics read when they are opened.
 */
export interface GoogleRequestCountRepoShape {
  /** One more answer from `api` on `day` ('YYYY-MM-DD'). */
  readonly add: (day: string, api: string) => Effect.Effect<void, SqlError>;
  /** Forgets every day before `first` or after `last`. */
  readonly keepBetween: (first: string, last: string) => Effect.Effect<void, SqlError>;
  readonly list: Effect.Effect<ReadonlyArray<GoogleRequestCountRow>, SqlError>;
}

const makeGoogleRequestCountRepo: Effect.Effect<GoogleRequestCountRepoShape, never, SqlClient> =
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    return {
      // One statement, so two answers landing together are both counted.
      add: (day, api) =>
        Effect.asVoid(sql`
          INSERT INTO google_request_counts (day, api, count)
          VALUES (${day}, ${api}, 1)
          ON CONFLICT (day, api) DO UPDATE SET count = count + 1
        `),
      keepBetween: (first, last) =>
        Effect.asVoid(sql`DELETE FROM google_request_counts WHERE day < ${first} OR day > ${last}`),
      list: sql`SELECT * FROM google_request_counts`.pipe(rowsOf(GoogleRequestCountRow)),
    };
  });

export class GoogleRequestCountRepo extends Context.Service<
  GoogleRequestCountRepo,
  GoogleRequestCountRepoShape
>()('@calendar/db/googleRequestCountRepo') {
  static readonly layer: Layer.Layer<GoogleRequestCountRepo, never, SqlClient> = Layer.effect(
    GoogleRequestCountRepo,
  )(makeGoogleRequestCountRepo);
}
