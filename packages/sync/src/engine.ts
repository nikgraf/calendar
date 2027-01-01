import {
  type CalendarInfo,
  EventRecord,
  eventsScope,
  type GoogleBirthday,
  type GoogleContact,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  type PendingOp,
  REJECTED_KEEP_MS,
  SyncState,
  type TaskRecord,
  tasksScope,
  type Account,
} from '@calendar/core';
import {
  AccountRepo,
  BirthdayRepo,
  CalendarRepo,
  ContactRepo,
  DeviceSettingsRepo,
  EventRepo,
  PendingOpRepo,
  RejectedChangeRepo,
  SyncStateRepo,
  TaskRepo,
} from '@calendar/db';
import {
  GOOGLE_BIRTHDAYS_CALENDAR_ID,
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  mapGcalCalendar,
  mapGcalEvent,
  mapGcalTask,
  mapGcalTaskList,
  mapPersonBirthday,
  mapPersonContacts,
  type GcalEvent,
  type GcalPeoplePage,
  type GoogleRequestError,
  NotFoundError,
} from '@calendar/google';
import {
  AppleCalendarClient,
  type AppleCalendarError,
  mapAppleCalendar,
} from '@calendar/apple-calendar';
import {
  mapReminder,
  mapReminderList,
  RemindersClient,
  type RemindersError,
} from '@calendar/reminders';
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Schedule,
  type Scope,
  Semaphore,
  Stream,
} from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { AppleCalendarEvents, deviceTimeZone } from './appleCalendarEvents.ts';
import { applyPendingVisibility as applyImportedVisibility } from './importedVisibility.ts';
import { readRemovedCalendars, writeRemovedCalendars } from './deviceSettings.ts';
import { EventMutations } from './mutations.ts';
import { makeHeldEvents } from './heldEvents.ts';
import { makeHeldTasks } from './heldTasks.ts';
import {
  afterPull,
  afterWrite,
  type Asked,
  CALENDAR_LIST_SCOPE,
  DEFAULT_SYNC_PACES,
  isDue,
  NEVER_ASKED,
  type Pace,
  type Pulled,
  scopesOfOp,
  type SyncPacesShape,
  TASKS_PACE_SCOPE,
} from './pacing.ts';
import {
  makeApplyTaskOrder,
  readTaskOrder,
  taskOrderEntry,
  type TaskOrderEntry,
} from './taskOrder.ts';
import { holdPulledExceptions, settlePulledSeries } from './takenExceptions.ts';
import { cancelledOverrideTombstone } from './tombstone.ts';
import { makeTrigger } from './trigger.ts';

/** Google's list has named a deleted calendar for up to six minutes (live/calendarList.live.ts). */
const REMOVED_CALENDAR_MS = 15 * 60_000;
/** updatedMin has no tombstone guarantees forever — reconcile fully daily. */
const TASKS_FULL_PASS_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * sync_state scope holding, as its sync_token, the list's own `updated`
 * at the last read of its order.
 */
const taskOrderScope = (taskListId: string): string => `taskOrder:${taskListId}`;
/** sync_state scope for the Apple mirror: lastSyncAt is the delta stamp. */
const REMINDERS_SCOPE = 'reminders';
/** sync_state scope stamping the Apple Calendar calendar-list mirror. */
const APPLE_CALENDARS_SCOPE = 'appleCalendars';
/** People API tiers, each on its own sync token (scope) and cache rows (is_other). */
const CONTACT_TIERS: ReadonlyArray<{ readonly isOther: boolean; readonly scope: string }> = [
  { isOther: false, scope: 'contacts:connections' },
  { isOther: true, scope: 'contacts:other' },
];
/** EKEventStoreChanged arrives in bursts (iCloud sync, our own writes). */
const REMINDERS_CHANGE_DEBOUNCE = '1 second';
/**
 * The watermark comes from the local clock but filters Google's `updated`
 * stamps: local time running ahead would open a blind window between the
 * two. Rewinding a minute closes it; re-reading the overlap is harmless
 * because upserts are idempotent.
 */
const WATERMARK_LAG_MS = 60_000;
export const SYNC_INTERVAL = '90 seconds';
/**
 * How often `start` runs a pass. A reference rather than a constant so the
 * live e2e suites (desktop `CALENDAR_SYNC_INTERVAL_MS`, iOS
 * `EXPO_PUBLIC_CALENDAR_SYNC_INTERVAL_MS`) can watch a pull land within
 * a test's timeout; nothing else overrides it. Which Google scopes a
 * timed pass asks is `SyncPaces`'s.
 */
export const SyncInterval = Context.Reference<Duration.Input>('sync/SyncInterval', {
  defaultValue: () => SYNC_INTERVAL,
});
/**
 * How long a quiet calendar, the task lists and the contacts wait between
 * pulls (pacing.ts). The suites that override `SyncInterval` set it to
 * `UNPACED`, so every pass asks everything as their waits expect.
 */
export const SyncPaces = Context.Reference<SyncPacesShape>('sync/SyncPaces', {
  defaultValue: () => DEFAULT_SYNC_PACES,
});

export type SyncError = AppleCalendarError | GoogleRequestError | RemindersError | SqlError;

/** One account's scope, as the key of what is known of its pulls. */
const paceKey = (accountId: string, scope: string): string => `${accountId}\n${scope}`;

/** One account in one pass: whether it reads everything, and the scopes its queued changes write to. */
interface PassAt {
  readonly account: Account;
  readonly everything: boolean;
  readonly held: ReadonlySet<string>;
}

const TRANSIENT_RETRIES = 5;

/**
 * A request that never reached Google (offline, DNS, a refused
 * connection: an ApiUnavailableError without a status) gets one quick
 * retry for a blip, then the pass ends. Five spaced retries held the sync
 * gate for half a minute per Google account while offline, and the
 * Reminders pass and the iOS background budget waited behind it; the next
 * poll, wake or reconnect tries again.
 */
const TRANSPORT_RETRIES = 1;

/**
 * Retries rate limits and transient availability failures with jittered
 * exponential backoff — except that a 429's Retry-After, when Google
 * sends one, is the wait (it used to be parsed and then ignored).
 */
const withTransientRetry = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => {
  const attempt = (n: number): Effect.Effect<A, E, R> =>
    Effect.catchIf(
      effect,
      (error): error is E =>
        error._tag === 'RateLimitedError' || error._tag === 'ApiUnavailableError',
      (error) => {
        const unreached =
          error._tag === 'ApiUnavailableError' &&
          (!('status' in error) || error.status === undefined);
        if (n >= (unreached ? TRANSPORT_RETRIES : TRANSIENT_RETRIES)) {
          return Effect.fail(error);
        }
        const retryAfterMs =
          'retryAfterMs' in error && typeof error.retryAfterMs === 'number'
            ? error.retryAfterMs
            : undefined;
        const backoffMs = 1000 * 2 ** n * (0.5 + Math.random());
        return Effect.andThen(
          Effect.sleep(Duration.millis(retryAfterMs ?? backoffMs)),
          attempt(n + 1),
        );
      },
    );
  return attempt(0);
};

export interface SyncEngineShape {
  /**
   * The app just deleted this Google calendar, or left it. Google's list
   * goes on naming it for minutes, so passes leave it out until then.
   */
  readonly calendarRemoved: (calendar: {
    readonly accountId: string;
    readonly calendarId: string;
  }) => Effect.Effect<void, SqlError>;
  /**
   * Runs `effect` while no sync pass does, and holds the next pass off
   * until it is done. A calendar mirror writes its Google copies and their
   * rows under it: a pull landing in between would put a just-deleted copy
   * back, or a just-written one back to its old state, until the next pass.
   * Never call `syncAll` from inside it.
   */
  readonly exclusive: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /**
   * The Google calendars, and the accounts whose task lists, that must
   * never be older than `withinMs` on this device, whatever their pace: a
   * calendar mirror trusts only what was pulled a moment ago. Replaces
   * what was asked before; an empty answer lets every scope go quiet.
   */
  readonly keepFresh: (fresh: {
    readonly calendars: ReadonlyArray<{ readonly accountId: string; readonly calendarId: string }>;
    readonly taskAccounts: ReadonlyArray<string>;
    readonly withinMs: number;
  }) => Effect.Effect<void>;
  /**
   * Reads one Google calendar's events now, whatever its pace, and fails
   * with what the pull failed with: the caller learns from the outcome,
   * not from a stamp, whether the rows show what Google holds. A calendar
   * mirror asks before it removes its copies. Like a pass's pull of that
   * calendar it waits for a running pass, holds the queue's drain, sends
   * what was queued meanwhile, flags a signed-out account and has the
   * calendars listed again after a 404. One that is no longer stored fails
   * as not found and is not read. Never call it from inside `exclusive`.
   */
  readonly pullCalendar: (
    account: Account,
    calendar: CalendarInfo,
  ) => Effect.Effect<void, SyncError>;
  /**
   * Asks for a pass without waiting for it: one runs at a time, and
   * however many ask while it runs get one more pass after it. It pushes
   * queued changes, reads Apple's stores and asks Google for the scopes
   * that are due (a new account's all are).
   */
  readonly requestSync: Effect.Effect<void>;
  /**
   * `requestSync` for a pass the user caused — the app came back, the
   * machine woke, an account reconnected: queued changes waiting out a
   * backoff (up to 30 minutes) are made due first, so they go in it
   * rather than sit it out, and every Google scope not asked within its
   * pace's shortest wait is asked, however quiet it was; one asked more
   * recently is asked by the first pass after that wait. The timed pass
   * keeps the backoff and the pace.
   */
  readonly requestSyncNow: Effect.Effect<void>;
  /**
   * Starts the scheduler (a pass now and every 90 s, each asking Google
   * for the scopes that are due: pacing.ts) and the Apple change passes,
   * once: a later call does nothing. They run in the layer's scope and
   * stop when it closes.
   */
  readonly start: Effect.Effect<void>;
  /**
   * A pass over every account that asks Google for every scope, whatever
   * its pace; failures are logged, not thrown.
   */
  readonly syncAll: Effect.Effect<void>;
  /**
   * A pass with queued changes backing off made due first, as in
   * `requestSyncNow`, for a caller that waits for it: an invitation
   * answer that has to reach Google.
   */
  readonly syncNow: Effect.Effect<void>;
}

