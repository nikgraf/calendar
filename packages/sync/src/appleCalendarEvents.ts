import {
  AppleCalendarClient,
  type AppleCalendarClientShape,
  type AppleCalendarError,
  mapAppleEvent,
} from '@calendar/apple-calendar';
import { APPLE_CALENDAR_ACCOUNT_ID, type EventRecord, isMirrorUrl, Temporal } from '@calendar/core';
import { AccountRepo, CalendarRepo } from '@calendar/db';
import { EVENTS_KEY } from '@calendar/db/keys';
import {
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  type Scope,
  Semaphore,
  Stream,
} from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import type { SqlError } from 'effect/sql/SqlError';

/** EKEventStoreChanged arrives in bursts (iCloud sync, our own writes). */
const CHANGE_DEBOUNCE = '1 second';
/**
 * How long after a read that failed EventKit is asked again: first once
 * the Mac helper's restart backoff (5 s) is over, then twice as long each
 * time it fails in a row.
 */
const ASK_AGAIN_FIRST_MS = 6000;
const ASK_AGAIN_MAX_MS = 5 * 60_000;

export interface AppleCalendarEventsShape {
  /**
   * The Apple Calendar events overlapping [start, end), straight from
   * EventKit, limited to the mirrored calendars the user shows. Never
   * fails: no account, no access or no bridge simply means no events
   * (lost access also flags the account so the UI offers the way back).
   */
  readonly eventsInRange: (
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<ReadonlyArray<EventRecord>>;
  /**
   * The same read, failing when EventKit (or the calendar list) cannot be
   * read instead of answering no events: for a lookup that must tell an
   * event that is gone from one it could not see. An account flagged for
   * lost access is read anyway, so a refusal fails too (and still flags
   * it). No account, or every calendar hidden, is still no events.
   */
  readonly eventsInRangeOrFail: (
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<ReadonlyArray<EventRecord>, AppleCalendarError | SqlError>;
  /** Repaints event views (after a write or a store change). */
  readonly invalidate: Effect.Effect<void>;
}

/** The device zone floating Apple events are read in. */
export const deviceTimeZone = (): string => Temporal.Now.timeZoneId();

/**
 * Apple events are read through, never stored: EventKit expands series
 * itself and already is a local database, so a mirror would only add a
 * window to maintain and a second copy that could disagree with
 * Calendar.app. Every read asks EventKit, deliberately without a cache:
 * EventKit is local and fast, and a range memo invites the race where a
 * read that started before a write stores its stale answer after the
 * write cleared the memo. `EKEventStoreChanged` invalidates EVENTS_KEY,
 * which is how an edit in Calendar.app reaches the UI.
 */
const make: Effect.Effect<
  AppleCalendarEventsShape,
  never,
  AccountRepo | AppleCalendarClient | CalendarRepo | Reactivity | Scope.Scope
> = Effect.gen(function* () {
  const client: AppleCalendarClientShape = yield* AppleCalendarClient;
  const accountRepo = yield* AccountRepo;
  const calendarRepo = yield* CalendarRepo;
  const reactivity = yield* Reactivity;
  const invalidate = Effect.ignore(reactivity.invalidate([EVENTS_KEY]));
  const scope = yield* Effect.scope;

  // The read itself: fails when EventKit (or the calendar list) cannot be
  // read, and lost access flags the account.
  const readRange = (rangeStartUtc: number, rangeEndUtc: number) =>
    Effect.gen(function* () {
      const visible = new Set(
        (yield* calendarRepo.list(APPLE_CALENDAR_ACCOUNT_ID))
          .filter((calendar) => calendar.isVisible)
          .map((calendar) => calendar.id),
      );
      if (visible.size === 0) {
        return [];
      }
      const events = yield* client.events({ endUtc: rangeEndUtc, startUtc: rangeStartUtc });
      const now = yield* Clock.currentTimeMillis;
      const zone = deviceTimeZone();
      // Like Google's cancelled events (never stored), a meeting the
      // organizer cancelled is not drawn. Neither is a calendar mirror's
      // copy (its marker rides in the URL): the original is already here.
      return events
        .filter(
          (event) =>
            visible.has(event.calendarId) &&
            event.status !== 'cancelled' &&
            !isMirrorUrl(event.url),
        )
        .map((event) => mapAppleEvent(event, { deviceTimeZone: zone, now }));
    }).pipe(
      Effect.tapErrorTag('AppleCalendarAccessError', () =>
        Effect.ignore(accountRepo.setStatus(APPLE_CALENDAR_ACCOUNT_ID, 'reauth_required')),
      ),
    );

  // What the views show: no events without an account or without access.
  // An account flagged here is repainted by the pass that finds access
  // back (engine.ts).
  const readShown = (rangeStartUtc: number, rangeEndUtc: number) =>
    Effect.gen(function* () {
      const account = yield* accountRepo.get(APPLE_CALENDAR_ACCOUNT_ID);
      return account?.status === 'ok' ? yield* readRange(rangeStartUtc, rangeEndUtc) : [];
    }).pipe(Effect.catchTag('AppleCalendarAccessError', () => Effect.succeed([])));

  // A read that failed (the helper exited, timed out or is in its restart
  // backoff) drew the views without the Apple events, and nothing says
  // when EventKit answers again: the store did not change, and a helper
  // that exited only comes back with the next call. So the same range is
  // asked for until it is answered, and the views are repainted once:
  // repainting to find out would start a mirror pass and a notification
  // pass each time. It also ends once the account is gone or flagged.
  const answered = (
    rangeStartUtc: number,
    rangeEndUtc: number,
    waitMs = ASK_AGAIN_FIRST_MS,
  ): Effect.Effect<void> =>
    Effect.sleep(Duration.millis(waitMs)).pipe(
      Effect.andThen(readShown(rangeStartUtc, rangeEndUtc)),
      Effect.matchEffect({
        onFailure: () =>
          answered(rangeStartUtc, rangeEndUtc, Math.min(waitMs * 2, ASK_AGAIN_MAX_MS)),
        onSuccess: () => Effect.void,
      }),
    );
  // One such wait at a time, however many reads failed: its repaint reads
  // them all again. The turn is over before the repaint, so a read that
  // fails in it starts the next wait.
  const waiting = Semaphore.makeUnsafe(1);
  const repaintOnceAnswered = (rangeStartUtc: number, rangeEndUtc: number) =>
    waiting
      .withPermitsIfAvailable(1)(answered(rangeStartUtc, rangeEndUtc))
      .pipe(Effect.flatMap((waited) => (Option.isSome(waited) ? invalidate : Effect.void)));

  const eventsInRange = (rangeStartUtc: number, rangeEndUtc: number) =>
    readShown(rangeStartUtc, rangeEndUtc).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning('apple calendar events unavailable', { cause }).pipe(
          Effect.andThen(Effect.forkIn(repaintOnceAnswered(rangeStartUtc, rangeEndUtc), scope)),
          Effect.as([]),
        ),
      ),
    );

  // An account flagged for lost access is read all the same: a refusal
  // fails (the event is out of sight, not gone), and access that came back
  // answers before the next sync pass clears the flag.
  const eventsInRangeOrFail = (rangeStartUtc: number, rangeEndUtc: number) =>
    Effect.gen(function* () {
      if (!(yield* accountRepo.get(APPLE_CALENDAR_ACCOUNT_ID))) {
        return [];
      }
      return yield* readRange(rangeStartUtc, rangeEndUtc);
    });

  // In the layer's scope: it stops when the layer closes.
  yield* Effect.forkScoped(
    client.changes.pipe(
      Stream.debounce(CHANGE_DEBOUNCE),
      Stream.runForEach(() => invalidate),
    ),
  );

  return { eventsInRange, eventsInRangeOrFail, invalidate };
});

export class AppleCalendarEvents extends Context.Service<
  AppleCalendarEvents,
  AppleCalendarEventsShape
>()('@calendar/sync/appleCalendarEvents') {
  static readonly layer: Layer.Layer<
    AppleCalendarEvents,
    never,
    AccountRepo | AppleCalendarClient | CalendarRepo | Reactivity
  > = Layer.effect(AppleCalendarEvents)(make);
}

/** The Apple Calendar client + its read path, for hosts and test recipes. */
export const appleCalendarServicesLayer = (
  client: AppleCalendarClientShape,
): Layer.Layer<
  AppleCalendarClient | AppleCalendarEvents,
  never,
  AccountRepo | CalendarRepo | Reactivity
> => AppleCalendarEvents.layer.pipe(Layer.provideMerge(Layer.succeed(AppleCalendarClient, client)));
