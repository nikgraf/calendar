import { AppleCalendarClient } from '@calendar/apple-calendar';
import { type Account, APPLE_CALENDAR_ACCOUNT_ID, APPLE_DEFAULT_SOURCE } from '@calendar/core';
import { AccountRepo } from '@calendar/db';
import { GoogleCalendarClient, grantsCalendarCreation, TokenStore } from '@calendar/google';
import { Effect, Schema } from 'effect';
import { SyncEngine } from './engine.ts';

/**
 * A calendar the app makes for the user: a mirror's destination, made from
 * its editor, or one an agent asked for and the user approved. Google
 * under the `calendar.app.created` scope, Apple in the device's default
 * account. The calendar list is synced before it returns, so the new
 * calendar's row is there for whatever picks it next.
 */

export class NewCalendarError extends Schema.Error<
  NewCalendarError,
  { readonly brand: unique symbol }
>('sync/NewCalendarError')({
  message: Schema.String,
  /** 'needsSignIn': the Google account is signed out or did not allow creating calendars. */
  reason: Schema.Literals(['failed', 'needsSignIn']),
}) {}

export type NewCalendarTarget =
  | { readonly accountId: string; readonly kind: 'google'; readonly title: string }
  | { readonly kind: 'apple'; readonly title: string };

export type NewCalendar =
  | {
      readonly accountId: string;
      readonly calendarId: string;
      readonly email: string;
      readonly kind: 'google';
      readonly title: string;
    }
  | {
      readonly accountId: string;
      readonly calendarId: string;
      readonly kind: 'apple';
      /** EKSource.title of the account EventKit put it in. */
      readonly source: string;
      readonly title: string;
    };

const notAllowedToCreate = (email: string): NewCalendarError =>
  NewCalendarError.make({
    message: `${email} has not allowed Solunivo to create calendars. Sign in again to allow it.`,
    reason: 'needsSignIn',
  });

/**
 * The Google account a calendar can be made in: signed in, and allowed to
 * create calendars. Fails with what the user has to do
 * first — before a request is put to them that could only fail.
 */
export const googleAccountForNewCalendar = (
  accountId: string,
): Effect.Effect<Account, NewCalendarError, AccountRepo | TokenStore> =>
  Effect.gen(function* () {
    const account = yield* (yield* AccountRepo).get(accountId);
    if (account?.provider !== 'google' || account.status !== 'ok') {
      return yield* NewCalendarError.make({
        message: 'Sign in to this Google account first.',
        reason: 'needsSignIn',
      });
    }
    const tokens = yield* (yield* TokenStore).get(account.id);
    if (tokens !== null && !grantsCalendarCreation(tokens.scopes)) {
      return yield* notAllowedToCreate(account.email);
    }
    return account;
  }).pipe(
    Effect.catchTag('SqlError', (error) =>
      Effect.fail(NewCalendarError.make({ message: error.message, reason: 'failed' })),
    ),
  );

export const createCalendar = (
  target: NewCalendarTarget,
): Effect.Effect<
  NewCalendar,
  NewCalendarError,
  AccountRepo | AppleCalendarClient | GoogleCalendarClient | SyncEngine | TokenStore
> =>
  Effect.gen(function* () {
    const engine = yield* SyncEngine;
    if (target.kind === 'apple') {
      const created = yield* (yield* AppleCalendarClient).createCalendar({ title: target.title });
      yield* engine.syncAll;
      return {
        accountId: APPLE_CALENDAR_ACCOUNT_ID,
        calendarId: created.id,
        kind: 'apple' as const,
        source: created.sourceTitle || APPLE_DEFAULT_SOURCE,
        title: created.title,
      };
    }
    const account = yield* googleAccountForNewCalendar(target.accountId);
    const created = yield* (yield* GoogleCalendarClient)
      .insertCalendar({ accountId: account.id, summary: target.title })
      .pipe(
        Effect.catchTag('InsufficientScopeError', () =>
          Effect.fail(notAllowedToCreate(account.email)),
        ),
      );
    yield* engine.syncAll;
    return {
      accountId: account.id,
      calendarId: created.id,
      email: account.email,
      kind: 'google' as const,
      title: created.summary ?? target.title,
    };
  }).pipe(
    Effect.catchIf(
      (error): error is Exclude<typeof error, NewCalendarError> =>
        !Schema.is(NewCalendarError)(error),
      (error) =>
        Effect.fail(
          NewCalendarError.make({
            message:
              'message' in error && typeof error.message === 'string' ? error.message : error._tag,
            reason: 'failed',
          }),
        ),
    ),
  );
