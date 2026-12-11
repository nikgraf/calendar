import { Effect, Option } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';

type Keys = Parameters<Reactivity['invalidate']>[0];

/** The invalidating half of Reactivity, as repos and services use it. */
export interface CommittedReactivity {
  readonly invalidate: (keys: Keys) => Effect.Effect<void>;
  readonly mutation: <A, E, R>(
    keys: Keys,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

/**
 * The Reactivity a repo or service invalidates through, in place of the
 * one it would capture at build time: each call goes through the
 * Reactivity of the fiber that writes, and through the built one when that
 * fiber has none.
 * Inside `sql.withTransaction` the fiber's Reactivity is the transaction's
 * own: it holds the keys until the outermost transaction commits and drops
 * them when it rolls back. The instance a layer captured at build time
 * fires at once, so the UI refetched while the writes were still open and
 * again for writes that never landed.
 */
const fromBuilt = (built: Reactivity): CommittedReactivity => {
  const current = Effect.map(
    Effect.serviceOption(Reactivity),
    Option.getOrElse(() => built),
  );
  return {
    invalidate: (keys) => Effect.flatMap(current, (reactivity) => reactivity.invalidate(keys)),
    mutation: (keys, effect) =>
      Effect.flatMap(current, (reactivity) => reactivity.mutation(keys, effect)),
  };
};

export const committedReactivity: Effect.Effect<CommittedReactivity, never, Reactivity> =
  Effect.map(Reactivity, fromBuilt);
