import { errorMessage } from '@calendar/core';
import { Effect, Queue, Stream } from 'effect';
import type { HostHandlers } from '../hostRpcs.ts';

export type Handlers = Partial<HostHandlers>;

/** Convert native exceptions and rejected promises into the host RPC error channel: what the renderer shows. */
export const attempt = <A>(run: () => A | Promise<A>) =>
  Effect.tryPromise({ catch: errorMessage, try: async () => run() });

/** Register and read the initial value synchronously so a change cannot overtake it. */
export const changes = <A>(
  subscribe: (emit: (value: A) => void) => () => void,
  initial?: () => A | null,
) =>
  Stream.callback<A>((queue) => {
    const emit = (value: A) => {
      Queue.offerUnsafe(queue, value);
    };
    return Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => subscribe(emit)),
        (off) => Effect.sync(off),
      );
      const value = initial?.();
      if (value !== undefined && value !== null) {
        emit(value);
      }
    });
  });

/** Broadcasts go to every subscribed window. Dictation targets just its owner. */
export const feed = <A>() => {
  const listeners = new Map<(value: A) => void, number | undefined>();
  return {
    publish: (value: A, target?: number) => {
      for (const [emit, client] of listeners) {
        if (target === undefined || client === target) {
          emit(value);
        }
      }
    },
    stream: (initial?: () => A | null, client?: number) =>
      changes<A>((emit) => {
        listeners.set(emit, client);
        return () => listeners.delete(emit);
      }, initial),
  };
};
