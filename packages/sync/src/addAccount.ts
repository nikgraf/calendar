import { Account, type AddAccountParams, type TokenSet } from '@calendar/core';
import { AccountRepo } from '@calendar/db';
import {
  grantsContacts,
  signedInAsAnother,
  SignInFailedError,
  TASKS_SCOPE,
  TokenManager,
} from '@calendar/google';
import { Clock, Effect, Exit, Schema } from 'effect';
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

/** What one sign-in asks Google for beside Calendar, and on which account it opens. */
export interface SignInAsks {
  readonly contacts: boolean;
  readonly loginHint?: string | undefined;
  readonly tasks: boolean;
}

/**
 * What a sign-in asks Google for. A choice stated outright wins: the
 * setup's boxes, "Allow Google Tasks…". Signing an account in again
 * otherwise asks for what it has, so Tasks or Contacts left out once are
 * not asked for by an expired session or a new permission. A new account
 * asks for everything, and so does one never signed in here: an import
 * listed it, so it is signed out and has no name yet. (A name alone would
 * miss a signed-in account whose Google profile has none.)
 */
export const signInAsks = (
  params: AddAccountParams,
): Effect.Effect<SignInAsks, SqlError, AccountRepo> =>
  Effect.gen(function* () {
    const hint = params.loginHint?.toLowerCase();
    const known =
      hint === undefined
        ? undefined
        : (yield* (yield* AccountRepo).list).find(
            (account) =>
              account.provider === 'google' &&
              (account.status === 'ok' || account.displayName !== undefined) &&
              account.email.toLowerCase() === hint,
          );
    return {
      contacts: params.contacts ?? known?.contactsEnabled ?? true,
      ...(params.loginHint === undefined ? {} : { loginHint: params.loginHint }),
      tasks: params.tasks ?? known?.tasksEnabled ?? true,
    };
  });

/**
 * The platform-independent tail of "Add Google Account": find an existing
 * account by email (re-consent upgrades it in place, keeping its id),
 * derive the feature flags from what Google actually granted — a user
 * can untick scopes on the consent screen — store the tokens, upsert the
 * row, and start the first sync in the background. Both apps used to
 * carry this block line for line.
 */
const finishAddAccount = (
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
    // The row's write is not interrupted halfway: whether it landed decides
    // about the tokens.
    yield* Effect.uninterruptibleMask((restore) =>
      restore(tokenManager.storeTokens(account.id, result.tokens)).pipe(
        Effect.andThen(accountRepo.upsert(account)),
        // A new account whose row was not written (a database error, an
        // interrupted call) has nothing that would ever remove its tokens.
        // A reconnect keeps them: its account is there to remove them.
        Effect.onExit((exit) =>
          Exit.isFailure(exit) && !existing ? tokenManager.removeTokens(account.id) : Effect.void,
        ),
      ),
    );
    // A reconnect: what the expired session queued has been backing off
    // (toward 30 minutes) — it goes out with this first pass.
    yield* existing ? engine.requestSyncNow : engine.requestSync;
    return account;
  });

/**
 * "Add Google Account" once the platform knows how to sign in: what to
 * ask for (`signInAsks`), `signIn` with it (the browser on the Mac, the
 * sheet on the iPhone), then the account. A sign-in for one account that
 * comes back as another adds nothing: it asked for the first one's
 * choices, and would take Tasks or Contacts from the other. The user
 * reads what went wrong, the log gets what happened.
 */
export const addGoogleAccount = <E, R>(
  params: AddAccountParams,
  signIn: (asks: SignInAsks) => Effect.Effect<SignInResult, E | SignInFailedError, R>,
  generateId: () => string,
) =>
  Effect.gen(function* () {
    const asks = yield* signInAsks(params);
    const result = yield* signIn(asks);
    const hint = asks.loginHint;
    if (hint !== undefined && result.profile.email.toLowerCase() !== hint.toLowerCase()) {
      return yield* signedInAsAnother(hint, result.profile.email);
    }
    return yield* finishAddAccount(result, generateId);
  }).pipe(
    Effect.tapError((error) =>
      Schema.is(SignInFailedError)(error)
        ? Effect.logWarning('google sign-in failed', { detail: error.detail })
        : Effect.void,
    ),
  );
