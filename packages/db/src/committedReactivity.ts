import { Effect } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';

type Keys = Parameters<Reactivity['invalidate']>[0];

/** The invalidating half of Reactivity, as the repos use it. */
export interface CommittedReactivity {
  /**
   * As `mutation`, for a write that answers whether it changed a row:
   * one that changed none sends nothing, so a sync pass that found
   * everything as it was makes nothing read again.
   */
  readonly changes: <E, R>(
    keys: Keys,
    effect: Effect.Effect<boolean, E, R>,
  ) => Effect.Effect<void, E, R>;
  readonly invalidate: (keys: Keys) => Effect.Effect<void>;
  readonly mutation: <A, E, R>(
    keys: Keys,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

/**
 * Invalidation for rows written to SQLite. Each key goes out through
 * `sql.afterCommit`: at once outside a transaction, once the outermost
 * transaction commits inside one, and never when it rolls back. A Reactivity
 * a layer captured at build time fires at once, so the UI refetched while
 * the writes were still open and again for writes that never landed.
 *
 * Only for what a rollback undoes: state kept elsewhere (EventKit, an
 * in-memory snapshot, a notice) invalidates through the plain Reactivity.
 */
export const committedReactivity: Effect.Effect<
  CommittedReactivity,
  never,
  Reactivity | SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const reactivity = yield* Reactivity;
  const invalidate = (keys: Keys) => sql.afterCommit(reactivity.invalidate(keys));
  return {
    changes: (keys, effect) =>
      Effect.flatMap(effect, (changed) => (changed ? invalidate(keys) : Effect.void)),
    invalidate,
    // As Reactivity's own `mutation`: nothing goes out when the write fails.
    mutation: (keys, effect) => Effect.tap(effect, () => invalidate(keys)),
  };
});
