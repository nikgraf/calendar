import { Effect, Hash, Layer } from 'effect';
import { make as makeReactivity, Reactivity } from 'effect/reactivity/Reactivity';

type Keys = ReadonlyArray<unknown> | Readonly<Record<string, ReadonlyArray<unknown>>>;

// Array.isArray narrows to a mutable array, which leaves the readonly list in the other branch.
const isKeyList = (keys: Keys): keys is ReadonlyArray<unknown> => Array.isArray(keys);

// An id as Reactivity writes it into a namespaced key (its own
// `stringOrHash`), so the forwarded key is the one a query listens on.
const idText = (id: unknown): string =>
  typeof id === 'string' ||
  typeof id === 'number' ||
  typeof id === 'bigint' ||
  typeof id === 'boolean'
    ? String(id)
    : String(Hash.hash(id));

// Always a new array: listeners tell one broadcast from the next by it
// (`broadcastNumber`), and an invalidation built once hands over the same keys.
const flattenKeys = (keys: Keys): ReadonlyArray<unknown> =>
  isKeyList(keys)
    ? [...keys]
    : Object.entries(keys).flatMap(([namespace, values]) =>
        values.map((value) => `${namespace}:${idText(value)}`),
      );

/**
 * A Reactivity whose invalidations are also reported to `onInvalidate` — the
 * bridge that carries backend-side invalidation keys to the UI atom runtime
 * (over IPC on desktop, in-process on iOS).
 */
export const forwardingReactivity = (
  onInvalidate: (keys: ReadonlyArray<unknown>) => void,
): Layer.Layer<Reactivity> =>
  Layer.effect(Reactivity)(
    Effect.map(makeReactivity, (reactivity) => ({
      ...reactivity,
      invalidate: (keys: Keys) =>
        Effect.tap(reactivity.invalidate(keys), () =>
          Effect.sync(() => onInvalidate(flattenKeys(keys))),
        ),
      invalidateUnsafe: (keys: Keys) => {
        reactivity.invalidateUnsafe(keys);
        onInvalidate(flattenKeys(keys));
      },
      mutation: <A, E, R>(keys: Keys, effect: Effect.Effect<A, E, R>) =>
        Effect.tap(reactivity.mutation(keys, effect), () =>
          Effect.sync(() => onInvalidate(flattenKeys(keys))),
        ),
    })),
  );
