import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { AccountRepo, PendingOpRepo, reposLayer, runMigrations } from '@calendar/db';
import {
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  type TokenManager,
  TokenStore,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { Clock, Effect, Layer, ManagedRuntime, Scheduler } from 'effect';
import type { HttpClient } from 'effect/http';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { afterAll, afterEach, expect, inject } from 'vite-plus/test';
import { appleCalendarServicesLayer } from '../appleCalendarEvents.ts';
import { SyncEngine } from '../engine.ts';
import { EventMutations } from '../mutations.ts';
import { FakeGoogle } from '../testing/fakeGoogle.ts';
import {
  LIVE_ACCOUNT_ID,
  type LiveGoogleConfig,
  liveGoogleConfigFromEnv,
  liveGoogleLayer,
  makeScratchRuntime,
  seedLiveAccount,
} from '../testing/liveGoogle.ts';
import { redactSecrets } from '../testing/liveRedact.ts';
import { LiveScratchError } from '../testing/liveScratchRest.ts';
import {
  OtherDevice,
  type OtherDeviceError,
  type OtherDeviceShape,
} from '../testing/otherDevice.ts';

/**
 * The Google scenarios (`*.live.ts`): what the app does against Google,
 * written once and run twice — against the in-process fake under
 * `pnpm test`, against the dedicated live account under `GOOGLE_LIVE=1`.
 * Each file gets one Google (`googleScenario`), each test a fresh app on
 * it (`engine`), and a test acts behind the app's back as `OtherDevice`.
 * The helpers below keep assertions date-independent and tolerant of what
 * other tests and runs left in the account. See
 * docs/google-sync-and-testing.md.
 */

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A whole hour at least `hours` out — never in today's past, never a DST literal. */
export const hoursFromNow = (hours: number): number =>
  Math.ceil(Date.now() / HOUR) * HOUR + hours * HOUR;

/** `YYYY-MM-DD` `days` from now (UTC — Google task dues are date-only UTC midnight). */
export const isoDay = (days: number): string =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

/** Every title a scenario writes carries the run tag, so leftovers are attributable. */
export const titleFor = (config: LiveGoogleConfig, name: string): string =>
  `live-${config.runTag}-${name}`;

/**
 * A fresh app on `google` (its wire and tokens): an in-memory database,
 * the real Google clients, request core, engine and mutations, the Apple
 * and on-device seams stubbed as unavailable, and the other device.
 */
const engineOver = (google: Layer.Layer<HttpClient.HttpClient | TokenManager | TokenStore>) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('scenario'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('scenario'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(OtherDevice.layer),
    Layer.provideMerge(google),
  );

export interface GoogleScenario {
  /** [main, second] — the second is the move destination. */
  readonly calendars: ReadonlyArray<string>;
  readonly config: LiveGoogleConfig;
  /** An app on this file's Google: each test it is provided to builds a fresh one. */
  readonly engine: ReturnType<typeof engineOver>;
  /** Which Google answers: the in-process fake, or the live test account. */
  readonly kind: 'fake' | 'live';
  readonly lists: ReadonlyArray<string>;
  /** The other device outside a test's app (beforeAll/afterAll). */
  readonly run: <A, E>(effect: Effect.Effect<A, E, OtherDevice>) => Promise<A>;
}

/** The fake's account: `local-0` is a run tag's shape, so titles read as the live run's do. */
const FAKE_CONFIG: LiveGoogleConfig = {
  clientId: 'fake-client',
  email: 'scenario@example.com',
  guestEmail: 'guest-local-0@example.com',
  refreshToken: 'fake-refresh',
  runTag: 'local-0',
};

/**
 * One fake per file, like the live run's one account: what a test leaves
 * stays for the next, and each test asserts only on its own ids. `live`
 * stamps task writes with the wall clock, as the app's watermark needs.
 */
const fakeScenario = (): GoogleScenario => {
  const calendars = [
    'scenario-main@group.calendar.google.com',
    'scenario-second@group.calendar.google.com',
  ];
  const lists = ['scenario-tasks', 'scenario-tasks-2'];
  const google = new FakeGoogle({
    calendars: [
      { accessRole: 'owner', id: FAKE_CONFIG.email, primary: true, summary: FAKE_CONFIG.email },
      ...calendars.map((id) => ({ accessRole: 'owner', id, summary: id })),
    ],
    live: true,
    organizerEmail: FAKE_CONFIG.email,
    taskLists: lists.map((id) => ({ id, title: id })),
  });
  const runtime = ManagedRuntime.make(OtherDevice.layer.pipe(Layer.provideMerge(google.layer)));
  // A scenario judges the app by the fake only where the fake answers as
  // Google was seen to: a step that needs an unrecorded answer runs on
  // Google alone (`scenario.kind === 'live'`, or `skipIf(scenario.kind ===
  // 'fake')` for a whole test), saying which answer.
  afterEach(() => {
    expect([...google.unverified.splice(0), ...google.goneWithExceptions.splice(0)]).toEqual([]);
  });
  afterAll(async () => {
    await runtime.dispose();
  });
  return {
    calendars,
    config: FAKE_CONFIG,
    engine: engineOver(Layer.merge(google.layer, TokenStore.layerMemoryWith([]))),
    kind: 'fake',
    lists,
    run: (effect) => runtime.runPromise(effect),
  };
};

/**
 * The live account, with this run's shared scratch calendars and lists
 * (created once by globalSetup.ts — Google caps calendar creation per day).
 */
const liveScenario = (): GoogleScenario => {
  const config = liveGoogleConfigFromEnv();
  const runtime = makeScratchRuntime(config);
  const { calendars, lists } = inject('liveScratch');
  afterAll(async () => {
    await runtime.dispose();
  });
  return {
    calendars,
    config,
    engine: engineOver(liveGoogleLayer(config)),
    kind: 'live',
    lists,
    run: (effect) => runtime.runPromise(effect),
  };
};

/** This file's Google: the live account under `GOOGLE_LIVE=1`, the fake otherwise. */
export const googleScenario = (): GoogleScenario =>
  process.env['GOOGLE_LIVE'] ? liveScenario() : fakeScenario();

/** Keeps the current fiber from yielding, so the drain's worker cannot run in between. */
export const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

/**
 * Seeds the account, runs the first pass and checks the token still works
 * — on Google, a dead refresh token would otherwise fail every assertion
 * with an unrelated message.
 */
export const bootstrap = (
  config: LiveGoogleConfig,
  options: { readonly contactsEnabled?: boolean } = {},
) =>
  Effect.gen(function* () {
    yield* seedLiveAccount({
      contactsEnabled: options.contactsEnabled ?? false,
      email: config.email,
      tasksEnabled: true,
    });
    const engine = yield* SyncEngine;
    const mutations = yield* EventMutations;
    const otherDevice = yield* OtherDevice;
    yield* engine.syncAll;
    const account = yield* (yield* AccountRepo).get(LIVE_ACCOUNT_ID);
    if (account?.status !== 'ok') {
      return yield* Effect.die(
        new Error(
          `the live account is '${account?.status}' after the first pass — the refresh token ` +
            'no longer works; mint a new one with `node scripts/google-live-token.mjs --write`',
        ),
      );
    }
    return { engine, mutations, otherDevice };
  });

export const pendingOps = Effect.flatMap(PendingOpRepo, (repo) => repo.listAll);

/**
 * Drains the queue the way the app eventually does: Google answers a
 * burst of writes with 403 rateLimitExceeded, the op goes into backoff
 * (30 s, then 60 s), and a later drain lands it. Keeps draining until only
 * parked ops (412s waiting for a choice) are left; after two minutes it
 * fails with what never landed and why.
 */
export const drain = (mutations: { readonly processPendingOps: Effect.Effect<void> }) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + 120_000;
    yield* mutations.processPendingOps;
    for (;;) {
      const waiting = (yield* pendingOps).filter((op) => op.conflictAt === undefined);
      if (waiting.length === 0) {
        return;
      }
      const now = yield* Clock.currentTimeMillis;
      if (now >= deadline) {
        const lines = waiting.map(
          (op) =>
            `  ${op.kind} ${op.eventId}: ${op.attempts} attempt(s), next in ` +
            `${Math.max(0, Math.round((op.nextAttemptAt - now) / 1000))} s, last error: ` +
            redactSecrets(op.lastError ?? 'none', []).text,
        );
        return yield* Effect.die(
          new Error(`drain gave up after two minutes; still queued:\n${lines.join('\n')}`),
        );
      }
      yield* Effect.sleep('5 seconds');
      yield* mutations.processPendingOps;
    }
  });

