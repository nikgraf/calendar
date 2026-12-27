import { AppleCalendarClient } from '@calendar/apple-calendar';
import {
  type Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  APPLE_DEFAULT_SOURCE,
  errorMessage,
  type MirrorCalendarRef,
  mirrorRefKey,
} from '@calendar/core';
import { AccountRepo, DeviceSettingsRepo } from '@calendar/db';
import { GoogleCalendarClient, grantsCalendarManagement, TokenStore } from '@calendar/google';
import { Effect, Schema } from 'effect';
import { readNewEventSettings } from './deviceSettings.ts';
import { SyncEngine } from './engine.ts';
import { readMirrors } from './mirrorSettings.ts';

/**
 * A calendar the app makes for the user: from Settings, as a mirror's
 * destination, or one an agent asked for and the user approved. Google
 * under the app's calendar scope, Apple in the device's default
 * account. The calendar list is synced before it returns, so the new
 * calendar's row is there for whatever picks it next.
 */

/** Creating, renaming or removing a calendar did not work; `message` is what the person reads. */
export class CalendarChangeError extends Schema.Error<
  CalendarChangeError,
  { readonly brand: unique symbol }
>('sync/CalendarChangeError')({
  message: Schema.String,
  /** 'needsSignIn': the Google account is signed out or did not allow changing calendars. */
  reason: Schema.Literals(['failed', 'needsSignIn']),
}) {}

/** What finds a calendar by the name `ref` gives it: the default calendar, a mirror. */
export const usesOf = (ref: MirrorCalendarRef) =>
  Effect.gen(function* () {
    const key = mirrorRefKey(ref);
    const { calendar } = yield* readNewEventSettings;
    const mirrors = yield* readMirrors;
    return {
      byDefault: calendar !== 'lastUsed' && mirrorRefKey(calendar) === key,
      byMirror: mirrors.some((mirror) =>
        [mirror.destination, ...mirror.sources].some((other) => mirrorRefKey(other) === key),
      ),
    };
  });

/**
 * Whether a use by name is left guessing beside these other calendars of
 * that name. A mirror may read any of them; new events only go to one that
 * takes them (`placeDefaultCalendar`).
 */
export const isAmbiguous = (
  uses: { readonly byDefault: boolean; readonly byMirror: boolean },
  twins: ReadonlyArray<{ readonly writable: boolean }>,
): boolean =>
  (uses.byMirror && twins.length > 0) || (uses.byDefault && twins.some((twin) => twin.writable));

/**
 * An Apple calendar is found again by its name (`mirrorRefKey`), so a
 * second one of a name that is in use would leave it guessing.
 */
export const nameInUse = (title: string): CalendarChangeError =>
  CalendarChangeError.make({
    message: `There is already a calendar “${title}”, and a mirror or your default calendar finds it by its name. Choose another name.`,
    reason: 'failed',
  });

/**
 * Fails when a new Apple calendar may not have this name (`nameInUse`).
 * EventKit's bridge files it beside the default calendar when that account
 * takes calendars, and otherwise in the first that does, so then every
 * account counts.
 */
export const appleNameFree = (title: string) =>
  Effect.gen(function* () {
    const calendars = yield* (yield* AppleCalendarClient).listCalendars;
    const beside = calendars.find(
      (calendar) =>
        calendar.isDefault && (calendar.sourceType === 'calDAV' || calendar.sourceType === 'local'),
    );
    const named = calendars.filter(
      (calendar) =>
        calendar.title === title &&
        (beside === undefined || calendar.sourceTitle === beside.sourceTitle),
    );
    for (const source of new Set(named.map((calendar) => calendar.sourceTitle))) {
      const uses = yield* usesOf({ kind: 'apple', source: source || APPLE_DEFAULT_SOURCE, title });
      const twins = named
        .filter((calendar) => calendar.sourceTitle === source)
        .map((calendar) => ({ writable: calendar.allowsModifications }));
      if (isAmbiguous(uses, twins)) {
        return yield* nameInUse(title);
      }
    }
  }).pipe(
    Effect.mapError((error) =>
      Schema.is(CalendarChangeError)(error)
        ? error
        : CalendarChangeError.make({ message: errorMessage(error), reason: 'failed' }),
    ),
  );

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

export const notAllowedToChange = (email: string): CalendarChangeError =>
  CalendarChangeError.make({
    message: `${email} has not allowed Solunivo to create and change calendars. Sign in again to allow it.`,
    reason: 'needsSignIn',
  });

/**
 * The Google account a calendar can be made, renamed or removed in: signed
 * in, and allowed to change calendars. Fails with what the user has to do
 * first — before a request is put to them that could only fail.
 */
export const googleAccountForCalendars = (
  accountId: string,
): Effect.Effect<Account, CalendarChangeError, AccountRepo | TokenStore> =>
  Effect.gen(function* () {
    const account = yield* (yield* AccountRepo).get(accountId);
    if (account?.provider !== 'google' || account.status !== 'ok') {
      return yield* CalendarChangeError.make({
        message: 'Sign in to this Google account first.',
        reason: 'needsSignIn',
      });
    }
    const tokens = yield* (yield* TokenStore).get(account.id);
    if (tokens !== null && !grantsCalendarManagement(tokens.scopes)) {
      return yield* notAllowedToChange(account.email);
    }
    return account;
  }).pipe(
    Effect.catchTag('SqlError', (error) =>
      Effect.fail(CalendarChangeError.make({ message: error.message, reason: 'failed' })),
    ),
  );

export const createCalendar = (
  target: NewCalendarTarget,
): Effect.Effect<
  NewCalendar,
  CalendarChangeError,
  | AccountRepo
  | AppleCalendarClient
  | DeviceSettingsRepo
  | GoogleCalendarClient
  | SyncEngine
  | TokenStore
> =>
  Effect.gen(function* () {
    const engine = yield* SyncEngine;
    if (target.kind === 'apple') {
      yield* appleNameFree(target.title);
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
    const account = yield* googleAccountForCalendars(target.accountId);
    const created = yield* (yield* GoogleCalendarClient)
      .insertCalendar({ accountId: account.id, summary: target.title })
      .pipe(
        Effect.catchTag('InsufficientScopeError', () =>
          Effect.fail(notAllowedToChange(account.email)),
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
      (error): error is Exclude<typeof error, CalendarChangeError> =>
        !Schema.is(CalendarChangeError)(error),
      (error) =>
        Effect.fail(CalendarChangeError.make({ message: errorMessage(error), reason: 'failed' })),
    ),
  );
