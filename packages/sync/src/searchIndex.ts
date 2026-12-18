import {
  APPLE_CALENDAR_ACCOUNT_ID,
  buildTextIndex,
  countNames,
  type EventRecord,
  type IndexedText,
  type NamedEntry,
  overriddenSlots,
  SEARCH_WINDOW_YEARS,
  type TaskRecord,
  type TextIndex,
} from '@calendar/core';
import {
  ACCOUNTS_KEY,
  AccountRepo,
  CALENDARS_KEY,
  EVENTS_KEY,
  EventRepo,
  TASKLISTS_KEY,
  TASKS_KEY,
  TaskRepo,
} from '@calendar/db';
import { Clock, Context, Deferred, Effect, Fiber, Layer } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import type { SqlError } from 'effect/sql/SqlError';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';

/**
 * Everything search reads, held in memory with its text index: every
 * stored event of the visible calendars whatever its age (a series once,
 * as its master), the Apple events EventKit answers for
 * SEARCH_WINDOW_YEARS either side of today (it answers only bounded
 * reads), and every task of the visible lists. Built on the first search
 * and again on the first search after a change (an account, a calendar, a
 * list, an event or a task): the same invalidation that re-runs the UI's
 * search marks it stale first, so a burst of changes costs one build, and
 * the searches that come while it runs wait for it. A write that changed
 * no row tells nobody (`committedReactivity.changes`), so a sync pass that
 * found everything as it was leaves it as it is. One built while EventKit
 * failed to answer serves the searches that waited for it only.
 */
export interface SearchCorpus {
  /** Stored rows, then Apple events: index positions 0 … events.length - 1. */
  readonly events: ReadonlyArray<EventRecord>;
  /** Masters among `events`: walked for an occurrence, never shown as they are. */
  readonly masters: ReadonlySet<EventRecord>;
  /** Guests by address, with how many events hold each. */
  readonly people: ReadonlyArray<NamedEntry>;
  /** Places by their text, with how many events hold each. */
  readonly places: ReadonlyArray<NamedEntry>;
  /** The slots a series' overrides took over, as the views skip them. */
  readonly slotsOf: (master: EventRecord) => ReadonlySet<number> | undefined;
  /** Index positions events.length … : the tasks. */
  readonly tasks: ReadonlyArray<TaskRecord>;
  readonly text: TextIndex;
}

export interface SearchIndexShape {
  readonly corpus: Effect.Effect<SearchCorpus, SqlError>;
}

const DAY_MS = 86_400_000;

/** The widest instants a stored row may hold (JavaScript's own date limits). */
const EARLIEST_UTC = -8.64e15;
const LATEST_UTC = 8.64e15;

/** How far either side of now Apple events are read: the search window and a day. */
const APPLE_SPAN_MS = (SEARCH_WINDOW_YEARS * 366 + 1) * DAY_MS;

/** One label line of a place: its first line, the rest is an address. */
const placeLabel = (location: string): string => (location.split('\n')[0] ?? '').trim();

const guests = (event: EventRecord) =>
  (event.attendees ?? []).filter((attendee) => attendee.isResource !== true);

/** A room booked as a guest is read as part of the place. */
const rooms = (event: EventRecord) =>
  (event.attendees ?? [])
    .filter((attendee) => attendee.isResource === true)
    .map((attendee) => attendee.displayName ?? attendee.email);

const eventText = (event: EventRecord): IndexedText => ({
  notes: event.description,
  people: [
    ...guests(event).flatMap((attendee) =>
      attendee.displayName === undefined
        ? [attendee.email]
        : [attendee.displayName, attendee.email],
    ),
    ...(event.organizerEmail === undefined ? [] : [event.organizerEmail]),
  ],
  place: [event.location, event.geo?.name, ...rooms(event)]
    .filter((part): part is string => part !== undefined && part !== '')
    .join('\n'),
  title: event.title,
});

const taskText = (task: TaskRecord): IndexedText => ({ notes: task.notes, title: task.title });

interface AppleRead {
  readonly events: ReadonlyArray<EventRecord>;
  /** False when EventKit failed to answer: none this time, asked again next search. */
  readonly kept: boolean;
}

/**
 * The Apple events of the window. No account, or one whose access was
 * lost, is no events until its row changes; a read that fails is no
 * events for this search only, never kept as the calendar's answer.
 */
const appleEvents = Effect.fn('SearchIndex.appleEvents')(function* (nowMs: number) {
  const account = yield* (yield* AccountRepo).get(APPLE_CALENDAR_ACCOUNT_ID);
  if (account?.status !== 'ok') {
    return { events: [], kept: true } satisfies AppleRead;
  }
  return yield* (yield* AppleCalendarEvents)
    .eventsInRangeOrFail(nowMs - APPLE_SPAN_MS, nowMs + APPLE_SPAN_MS)
    .pipe(
      Effect.map((events): AppleRead => ({ events, kept: true })),
      Effect.catchCause((cause) =>
        Effect.as(Effect.logWarning('search: apple calendar events unavailable', { cause }), {
          events: [],
          kept: false,
        } satisfies AppleRead),
      ),
    );
});