/**
 * Re-runs a pass until `check` holds: Google's `updated` stamps can lag
 * the write that set them, and the tasks watermark filters on them.
 */
export const syncUntil = <E, R>(
  engine: { readonly syncAll: Effect.Effect<void> },
  check: Effect.Effect<boolean, E, R>,
  tries = 4,
): Effect.Effect<boolean, E, R> =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < tries; attempt++) {
      yield* engine.syncAll;
      if (yield* check) {
        return true;
      }
      yield* Effect.sleep('2 seconds');
    }
    return false;
  });

export const httpStatus = (error: OtherDeviceError): number | undefined =>
  error.cause instanceof LiveScratchError ? error.cause.status : undefined;

/**
 * How Google answers `events.get` for an event we deleted: `cancelled`
 * (the documented tombstone) or an `http 404`/`410`. Pins the answer.
 */
export const deletedStatus = (
  google: OtherDeviceShape,
  calendarId: string,
  eventId: string,
): Effect.Effect<string> =>
  google.getEvent(calendarId, eventId).pipe(
    Effect.map((event) => event.status ?? 'confirmed'),
    Effect.catchTags({
      OtherDeviceError: (error) => Effect.succeed(`http ${httpStatus(error)}`),
      ReauthRequiredError: () => Effect.succeed('reauth'),
      TokenRefreshError: () => Effect.succeed('reauth'),
    }),
  );

export const GONE = new Set(['cancelled', 'http 404', 'http 410']);
