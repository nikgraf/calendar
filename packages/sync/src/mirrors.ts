import { AppleCalendarClient, type AppleCalendarClientShape } from '@calendar/apple-calendar';
import {
  buildMirrorCopies,
  errorMessage,
  failureText,
  MIRROR_MAX_MONTHS,
  type MirrorCalendarRef,
  type MirrorDefinition,
  type MirrorOp,
  type MirrorPreview,
  type MirrorReason,
  type MirrorStatus,
  mirrorTag,
  mirrorRefKey,
  type MirrorView,
  mirrorWindow,
  msUntilNextMidnight,
  planMirror,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  DeviceSettingsRepo,
  EventRepo,
  PendingOpRepo,
  SyncStateRepo,
  TaskRepo,
} from '@calendar/db';
import {
  ACCOUNTS_KEY,
  CALENDARS_KEY,
  deviceSettingsKey,
  EVENTS_KEY,
  SYNC_STATE_KEY,
  TASKLISTS_KEY,
  TASKS_KEY,
} from '@calendar/db/keys';
import { GoogleCalendarClient, TokenStore } from '@calendar/google';
import {
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Schema,
  type Scope,
  Semaphore,
  Stream,
} from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { SyncEngine } from './engine.ts';
import {
  appleMirrorDestination,
  type DestinationRef,
  googleMirrorDestination,
  type MirrorDestination,
} from './mirrorDestination.ts';
import {
  MIRROR_FRESHNESS_MS,
  type MirrorBlock,
  mirrorGate,
  resolveMirror,
  resolveMirrorDestination,
  type ResolvedCalendar,
} from './mirrorResolve.ts';
import {
  DEFAULT_MIRROR_LOCAL,
  type MirrorLocal,
  MIRRORS_KEY,
  MirrorSaveError,
  mirrorStatusOf,
  readMirrorLocals,
  readMirrors,
  removeMirror,
  saveMirror,
  updateMirrorLocal,
} from './mirrorSettings.ts';
import { loadMirrorItems } from './mirrorSources.ts';
import { type CalendarChangeError, createCalendar, type NewCalendarTarget } from './newCalendar.ts';
import { makeTrigger } from './trigger.ts';

/**
 * Keeps every mirror's destination in step with its sources. A run is a
 * reconcile: what should exist is computed from the sources, what exists
 * is read from the destination, and the difference is written. Nothing is
 * remembered about which copy belongs to which source — the destination
 * is the state — so any device can run a mirror, a run that was cut off
 * simply runs again, and two devices running the same mirror agree.
 *
 * Its own service, like LocalNotifications: the engine stays free of it,
 * and it reacts to what the engine and the user change.
 */

/** A source lost this share of its copies at once: hold on before believing it. */
const LARGE_REMOVAL_SHARE = 0.3;
const LARGE_REMOVAL_MIN = 10;
/** How long a large removal waits. EventKit never says whether iCloud has caught up. */
const LARGE_REMOVAL_WAIT_MS = 10 * 60_000;
/** The same write made this many times within a day means something keeps undoing it. */
const REWRITE_LIMIT = 3;
const JOURNAL_WINDOW_MS = 24 * 60 * 60_000;
/** A plan is acted on for this long, then made again from fresh reads. */
const PLAN_LIFETIME_MS = 60_000;
/** Writes per plan: one Apple batch, a minute of paced Google writes. */
const WRITES_PER_PLAN = 200;
const DAY_MS = 24 * 60 * 60_000;
const CHANGE_DEBOUNCE = '3 seconds';
const HEARTBEAT_MS = 30 * 60_000;

/** Reasons that clear by themselves; the rest need the user. */
const WAITING: ReadonlySet<MirrorReason> = new Set<MirrorReason>([
  'accountSignedOut',
  'appleUnavailable',
  'destinationMissing',
  'error',
  'largeRemoval',
  'sourceMissing',
  'syncing',
  'unsyncedChanges',
]);

