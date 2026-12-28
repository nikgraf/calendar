import {
  makeDirectBackendClient,
  mapToBackendError,
  Temporal,
  type AddAccountParams,
  type BackendClient,
  type BackendHandlers,
} from '@calendar/core';
import { forwardingReactivity, reposLayer, runMigrations } from '@calendar/db';
import {
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleOAuthConfig,
  GoogleTasksClient,
  GuestNotifications,
  TokenManager,
} from '@calendar/google';
import {
  addGoogleAccount,
  answerInvitations,
  AppleCalendarEvents,
  backgroundRefresh,
  commonBackendHandlers,
  type CommonBackendServices,
  DeviceContacts,
  EventMutations,
  googleRequestCountsLayer,
  type InvitationAnswer,
  LocalNotifications,
  makeSyncKicker,
  Mirrors,
  PlatformSettings,
  SearchIndex,
  SyncEngine,
  SyncInterval,
  SyncPaces,
  UNPACED,
} from '@calendar/sync';
import { layer as sqliteLayer } from '@effect/sql-sqlite-react-native/SqliteClient';
import Constants from 'expo-constants';
import { AFTER_FIRST_UNLOCK, deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { Duration, Effect, Layer, ManagedRuntime, Schema } from 'effect';
import { FetchHttpClient } from 'effect/http';
import {
  googleFixtureLayer,
  makeFixtureSignIn,
  seedFixtureAccounts,
} from '@calendar/sync/testing/googleFixture';
import { liveWireLayer, seedLiveAccount } from '@calendar/sync/testing/liveWire';
import { googleFixture } from '../e2e/fixtures/google.ts';
import { signInWithGoogle } from './googleAuth.ts';
import { makeKeychainTokenStore } from './tokenStore.ts';
import { iosNotificationSink } from './notifications.ts';
import { iosContactsClient, iosContactsLayer } from './contactsClient.ts';
import { iosAppleCalendarClient, iosAppleCalendarLayer } from './appleCalendarClient.ts';
import { iosGeoLayer } from './geoClient.ts';
import { iosRemindersClient, iosRemindersLayer } from './remindersClient.ts';
import { startupFailureText, type StartupFailureText } from './startupFailureText.ts';

class OAuthNotConfiguredError extends Schema.TaggedError<
  OAuthNotConfiguredError,
  { readonly brand: unique symbol }
>()('OAuthNotConfiguredError', { message: Schema.String }) {}

export const iosClientId: string | undefined = (
  Constants.expoConfig?.extra as { googleIosClientId?: string } | undefined
)?.googleIosClientId;

/** iOS Keychain-backed TokenStore (expo-secure-store); see `tokenStore.ts`. */
const secureTokenStore = makeKeychainTokenStore({
  delete: (key) => deleteItemAsync(key),
  get: (key) => getItemAsync(key),
  set: (key, value) => setItemAsync(key, value, { keychainAccessible: AFTER_FIRST_UNLOCK }),
});

const invalidationListeners = new Set<(keys: ReadonlyArray<unknown>) => void>();

/** Streams backend invalidation keys to the UI atom runtime (in-process). */
export const subscribeInvalidations = (
  listener: (keys: ReadonlyArray<unknown>) => void,
): (() => void) => {
  invalidationListeners.add(listener);
  return () => invalidationListeners.delete(listener);
};

const dbLayer = reposLayer.pipe(
  Layer.provideMerge(Layer.effectDiscard(runMigrations)),
  Layer.provideMerge(sqliteLayer({ filename: 'calendar.db' })),
  Layer.provideMerge(
    forwardingReactivity((keys) => {
      for (const listener of invalidationListeners) {
        listener(keys);
      }
    }),
  ),
);

// Metro inlines EXPO_PUBLIC_* at bundle time: with `fixture` (CI's Metro)
// the Google wire is the in-process fake API with a signed-in fixture
// account, so the Maestro flows exercise Google paths without a real
// account. The fixture module is tiny and inert otherwise.
const useGoogleFixture = process.env['EXPO_PUBLIC_CALENDAR_GOOGLE'] === 'fixture';

// `live` (the nightly live suite's Metro): the real API signed in as the
// live test account. Its refresh token was minted by the desktop OAuth
// client, so that client (id + secret) refreshes it here, not the iOS one.
// Every value is inlined into this dev bundle — CI and local runs only,
// never an EAS update. Guest mail is muted and the poll shortened so a
// flow can watch a pull land.
const useGoogleLive = process.env['EXPO_PUBLIC_CALENDAR_GOOGLE'] === 'live';
const liveSeed = {
  contactsEnabled: false,
  email: process.env['EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_EMAIL'] ?? '',
  refreshToken: process.env['EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_REFRESH_TOKEN'] ?? '',
  tasksEnabled: true,
};
const liveClientSecret = process.env['EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_CLIENT_SECRET'];
const syncIntervalMs = Number(process.env['EXPO_PUBLIC_CALENDAR_SYNC_INTERVAL_MS']);

const platformLayer = Layer.mergeAll(
  useGoogleFixture
    ? googleFixtureLayer(googleFixture)
    : useGoogleLive
      ? Layer.mergeAll(liveWireLayer(liveSeed), Layer.succeed(GuestNotifications, 'none'))
      : Layer.mergeAll(secureTokenStore, FetchHttpClient.layer),
  useGoogleLive
    ? GoogleOAuthConfig.layer({
        clientId: process.env['EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_CLIENT_ID'] ?? 'unconfigured',
        ...(liveClientSecret ? { clientSecret: liveClientSecret } : {}),
      })
    : GoogleOAuthConfig.layer({ clientId: iosClientId ?? 'unconfigured' }),
  // The live suite's shorter poll, which asks Google for everything each time.
  syncIntervalMs > 0
    ? Layer.mergeAll(
        Layer.succeed(SyncInterval, Duration.millis(syncIntervalMs)),
        Layer.succeed(SyncPaces, UNPACED),
      )
    : Layer.empty,
);

// The mirrors sit above the engine: they write under its gate and react to its passes.
const appLayer = Mirrors.layer.pipe(
  Layer.provideMerge(SyncEngine.layer),
  Layer.provideMerge(EventMutations.layer),
  // Above the Apple read path: the scheduler plans from it.
  Layer.provideMerge(LocalNotifications.layer({ timeZone: () => Temporal.Now.timeZoneId() })),
  // Search reads stored rows and the Apple read path.
  Layer.provideMerge(SearchIndex.layer),
  Layer.provideMerge(AppleCalendarEvents.layer),
  Layer.provideMerge(iosAppleCalendarLayer),
  Layer.provideMerge(GoogleCalendarClient.layer),
  Layer.provideMerge(GoogleTasksClient.layer),
  Layer.provideMerge(GooglePeopleClient.layer),
  Layer.provideMerge(iosRemindersLayer),
  Layer.provideMerge(DeviceContacts.layer),
  Layer.provideMerge(iosContactsLayer),
  Layer.provideMerge(iosGeoLayer),
  Layer.provideMerge(TokenManager.layer),
  // Above the database it writes to: every answer from Google is counted for the diagnostics.
  Layer.provideMerge(googleRequestCountsLayer),
  Layer.provideMerge(dbLayer),
  Layer.provideMerge(platformLayer),
  Layer.provideMerge(iosNotificationSink),
  // iOS keeps no settings outside the database.
  Layer.provideMerge(PlatformSettings.none),
);

const runtime = ManagedRuntime.make(appLayer);

const fixtureSignIn = makeFixtureSignIn(googleFixture);

const signIn = (options: AddAccountParams) =>
  Effect.gen(function* () {
    // The fake API (e2e bundles): the fixture's account, no sign-in sheet.
    if (useGoogleFixture) {
      return yield* fixtureSignIn(options);
    }
    if (!iosClientId) {
      return yield* OAuthNotConfiguredError.make({
        message:
          'Google OAuth is not configured. Set the iOS OAuth client id ' +
          '(expo.extra.googleIosClientId in apps/ios/app.json, or the dev ' +
          "variant's in apps/ios/app.config.js) and rebuild.",
      });
    }
    const grant = yield* signInWithGoogle(iosClientId, options);
    return yield* (yield* TokenManager).exchangeCode(grant);
  });

const handlers: BackendHandlers<CommonBackendServices | TokenManager> = {
  ...commonBackendHandlers,

  addAccount: (options) => addGoogleAccount(options, signIn, () => crypto.randomUUID()),
};

const directClient = makeDirectBackendClient(handlers, runtime.contextEffect);

// Permission belongs to the device, not the database runtime. Ask first so
// an initialization failure cannot prevent the OS prompt. After a grant,
// the backend still provisions/syncs the account or refreshes contacts;
// failures there must reach the UI instead of being mistaken for denial.
export const backendClient: BackendClient = {
  ...directClient,
  connectAppleCalendar: () =>
    mapToBackendError(iosAppleCalendarClient.requestAccess).pipe(
      Effect.flatMap((granted) =>
        granted ? directClient.connectAppleCalendar(undefined) : Effect.succeed({ granted: false }),
      ),
    ),
  connectContacts: () =>
    mapToBackendError(iosContactsClient.requestAccess).pipe(
      Effect.flatMap((granted) =>
        granted ? directClient.connectContacts(undefined) : Effect.succeed({ granted: false }),
      ),
    ),
  connectReminders: () =>
    mapToBackendError(iosRemindersClient.requestAccess).pipe(
      Effect.flatMap((granted) =>
        granted ? directClient.connectReminders(undefined) : Effect.succeed({ granted: false }),
      ),
    ),
};

/** What runs once the runtime is up: the seeds of test bundles, then sync, the schedule and the mirrors. */
const startServices = Effect.gen(function* () {
  if (useGoogleFixture) {
    yield* seedFixtureAccounts(googleFixture);
  }
  if (useGoogleLive) {
    yield* seedLiveAccount(liveSeed);
  }
  const engine = yield* SyncEngine;
  yield* engine.start;
  yield* (yield* LocalNotifications).start;
  yield* (yield* Mirrors).start;
});

/**
 * Startup's answer, once per launch. "Try again" on the error screen
 * remounts the tabs, whose `StartupGate` calls startSync: it gets the
 * same answer, the services' `start`s run once anyway, and the fixture
 * and live seeds do not run again.
 */
let started: Promise<StartupFailureText | null> | undefined;

/**
 * Starts the services and answers whether the backend started: null, or
 * what to show in place of the tabs. Building the runtime opens and
 * migrates the database, so a database this build refuses ends it here.
 * The runtime keeps a failed build: every read fails the same way, and
 * only a new launch tries again. Never rejects.
 */
export const startSync = (): Promise<StartupFailureText | null> => {
  started ??= runtime.context().then(
    () => {
      runtime.runPromise(startServices).catch(() => {
        // Same reasoning as kickSync: a failed start must not surface as an
        // unhandled rejection; the engine logs its own failures.
      });
      return null;
    },
    (error: unknown) => startupFailureText(error),
  );
  return started;
};

// Immediate refresh when the app returns to the foreground; queued
// changes backing off go out with it too (requestSyncNow).
export const kickSync = makeSyncKicker(() =>
  runtime.runPromise(Effect.flatMap(SyncEngine, (engine) => engine.requestSyncNow)),
);

/**
 * The background task's pass: a bounded pull, then the notification
 * schedule, then a bounded mirror pass. iOS may end the task at any time,
 * so the pull gets 20 s, the schedule refresh runs regardless, and the
 * mirrors get what a steady state needs (a first fill is foreground work).
 */
export const runBackgroundRefresh = (): Promise<void> =>
  runtime.runPromise(backgroundRefresh('20 seconds', '20 seconds'));

/**
 * Answers given with an invitation notification's buttons: queued, then
 * synced within 20 s — about what iOS grants an app woken for a button —
 * and the answered notifications cleared (`answerInvitations`).
 */
export const runInvitationAnswers = (answers: ReadonlyArray<InvitationAnswer>): Promise<void> =>
  runtime.runPromise(answerInvitations(answers, '20 seconds'));

/** Refreshes the OS notification schedule now — on return to the foreground, next to kickSync. */
export const runLocalNotifications = (): void => {
  runtime.runPromise(Effect.flatMap(LocalNotifications, (reminders) => reminders.run)).catch(() => {
    // run() never fails; a runtime that is not up yet must not surface here.
  });
};
