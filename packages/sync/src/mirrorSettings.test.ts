import { DeviceSettingsRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { readMirrorLocals, updateMirrorLocal } from './mirrorSettings.ts';
import { makeSettingsTestLayer } from './testing/settingsTesting.ts';

describe("a mirror's local state, written by a pass and from Settings at once", () => {
  it.effect('a switch-off is not undone by the progress a pass records beside it', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      yield* updateMirrorLocal('a', () => ({ enabled: true }));
      // Another fiber's transaction is open, so both writers queue for the
      // connection and their statements alternate once it ends.
      const open = yield* Deferred.make<void>();
      const end = yield* Deferred.make<void>();
      const other = yield* Effect.forkChild(
        sql.withTransaction(Effect.andThen(Deferred.succeed(open, undefined), Deferred.await(end))),
      );
      yield* Deferred.await(open);
      const off = yield* Effect.forkChild(
        updateMirrorLocal('a', (local) => ({ ...local, enabled: false })),
      );
      const progress = yield* Effect.forkChild(
        updateMirrorLocal('a', (local) => ({ ...local, newestRev: 7 })),
      );
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Deferred.succeed(end, undefined);
      yield* Fiber.joinAll([other, off, progress]);
      expect((yield* readMirrorLocals)['a']).toEqual({ enabled: false, newestRev: 7 });
    }).pipe(Effect.provide(layer));
  });

  it.effect('nor while a page-sized transaction runs, which gives way by itself', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const sql = yield* SqlClient;
      const repo = yield* DeviceSettingsRepo;
      yield* updateMirrorLocal('a', () => ({ enabled: true }));
      const page = yield* Effect.forkChild(
        sql.withTransaction(
          Effect.forEach(
            Array.from({ length: 400 }, (_, index) => index),
            (index) => repo.set(`test.row.${index}`, index),
            { concurrency: 1, discard: true },
          ),
        ),
      );
      const off = yield* Effect.forkChild(
        updateMirrorLocal('a', (local) => ({ ...local, enabled: false })),
      );
      const progress = yield* Effect.forkChild(
        updateMirrorLocal('a', (local) => ({ ...local, newestRev: 7 })),
      );
      yield* Fiber.joinAll([page, off, progress]);
      expect((yield* readMirrorLocals)['a']).toEqual({ enabled: false, newestRev: 7 });
    }).pipe(Effect.provide(layer));
  });
});