const make: Effect.Effect<
  SyncEngineShape,
  never,
  | AccountRepo
  | AppleCalendarClient
  | AppleCalendarEvents
  | BirthdayRepo
  | CalendarRepo
  | ContactRepo
  | DeviceSettingsRepo
  | EventMutations
  | EventRepo
  | GoogleCalendarClient
  | GooglePeopleClient
  | GoogleTasksClient
  | PendingOpRepo
  | RejectedChangeRepo
  | RemindersClient
  | SqlClient
  | Scope.Scope
  | SyncStateRepo
  | TaskRepo
> = Effect.gen(function* () {
  // The layer's: the loops `start` forks stop when it closes.
  const scope = yield* Effect.scope;
  const sql = yield* SqlClient;

  /**
   * Deletes the rows a full pass that began at `passStartedAt` did not
   * touch. It may have stamped them until now, or its own start when the
   * clock went back meanwhile (see `deleteStale`). One transaction: a row a
   * discard handed back between the clock and the delete counted as stamped
   * in the future, and went.
   */
  const sweep = (
    passStartedAt: number,
    deleteStale: (until: number) => Effect.Effect<void, SqlError>,
  ) =>
    sql.withTransaction(
      Effect.flatMap(Clock.currentTimeMillis, (now) => deleteStale(Math.max(passStartedAt, now))),
    );
  const mutations = yield* EventMutations;
  const client = yield* GoogleCalendarClient;
  const tasksClient = yield* GoogleTasksClient;
  const peopleClient = yield* GooglePeopleClient;
  const accountRepo = yield* AccountRepo;
  const birthdayRepo = yield* BirthdayRepo;
  const calendarRepo = yield* CalendarRepo;
  const contactRepo = yield* ContactRepo;
  const eventRepo = yield* EventRepo;
  const deviceSettingsRepo = yield* DeviceSettingsRepo;
  const pendingOpRepo = yield* PendingOpRepo;
  const rejectedChangeRepo = yield* RejectedChangeRepo;
  const taken = { eventRepo, pendingOpRepo };
  const taskRepo = yield* TaskRepo;
  const remindersClient = yield* RemindersClient;
  const appleCalendarClient = yield* AppleCalendarClient;
  const appleEvents = yield* AppleCalendarEvents;
  const syncStateRepo = yield* SyncStateRepo;
  const applyTaskOrder = makeApplyTaskOrder({ pendingOpRepo, taskRepo });
  const heldTasks = makeHeldTasks({ pendingOpRepo, taskRepo });
  const heldEvents = makeHeldEvents({ eventRepo, pendingOpRepo });
  const gate = Semaphore.makeUnsafe(1);
  // Pacing (pacing.ts): when each Google scope was last pulled and last
  // changed, and the scopes something needs fresher than their pace. In
  // memory: after a launch everything is due once.
  const paces = yield* SyncPaces;
  const pulls = new Map<string, Pulled>();
  let ceilings: ReadonlyMap<string, number> = new Map();
  // The scopes queued changes wrote to at the last pass (see syncPass).
  let heldLast: ReadonlySet<string> = new Set();
  // When more than the pace was last asked for (pacing.ts): a scope not
  // pulled since is read by whichever pass comes next.
  // Device clocks can repeat or go back between a pull and a failed request.
  // Compare their order independently of the timestamps used for pacing.
  let revision = 0;
  let asked: Asked = NEVER_ASKED;
  /**
   * Runs `pull`, which answers whether it brought anything, when its
   * scope is due: by its pace, because a queued change of ours writes to
   * it (`held`: the pull is what settles a write whose answer was lost),
   * or because it has no settled sync state — never pulled, emptied by a
   * calendar that came back or contacts that were dropped, or left by a
   * pull that failed or was cut short. A pull that fails records nothing:
   * what was due stays due, and so does what a full pass or a return to
   * the app asked for (`asked`).
   */
  const paced = <E>(
    at: PassAt,
    scope: string,
    pace: Pace,
    pull: Effect.Effect<boolean, E>,
  ): Effect.Effect<void, E | SqlError> =>
    Effect.gen(function* () {
      const key = paceKey(at.account.id, scope);
      const nowMs = yield* Clock.currentTimeMillis;
      // The task lists are paced as one and keep their states per list.
      const unsettled =
        scope !== TASKS_PACE_SCOPE &&
        (yield* syncStateRepo.get(at.account.id, scope))?.status !== 'idle';
      if (
        !unsettled &&
        !at.held.has(scope) &&
        !isDue({
          asked,
          ceilingMs: ceilings.get(key),
          everything: at.everything,
          nowMs,
          pace,
          pulled: pulls.get(key),
        })
      ) {
        return;
      }
      const through = revision;
      const changed = yield* pull;
      pulls.set(key, afterPull(pulls.get(key), nowMs, changed, through));
    });
  // Imported visibility parked for rows that had not synced yet is applied
  // after every calendar/list pass; the repos it needs are resolved here.
  const pendingVisibilityContext = yield* Effect.context<
    CalendarRepo | DeviceSettingsRepo | TaskRepo
  >();
  const applyPendingVisibility = (account: Account): Effect.Effect<void, SqlError> =>
    Effect.asVoid(Effect.provide(applyImportedVisibility(account), pendingVisibilityContext));

  /** Whether the app removed the calendar so lately that Google's list may still name it. */
  const removedLately: Effect.Effect<(accountId: string, calendarId: string) => boolean, SqlError> =
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const removed = yield* readRemovedCalendars(now);
      return (accountId: string, calendarId: string) => `${accountId}:${calendarId}` in removed;
    }).pipe(Effect.provideService(DeviceSettingsRepo, deviceSettingsRepo));

  /** The account's calendar list; answers whether Google sent an entry. */
  const syncCalendarList = (account: Account): Effect.Effect<boolean, SyncError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const state = yield* syncStateRepo.get(account.id, CALENDAR_LIST_SCOPE);
      // The palette is read once, and only by a pass that brings an entry
      // to color: a quiet incremental list names none, and asked for the
      // palette all the same at every pass.
      let palette: Effect.Success<ReturnType<typeof client.getColors>> | undefined;
      const readPalette = Effect.gen(function* () {
        palette ??= yield* withTransientRetry(client.getColors(account.id));
        return palette;
      });

      const previous = yield* calendarRepo.list(account.id);
      const previousVisibility = new Map(
        previous.map((calendar) => [calendar.id, calendar.isVisible]),
      );

      const runPass = (
        syncToken: string | null,
      ): Effect.Effect<
        { deletedIds: Array<string>; keptIds: Array<string>; nextSyncToken: string | null },
        SyncError
      > =>
        Effect.gen(function* () {
          const keptIds: Array<string> = [];
          const deletedIds: Array<string> = [];
          let pageToken: string | undefined;
          let nextSyncToken: string | null = null;
          let namesRemoved = false;

          do {
            const page = yield* withTransientRetry(
              client.listCalendars({
                accountId: account.id,
                pageToken,
                syncToken: syncToken ?? undefined,
              }),
            );
            // Before the transaction below, which must not wait on Google.
            const colors = (page.items ?? []).some(
              (entry) => !entry.deleted && entry.id !== GOOGLE_BIRTHDAYS_CALENDAR_ID,
            )
              ? yield* readPalette
              : undefined;
            const colorFromId = (colorId: string): string | undefined =>
              colors?.calendar?.[colorId]?.background;
            // Asked after the answer and stored in one transaction: a removal
            // is recorded before this and seen, or purges what this stored.
            yield* sql.withTransaction(
              Effect.gen(function* () {
                const wasRemoved = yield* removedLately;
                const upserts = [];
                for (const entry of page.items ?? []) {
                  // Birthdays render from the People API (with source and
                  // year); the read-only Birthdays calendar would show every
                  // one of them twice, so it is treated as deleted upstream.
                  if (entry.deleted || entry.id === GOOGLE_BIRTHDAYS_CALENDAR_ID) {
                    deletedIds.push(entry.id);
                    continue;
                  }
                  // From a replica that has not heard of the removal. No token is
                  // kept from such a list: a delta on it may never report the
                  // calendar gone.
                  if (wasRemoved(account.id, entry.id)) {
                    namesRemoved = true;
                    deletedIds.push(entry.id);
                    continue;
                  }
                  keptIds.push(entry.id);
                  upserts.push(
                    mapGcalCalendar(entry, {
                      accountEmail: account.email,
                      accountId: account.id,
                      colorFromId,
                      previousVisibility: previousVisibility.get(entry.id),
                    }),
                  );
                }
                yield* calendarRepo.upsertMany(upserts);
              }),
            );
            pageToken = page.nextPageToken;
            nextSyncToken = page.nextSyncToken ?? nextSyncToken;
          } while (pageToken !== undefined);

          return { deletedIds, keptIds, nextSyncToken: namesRemoved ? null : nextSyncToken };
        });

      // A 410 on the token falls back to a full list, and a full list never
      // reports a deletion: the purge below must know which pass ran, or
      // calendars removed meanwhile stay for good.
      let fullPass = !state?.syncToken;
      const result = yield* runPass(state?.syncToken ?? null).pipe(
        Effect.catchTag('SyncTokenExpiredError', () =>
          Effect.suspend(() => {
            fullPass = true;
            return runPass(null);
          }),
        ),
      );

      // A calendar we did not have starts from nothing: whatever events
      // scope a partially purged predecessor left behind (a crash between
      // the deletes) must not turn its first pass into an incremental one.
      const arrived = result.keptIds.filter((id) => !previousVisibility.has(id));
      yield* Effect.forEach(arrived, (id) => syncStateRepo.remove(account.id, eventsScope(id)), {
        concurrency: 1,
        discard: true,
      });

      // Calendars gone upstream take their event rows and their sync
      // state with them, in one transaction (CalendarRepo.purge): a
      // calendar that comes back (unhidden in Google) must list its
      // history again, not resume a token onto an empty table.
      if (!fullPass) {
        const gone = result.deletedIds.filter((id) => previousVisibility.has(id));
        yield* calendarRepo.purge(account.id, gone);
      } else {
        // Full pass: anything not seen no longer exists upstream. Compared
        // with what is stored now, not before the pass: a delta page that
        // landed before a 410 may have stored a calendar the full list no
        // longer has.
        const kept = new Set(result.keptIds);
        const stored = yield* calendarRepo.list(account.id);
        yield* calendarRepo.purge(
          account.id,
          stored.map((calendar) => calendar.id).filter((id) => !kept.has(id)),
        );
      }
      // Imported visibility for calendars that just arrived, over Google's
      // `selected` default.
      yield* applyPendingVisibility(account);

      yield* syncStateRepo.set(
        SyncState.make({
          accountId: account.id,
          lastFullSyncAt: fullPass ? now : (state?.lastFullSyncAt ?? now),
          lastSyncAt: now,
          scope: CALENDAR_LIST_SCOPE,
          status: 'idle',
          syncToken: result.nextSyncToken,
        }),
      );
      return result.keptIds.length > 0 || result.deletedIds.length > 0;
    });

  /** The events (series masters) queued moves take out of a calendar. */
  /**
   * The move each event of the account goes with next: its first queued
   * one. What a page reports of the event is of Google before that move,
   * or after it landed — never of a move queued behind it.
   */
  const nextMoves = (accountId: string) =>
    Effect.map(pendingOpRepo.listAll, (ops) => {
      const next = new Map<string, PendingOp>();
      for (const op of ops) {
        if (op.kind === 'move' && op.accountId === accountId && !next.has(op.eventId)) {
          next.set(op.eventId, op);
        }
      }
      return next;
    });

  const movesOutOf = (accountId: string, calendarId: string) =>
    Effect.map(
      pendingOpRepo.listAll,
      (ops) =>
        new Set(
          ops
            .filter(
              (op) =>
                op.kind === 'move' && op.accountId === accountId && op.calendarId === calendarId,
            )
            .map((op) => op.eventId),
        ),
    );

  /**
   * What a page brings for events a queued move holds, at the calendar
   * their rows are in (`records` are re-keyed to it): one a queued change
   * holds there takes it into its copy (`heldEvents.receive`; an exception
   * a change of its series holds off the table goes into that change,
   * `holdPulledExceptions`); a row only
   * the move holds takes it and stays as it was, pending — the move's
   * landing or its release hands it back to sync. An occurrence of the
   * series with no row yet (nothing here changed it; another device made
   * an exception of it, or cancelled it) gets one beside the series' rows,
   * pending like them: left out, it was lost once the move was given up,
   * the page's token being past it. No row for anything else is the
   * user's delete: nothing is written.
   */
  const showMoving = (accountId: string, calendarId: string, records: ReadonlyArray<EventRecord>) =>
    Effect.gen(function* () {
      // An exception that a queued change of the series holds off the
      // table (its delete, a cut, a new rule, new times) goes into that
      // change here too, as on a page of the series' own calendar: written
      // as a row, it showed past the user's own cut, or was lost to a
      // waiting delete's older copy.
      const kept = yield* holdPulledExceptions(taken, accountId, calendarId, records);
      const free = yield* heldEvents.receive(accountId, calendarId, kept);
      // The versions are the source calendar's, and the move gives the
      // event another etag: what waits behind it sends no If-Match, as
      // when the move was queued. Armed with the source's, a delete met a
      // 412 nobody caused once the move had landed, and asked the user.
      for (const record of kept) {
        yield* pendingOpRepo.setBaseEtag({ accountId, calendarId, eventId: record.id }, null);
      }
      for (const record of free) {
        const row = yield* eventRepo.getById(accountId, calendarId, record.id);
        if (row) {
          yield* eventRepo.upsertMany([
            EventRecord.make({ ...record, syncStatus: row.syncStatus }),
          ]);
          continue;
        }
        const seriesId = record.recurringEventId;
        if (
          seriesId !== undefined &&
          (yield* eventRepo.getById(accountId, calendarId, seriesId)) !== null &&
          (yield* pendingOpRepo.listForEvent({ accountId, calendarId, eventId: record.id }))
            .length === 0
        ) {
          yield* eventRepo.upsertMany([EventRecord.make({ ...record, syncStatus: 'pending' })]);
        }
      }
    });

  /** One calendar's events; answers whether Google sent any. */
  const syncEvents = (
    account: Account,
    calendarId: string,
    calendarTimeZone: string | undefined,
  ): Effect.Effect<boolean, SyncError> =>
    Effect.gen(function* () {
      const scope = eventsScope(calendarId);
      const state = yield* syncStateRepo.get(account.id, scope);
      const passStartedAt = yield* Clock.currentTimeMillis;
      // The events a queued move takes out of this calendar that this
      // pass's pages listed here all the same, and the moves queued when
      // the pass began: one queued while it pages may follow the page that
      // named its event, and is told nothing by not being seen leaving.
      const listedLeaving = new Set<string>();
      // Every event a page of this pass named: after a full list, one a
      // queued change holds here that the list does not name is gone on
      // Google (below).
      const listed = new Set<string>();
      const movesBefore = new Set(
        [...(yield* nextMoves(account.id)).values()].map((move) => move.id),
      );

      const applyItems = (items: ReadonlyArray<GcalEvent>, pageTimeZone: string | undefined) =>
        Effect.gen(function* () {
          const context = {
            accountId: account.id,
            calendarId,
            // An event without a zone of its own is in its calendar's, which
            // Google sends with every page: stored as UTC, its times showed
            // and repeated in UTC, and an edit wrote UTC back.
            defaultTimeZone: pageTimeZone ?? calendarTimeZone ?? 'UTC',
            syncedAt: passStartedAt,
          };
          const upserts: Array<EventRecord> = [];
          const deletions: Array<string> = [];
          for (const item of items) {
            if (item.status === 'cancelled') {
              const tombstone = cancelledOverrideTombstone(item, context);
              if (tombstone) {
                upserts.push(tombstone);
              } else {
                deletions.push(item.id);
              }
              continue;
            }
            const record = mapGcalEvent(item, context);
            if (record) {
              upserts.push(record);
            }
          }
          // One transaction per page, the copies of held items included (a
          // discard between the two would put back what the page
          // replaced); a pull never overwrites a row with a local edit
          // still queued. An empty page (every quiet poll ends in
          // one) writes nothing and invalidates nothing: the views, the
          // notification planner and the calendar mirrors all recompute on
          // EVENTS_KEY, and none of them has anything to recompute.
          if (upserts.length > 0 || deletions.length > 0) {
            const landed = yield* sql.withTransaction(
              Effect.gen(function* () {
                // A queued create whose event the page brings, or a queued move
                // into this calendar of one it brings: that write landed, and
                // its answer was lost. Settled with the page's record once the
                // page is in (`landedInPull`); left queued, a discard took back
                // what Google has, for good — the token has moved past it.
                const queued = (yield* pendingOpRepo.listAll).filter(
                  (op) => op.accountId === account.id,
                );
                const next = yield* nextMoves(account.id);
                const landed = upserts.flatMap((record) => {
                  if (record.status === 'cancelled') {
                    return [];
                  }
                  const move = next.get(record.id);
                  return queued
                    .filter(
                      (op) =>
                        op.eventId === record.id &&
                        ((op.kind === 'create' && op.calendarId === calendarId) ||
                          // A move that was sent: one still waiting cannot have
                          // landed, and the event there is the destination's own
                          // of that id (Google's ids repeat across calendars).
                          (op.id === move?.id &&
                            op.targetCalendarId === calendarId &&
                            op.dispatchedAt !== undefined)),
                    )
                    .map((op) => ({ opId: op.id, record }));
                });
                // An event a queued move brings into this calendar that the page
                // reports gone from it: the event left here before (an earlier
                // move out, which that report is of) and the move brings it
                // back. Its rows here are the move's, and stay.
                const arriving = new Set(
                  queued
                    .filter((op) => op.kind === 'move' && op.targetCalendarId === calendarId)
                    .map((op) => op.eventId),
                );
                const gone = deletions.filter((id) => !arriving.has(id));
                // One the page reports gone from here that its next move takes
                // out of here: the move landed, or another device deleted the
                // event. Released later, the move must not put it back
                // (`PendingOp.sourceGone`).
                const left = deletions.flatMap((id) => {
                  const move = next.get(id);
                  return move?.calendarId === calendarId ? [move.id] : [];
                });
                // A series a queued move takes out of this calendar: Google
                // lists it here until the move lands, and a copy written
                // here now showed it in both calendars — one the user could
                // edit or delete, whose op then met a 404 here. What the
                // page brings for it goes to its rows where they are: the
                // calendar its last queued move takes it to (`showMoving`).
                // Left out, another device's change stayed unseen for good
                // once the move landed or was given up. Read under the
                // pass's hold on the drain, so no move lands in between.
                const leaving = yield* movesOutOf(account.id, calendarId);
                const rowsIn = new Map<string, string>();
                for (const op of queued) {
                  if (op.kind === 'move' && op.targetCalendarId !== undefined) {
                    rowsIn.set(op.eventId, op.targetCalendarId);
                  }
                }
                const staying: Array<EventRecord> = [];
                const moving = new Map<string, Array<EventRecord>>();
                for (const record of upserts) {
                  const seriesId = leaving.has(record.id)
                    ? record.id
                    : leaving.has(record.recurringEventId ?? '')
                      ? record.recurringEventId
                      : undefined;
                  if (seriesId === undefined) {
                    staying.push(record);
                    continue;
                  }
                  if (record.id === seriesId) {
                    listedLeaving.add(seriesId);
                  }
                  const at = rowsIn.get(seriesId) ?? calendarId;
                  moving.set(at, [
                    ...(moving.get(at) ?? []),
                    EventRecord.make({ ...record, calendarId: at }),
                  ]);
                }
                for (const [at, records] of moving) {
                  yield* showMoving(account.id, at, records);
                }
                yield* pendingOpRepo.markSourceGone(left);
                // An exception of a series whose delete waits with the
                // master gone locally goes into that delete, not the table.
                const kept = yield* holdPulledExceptions(taken, account.id, calendarId, staying);
                // An event a queued change holds: Google's version becomes
                // its copy and the change is laid over it again, so neither
                // is lost. The rest are Google's rows.
                // One that settles a move (below) is that move's answer: the
                // move lays what waits behind it over it, knowing the new
                // etag for its own. Taken here first, a delete made in the
                // destination parked on it.
                const settling = new Set(
                  landed
                    .filter(({ opId, record }) => next.get(record.id)?.id === opId)
                    .map(({ record }) => record.id),
                );
                const rows = yield* heldEvents.receive(
                  account.id,
                  calendarId,
                  kept.filter((record) => !settling.has(record.id)),
                );
                yield* eventRepo.applyPage(account.id, calendarId, {
                  deletions: gone,
                  mode: 'pull',
                  upserts: rows,
                });
                // A changed occurrence Google has no exception for is its
                // series drawn at the slot with the change over it: its row
                // follows what the page brought for the series.
                const brought = new Set(kept.map((record) => record.id));
                const drawn = new Set(
                  queued
                    .filter(
                      (op) =>
                        op.calendarId === calendarId &&
                        !op.beforePayload &&
                        brought.has(op.basePayload?.recurringEventId ?? ''),
                    )
                    .map((op) => op.eventId),
                );
                for (const eventId of drawn) {
                  yield* heldEvents.show({ accountId: account.id, calendarId, eventId });
                }
                // A series deleted on Google takes its exceptions along: the
                // synced rows of one whose occurrence has a delete waiting
                // here too, found through that delete — before its copy
                // goes, which names the series.
                yield* settlePulledSeries(taken, account.id, calendarId, {
                  deletions: gone,
                  written: rows,
                });
                // Google has these no more: a queued delete of one has
                // nothing left to put back.
                yield* pendingOpRepo.forgetDeleted(account.id, calendarId, gone);
                return landed;
              }),
            );
            if (landed.length > 0) {
              yield* mutations.landedInPull(landed);
              // A series that was settled so: its occurrences' rows were
              // the move's until now, and the page skipped them. They
              // take what it brought for them.
              const settled = new Set(landed.map(({ record }) => record.id));
              const theirs = upserts.filter((record) => settled.has(record.recurringEventId ?? ''));
              if (theirs.length > 0) {
                yield* sql.withTransaction(
                  Effect.gen(function* () {
                    const rows = yield* heldEvents.receive(account.id, calendarId, theirs);
                    yield* eventRepo.applyPage(account.id, calendarId, {
                      deletions: [],
                      mode: 'pull',
                      upserts: rows,
                    });
                  }),
                );
              }
            }
          }
          // A full list of a big calendar is many pages: let rpc handlers
          // and the UI interleave between them.
          yield* Effect.yieldNow;
        });

      // No timeMin: the first pass lists the calendar's whole history and
      // the token it returns then covers every event ever. A token is
      // bound to the query it was issued for, which is why a windowed one
      // could never be widened later.
      const runPass = (syncToken: string | null): Effect.Effect<string | null, SyncError> =>
        Effect.gen(function* () {
          let pageToken: string | undefined;
          let nextSyncToken: string | null = null;

          do {
            const page = yield* withTransientRetry(
              client.listEvents({
                accountId: account.id,
                calendarId,
                params: syncToken ? { pageToken, syncToken } : { pageToken },
              }),
            );
            for (const item of page.items ?? []) {
              listed.add(item.id ?? '');
            }
            yield* applyItems(page.items ?? [], page.timeZone);
            pageToken = page.nextPageToken;
            nextSyncToken = page.nextSyncToken ?? nextSyncToken;
          } while (pageToken !== undefined);

          return nextSyncToken;
        });

      const writeState = (status: SyncState['status'], syncToken: string | null, full: boolean) =>
        syncStateRepo.set(
          SyncState.make({
            accountId: account.id,
            lastFullSyncAt: full ? passStartedAt : (state?.lastFullSyncAt ?? null),
            lastSyncAt: status === 'idle' ? passStartedAt : (state?.lastSyncAt ?? null),
            scope,
            status,
            syncToken,
          }),
        );

      const hadToken = state?.syncToken ?? null;
      let fullPass = hadToken === null;
      // 'syncing' while a full list runs: the Settings history line reads
      // it, and a crash mid-way leaves the row honest (no token, retried).
      if (fullPass) {
        yield* writeState('syncing', null, false);
      }
      const nextSyncToken = yield* runPass(hadToken).pipe(
        Effect.catchTag('SyncTokenExpiredError', () =>
          Effect.gen(function* () {
            fullPass = true;
            yield* writeState('syncing', null, false);
            return yield* runPass(null);
          }),
        ),
        // A failed full pass keeps no token (pages already written stay
        // and are re-listed); a failed incremental one keeps its token.
        Effect.tapError(() => writeState('error', fullPass ? null : hadToken, false)),
      );

      if (fullPass) {
        // Rows not touched by this pass no longer exist upstream; local
        // pending edits are preserved.
        yield* sweep(passStartedAt, (until) =>
          eventRepo.deleteStale(account.id, calendarId, passStartedAt, until),
        );
        // An event a queued move takes out of here that the full list no
        // longer names is gone from here too. A move queued while the list
        // paged may follow the page that named its event, so it is told
        // only when no page did: its rows waited in the other calendar,
        // where the sweep above passed them by, and a move Google then
        // refused put them back here for good.
        const absent = [...(yield* nextMoves(account.id)).values()].filter(
          (move) =>
            move.calendarId === calendarId &&
            (movesBefore.has(move.id)
              ? !listedLeaving.has(move.eventId)
              : !listed.has(move.eventId)),
        );
        yield* pendingOpRepo.markSourceGone(absent.map((move) => move.id));
        // An event a queued change holds that the full list no longer
        // names: Google deleted it (another device, or this delete landed
        // with its answer lost), and no later page will say so. Its copy
        // goes, so a discard has nothing to put back. One a queued move
        // brings here is listed where it still is, and one whose create
        // is still queued is listed nowhere yet: its copy is what that
        // create sends, which an edit discarded behind it goes back to.
        // The changes queued now, not those of when the pass began: one made
        // while the list was out kept its copy, and given up, put back an
        // event this pass's token never reports gone.
        const queued = yield* pendingOpRepo.listAll;
        // (every queued move, not each event's next: at the end of a chain
        // of moves Google has the event in the first calendar still).
        const arriving = new Set(
          queued
            .filter(
              (op) =>
                op.accountId === account.id &&
                ((op.kind === 'move' && op.targetCalendarId === calendarId) ||
                  (op.kind === 'create' && op.calendarId === calendarId)),
            )
            .map((op) => op.eventId),
        );
        yield* pendingOpRepo.forgetDeleted(account.id, calendarId, [
          ...new Set(
            queued
              .filter(
                (op) =>
                  op.accountId === account.id &&
                  op.calendarId === calendarId &&
                  op.beforePayload &&
                  !listed.has(op.eventId) &&
                  !arriving.has(op.beforePayload?.recurringEventId ?? op.eventId),
              )
              .map((op) => op.eventId),
          ),
        ]);
      }

      yield* writeState('idle', nextSyncToken, fullPass);
      return listed.size > 0;
    });

  /** The account's task lists, answering each one's own `updated` (see syncTasks). */
  const syncTaskLists = (
    account: Account,
  ): Effect.Effect<ReadonlyMap<string, string | undefined>, SyncError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const keptIds: Array<string> = [];
      const stamps = new Map<string, string | undefined>();
      let pageToken: string | undefined;
      do {
        const page = yield* withTransientRetry(
          tasksClient.listTaskLists({ accountId: account.id, pageToken }),
        );
        const upserts = (page.items ?? []).map((entry) => {
          keptIds.push(entry.id);
          stamps.set(entry.id, entry.updated);
          return mapGcalTaskList(entry, { accountId: account.id });
        });
        yield* taskRepo.upsertLists(upserts, now);
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);
      // No syncToken/updatedMin on tasklists — every pass is full.
      yield* taskRepo.removeListsMissing(account.id, keptIds);
      yield* applyPendingVisibility(account);
      return stamps;
    });

  /** The list's own `updated` as Google answers it now (see syncTasks). */
  const listUpdatedNow = (
    account: Account,
    taskListId: string,
  ): Effect.Effect<string | undefined, SyncError> =>
    Effect.gen(function* () {
      let pageToken: string | undefined;
      do {
        const page = yield* withTransientRetry(
          tasksClient.listTaskLists({ accountId: account.id, pageToken }),
        );
        const entry = page.items?.find((item) => item.id === taskListId);
        if (entry) {
          return entry.updated;
        }
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);
      return undefined;
    });

  /**
   * A task another device moved to another list: Google sends the source
   * no tombstone, its listing just stops naming the task and the subtasks
   * that went along (verified live), and the move bumps the source's
   * `updated` — so the order read is when it shows. The listing names
   * every live task of the list: a synced row it does not name has left,
   * as `deleteStale` would find on the full pass. Pending rows stay (a
   * queued edit, a create, the rows a queued move brought here), and the
   * pass holds the drain, so nothing landed after the listing. A paged
   * listing is no snapshot, though — a move while it pages can skip a
   * task — so the rows go only while the list's `updated` still reads as
   * before the pass; else the next pass reads the order again.
   */
  const removeTasksMovedAway = (
    account: Account,
    taskListId: string,
    listUpdated: string,
    entries: ReadonlyArray<TaskOrderEntry>,
  ): Effect.Effect<void, SyncError> =>
    Effect.gen(function* () {
      const named = new Set(entries.map((entry) => entry.id));
      const gone = (yield* taskRepo.listSyncedIds(account.id, taskListId)).filter(
        (id) => !named.has(id),
      );
      if (gone.length === 0 || (yield* listUpdatedNow(account, taskListId)) !== listUpdated) {
        return;
      }
      yield* Effect.forEach(gone, (id) => taskRepo.removeSyncedTask(account.id, taskListId, id), {
        concurrency: 1,
        discard: true,
      });
    });

  /**
   * One list's tasks: an `updatedMin` pull (a full listing daily), then
   * its order when `listUpdated` — the list's own `updated` from
   * tasklists.list — moved since the order was last read. Every insert,
   * delete and move renumbers the siblings without bumping their
   * `updated`, so the pull never brings that; but each one bumps the
   * list's `updated`, which a title or notes edit does not (verified
   * live). A full pass has just listed the order; otherwise it costs one
   * order-only listing, and nothing when the list's structure stood
   * still; what that listing no longer names has left the list
   * (removeTasksMovedAway). A list Google sends no `updated` for waits
   * for the full pass.
   */
  const syncTasks = (
    account: Account,
    taskListId: string,
    listUpdated: string | undefined,
  ): Effect.Effect<boolean, SyncError> =>
    Effect.gen(function* () {
      const scope = tasksScope(taskListId);
      const state = yield* syncStateRepo.get(account.id, scope);
      const passStartedAt = yield* Clock.currentTimeMillis;
      // The RFC 3339 updatedMin watermark lives in the sync_token column.
      const watermark = state?.syncToken ?? null;
      // A stamp of ours later than now is of a device clock that has since
      // been set back. Its watermark lies ahead of Google's `updated`
      // stamps, so a pull from it names nothing, and the daily pass would
      // wait for that clock: read everything, and stamp anew.
      const clockSetBack =
        Math.max(state?.lastSyncAt ?? 0, state?.lastFullSyncAt ?? 0) > passStartedAt;
      const fullPass =
        watermark === null ||
        clockSetBack ||
        (state?.lastFullSyncAt ?? 0) < passStartedAt - TASKS_FULL_PASS_INTERVAL_MS;

      // Tasks a queued move takes out of this list: Google lists them here
      // until it lands (and never says when they leave), so a pull must
      // not put back the rows the move already took — nor their subtasks.
      // Read after each answer; the pass holds the drain (below), so a
      // move cannot land between a request and its rows.
      const leavingNow = Effect.map(
        pendingOpRepo.listAll,
        (ops) =>
          new Set(
            ops
              .filter(
                (op) =>
                  op.kind === 'moveTask' &&
                  op.accountId === account.id &&
                  op.calendarId === taskListId,
              )
              .map((op) => op.eventId),
          ),
      );
      // The tasks whose delete is queued in this list, or in whichever list
      // while a move of ours for them is queued too. A move that landed
      // with its answer lost leaves Google listing a task here while its
      // copy still sits in the source: a row written from the listing
      // would bring back a task the user deleted since. One deleted in
      // another list with no move of ours was moved here on another
      // device: its delete meets a 404 there, and here is where it is.
      const deletingNow = Effect.map(pendingOpRepo.listAll, (ops) => {
        const own = ops.filter((op) => op.accountId === account.id);
        const moving = new Set(own.filter((op) => op.kind === 'moveTask').map((op) => op.eventId));
        return new Set(
          own
            .filter(
              (op) =>
                op.kind === 'deleteTask' &&
                (op.taskListId === taskListId || moving.has(op.eventId)),
            )
            .map((op) => op.eventId),
        );
      });
      const order: Array<TaskOrderEntry> = [];
      // Whether Google reported a change, for the pace: a task since the
      // watermark, a new order, or a list read for the first time (made
      // on another device, where someone is filling it). The daily full
      // listing names every task and says nothing of that.
      let brought = watermark === null;
      let pageToken: string | undefined;
      do {
        const page = yield* withTransientRetry(
          tasksClient.listTasks({
            accountId: account.id,
            params: {
              pageToken,
              updatedMin: fullPass ? undefined : (watermark ?? undefined),
            },
            taskListId,
          }),
        );
        brought ||= !fullPass && (page.items ?? []).length > 0;
        // A task a sent create of ours made settles that create first.
        yield* mutations.landedTasksInPull(account.id, taskListId, page.items ?? []);
        const listed: Array<TaskRecord> = [];
        const deletions: Array<string> = [];
        for (const item of page.items ?? []) {
          if (fullPass && !item.deleted) {
            order.push(taskOrderEntry(item));
          }
          const record = mapGcalTask(item, { accountId: account.id, taskListId });
          if (record) {
            listed.push(record);
          } else {
            deletions.push(item.id);
          }
        }
        // One transaction per page, as for events: a row is rebuilt from
        // the copy and the queue as they are read here, and a discard that
        // came between the reading and the writing left the row pending
        // with the change it had just taken back, and no op.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const leaving = yield* leavingNow;
            // A task a queued change holds: Google's version goes to its
            // copy and the row is rebuilt from that and the change, so the
            // change is never clobbered and Google's newer copy never lost.
            const heldNow = yield* taskRepo.updateCopies(listed);
            const heldIds = new Set(heldNow.map((record) => record.id));
            const deleting = yield* deletingNow;
            const upserts = listed.filter(
              (record) =>
                !heldIds.has(record.id) &&
                !deleting.has(record.id) &&
                !leaving.has(record.id) &&
                !leaving.has(record.parentId ?? ''),
            );
            // A row of a task Google has not got yet (its create is queued)
            // is pending with no copy: a pull leaves it alone.
            yield* taskRepo.upsertTasks(upserts, passStartedAt, { mode: 'pull' });
            yield* Effect.forEach(heldNow, (record) => heldTasks.refresh(account.id, record.id), {
              concurrency: 1,
              discard: true,
            });
            yield* taskRepo.removeTasksByIds(account.id, taskListId, deletions);
            // Google has these no more: a queued delete of one has nothing
            // left to put back.
            yield* heldTasks.forgetDeleted(account.id, taskListId, deletions);
          }),
        );
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);

      if (fullPass) {
        // Rows not touched by this pass no longer exist upstream; pending
        // local completions were just re-upserted, so nothing is lost.
        yield* sweep(passStartedAt, (until) =>
          taskRepo.deleteStale(account.id, taskListId, passStartedAt, until),
        );
      }

      yield* syncStateRepo.set(
        SyncState.make({
          accountId: account.id,
          lastFullSyncAt: fullPass ? passStartedAt : (state?.lastFullSyncAt ?? null),
          lastSyncAt: passStartedAt,
          scope,
          status: 'idle',
          // Captured before the first request so nothing updated mid-pass
          // slips between watermarks; rewound to absorb clock skew.
          syncToken: DateTime.formatIso(DateTime.makeUnsafe(passStartedAt - WATERMARK_LAG_MS)),
        }),
      );

      const orderScope = taskOrderScope(taskListId);
      if (
        listUpdated !== undefined &&
        (yield* syncStateRepo.get(account.id, orderScope))?.syncToken !== listUpdated
      ) {
        const entries = fullPass
          ? order
          : yield* withTransientRetry(readTaskOrder(tasksClient, account.id, taskListId));
        // The full pass's deleteStale already took what left.
        if (!fullPass) {
          brought = true;
          yield* removeTasksMovedAway(account, taskListId, listUpdated, entries);
        }
        // Read and written as one: it replays the queue over the rows.
        yield* sql.withTransaction(applyTaskOrder(account.id, taskListId, entries));
        // The stamp from before the read: a change since then moves it
        // again, and the next pass reads once more.
        yield* syncStateRepo.set(
          SyncState.make({
            accountId: account.id,
            lastFullSyncAt: null,
            lastSyncAt: passStartedAt,
            scope: orderScope,
            status: 'idle',
            syncToken: listUpdated,
          }),
        );
      }
      return brought;
    });

  /**
   * One calendar's or list's pass with the drain held, then what was
   * queued meanwhile goes out: the next pass takes the gate straight
   * back, so a write would otherwise wait out every calendar and list of
   * the account (a first full sync, a 503's backoff).
   */
  const holdingQueue = <A, E>(pass: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.tap(mutations.whileQueueHeld(pass), () => mutations.processPendingOps);

  /** The account's task lists and their tasks; answers whether Google reported a change. */
  const syncAccountTasks = (account: Account): Effect.Effect<boolean, SyncError> =>
    Effect.gen(function* () {
      const stamps = yield* syncTaskLists(account);
      const lists = yield* taskRepo.listLists(account.id);
      let changed = false;
      yield* Effect.forEach(
        lists,
        (list) =>
          holdingQueue(syncTasks(account, list.id, stamps.get(list.id))).pipe(
            // A 404 on one list (tasklists.list can still name a list just
            // deleted) must not fail the lists after it. Its rows stay: the
            // lists are listed in full every time, so a gone one is removed
            // once Google stops naming it, and a transient 404 retries: it
            // counts as a change, so the lists are asked again at the next
            // pass, not when their pace says.
            Effect.catchTag('NotFoundError', () =>
              Effect.as(
                Effect.logWarning('task list 404; retried next pass', {
                  accountId: account.id,
                  taskListId: list.id,
                }),
                true,
              ),
            ),
            Effect.tap((brought) =>
              Effect.sync(() => {
                changed ||= brought;
              }),
            ),
          ),
        { concurrency: 1, discard: true },
      );
      return changed;
    });

  /**
   * One People API tier (saved contacts or "other contacts") for one
   * account. Incremental passes ride the tier's sync token and apply
   * upserts + tombstones page by page; a full pass (no token, or the
   * token expired) collects everything first and swaps the tier in one
   * transaction, so a failure mid-way leaves the old cache usable.
   */
  const syncContactTier = (
    account: Account,
    tier: (typeof CONTACT_TIERS)[number],
  ): Effect.Effect<boolean, SyncError> =>
    Effect.gen(function* () {
      const state = yield* syncStateRepo.get(account.id, tier.scope);
      const passStartedAt = yield* Clock.currentTimeMillis;
      // Whether Google sent a person, for the pace.
      let brought = false;
      const list = tier.isOther ? peopleClient.listOtherContacts : peopleClient.listConnections;
      const persons = (page: GcalPeoplePage) =>
        (tier.isOther ? page.otherContacts : page.connections) ?? [];

      const runPass = (syncToken: string | null): Effect.Effect<string | null, SyncError> =>
        Effect.gen(function* () {
          let pageToken: string | undefined;
          let nextSyncToken: string | null = null;
          const collected: Array<GoogleContact> = [];
          const collectedBirthdays: Array<GoogleBirthday> = [];
          do {
            const page = yield* withTransientRetry(
              list({
                accountId: account.id,
                pageToken,
                syncToken: syncToken ?? undefined,
              }),
            );
            const upserts: Array<GoogleContact> = [];
            // Saved contacts only: otherContacts.list cannot return birthdays.
            const birthdays: Array<GoogleBirthday> = [];
            const deleted: Array<string> = [];
            brought ||= persons(page).length > 0;
            for (const person of persons(page)) {
              if (person.metadata?.deleted) {
                deleted.push(person.resourceName);
              } else {
                upserts.push(
                  ...mapPersonContacts(person, { accountId: account.id, isOther: tier.isOther }),
                );
                const birthday = tier.isOther
                  ? undefined
                  : mapPersonBirthday(person, { accountId: account.id });
                if (birthday) {
                  birthdays.push(birthday);
                }
              }
            }
            if (syncToken) {
              // Every person on the page is re-sent in full: clear all of
              // their rows first, so an address that was removed (or a
              // person left without any) does not linger in the cache.
              yield* contactRepo.deleteByResourceNames(account.id, [
                ...deleted,
                ...new Set(persons(page).map((person) => person.resourceName)),
              ]);
              yield* contactRepo.upsertMany(upserts, passStartedAt);
              if (!tier.isOther) {
                // Same rule as the email rows: a re-sent person without a
                // birthday loses the cached one.
                yield* birthdayRepo.deleteByResourceNames(account.id, [
                  ...deleted,
                  ...new Set(persons(page).map((person) => person.resourceName)),
                ]);
                yield* birthdayRepo.upsertMany(birthdays, passStartedAt);
              }
            } else {
              collected.push(...upserts);
              collectedBirthdays.push(...birthdays);
            }
            pageToken = page.nextPageToken;
            nextSyncToken = page.nextSyncToken ?? nextSyncToken;
          } while (pageToken !== undefined);
          if (!syncToken) {
            yield* contactRepo.replaceTier({
              accountId: account.id,
              contacts: collected,
              isOther: tier.isOther,
              syncedAt: passStartedAt,
            });
            if (!tier.isOther) {
              yield* birthdayRepo.replaceForAccount({
                accountId: account.id,
                birthdays: collectedBirthdays,
                syncedAt: passStartedAt,
              });
            }
          }
          return nextSyncToken;
        });

      const hadToken = state?.syncToken ?? null;
      let fullPass = hadToken === null;
      const nextSyncToken = yield* runPass(hadToken).pipe(
        Effect.catchTag('SyncTokenExpiredError', () => {
          fullPass = true;
          return runPass(null);
        }),
      );
      yield* syncStateRepo.set(
        SyncState.make({
          accountId: account.id,
          lastFullSyncAt: fullPass ? passStartedAt : (state?.lastFullSyncAt ?? null),
          lastSyncAt: passStartedAt,
          scope: tier.scope,
          status: 'idle',
          syncToken: nextSyncToken,
        }),
      );
      return brought;
    });

  /**
   * Contacts access is gone (a token without the People scopes, or a
   * sign-in that unticks them): what the People API gave stops being
   * shown, typeahead and birthdays alike. The tier sync states mark a
   * cache to drop, so they go last: a pass that fails midway finishes the
   * job next time, a pass with nothing cached writes nothing, and a later
   * grant starts with a full pass rather than an increment on the emptied
   * cache. A revoked session (`reauth_required`) is not synced at all and
   * keeps its cache, like its events, until it signs in again.
   */
  const dropContacts = (accountId: string): Effect.Effect<void, SqlError> =>
    Effect.gen(function* () {
      const states = yield* Effect.forEach(
        CONTACT_TIERS,
        (tier) => syncStateRepo.get(accountId, tier.scope),
        { concurrency: 1 },
      );
      if (states.every((state) => state === null)) {
        return;
      }
      const syncedAt = yield* Clock.currentTimeMillis;
      yield* Effect.forEach(
        CONTACT_TIERS,
        (tier) =>
          contactRepo.replaceTier({ accountId, contacts: [], isOther: tier.isOther, syncedAt }),
        { concurrency: 1, discard: true },
      );
      yield* birthdayRepo.replaceForAccount({ accountId, birthdays: [], syncedAt });
      yield* Effect.forEach(CONTACT_TIERS, (tier) => syncStateRepo.remove(accountId, tier.scope), {
        concurrency: 1,
        discard: true,
      });
    });

  const syncContacts = (at: PassAt): Effect.Effect<void, SyncError> =>
    Effect.forEach(
      CONTACT_TIERS,
      (tier) => paced(at, tier.scope, paces.contacts, syncContactTier(at.account, tier)),
      { concurrency: 1, discard: true },
    ).pipe(
      // Granted without the contacts scopes after all (stale flag, the
      // scopes taken back): disable and drop the cache rather than fail
      // the account. A 403 for a People API that is not enabled in the GCP
      // project is a plain GoogleApiError and stays visible in the logs
      // instead.
      Effect.catchTag('InsufficientScopeError', () =>
        Effect.orDie(
          Effect.andThen(
            accountRepo.setContactsEnabled(at.account.id, false),
            dropContacts(at.account.id),
          ),
        ),
      ),
    );

  /**
   * The Apple account: lists + a windowed full replace of reminders. Access
   * can be revoked at any time in System Settings, so the status check
   * doubles as the account's health: no access flags it, access regained
   * (even without pressing Connect again) heals it.
   */
  /**
   * The Apple account: SQLite holds the latest complete EventKit snapshot.
   * The bridge returns every reminder's (list, id) plus full rows only for
   * what changed since the last pass (stamp in sync_state 'reminders'),
   * and TaskRepo.replaceMirror reconciles in one transaction. The 90 s
   * pass is the correctness mechanism; a change notification only makes
   * it sooner. Access can be revoked at any time in System Settings, so
   * the status check doubles as the account's health.
   */
  const syncReminders = (account: Account): Effect.Effect<void, SyncError> =>
    Effect.gen(function* () {
      const authorization = yield* remindersClient.status.pipe(
        Effect.orElseSucceed(() => 'unavailable' as const),
      );
      if (authorization === 'unavailable') {
        // No bridge (helper missing/crashed, old dev client, e2e's
        // CALENDAR_REMINDERS=off): nothing to say about the TCC grant, so
        // leave the account alone rather than send the user to System
        // Settings for a problem that is not there.
        yield* Effect.logDebug('reminders bridge unavailable; skipping pass');
        return;
      }
      if (authorization !== 'fullAccess') {
        if (account.status === 'ok') {
          yield* accountRepo.setStatus(account.id, 'reauth_required');
        }
        return;
      }
      if (account.status !== 'ok') {
        yield* accountRepo.setStatus(account.id, 'ok');
      }
      const state = yield* syncStateRepo.get(account.id, REMINDERS_SCOPE);
      // Stamped before the fetch: anything a concurrent mutation mirrors
      // meanwhile is newer and survives reconciliation.
      const passStartedAt = yield* Clock.currentTimeMillis;
      const lists = (yield* remindersClient.listLists).map((list) =>
        mapReminderList(list, account.id),
      );
      const pass = (changedSince: number | undefined) =>
        Effect.gen(function* () {
          const fetchStart = yield* Clock.currentTimeMillis;
          const snapshot = yield* remindersClient.snapshot({ changedSince });
          const applyStart = yield* Clock.currentTimeMillis;
          const result = yield* taskRepo.replaceMirror({
            accountId: account.id,
            changed: snapshot.changed.map((reminder) => mapReminder(reminder, account.id)),
            ids: snapshot.ids,
            lists,
            syncedAt: passStartedAt,
          });
          const done = yield* Clock.currentTimeMillis;
          // The numbers that decide whether hybrid retention is ever needed.
          yield* Effect.logDebug('reminders snapshot', {
            applyMs: done - applyStart,
            changed: snapshot.changed.length,
            delta: changedSince !== undefined,
            fetchMs: applyStart - fetchStart,
            ids: snapshot.ids.length,
            lists: lists.length,
          });
          return result;
        });
      // A last pass later than now: the clock was set back since, and what
      // changed before it is asked for in full.
      const lastSyncAt = state?.lastSyncAt ?? undefined;
      const changedSince =
        lastSyncAt !== undefined && lastSyncAt > passStartedAt ? undefined : lastSyncAt;
      let full = changedSince === undefined;
      const result = yield* pass(changedSince);
      if (result.skipped) {
        // Removed while the snapshot was in flight: nothing was written,
        // and a stamp now would outlive its account.
        yield* Effect.logDebug('reminders account removed mid-pass; nothing written');
        return;
      }
      if (result.needsFull && !full) {
        // A snapshot id with no local row and no changed entry (rebuild,
        // lost row): fetch everything once. The account can vanish during
        // this pass just like the first one.
        full = true;
        const second = yield* pass(undefined);
        if (second.skipped) {
          yield* Effect.logDebug('reminders account removed mid-pass; nothing written');
          return;
        }
      }
      yield* applyPendingVisibility(account);
      yield* syncStateRepo.set(
        SyncState.make({
          accountId: account.id,
          lastFullSyncAt: full ? passStartedAt : (state?.lastFullSyncAt ?? null),
          lastSyncAt: passStartedAt,
          scope: REMINDERS_SCOPE,
          status: 'idle',
          syncToken: null,
        }),
      );
    }).pipe(
      Effect.catchTag('RemindersAccessError', () =>
        Effect.orDie(accountRepo.setStatus(account.id, 'reauth_required')),
      ),
    );

  /**
   * The Apple Calendar account mirrors EventKit's *calendars* only — its
   * events are read live per range (AppleCalendarEvents). Birthday
   * calendars are skipped (the birthday lane already shows them), and so
   * is any source named like a connected Google account: that account's
   * calendars added to Calendar.app would otherwise show twice. The
   * status check is the account's health, like Reminders.
   */
  const syncAppleCalendar = (account: Account): Effect.Effect<void, SyncError> =>
    Effect.gen(function* () {
      const authorization = yield* appleCalendarClient.status.pipe(
        Effect.orElseSucceed(() => 'unavailable' as const),
      );
      if (authorization === 'unavailable') {
        yield* Effect.logDebug('calendar bridge unavailable; skipping pass');
        return;
      }
      if (authorization !== 'fullAccess') {
        if (account.status === 'ok') {
          yield* accountRepo.setStatus(account.id, 'reauth_required');
          yield* appleEvents.invalidate;
        }
        return;
      }
      if (account.status !== 'ok') {
        yield* accountRepo.setStatus(account.id, 'ok');
        // The views were drawn without its events while it was flagged.
        yield* appleEvents.invalidate;
      }
      const now = yield* Clock.currentTimeMillis;
      const googleEmails = new Set(
        (yield* accountRepo.list)
          .filter((other) => other.provider === 'google')
          .map((other) => other.email.toLowerCase()),
      );
      const previous = new Map(
        (yield* calendarRepo.list(account.id)).map((calendar) => [calendar.id, calendar]),
      );
      const zone = deviceTimeZone();
      const kept = (yield* appleCalendarClient.listCalendars)
        .filter(
          (calendar) =>
            calendar.type !== 'birthday' && !googleEmails.has(calendar.sourceTitle.toLowerCase()),
        )
        .map((calendar) =>
          mapAppleCalendar(calendar, {
            deviceTimeZone: zone,
            previousVisibility: previous.get(calendar.id)?.isVisible,
          }),
        );
      yield* calendarRepo.upsertMany(kept);
      const keptIds = new Set(kept.map((calendar) => calendar.id));
      const gone = [...previous.keys()].filter((id) => !keptIds.has(id));
      yield* calendarRepo.purge(account.id, gone);
      // Imported visibility matches Apple calendars by source and title.
      yield* applyPendingVisibility(account);
      yield* syncStateRepo.set(
        SyncState.make({
          accountId: account.id,
          lastFullSyncAt: now,
          lastSyncAt: now,
          scope: APPLE_CALENDARS_SCOPE,
          status: 'idle',
          syncToken: null,
        }),
      );
      // A calendar that appeared or went must repaint the events it
      // contributes; an unchanged set must not, or every 90 s pass would
      // re-read EventKit for every open view.
      if (gone.length > 0 || kept.some((calendar) => !previous.has(calendar.id))) {
        yield* appleEvents.invalidate;
      }
    }).pipe(
      Effect.catchTag('AppleCalendarAccessError', () =>
        Effect.orDie(accountRepo.setStatus(account.id, 'reauth_required')),
      ),
    );

  /** One pass for either synthetic Apple account. */
  const syncApple = (account: Account): Effect.Effect<void, SyncError> =>
    isAppleCalendarAccount(account) ? syncAppleCalendar(account) : syncReminders(account);

  /** After a 404 on one calendar's events: the next pass lists the account's calendars in full. */
  const relistCalendars = (account: Account, calendar: CalendarInfo) =>
    Effect.andThen(
      Effect.logWarning('calendar events 404; relisting calendars next pass', {
        accountId: account.id,
        calendarId: calendar.id,
      }),
      syncStateRepo.remove(account.id, CALENDAR_LIST_SCOPE),
    );

  const syncAccount = (at: PassAt): Effect.Effect<void, SyncError> =>
    Effect.gen(function* () {
      const { account } = at;
      // First: it needs no network, so a calendar or task failure that
      // ends the pass every time cannot keep the contacts showing.
      if (!account.contactsEnabled) {
        yield* dropContacts(account.id);
      }
      yield* paced(at, CALENDAR_LIST_SCOPE, paces.calendars, syncCalendarList(account));
      const calendars = yield* calendarRepo.list(account.id);
      yield* Effect.forEach(
        calendars,
        (calendar) =>
          paced(
            at,
            eventsScope(calendar.id),
            paces.calendars,
            // The pass holds the drain, like a task list's: no write lands
            // between a request and the page that answers it, and what a
            // page proves landed is settled under the same hold.
            holdingQueue(
              Effect.gen(function* () {
                // Removed while this pass was at the calendars before it.
                const wasRemoved = yield* removedLately;
                return wasRemoved(account.id, calendar.id)
                  ? false
                  : yield* syncEvents(account, calendar.id, calendar.timeZone);
              }),
            ),
          ).pipe(
            // A 404 on one calendar must not stall the account's others,
            // tasks and contacts. It is not proof of deletion either: Google
            // says to retry 404s, and calendarList names a deleted calendar
            // for minutes while its events already 404. The rows stay and
            // the next pass lists calendars in full — an incremental list
            // never reports a deletion older than its token, and a list
            // without its sync state is due whatever its pace — which drops
            // the calendar once Google stops naming it and keeps it (and
            // retries its events, whose failed pull left them due) if it
            // recovers.
            Effect.catchTag('NotFoundError', () => relistCalendars(account, calendar)),
          ),
        { concurrency: 1, discard: true },
      );
      if (account.tasksEnabled) {
        yield* paced(at, TASKS_PACE_SCOPE, paces.tasks, syncAccountTasks(account)).pipe(
          // The token was granted without the tasks scope after all (stale
          // flag, consent revoked): disable rather than fail the account.
          // Outside the pace, which then records no pull: the lists are
          // read at once when the scope is granted.
          Effect.catchTag('InsufficientScopeError', () =>
            Effect.orDie(accountRepo.setTasksEnabled(account.id, false)),
          ),
        );
      } else {
        // Switched on again later, the lists are read at once.
        pulls.delete(paceKey(account.id, TASKS_PACE_SCOPE));
      }
      if (account.contactsEnabled) {
        yield* syncContacts(at);
      }
    });

  /**
   * One pass: queued changes go out, Apple's stores are read, and each
   * Google account is asked for the scopes that are due, or for all of
   * them (`everything`).
   */
  const syncPass = (everything: boolean): Effect.Effect<void> =>
    gate
      .withPermits(1)(
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          if (everything) {
            revision += 1;
            asked = { ...asked, all: revision };
          }
          // Once a pass, also with nothing to sync: a rejected change leaves
          // its list after 30 days though no other joins it and the app
          // stays open.
          yield* Effect.ignore(rejectedChangeRepo.prune(nowMs - REJECTED_KEEP_MS));
          // Push local edits first to minimise conflicts with the pull below.
          yield* mutations.processPendingOps;
          // A change sent since the last pass, by this drain or one a write
          // kicked: its calendar or lists are read now, as every pass used
          // to, and asked often for a while after.
          const written = (yield* mutations.takeSent).flatMap((op) =>
            scopesOfOp(op).map((scope) => paceKey(op.accountId, scope)),
          );
          // One still queued (offline, backing off, waiting for the user):
          // the pull is what settles a write whose answer was lost. And one
          // that was queued at the last pass and is not any more, however
          // it left (it landed, was discarded or was refused for good): its
          // scope is read once more, with nothing of ours over it.
          const queued = yield* pendingOpRepo.listAll;
          const heldNow = new Set(
            queued.flatMap((op) => scopesOfOp(op).map((scope) => paceKey(op.accountId, scope))),
          );
          for (const key of [...written, ...[...heldLast].filter((held) => !heldNow.has(held))]) {
            pulls.set(key, afterWrite(nowMs));
          }
          heldLast = heldNow;
          const accounts = yield* accountRepo.list;
          for (const account of accounts) {
            if (account.provider === 'apple') {
              // Always attempted: the status check is what heals a
              // revoked-then-restored grant, so a flagged account must
              // not be skipped.
              yield* syncApple(account).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning('apple sync failed', {
                    accountId: account.id,
                    cause: String(cause),
                  }),
                ),
              );
              continue;
            }
            if (account.status !== 'ok') {
              continue;
            }
            const held = new Set(
              queued.filter((op) => op.accountId === account.id).flatMap(scopesOfOp),
            );
            yield* syncAccount({ account, everything, held }).pipe(
              Effect.catchTag('ReauthRequiredError', () =>
                accountRepo.setStatus(account.id, 'reauth_required'),
              ),
              Effect.catchCause((cause) =>
                Effect.logWarning('account sync failed', {
                  accountId: account.id,
                  cause: String(cause),
                }),
              ),
            );
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning('sync pass failed', { cause: String(cause) }),
        ),
      );

  /**
   * Reminders-only pass for change notifications. Same gate as syncAll:
   * a change arriving during a pass waits for it, and the debounce turns
   * an iCloud burst (or our own write-throughs, which also fire it) into
   * one delta pass.
   */
  const syncRemindersOnly = (): Effect.Effect<void> =>
    gate
      .withPermits(1)(
        Effect.gen(function* () {
          const accounts = yield* accountRepo.list;
          for (const account of accounts) {
            if (isAppleRemindersAccount(account)) {
              // Per account, like syncAll: one failing account must not
              // abort the pass for the rest.
              yield* syncReminders(account).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning('reminders change pass failed', {
                    accountId: account.id,
                    cause: String(cause),
                  }),
                ),
              );
            }
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning('reminders change pass failed', { cause: String(cause) }),
        ),
      );

  /**
   * Calendar-list pass for an Apple Calendar change notification (a
   * calendar added, renamed or recolored in Calendar.app). Event changes
   * need no pass: AppleCalendarEvents invalidates the views itself.
   */
  const syncAppleCalendarOnly = (): Effect.Effect<void> =>
    gate
      .withPermits(1)(
        Effect.gen(function* () {
          for (const account of yield* accountRepo.list) {
            if (isAppleCalendarAccount(account)) {
              yield* syncAppleCalendar(account);
            }
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning('apple calendar change pass failed', { cause: String(cause) }),
        ),
      );

  // Cached: a second call (a screen mounted again) joins the first and
  // starts nothing more.
  const start: Effect.Effect<void> = yield* Effect.cached(
    Effect.gen(function* () {
      const interval = yield* SyncInterval;
      yield* Effect.forkIn(Effect.repeat(syncPass(false), Schedule.spaced(interval)), scope);
      yield* Effect.forkIn(
        appleCalendarClient.changes.pipe(
          Stream.debounce(REMINDERS_CHANGE_DEBOUNCE),
          Stream.runForEach(() => syncAppleCalendarOnly()),
        ),
        scope,
      );
      yield* Effect.forkIn(
        remindersClient.changes.pipe(
          Stream.debounce(REMINDERS_CHANGE_DEBOUNCE),
          Stream.runForEach(() => syncRemindersOnly()),
        ),
        scope,
      );
    }),
  );

  const { request: requestSync } = yield* makeTrigger('sync pass', syncPass(false));
  const syncAll = syncPass(true);

  return {
    calendarRemoved: ({ accountId, calendarId }) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const removed = yield* readRemovedCalendars(now);
        yield* writeRemovedCalendars({
          ...removed,
          [`${accountId}:${calendarId}`]: now + REMOVED_CALENDAR_MS,
        });
      }).pipe(Effect.provideService(DeviceSettingsRepo, deviceSettingsRepo)),
    exclusive: (effect) => gate.withPermits(1)(effect),
    keepFresh: ({ calendars, taskAccounts, withinMs }) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        // Asked at half the bound: a pass that comes a tick late, or takes
        // a while, still holds it.
        const wait = withinMs / 2;
        const before = ceilings;
        ceilings = new Map([
          ...calendars.map(
            (calendar) =>
              [paceKey(calendar.accountId, eventsScope(calendar.calendarId)), wait] as const,
          ),
          ...taskAccounts.map((accountId) => [paceKey(accountId, TASKS_PACE_SCOPE), wait] as const),
        ]);
        // A mirror just saved or switched on, over a scope last read
        // longer ago than that: read now, not at the timer's next pass,
        // or the mirror waits that long for data it trusts.
        const stale = [...ceilings.keys()].some((key) => {
          const pulledAt = pulls.get(key)?.pulledAt ?? null;
          return !before.has(key) && (pulledAt === null || nowMs - pulledAt >= wait);
        });
        if (stale) {
          yield* requestSync;
        }
      }),
    pullCalendar: (account, calendar) =>
      gate.withPermits(1)(
        paced(
          { account, everything: true, held: new Set() },
          eventsScope(calendar.id),
          paces.calendars,
          holdingQueue(
            Effect.gen(function* () {
              // Gone while the caller waited, removed here or found missing
              // from the list by a pass: read now, its events would be
              // stored again under a calendar that is not there.
              const stored = yield* calendarRepo.list(account.id);
              return stored.some((entry) => entry.id === calendar.id)
                ? yield* syncEvents(account, calendar.id, calendar.timeZone)
                : yield* NotFoundError.make({ resource: `calendar ${calendar.id}` });
            }),
          ),
        ).pipe(
          Effect.tapErrorTag('NotFoundError', () => relistCalendars(account, calendar)),
          Effect.tapErrorTag('ReauthRequiredError', () =>
            accountRepo.setStatus(account.id, 'reauth_required'),
          ),
        ),
      ),
    requestSync,
    requestSyncNow: Effect.andThen(
      mutations.retryPendingOps,
      Effect.andThen(
        // Stamped now, not when the pass runs: what a pass already running
        // reads before this moment is read once more.
        Effect.sync(() => {
          revision += 1;
          asked = { ...asked, returned: revision };
        }),
        requestSync,
      ),
    ),
    start,
    syncAll,
    syncNow: Effect.andThen(mutations.retryPendingOps, syncAll),
  };
});

export class SyncEngine extends Context.Service<SyncEngine, SyncEngineShape>()(
  '@calendar/sync/engine/SyncEngine',
) {
  static readonly layer: Layer.Layer<
    SyncEngine,
    never,
    | AccountRepo
    | AppleCalendarClient
    | AppleCalendarEvents
    | BirthdayRepo
    | CalendarRepo
    | ContactRepo
    | DeviceSettingsRepo
    | EventMutations
    | EventRepo
    | GoogleCalendarClient
    | GooglePeopleClient
    | GoogleTasksClient
    | PendingOpRepo
    | RejectedChangeRepo
    | RemindersClient
    | SqlClient
    | SyncStateRepo
    | TaskRepo
  > = Layer.effect(SyncEngine)(make);
}
