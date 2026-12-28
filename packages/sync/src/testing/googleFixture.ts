import { Account, TokenSet } from '@calendar/core';
import { AccountRepo } from '@calendar/db';
import {
  type GcalCalendarListEntry,
  type GcalEvent,
  type GcalPerson,
  type GcalTask,
  type GcalTaskList,
  GOOGLE_SCOPES,
  googleScopes,
  signInFailed,
  type SignInFailedError,
  TokenStore,
} from '@calendar/google';
import { Clock, Effect, Layer } from 'effect';
import type { HttpClient } from 'effect/http';
import type { SqlError } from 'effect/sql/SqlError';
import type { SignInResult } from '../addAccount.ts';
import { FakeGoogle } from './fakeGoogle.ts';

/**
 * A Google account and its server-side data for an app running against
 * the in-process fake (desktop `CALENDAR_GOOGLE=fixture`, iOS
 * `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture`). Only the account rows are
 * seeded locally; calendars, lists and tasks arrive through the normal
 * first sync, so the app exercises the same pull and push paths as
 * against Google itself — including the temp-id swap after a task
 * create.
 */
export interface GoogleFixture {
  readonly accounts: ReadonlyArray<{
    /** Sync the account's People contacts (and so its birthdays). */
    readonly contactsEnabled?: boolean | undefined;
    readonly email: string;
    readonly id: string;
    /**
     * Listed but never signed in here, as an import leaves an account:
     * seeded `reauth_required` with no token, so no pass syncs it.
     */
    readonly signedOut?: boolean | undefined;
    readonly tasksEnabled: boolean;
  }>;
  readonly calendars?: ReadonlyArray<GcalCalendarListEntry> | undefined;
  /** Events per calendar id, as Google would list them (the fake assigns etags). */
  readonly events?: Readonly<Record<string, ReadonlyArray<GcalEvent>>> | undefined;
  /** Saved contacts, served to every account whose contacts are on. */
  readonly people?: ReadonlyArray<GcalPerson> | undefined;
  /**
   * Who "Add Google Account" signs in: never seeded, so a spec can start
   * with no account and sign one in through the setup. Absent: the first
   * fixture account again (signed in in place, as a reconnect is).
   */
  readonly signIn?:
    | {
        readonly displayName?: string | undefined;
        readonly email: string;
        /** The app's first sign-in fails as it does without a connection; the next goes through. */
        readonly failsFirst?: boolean | undefined;
        /** On the Mac each sign-in waits, as for a browser tab nobody answers, until Cancel or the next one ends it. */
        readonly waits?: boolean | undefined;
      }
    | undefined;
  readonly taskLists?: ReadonlyArray<GcalTaskList> | undefined;
  /** Tasks per list id; `due` as RFC 3339 midnight UTC, like the API. */
  readonly tasks?: Readonly<Record<string, ReadonlyArray<GcalTask>>> | undefined;
}

/** A token the real TokenManager accepts without ever refreshing. */
const FIXTURE_TOKENS = TokenSet.make({
  accessToken: 'fixture-token',
  expiresAt: Date.UTC(2999, 0, 1),
  refreshToken: 'fixture-refresh',
  scopes: GOOGLE_SCOPES,
});

export const fakeGoogleFrom = (fixture: GoogleFixture): FakeGoogle => {
  const fake = new FakeGoogle({
    calendars: fixture.calendars ?? [],
    live: true,
    people: fixture.people ?? [],
    taskLists: fixture.taskLists ?? [],
  });
  for (const [calendarId, events] of Object.entries(fixture.events ?? {})) {
    for (const event of events) {
      fake.putEvent(calendarId, event);
    }
  }
  for (const [listId, tasks] of Object.entries(fixture.tasks ?? {})) {
    for (const task of tasks) {
      fake.putTask(listId, task);
    }
  }
  return fake;
};

/**
 * The fake as the app's HttpClient plus a token store that already holds
 * a token for every signed-in fixture account: the real TokenManager,
 * request core and clients run unchanged, only the wire is faked.
 */
export const googleFixtureLayer = (
  fixture: GoogleFixture,
): Layer.Layer<HttpClient.HttpClient | TokenStore> =>
  Layer.mergeAll(
    fakeGoogleFrom(fixture).httpLayer,
    TokenStore.layerMemoryWith(
      fixture.accounts
        .filter((account) => account.signedOut !== true)
        .map((account) => [account.id, FIXTURE_TOKENS] as const),
    ),
  );

/**
 * Upserts the fixture's account rows (idempotent; run before the engine
 * starts), stamped in the fixture's order: accounts list by creation, and
 * the header's avatar is the first one's.
 */
export const seedFixtureAccounts = (
  fixture: GoogleFixture,
): Effect.Effect<void, SqlError, AccountRepo> =>
  Effect.gen(function* () {
    const accounts = yield* AccountRepo;
    const now = yield* Clock.currentTimeMillis;
    for (const [index, entry] of fixture.accounts.entries()) {
      const existing = yield* accounts.get(entry.id);
      yield* accounts.upsert(
        Account.make({
          contactsEnabled: entry.contactsEnabled ?? false,
          createdAt: existing?.createdAt ?? now + index,
          email: entry.email,
          id: entry.id,
          provider: 'google',
          status: entry.signedOut === true ? 'reauth_required' : 'ok',
          tasksEnabled: entry.tasksEnabled,
        }),
      );
    }
  });

export type FixtureSignIn = (options: {
  readonly contacts?: boolean | undefined;
  readonly loginHint?: string | undefined;
  readonly tasks?: boolean | undefined;
}) => Effect.Effect<SignInResult, SignInFailedError>;

/**
 * A sign-in against the fixture, for `addAccount` under the
 * fake API: a reconnect (`loginHint`) signs that address in, otherwise
 * the fixture's `signIn` account or its first one. The tokens carry the
 * scopes the sign-in asked for, so an unticked Tasks or Contacts box gives
 * an account without them, as Google's consent would. One per app, made once: it
 * remembers the failure `failsFirst` asks for.
 */
export const makeFixtureSignIn = (fixture: GoogleFixture): FixtureSignIn => {
  let fails = fixture.signIn?.failsFirst === true;
  return ({ contacts = true, loginHint, tasks = true }) =>
    Effect.suspend(() => {
      if (fails) {
        fails = false;
        return Effect.fail(signInFailed('unreachable', 'the fixture fails its first sign-in'));
      }
      const email =
        loginHint ?? fixture.signIn?.email ?? fixture.accounts[0]?.email ?? 'fixture@example.com';
      return Effect.succeed({
        profile: {
          ...(fixture.signIn?.email === email && fixture.signIn.displayName
            ? { displayName: fixture.signIn.displayName }
            : {}),
          email,
        },
        tokens: TokenSet.make({
          ...FIXTURE_TOKENS,
          scopes: [...googleScopes({ contacts, tasks })],
        }),
      });
    });
};
