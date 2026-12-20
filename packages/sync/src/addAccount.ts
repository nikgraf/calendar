import { Account, BackendError, type TokenSet } from '@calendar/core';
import { AccountRepo } from '@calendar/db';
import {
  grantsContacts,
  type SignInFailedError,
  TASKS_SCOPE,
  TokenManager,
} from '@calendar/google';
import { Clock, Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { SyncEngine } from './engine.ts';

/** What a completed Google sign-in yields on either platform. */
export interface SignInResult {
  readonly profile: {
    readonly avatarUrl?: string | undefined;
    readonly displayName?: string | undefined;
    readonly email: string;
  };
  readonly tokens: TokenSet;
}

/**
 * A failed sign-in, as both apps' `addAccount` passes it on: to the user
 * in its own words (the RPC boundary would put the error's name in front
 * of them), with what happened in the log.
 */
export const sayWhySignInFailed = (error: SignInFailedError): Effect.Effect<never, BackendError> =>
  Effect.logWarning('google sign-in failed', { detail: error.detail }).pipe(
    Effect.andThen(Effect.fail(BackendError.make({ message: error.message, tag: error._tag }))),
  );

/**
 * The platform-independent tail of "Add Google Account": find an existing
 * account by email (re-consent upgrades it in place, keeping its id),
 * derive the feature flags from what Google actually granted — a user
 * can untick scopes on the consent screen — store the tokens, upsert the
 * row, and start the first sync in the background. Both apps used to
 * carry this block line for line.
 */
export const finishAddAccount = (
  result: SignInResult,
  generateId: () => string,
): Effect.Effect<Account, SqlError, AccountRepo | SyncEngine | TokenManager> =>
  Effect.gen(function* () {
    const accountRepo = yield* AccountRepo;
    const tokenManager = yield* TokenManager;
    const engine = yield* SyncEngine;
    // Case-insensitive: a settings import may have created the row from a
    // file that spelled the address differently.
    const email = result.profile.email.toLowerCase();
    const existing = (yield* accountRepo.list).find(
      (candidate) => candidate.provider === 'google' && candidate.email.toLowerCase() === email,
    );
    const createdAt = yield* Clock.currentTimeMillis;
    const account = Account.make({
      avatarUrl: result.profile.avatarUrl,
      contactsEnabled: grantsContacts(result.tokens.scopes),
      createdAt,
      displayName: result.profile.displayName,
      email: result.profile.email,
      id: existing?.id ?? generateId(),
      provider: 'google',
      status: 'ok',
      tasksEnabled: result.tokens.scopes.includes(TASKS_SCOPE),
    });
    // Through the manager: a refresh in flight would put the older tokens back.
    yield* tokenManager.storeTokens(account.id, result.tokens);
    yield* accountRepo.upsert(account);
    // A reconnect: what the expired session queued has been backing off
    // (toward 30 minutes) — it goes out with this first pass.
    yield* existing ? engine.requestSyncNow : engine.requestSync;
    return account;
  });
