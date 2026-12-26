import { RejectedChange } from '@calendar/core';
import { Clock, Context, Effect, Layer, Schema } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { committedReactivity } from './committedReactivity.ts';
import { REJECTED_KEY, REJECTED_SETTING } from './keys.ts';
import { DeviceSettingRow } from './rows.ts';
import { rowsOf } from './sqlRows.ts';

/**
 * The changes Google turned down for good, kept so the person can read
 * what each was and why it did not go through. The queue adds one as it
 * gives the change up; the person takes them off, and an account's go
 * when the account is removed. Device-local, never synced.
 *
 * One device setting holds the list as JSON, newest first: it is short
 * (`keepMax`) and always read whole. A table of its own would need a
 * migration, and a database that holds one a build does not know keeps
 * that build from starting, so a PR preview could not be left again.
 */
export interface RejectedChangeRepoShape {
  /**
   * Keeps `change`, then drops what was rejected before `keepFrom` and,
   * past `keepMax`, the oldest: nobody has to clear the list for it to
   * stay short. Its `at` is moved past the newest one kept when it is not
   * later already (two in one millisecond, a clock set back): the times
   * order the list, and the toast is numbered by them. One of an account
   * that is no longer there is not kept: the drain may hold a change of
   * an account while it is being removed.
   */
  readonly add: (
    change: RejectedChange,
    keep: { readonly keepFrom: number; readonly keepMax: number },
  ) => Effect.Effect<void, SqlError>;
  /** The one added last first. */
  readonly list: Effect.Effect<ReadonlyArray<RejectedChange>, SqlError>;
  /**
   * Takes off what was rejected before `keepFrom`. The drain calls it,
   * so one rejection on its own leaves the list in an app that stays
   * open, too.
   */
  readonly prune: (keepFrom: number) => Effect.Effect<void, SqlError>;
  /** Takes one off, or all of them without an `id`. */
  readonly remove: (id?: string) => Effect.Effect<void, SqlError>;
  /** Takes off the ones of an account that is being removed. */
  readonly removeForAccount: (accountId: string) => Effect.Effect<void, SqlError>;
}

const encode = Schema.encodeSync(Schema.Array(RejectedChange));
const decodeOne = Schema.decodeUnknownOption(RejectedChange);

/** The list as the setting stores it. */
const serialize = (changes: ReadonlyArray<RejectedChange>): string =>
  JSON.stringify(encode(changes));

/** The stored list; an entry an older build wrote that no longer reads is left out. */
const parse = (value: string | undefined): ReadonlyArray<RejectedChange> => {
  if (value === undefined) {
    return [];
  }
  let stored: unknown;
  try {
    stored = JSON.parse(value);
  } catch {
    return [];
  }
  return Array.isArray(stored)
    ? stored.flatMap((entry: unknown) => {
        const change = decodeOne(entry);
        return change._tag === 'Some' ? [change.value] : [];
      })
    : [];
};

const makeRejectedChangeRepo: Effect.Effect<
  RejectedChangeRepoShape,
  never,
  Reactivity | SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const reactivity = yield* committedReactivity;
  const list = Effect.map(
    sql`SELECT * FROM device_settings WHERE key = ${REJECTED_SETTING}`.pipe(
      rowsOf(DeviceSettingRow),
    ),
    (rows) => parse(rows[0]?.value),
  );
  /** Reads, changes and writes the list; whether it changed. Inside a transaction (`update`). */
  const rewrite = (
    change: (kept: ReadonlyArray<RejectedChange>) => ReadonlyArray<RejectedChange>,
  ): Effect.Effect<boolean, SqlError> =>
    Effect.gen(function* () {
      const kept = yield* list;
      const next = change(kept);
      if (next.length === kept.length && next.every((entry, index) => entry === kept[index])) {
        return false;
      }
      const now = yield* Clock.currentTimeMillis;
      yield* sql`
        INSERT INTO device_settings (key, value, updated_at)
        VALUES (${REJECTED_SETTING}, ${serialize(next)}, ${now})
        ON CONFLICT (key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at`;
      return true;
    });
  /** Read, change and write as one step: an add from the drain never loses to a dismissal. */
  const inOneStep = (step: Effect.Effect<boolean, SqlError>): Effect.Effect<void, SqlError> =>
    reactivity.changes([REJECTED_KEY], sql.withTransaction(step));
  const update = (
    change: (kept: ReadonlyArray<RejectedChange>) => ReadonlyArray<RejectedChange>,
  ): Effect.Effect<void, SqlError> => inOneStep(rewrite(change));
  return {
    add: (change, { keepFrom, keepMax }) =>
      inOneStep(
        Effect.gen(function* () {
          // In the same step as the write: removed between the two, the
          // account's entries would come back after `removeForAccount`.
          const accounts = yield* sql`SELECT id FROM accounts WHERE id = ${change.accountId}`;
          if (accounts.length === 0) {
            return false;
          }
          return yield* rewrite((kept) => {
            const others = kept.filter((entry) => entry.id !== change.id);
            const newest = others.reduce((latest, entry) => Math.max(latest, entry.at), 0);
            const added = change.at > newest ? change : { ...change, at: newest + 1 };
            return [added, ...others].filter((entry) => entry.at >= keepFrom).slice(0, keepMax);
          });
        }),
      ),
    list,
    prune: (keepFrom) => update((kept) => kept.filter((entry) => entry.at >= keepFrom)),
    remove: (id) => update((kept) => (id === undefined ? [] : kept.filter((e) => e.id !== id))),
    removeForAccount: (accountId) =>
      update((kept) => kept.filter((entry) => entry.accountId !== accountId)),
  };
});

export class RejectedChangeRepo extends Context.Service<
  RejectedChangeRepo,
  RejectedChangeRepoShape
>()('@calendar/db/rejectedChangeRepo') {
  static readonly layer: Layer.Layer<RejectedChangeRepo, never, Reactivity | SqlClient> =
    Layer.effect(RejectedChangeRepo)(makeRejectedChangeRepo);
}
