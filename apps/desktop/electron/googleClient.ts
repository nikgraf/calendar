import { readFileSync } from 'node:fs';
import {
  GcalCalendarListEntry,
  GcalEvent,
  GcalPerson,
  GcalTask,
  GcalTaskList,
  GuestNotifications,
  type TokenStore,
} from '@calendar/google';
import {
  googleFixtureLayer,
  makeFixtureSignIn,
  seedFixtureAccounts,
} from '@calendar/sync/testing/googleFixture';
import {
  type LiveAccountSeed,
  liveWireLayer,
  seedLiveAccount,
} from '@calendar/sync/testing/liveGoogle';
import { Effect, Layer, Schema } from 'effect';
import { FetchHttpClient, type HttpClient } from 'effect/http';
import { unansweredSignIn } from './auth/loopbackFlow.ts';
import { safeStorageTokenStore } from './tokens/safeStorageStore.ts';

/** The fixture file's shape: `GoogleFixture`. */
const GoogleFixtureFile = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      contactsEnabled: Schema.optional(Schema.Boolean),
      email: Schema.String,
      id: Schema.String,
      signedOut: Schema.optional(Schema.Boolean),
      tasksEnabled: Schema.Boolean,
    }),
  ),
  calendars: Schema.optional(Schema.Array(GcalCalendarListEntry)),
  events: Schema.optional(Schema.Record(Schema.String, Schema.Array(GcalEvent))),
  people: Schema.optional(Schema.Array(GcalPerson)),
  signIn: Schema.optional(
    Schema.Struct({
      displayName: Schema.optional(Schema.String),
      email: Schema.String,
      failsFirst: Schema.optional(Schema.Boolean),
      waits: Schema.optional(Schema.Boolean),
    }),
  ),
  taskLists: Schema.optional(Schema.Array(GcalTaskList)),
  tasks: Schema.optional(Schema.Record(Schema.String, Schema.Array(GcalTask))),
});

/** The live seed file's shape: `LiveAccountSeed`. */
const LiveSeedFile = Schema.Struct({
  contactsEnabled: Schema.Boolean,
  email: Schema.String,
  refreshToken: Schema.String,
  tasksEnabled: Schema.Boolean,
});

/** The file at `path`, of the shape `schema` says; any other stops the launch, as no JSON does. */
const readJson = <S extends Schema.Constraint>(schema: S, path: string): S['Type'] => {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  Schema.asserts(schema, value);
  return value;
};

const fixture = () => {
  const path = process.env['CALENDAR_GOOGLE_FIXTURE'];
  return process.env['CALENDAR_GOOGLE'] === 'fixture' && path
    ? readJson(GoogleFixtureFile, path)
    : undefined;
};

/**
 * `CALENDAR_GOOGLE=live` + `CALENDAR_GOOGLE_LIVE=<json>`: the live e2e
 * suite's account — real wire, a memory token store holding its refresh
 * token (the file lives in the run's temp userData dir and dies with it),
 * guest mail muted. The OAuth client comes from GOOGLE_DESKTOP_CLIENT_ID
 * as always.
 */
const live = (): LiveAccountSeed | undefined => {
  const path = process.env['CALENDAR_GOOGLE_LIVE'];
  return process.env['CALENDAR_GOOGLE'] === 'live' && path
    ? readJson(LiveSeedFile, path)
    : undefined;
};

const googleFixture = fixture();
const googleLive = live();

/**
 * The Google wire: fetch plus the safeStorage token store, or — with
 * `CALENDAR_GOOGLE=fixture` — the in-process fake API and a token store
 * that already holds a token for every signed-in fixture account, so e2e
 * can watch queued writes push and temp ids get swapped without a Google
 * account; or, with `CALENDAR_GOOGLE=live`, the real API signed in as the
 * live test account.
 */
export const desktopGoogleLayer: Layer.Layer<HttpClient.HttpClient | TokenStore> = googleFixture
  ? googleFixtureLayer(googleFixture)
  : googleLive
    ? Layer.mergeAll(liveWireLayer(googleLive), Layer.succeed(GuestNotifications, 'none'))
    : Layer.mergeAll(safeStorageTokenStore, FetchHttpClient.layer);

/** Upserts the fixture's or the live account rows; a no-op otherwise. */
export const seedDesktopGoogleAccounts = googleFixture
  ? seedFixtureAccounts(googleFixture)
  : googleLive
    ? seedLiveAccount(googleLive)
    : Effect.void;

/**
 * Under `CALENDAR_GOOGLE=fixture`, what "Add Google Account" signs in
 * instead of opening the browser (the setup e2e spec); undefined
 * otherwise, and the real loopback flow runs. With the fixture's `waits`
 * each one stays open, as in a browser tab nobody answers.
 */
export const desktopFixtureSignIn = googleFixture
  ? googleFixture.signIn?.waits === true
    ? () => unansweredSignIn
    : makeFixtureSignIn(googleFixture)
  : undefined;