export interface MirrorsShape {
  /** A new calendar to mirror into: in a Google account, or in the device's default Apple account. */
  readonly createCalendar: (
    target: NewCalendarTarget,
  ) => Effect.Effect<MirrorCalendarRef, CalendarChangeError>;
  readonly list: Effect.Effect<ReadonlyArray<MirrorView>>;
  /** What a definition would write, saved or not. Reads only. */
  readonly preview: (definition: MirrorDefinition) => Effect.Effect<MirrorPreview>;
  /**
   * Forgets a mirror on this device, first deleting its copies from the
   * destination when asked. Another device that still runs the mirror
   * will write them again.
   */
  readonly remove: (id: string, removeCopies: boolean) => Effect.Effect<void, MirrorSaveError>;
  /**
   * One pass over every mirror. `force` skips the large-removal wait (the
   * user's "Run now"); `budget` bounds the pass for a background launch.
   * Never fails.
   */
  readonly run: (options?: {
    readonly budget?: Duration.Input | undefined;
    readonly force?: boolean | undefined;
  }) => Effect.Effect<void>;
  readonly save: (definition: MirrorDefinition) => Effect.Effect<MirrorView, MirrorSaveError>;
  /** Switches a mirror on or off on this device; switching it on clears a pause. */
  readonly setEnabled: (id: string, enabled: boolean) => Effect.Effect<void>;
  /**
   * Starts reacting, once: to changes, to finished sync passes, and on a
   * slow heartbeat. They run in the layer's scope and stop when it closes.
   */
  readonly start: Effect.Effect<void>;
}

type Services =
  | AccountRepo
  | AppleCalendarClient
  | CalendarRepo
  | DeviceSettingsRepo
  | EventRepo
  | GoogleCalendarClient
  | PendingOpRepo
  | SyncEngine
  | SyncStateRepo
  | TaskRepo
  | TokenStore;

/**
 * What the rewrite journal counts: a create or update of a copy with a
 * given content. Deletes are not counted. When a definition change leaves
 * a destination empty, nothing can carry the new revision, and a device
 * still on the old definition writes the excluded copies back until its
 * own creates trip its breaker; the device that is right must keep
 * deleting them, not pause alongside it.
 */
const refName = (ref: MirrorDefinition['destination']): string =>
  ref.kind === 'google' ? (ref.title ?? ref.calendarId) : ref.title;

const journalKey = (op: MirrorOp<unknown>): string | undefined =>
  op.kind === 'create' || op.kind === 'update'
    ? `${op.copy.keyHash}:${op.copy.contentHash}`
    : undefined;

const pruneJournal = (
  journal: MirrorLocal['journal'],
  nowMs: number,
): Record<string, readonly [number, number]> =>
  Object.fromEntries(
    Object.entries(journal ?? {}).filter(([, [, at]]) => nowMs - at < JOURNAL_WINDOW_MS),
  );

const setStatus = (mirrorId: string, status: MirrorStatus, extra: Partial<MirrorLocal> = {}) =>
  updateMirrorLocal(mirrorId, (local) => ({ ...local, ...extra, status }));

const blockedStatus = (
  block: MirrorBlock,
  previous: MirrorStatus | undefined,
  copies = previous?.copies ?? 0,
): MirrorStatus => ({
  copies,
  ...(block.detail === undefined ? {} : { detail: block.detail }),
  ...(previous?.lastRunAt === undefined ? {} : { lastRunAt: previous.lastRunAt }),
  pending: 0,
  reason: block.reason,
  state: WAITING.has(block.reason) ? 'waiting' : 'paused',
});

/** What `make` needs: the services, and the layer's scope its loops run in. */
type MakeServices = Reactivity | Scope.Scope | Services;

