import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Exit, Scope } from 'effect';
import { describe } from 'vite-plus/test';
import { makeTrigger } from './trigger.ts';

/** Lets the worker run up to the point where it waits again. */
const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 20; turn++) {
    yield* Effect.yieldNow;
  }
});

describe('makeTrigger', () => {
  it.effect('requests while a run is under way collapse into one more run after it', () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      let runs = 0;
      const trigger = yield* makeTrigger(
        'test',
        Effect.gen(function* () {
          runs += 1;
          if (runs === 1) {
            yield* Deferred.await(held);
          }
        }),
      );
      yield* trigger.request;
      yield* settle;
      expect(runs).toBe(1);
      for (let request = 0; request < 5; request++) {
        yield* trigger.request;
      }
      yield* settle;
      expect(runs).toBe(1);
      yield* Deferred.succeed(held, undefined);
      yield* settle;
      expect(runs).toBe(2);
      // Idle again: the next request starts a run of its own.
      yield* trigger.request;
      yield* settle;
      expect(runs).toBe(3);
    }),
  );

  it.effect('a run that dies leaves the worker answering the next request', () =>
    Effect.gen(function* () {
      let runs = 0;
      const trigger = yield* makeTrigger(
        'test',
        Effect.suspend(() => {
          runs += 1;
          return runs === 1 ? Effect.die(new Error('first run breaks')) : Effect.void;
        }),
      );
      yield* trigger.request;
      yield* settle;
      yield* trigger.request;
      yield* settle;
      expect(runs).toBe(2);
    }),
  );

  it.effect('the worker stops with its scope', () =>
    Effect.gen(function* () {
      let runs = 0;
      const scope = yield* Scope.make();
      const trigger = yield* makeTrigger(
        'test',
        Effect.sync(() => {
          runs += 1;
        }),
      ).pipe(Scope.provide(scope));
      yield* trigger.request;
      yield* settle;
      expect(runs).toBe(1);
      yield* Scope.close(scope, Exit.void);
      yield* trigger.request;
      yield* settle;
      expect(runs).toBe(1);
    }),
  );
});
