import { BackendError, mapToBackendError, TokenSet } from '@calendar/core';
import { AccountRepo, reposLayer, runMigrations } from '@calendar/db';
import { signInFailed, TokenManager } from '@calendar/google';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { finishAddAccount, sayWhySignInFailed } from './addAccount.ts';
import { SyncEngine } from './engine.ts';

const signIn = (email: string) => ({
  profile: { email },
  tokens: TokenSet.make({
    accessToken: 'access',
    expiresAt: 1,
    refreshToken: 'refresh',
    scopes: [],
  }),
});

describe('finishAddAccount', () => {
  it.effect(
    'a new account asks for a pass; a reconnect asks for one that sends what backed off',
    () => {
      const asked: Array<string> = [];
      const stored: Array<string> = [];
      const layer = Layer.mergeAll(
        reposLayer.pipe(
          Layer.provideMerge(Layer.effectDiscard(runMigrations)),
          Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
          Layer.provideMerge(reactivityLayer),
        ),
        Layer.mock(TokenManager, {
          storeTokens: (accountId) => Effect.sync(() => void stored.push(accountId)),
        }),
        Layer.mock(SyncEngine, {
          requestSync: Effect.sync(() => void asked.push('requestSync')),
          requestSyncNow: Effect.sync(() => void asked.push('requestSyncNow')),
        }),
      );
      let id = 0;
      const nextId = () => `acc-${String((id += 1))}`;
      return Effect.gen(function* () {
        const added = yield* finishAddAccount(signIn('someone@example.com'), nextId);
        // Signed in again (the session had expired): the same account, by email.
        const again = yield* finishAddAccount(signIn('Someone@example.com'), nextId);
        expect(again.id).toBe(added.id);
        expect((yield* (yield* AccountRepo).list).length).toBe(1);
        expect(asked).toEqual(['requestSync', 'requestSyncNow']);
        // Through the manager, which waits for a refresh in flight.
        expect(stored).toEqual([added.id, added.id]);
      }).pipe(Effect.provide(layer));
    },
  );
});

describe('sayWhySignInFailed', () => {
  it.effect('passes the words on without the name of the error', () =>
    Effect.gen(function* () {
      const error = yield* Effect.fail(signInFailed('timeout', 'no answer within 5 min')).pipe(
        Effect.catchTag('SignInFailedError', sayWhySignInFailed),
        // What both apps' rpc boundary does to any failure.
        mapToBackendError,
        Effect.flip,
      );
      expect(error).toEqual(
        BackendError.make({
          message: 'The sign-in took too long. Try again.',
          tag: 'SignInFailedError',
        }),
      );
    }),
  );
});