const make: Effect.Effect<MirrorsShape, never, MakeServices> = Effect.gen(function* () {
  // The layer's: the change counter below and the loops `start` forks stop when it closes.
  const scope = yield* Effect.scope;
  const reactivity = yield* Reactivity;
  const apple: AppleCalendarClientShape = yield* AppleCalendarClient;
  const context = yield* Effect.context<Services>();
  // One pass at a time: every trigger calls run(), and two passes over one
  // destination would each plan from the same reads and write twice.
  const gate = Semaphore.makeUnsafe(1);

  // Whether anything a mirror reads changed since its last complete run.
  // The engine reports every finished pass, most of which bring nothing;
  // without this each one would expand months of events again.
  let generation = 0;
  const clean = new Map<
    string,
    { readonly generation: number; readonly rev: number; readonly today: string }
  >();
  // Counted from the moment the service exists, started or not: a run
  // must never take a mirror for clean because nobody was listening.
  const CHANGE_KEYS = [
    ACCOUNTS_KEY,
    CALENDARS_KEY,
    EVENTS_KEY,
    TASKLISTS_KEY,
    TASKS_KEY,
    deviceSettingsKey(MIRRORS_KEY),
  ];
  yield* Effect.forkIn(
    reactivity.stream(CHANGE_KEYS, Effect.void).pipe(
      Stream.drop(1),
      Stream.runForEach(() => Effect.sync(() => (generation += 1))),
    ),
    scope,
  );

  const destinationOf = (resolved: ResolvedCalendar): Effect.Effect<MirrorDestination> =>
    resolved.provider === 'google'
      ? googleMirrorDestination(resolved.account, resolved.calendar).pipe(Effect.provide(context))
      : Effect.succeed(appleMirrorDestination(apple, resolved.calendar));

  /** One mirror, one plan. Resolves to whether writes are left for another plan. */
  const runOne = (
    definition: MirrorDefinition,
    local: MirrorLocal,
    options: { readonly deadlineMs: number; readonly force: boolean },
  ) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      // Paused by the breaker: only switching it on again clears that.
      if (local.status?.reason === 'rewriteLoop') {
        return false;
      }
      const block = (found: MirrorBlock) =>
        Effect.as(setStatus(definition.id, blockedStatus(found, local.status)), false);

      const resolved = yield* resolveMirror(definition);
      if ('block' in resolved) {
        return yield* block(resolved.block);
      }
      // A newer definition was seen on the copies before: nothing changes
      // that except this device getting the newer definition itself.
      if ((local.newestRev ?? 0) > definition.updatedAt) {
        return yield* block({ reason: 'newerDefinition' });
      }
      const gated = yield* mirrorGate(resolved.value, now);
      if (gated !== undefined) {
        return yield* block(gated);
      }
      const window = mirrorWindow(definition, now);
      const known = clean.get(definition.id);
      if (
        !options.force &&
        known?.generation === generation &&
        known.rev === definition.updatedAt &&
        known.today === window.today &&
        local.status?.state === 'upToDate'
      ) {
        return false;
      }
      const seenAt = generation;

      const destination = yield* destinationOf(resolved.value.destination);
      const items = yield* loadMirrorItems(definition, resolved.value.sources, window, apple);
      const desired = buildMirrorCopies(definition, items, window);
      const actual = yield* destination.read(window.startUtc - DAY_MS, window.endUtc + DAY_MS);
      const tag = mirrorTag(definition.id);
      const plan = planMirror({
        actual,
        desired,
        nowMs: now,
        rev: definition.updatedAt,
        tag,
        window,
      });
      if (plan.foreign > 0) {
        return yield* block({ reason: 'otherMirror' });
      }
      const newestRev = Math.max(plan.newestRev, local.newestRev ?? 0);
      if (newestRev > definition.updatedAt) {
        yield* setStatus(
          definition.id,
          blockedStatus({ reason: 'newerDefinition' }, local.status),
          { newestRev },
        );
        return false;
      }

      // A large share of the copies would go, and not because the
      // definition changed: a source may only look empty (a device still
      // loading iCloud). Hold on; if it still holds later, believe it.
      const large =
        plan.removals > Math.max(LARGE_REMOVAL_MIN, LARGE_REMOVAL_SHARE * plan.present) &&
        plan.newestRev === definition.updatedAt;
      const brakeSince = large ? (local.brakeSince ?? now) : undefined;
      if (large && !options.force && now - (brakeSince ?? now) < LARGE_REMOVAL_WAIT_MS) {
        yield* setStatus(
          definition.id,
          blockedStatus({ reason: 'largeRemoval' }, local.status, plan.present),
          { brakeSince },
        );
        return false;
      }

      const journal = pruneJournal(local.journal, now);
      const ops = plan.ops.slice(0, WRITES_PER_PLAN);
      const rewrites = (op: MirrorOp<unknown>): number => {
        const key = journalKey(op);
        return key === undefined ? 0 : (journal[key]?.[0] ?? 0);
      };
      if (ops.some((op) => rewrites(op) >= REWRITE_LIMIT - 1)) {
        yield* Effect.logWarning('mirror: a copy keeps being rewritten; pausing', {
          mirror: tag,
        });
        yield* setStatus(definition.id, blockedStatus({ reason: 'rewriteLoop' }, local.status), {
          journal,
        });
        return false;
      }

      const result =
        ops.length === 0
          ? { applied: 0, failedIndices: [], processed: 0, rateLimited: false }
          : yield* destination.apply(
              ops,
              { rev: definition.updatedAt, tag, timeZone: definition.timeZone },
              Math.min(options.deadlineMs, now + PLAN_LIFETIME_MS),
            );
      // A copy already carries a newer definition: the writes stopped
      // there (see the Google insert path), and this device stands back.
      if (result.newestRev !== undefined && result.newestRev > definition.updatedAt) {
        yield* setStatus(
          definition.id,
          blockedStatus({ reason: 'newerDefinition' }, local.status),
          {
            journal,
            newestRev: result.newestRev,
          },
        );
        return false;
      }
      const failed = new Set(result.failedIndices);
      ops.slice(0, result.processed).forEach((op, index) => {
        const key = journalKey(op);
        if (key !== undefined && !failed.has(index)) {
          journal[key] = [(journal[key]?.[0] ?? 0) + 1, now];
        }
      });
      const pending = plan.ops.length - result.applied;
      const status: MirrorStatus =
        pending === 0
          ? { copies: desired.length, lastRunAt: now, pending: 0, state: 'upToDate' }
          : { copies: plan.present, lastRunAt: now, pending, state: 'copying' };
      // Counts only: a log line never carries a title.
      if (result.applied > 0) {
        yield* Effect.logInfo('mirror: wrote copies', {
          applied: result.applied,
          mirror: tag,
          pending,
        });
      }
      const { brakeSince: _released, ...rest } = local;
      yield* updateMirrorLocal(definition.id, (current) => ({
        ...rest,
        enabled: current.enabled,
        journal,
        newestRev,
        status,
      }));
      if (pending === 0 && result.applied === 0) {
        clean.set(definition.id, {
          generation: seenAt,
          rev: definition.updatedAt,
          today: window.today,
        });
      }
      // Go again only when this plan made progress, every attempted write
      // landed (a refused one would be refused again) and Google is not
      // asking for a pause.
      return pending > 0 && result.applied > 0 && failed.size === 0 && !result.rateLimited;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          yield* Effect.logWarning('mirror run failed', { cause: String(cause).slice(0, 300) });
          const failure = String(cause);
          const reason: MirrorReason = failure.includes('AppleCalendar')
            ? 'appleUnavailable'
            : 'error';
          yield* Effect.ignore(setStatus(definition.id, blockedStatus({ reason }, local.status)));
          return false;
        }),
      ),
    );

  /**
   * The Google calendars and task lists the enabled mirrors read or write
   * go to the engine: `mirrorGate` trusts only what was pulled within
   * `MIRROR_FRESHNESS_MS`, and a quiet scope is asked less often than
   * that on its own (pacing.ts).
   */
  const keepSourcesFresh = Effect.gen(function* () {
    const locals = yield* readMirrorLocals;
    const calendars: Array<{ readonly accountId: string; readonly calendarId: string }> = [];
    const taskAccounts = new Set<string>();
    for (const definition of yield* readMirrors) {
      if (!(locals[definition.id]?.enabled ?? false)) {
        continue;
      }
      const resolved = yield* resolveMirror(definition);
      if ('block' in resolved) {
        continue;
      }
      for (const source of [...resolved.value.sources, resolved.value.destination]) {
        if (source.provider === 'google') {
          calendars.push({ accountId: source.account.id, calendarId: source.calendar.id });
        } else if (source.provider === 'googleTasks') {
          taskAccounts.add(source.account.id);
        }
      }
    }
    yield* (yield* SyncEngine).keepFresh({
      calendars,
      taskAccounts: [...taskAccounts],
      withinMs: MIRROR_FRESHNESS_MS,
    });
  });

  const pass = (options: {
    readonly budget?: Duration.Input | undefined;
    readonly force: boolean;
  }) =>
    Effect.gen(function* () {
      // Not in a background launch: naming a calendar the cut-short pull
      // did not reach asks for another pass, with no bound on its time,
      // and the mirrors would wait behind it past their budget.
      if (options.budget === undefined) {
        yield* keepSourcesFresh;
      }
      const started = yield* Clock.currentTimeMillis;
      const deadlineMs =
        options.budget === undefined
          ? Number.MAX_SAFE_INTEGER
          : started + Duration.toMillis(Duration.fromInputUnsafe(options.budget));
      for (const { id } of yield* readMirrors) {
        // Plan after plan until the mirror is done or the time is up.
        for (;;) {
          // Read for every plan: a save does not wait for the pass, and a
          // field switched off meanwhile must not be written by the rest of it.
          const definition = (yield* readMirrors).find((mirror) => mirror.id === id);
          const local = (yield* readMirrorLocals)[id] ?? DEFAULT_MIRROR_LOCAL;
          if (
            definition === undefined ||
            !local.enabled ||
            (yield* Clock.currentTimeMillis) >= deadlineMs
          ) {
            break;
          }
          const more = yield* runOne(definition, local, { deadlineMs, force: options.force });
          if (!more) {
            break;
          }
          yield* Effect.yieldNow;
        }
      }
    });

  const run: MirrorsShape['run'] = (options) =>
    gate
      .withPermits(1)(pass({ budget: options?.budget, force: options?.force ?? false }))
      .pipe(
        Effect.provide(context),
        Effect.catchCause((cause) =>
          Effect.logWarning('mirrors pass failed', { cause: String(cause).slice(0, 300) }),
        ),
      );

  /**
   * Deletes everything a mirror ever wrote into its destination — not
   * just its window: the oldest copy is as old as the mirror, the newest
   * as far ahead as a mirror can reach.
   *
   * Every read follows a refresh that succeeded, and the mirror is
   * forgotten only when such a read finds no copy: one whose answer was
   * lost is on Google and in no row until a pull brings it. A refresh
   * that fails ends the removal with the mirror kept. Each round deletes
   * at least one copy or fails, so it cannot go round on a refused write.
   */
  const removeCopiesOf = (definition: MirrorDefinition) =>
    Effect.gen(function* () {
      const available = Effect.gen(function* () {
        const resolved = yield* resolveMirrorDestination(definition);
        return 'block' in resolved
          ? yield* MirrorSaveError.make({
              message: `The copies in ${refName(definition.destination)} could not be removed: that calendar is not available on this device.`,
            })
          : resolved.value;
      });
      const resolved = yield* available;
      const destination = yield* destinationOf(resolved);
      const now = yield* Clock.currentTimeMillis;
      const reach = (MIRROR_MAX_MONTHS + 2) * 31 * DAY_MS;
      const tag = mirrorTag(definition.id);
      const stamp = { rev: definition.updatedAt, tag, timeZone: definition.timeZone };
      const google = resolved.provider === 'google';
      for (;;) {
        yield* destination.refresh.pipe(
          Effect.catch((error) =>
            Effect.andThen(
              Effect.logWarning('mirror: could not read the destination before removing', {
                cause: failureText(error).slice(0, 300),
                mirror: tag,
              }),
              // What Google answered says what helps: a connection, a sign-in, a while.
              MirrorSaveError.make({
                message: `The copies in ${refName(definition.destination)} could not be removed. ${errorMessage(error)}`,
              }),
            ),
          ),
        );
        const mine = (yield* destination.read(
          google ? 0 : now - reach,
          google ? Number.MAX_SAFE_INTEGER : now + reach,
        )).filter((actual) => actual.marker.tag === tag);
        if (mine.length === 0) {
          // A calendar that went between the refresh and the read took its
          // rows along: empty then says nothing of the copies.
          yield* available;
          return;
        }
        const batch = mine
          .slice(0, WRITES_PER_PLAN)
          .map((actual): MirrorOp<DestinationRef> => ({ actual, kind: 'delete' }));
        const result = yield* destination.apply(batch, stamp, Number.MAX_SAFE_INTEGER);
        if (result.applied === 0) {
          return yield* MirrorSaveError.make({
            message: 'The copies could not be removed right now. Try again in a moment.',
          });
        }
      }
    });

  const views = Effect.gen(function* () {
    const locals = yield* readMirrorLocals;
    return (yield* readMirrors).map((definition): MirrorView => ({
      definition,
      enabled: locals[definition.id]?.enabled ?? false,
      status: mirrorStatusOf(locals[definition.id]),
    }));
  });

  // A request for a pass: one runs at a time and one more waits, however
  // many switches, saves and starts ask meanwhile.
  const { request: kick } = yield* makeTrigger('mirrors pass', run());

  // Cached: a second call joins the first and starts nothing more.
  const start: Effect.Effect<void> = yield* Effect.cached(
    Effect.gen(function* () {
      // Something a mirror reads changed: sources, calendars, accounts, a definition.
      const changed = reactivity.stream(CHANGE_KEYS, Effect.void).pipe(
        Stream.drop(1),
        Stream.debounce(CHANGE_DEBOUNCE),
        Stream.runForEach(() => run()),
      );
      // A sync pass finished: nothing may have changed, but a mirror
      // that was waiting for fresh data can go now.
      const synced = reactivity.stream([SYNC_STATE_KEY], Effect.void).pipe(
        Stream.drop(1),
        Stream.debounce(CHANGE_DEBOUNCE),
        Stream.runForEach(() => run()),
      );
      // The heartbeat covers what no key reports — above all the day
      // turning over in a mirror's zone, which moves every open task.
      const heartbeat = Effect.forever(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const zones = (yield* readMirrors).map((mirror) => mirror.timeZone);
          const untilMidnight = Math.min(
            HEARTBEAT_MS,
            ...zones.map((zone) => msUntilNextMidnight(zone, now) + 2000),
          );
          yield* Effect.sleep(Duration.millis(untilMidnight));
          generation += 1;
          yield* run();
        }).pipe(
          Effect.provide(context),
          Effect.catchCause(() => Effect.sleep(Duration.millis(HEARTBEAT_MS))),
        ),
      );
      yield* Effect.forkIn(changed, scope);
      yield* Effect.forkIn(synced, scope);
      yield* Effect.forkIn(heartbeat, scope);
      yield* kick;
    }),
  );

  const service: MirrorsShape = {
    // The editor's next line picks the new calendar's row, which
    // createCalendar syncs in before it returns.
    createCalendar: (target) =>
      createCalendar(target).pipe(
        Effect.map((created): MirrorCalendarRef =>
          created.kind === 'apple'
            ? { kind: 'apple', source: created.source, title: created.title }
            : {
                calendarId: created.calendarId,
                email: created.email,
                kind: 'google',
                title: created.title,
              },
        ),
        Effect.provide(context),
      ),

    list: views.pipe(
      Effect.provide(context),
      Effect.orElseSucceed(() => []),
    ),

    preview: (definition) =>
      Effect.gen(function* () {
        const resolved = yield* resolveMirror(definition);
        if ('block' in resolved) {
          return { blocked: resolved.block, copies: 0, otherEvents: 0, samples: [] };
        }
        const now = yield* Clock.currentTimeMillis;
        const window = mirrorWindow(definition, now);
        const destination = yield* destinationOf(resolved.value.destination);
        const items = yield* loadMirrorItems(definition, resolved.value.sources, window, apple);
        const desired = buildMirrorCopies(definition, items, window);
        const upcoming = desired.filter((copy) => copy.endUtc >= now);
        return {
          copies: desired.length,
          otherEvents: yield* destination.countOrdinary(window.startUtc, window.endUtc),
          samples: (upcoming.length > 0 ? upcoming : desired).slice(0, 3).map((copy) => ({
            allDay: copy.allDay,
            ...(copy.description === undefined ? {} : { description: copy.description }),
            ...(copy.endDate === undefined ? {} : { endDate: copy.endDate }),
            endUtc: copy.endUtc,
            ...(copy.location === undefined ? {} : { location: copy.location }),
            ...(copy.startDate === undefined ? {} : { startDate: copy.startDate }),
            startUtc: copy.startUtc,
            title: copy.title,
          })),
        };
      }).pipe(
        Effect.provide(context),
        Effect.catchCause((): Effect.Effect<MirrorPreview> =>
          Effect.succeed({
            blocked: { reason: 'error' },
            copies: 0,
            otherEvents: 0,
            samples: [],
          }),
        ),
      ),

    remove: (id, removeCopies) =>
      gate
        .withPermits(1)(
          Effect.gen(function* () {
            const definition = (yield* readMirrors).find((mirror) => mirror.id === id);
            if (definition !== undefined && removeCopies) {
              yield* removeCopiesOf(definition);
            }
            yield* removeMirror(id);
            clean.delete(id);
          }),
        )
        .pipe(
          Effect.provide(context),
          Effect.catchIf(
            (error): error is Exclude<typeof error, MirrorSaveError> =>
              !Schema.is(MirrorSaveError)(error),
            () =>
              Effect.fail(
                MirrorSaveError.make({
                  message: 'The copies could not be removed right now. Try again in a moment.',
                }),
              ),
          ),
        ),

    run,

    save: (definition) =>
      Effect.gen(function* () {
        const store = Effect.gen(function* () {
          const savedAt = yield* Clock.currentTimeMillis;
          const saved = yield* saveMirror(definition, savedAt);
          // A mirror made here runs here; one that arrives by import stays
          // off until it is switched on.
          const local = yield* updateMirrorLocal(saved.id, (current) =>
            current === DEFAULT_MIRROR_LOCAL ? { enabled: true } : current,
          );
          return { local, saved };
        });
        const stored = Effect.map(readMirrors, (mirrors) =>
          mirrors.find((mirror) => mirror.id === definition.id),
        );
        // A mirror that moves to another calendar takes its copies out of
        // the old one first; nothing would ever reach them there again.
        const move = Effect.gen(function* () {
          const previous = yield* stored;
          // Deleted while this waited for its turn: saving would bring it back.
          if (previous === undefined) {
            return yield* MirrorSaveError.make({ message: 'This mirror has been deleted.' });
          }
          yield* removeCopiesOf(previous);
          return yield* store;
        });
        const previous = yield* stored;
        const moves =
          previous !== undefined &&
          mirrorRefKey(previous.destination) !== mirrorRefKey(definition.destination);
        const { local, saved } = yield* moves ? gate.withPermits(1)(move) : store;
        yield* kick;
        return { definition: saved, enabled: local.enabled, status: mirrorStatusOf(local) };
      }).pipe(
        Effect.provide(context),
        Effect.catchIf(
          (error): error is Exclude<typeof error, MirrorSaveError> =>
            !Schema.is(MirrorSaveError)(error),
          (error) => Effect.fail(MirrorSaveError.make({ message: errorMessage(error) })),
        ),
      ),

    setEnabled: (id, enabled) =>
      Effect.gen(function* () {
        // Switching on starts clean: no pause, no journal of old rewrites.
        yield* updateMirrorLocal(id, (local) =>
          enabled ? { enabled, newestRev: local.newestRev } : { ...local, enabled },
        );
        clean.delete(id);
        if (enabled) {
          yield* kick;
        }
      }).pipe(Effect.provide(context), Effect.ignore),

    start,
  };
  return service;
});

export class Mirrors extends Context.Service<Mirrors, MirrorsShape>()('@calendar/sync/mirrors') {
  static readonly layer: Layer.Layer<Mirrors, never, Reactivity | Services> =
    Layer.effect(Mirrors)(make);
}
