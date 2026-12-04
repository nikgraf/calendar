import {
  calendarKey,
  emailKey,
  isAppleCalendarAccount,
  peopleMet,
  type EventRecord,
  type PeopleMet,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, EventRepo } from '@calendar/db';
import { Clock, Deferred, Effect } from 'effect';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { loadEventsInRange } from './eventsInRange.ts';

/** A year of events: the people met and the places been to. */
const RECENT_HISTORY_MS = 365 * 24 * 60 * 60 * 1000;
/**
 * Read again after this: dictation asks for its names as each phrase
 * starts and the guest lookups on each keystroke, and a year of events is
 * read once in a while, not on each.
 */
export const RECENT_TTL_MS = 5 * 60 * 1000;

export interface RecentEvents {
  readonly events: ReadonlyArray<EventRecord>;
  /** The people on the user's own meetings among them (`peopleMet`). */
  readonly met: PeopleMet;
  /** False when Google's rows, EventKit, the accounts or the calendars could not be read. */
  readonly whole: boolean;
}

const kept = new WeakMap<object, { at: number; recent: RecentEvents }>();
/** A read under way, which the lookups that ask meanwhile wait for. */
const reading = new WeakMap<object, Deferred.Deferred<RecentEvents>>();

/**
 * The last year of events, Google's stored rows with their series
 * expanded and EventKit's, and the people on the user's meetings among
 * them: read at most once per `RECENT_TTL_MS` for dictation's names and
 * the guest lookups, and once for all who ask while it runs. A store
 * that cannot be read gives nothing from it, and a read that missed one is
 * never kept: the next one asks again.
 */
export const loadRecentEvents = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const store = yield* EventRepo;
  const known = kept.get(store);
  if (known && now - known.at < RECENT_TTL_MS) {
    return known.recent;
  }
  // Checked and claimed in one step, so two lookups never both start one.
  const { done, started } = yield* Effect.sync(() => {
    const running = reading.get(store);
    if (running !== undefined) {
      return { done: running, started: false };
    }
    const fresh = Deferred.makeUnsafe<RecentEvents>();
    reading.set(store, fresh);
    return { done: fresh, started: true };
  });
  if (started) {
    // Detached: the keystroke that started the read may be dropped for
    // the next one, which waits for this same read.
    yield* Effect.forkDetach(
      readRecent(now).pipe(
        Effect.tap((recent) =>
          Effect.sync(() => {
            if (recent.whole) {
              kept.set(store, { at: now, recent });
            }
          }),
        ),
        Effect.exit,
        Effect.flatMap((exit) =>
          Effect.sync(() => reading.delete(store)).pipe(Effect.andThen(Deferred.done(done, exit))),
        ),
      ),
    );
  }
  return yield* Deferred.await(done);
});

const readRecent = (now: number) =>
  Effect.gen(function* () {
    let whole = true;
    const orNothing = <A>(fallback: A) =>
      Effect.orElseSucceed(() => {
        whole = false;
        return fallback;
      });
    // Google's rows and EventKit's apart: either failing leaves the other's
    // events, and EventKit's failure is told from no events (`OrFail`).
    // Access turned off is no failure here: it lasts until the user turns
    // it on again, and asking again on each keystroke would read a year of
    // Google's rows each time and flag the account again.
    const start = now - RECENT_HISTORY_MS;
    const google = yield* loadEventsInRange(start, now, { apple: false }).pipe(
      orNothing<ReadonlyArray<EventRecord>>([]),
    );
    const apple = yield* (yield* AppleCalendarEvents).eventsInRangeOrFail(start, now).pipe(
      Effect.catchTag('AppleCalendarAccessError', () => Effect.succeed([])),
      orNothing<ReadonlyArray<EventRecord>>([]),
    );
    const accounts = yield* (yield* AccountRepo).list().pipe(orNothing([]));
    const calendars = yield* (yield* CalendarRepo).list().pipe(orNothing([]));
    const events = [...google, ...apple];
    const met = peopleMet(events, {
      addresses: new Set(
        accounts.map((account) => emailKey(account.email)).filter((email) => email !== ''),
      ),
      calendars: new Set(
        calendars
          .filter(
            (calendar) =>
              calendar.accessRole === 'owner' &&
              !isAppleCalendarAccount({ id: calendar.accountId }),
          )
          .map(calendarKey),
      ),
    });
    return { events, met, whole } satisfies RecentEvents;
  });