const build = Effect.fn('SearchIndex.build')(function* (nowMs: number) {
  const stored = yield* (yield* EventRepo).getWindow(EARLIEST_UTC, LATEST_UTC);
  const apple = yield* appleEvents(nowMs);
  const tasks = yield* (yield* TaskRepo).getVisible;
  const events = [...stored.singles, ...stored.masters, ...apple.events];
  const corpus: SearchCorpus = {
    events,
    masters: new Set(stored.masters),
    people: countNames(
      events.flatMap((event) =>
        guests(event)
          .filter((attendee) => attendee.isSelf !== true)
          .map((attendee) => ({
            label: attendee.displayName ?? attendee.email,
            value: attendee.email,
          })),
      ),
    ),
    places: countNames(
      events.flatMap((event) =>
        event.location === undefined || event.location.trim() === ''
          ? []
          : [{ label: placeLabel(event.location), value: event.location }],
      ),
    ),
    slotsOf: overriddenSlots(stored.overrides),
    tasks,
    text: buildTextIndex([...events.map(eventText), ...tasks.map(taskText)]),
  };
  return { corpus, kept: apple.kept };
});

/** A build under way: the change count and day it read, and the searches waiting for it. */
interface Build {
  readonly changes: number;
  readonly day: number;
  readonly done: Deferred.Deferred<SearchCorpus, SqlError>;
  fiber: Fiber.Fiber<SearchCorpus, SqlError> | undefined;
  waiters: number;
}

const make = Effect.gen(function* () {
  const reactivity = yield* Reactivity;
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<AccountRepo | AppleCalendarEvents | EventRepo | TaskRepo>();
  // The corpus built last, and the UTC day it was built on: Apple's window moves with the day.
  let built: { readonly corpus: SearchCorpus; readonly day: number } | undefined;
  // The build under way, if any.
  let building: Build | undefined;
  let changes = 0;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      reactivity.registerUnsafe(
        [ACCOUNTS_KEY, EVENTS_KEY, TASKS_KEY, CALENDARS_KEY, TASKLISTS_KEY],
        () => {
          changes += 1;
          built = undefined;
        },
      ),
    ),
    (unregister) => Effect.sync(unregister),
  );

  /**
   * Stops a build no search waits for once a change made it stale: its
   * corpus would never be kept. Searches that go while a sync writes page
   * after page would otherwise leave one full build running per page.
   */
  const dropIfUnwanted = (job: Build) =>
    job.waiters === 0 && job.changes !== changes && job.fiber !== undefined
      ? Effect.asVoid(Effect.forkIn(Fiber.interrupt(job.fiber), scope))
      : Effect.void;

  /** The build of the data as it is now, forked in the layer's scope, and claimed as under way. */
  const startBuild = (nowMs: number, day: number) =>
    Effect.gen(function* () {
      const previous = building;
      const job: Build = {
        changes,
        day,
        done: Deferred.makeUnsafe<SearchCorpus, SqlError>(),
        fiber: undefined,
        waiters: 0,
      };
      building = job;
      if (previous !== undefined) {
        yield* dropIfUnwanted(previous);
      }
      job.fiber = yield* Effect.forkIn(
        build(nowMs).pipe(
          Effect.provide(context),
          Effect.tap((fresh) =>
            Effect.sync(() => {
              // A change while it was built, or Apple events EventKit failed
              // to give, leave it stale: the next search builds again.
              if (fresh.kept && changes === job.changes) {
                built = { corpus: fresh.corpus, day };
              }
            }),
          ),
          Effect.map((fresh) => fresh.corpus),
          // Interrupted too (dropped, or the layer closing): every search waiting hears.
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (building === job) {
                building = undefined;
              }
            }).pipe(Effect.andThen(Deferred.done(job.done, exit))),
          ),
        ),
        scope,
      );
      return job;
    });

  const corpus = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const day = Math.floor(nowMs / DAY_MS);
    if (built?.day === day) {
      return built.corpus;
    }
    // Claimed and forked in one step that nothing interrupts: a search
    // that comes while a build of the same data runs waits for it rather
    // than starting its own, and the keystroke that started it may be
    // dropped for the next one, which waits for this same build. One that
    // comes after a change starts afresh: the build under way read the
    // rows from before it.
    // Only the wait itself can be interrupted: a search dropped while it
    // claims leaves its count to the `ensuring` already in place, or a
    // build it claimed would count a waiter that never comes back.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() =>
        Effect.flatMap(
          building?.changes === changes && building.day === day
            ? Effect.succeed(building)
            : startBuild(nowMs, day),
          (job) => {
            job.waiters += 1;
            return restore(Deferred.await(job.done)).pipe(
              Effect.ensuring(
                Effect.suspend(() => {
                  job.waiters -= 1;
                  return dropIfUnwanted(job);
                }),
              ),
            );
          },
        ),
      ),
    );
  });

  return { corpus } satisfies SearchIndexShape;
});

export class SearchIndex extends Context.Service<SearchIndex, SearchIndexShape>()(
  '@calendar/sync/searchIndex',
) {
  static readonly layer: Layer.Layer<
    SearchIndex,
    never,
    AccountRepo | AppleCalendarEvents | EventRepo | Reactivity | TaskRepo
  > = Layer.effect(SearchIndex)(make);
}
