import { Effect, Queue, type Scope } from 'effect';

/** Asks for another run; never waits for it. */
export interface Trigger {
  readonly request: Effect.Effect<void>;
}

/**
 * A request to run `effect` again, answered by one worker in the caller's
 * scope (a service's layer). Requests that arrive while it runs collapse
 * into one more run after it: at most one run is under way and one waits,
 * however many writes, kicks or settings saves asked meanwhile, and a
 * request always gets a run that starts after it. Asking never waits for
 * the run. The worker stops with the scope; a run that fails or dies is
 * logged and the next request is answered all the same.
 *
 * Replaces `Effect.forkDetach(effect)` per request, which parked one fiber
 * per request on the effect's gate, each to repeat the same work.
 */
export const makeTrigger = <R>(
  name: string,
  effect: Effect.Effect<void, never, R>,
): Effect.Effect<Trigger, never, R | Scope.Scope> =>
  Effect.gen(function* () {
    const requests = yield* Queue.sliding<void>(1);
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          Queue.take(requests),
          Effect.catchCause(effect, (cause) => Effect.logError(`${name} failed`, cause)),
        ),
      ),
    );
    return { request: Effect.asVoid(Queue.offer(requests, undefined)) };
  });
