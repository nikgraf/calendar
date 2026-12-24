import { expect, it } from '@effect/vitest';
import { Data, Effect } from 'effect';
import { make as makeReactivity, Reactivity } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { forwardingReactivity } from './reactivityForward.ts';

class Slot extends Data.Class<{ readonly name: string }> {}

describe('forwardingReactivity', () => {
  it.effect('forwards a namespaced id as the key a query on the other side listens on', () =>
    Effect.gen(function* () {
      const ui = yield* makeReactivity;
      const heard = new Set<string>();
      ui.registerUnsafe({ events: ['e-1'] }, () => heard.add('text id'));
      ui.registerUnsafe({ events: [7] }, () => heard.add('number id'));
      // An id with a structural hash: another instance with the same fields.
      ui.registerUnsafe({ slots: [new Slot({ name: 'standup' })] }, () => heard.add('struct id'));
      yield* Effect.gen(function* () {
        const backend = yield* Reactivity;
        yield* backend.invalidate({ events: ['e-1', 7], slots: [new Slot({ name: 'standup' })] });
      }).pipe(Effect.provide(forwardingReactivity((keys) => ui.invalidateUnsafe(keys))));
      expect([...heard].toSorted()).toEqual(['number id', 'struct id', 'text id']);
    }),
  );

  // The iPhone tells one rejected change from the next by the array: the
  // queue's one prebuilt broadcast handed over the same one each time, so
  // VoiceOver spoke only the first of an app run.
  it.effect('forwards a new array each time one prebuilt invalidation runs', () =>
    Effect.gen(function* () {
      const batches: Array<ReadonlyArray<unknown>> = [];
      yield* Effect.gen(function* () {
        const backend = yield* Reactivity;
        const dropped = backend.invalidate(['notice:dropped']);
        yield* dropped;
        yield* dropped;
      }).pipe(Effect.provide(forwardingReactivity((keys) => batches.push(keys))));
      expect(batches).toEqual([['notice:dropped'], ['notice:dropped']]);
      expect(batches[0]).not.toBe(batches[1]);
    }),
  );
});
