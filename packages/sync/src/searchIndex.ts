import {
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
  CALENDARS_KEY,
  EVENTS_KEY,
  EventRepo,
  TASKLISTS_KEY,
  TASKS_KEY,
  TaskRepo,
} from '@calendar/db';
import { Clock, Context, Effect, Layer } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import type { SqlError } from 'effect/sql/SqlError';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';

/**
 * Everything search reads, held in memory with its text index: every
 * stored event of the visible calendars whatever its age (a series once,
 * as its master), the Apple events EventKit answers for
 * SEARCH_WINDOW_YEARS either side of today (it answers only bounded
 * reads), and every task of the visible lists. Built on the first search
 * and again on the first search after a change: the same invalidation
 * that re-runs the UI's search marks it stale first, so a burst of
 * changes costs one build.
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
const placeLabel = (location: string): string => location.split('\n')[0]!.trim();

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

const build = Effect.fn('SearchIndex.build')(function* (nowMs: number) {
  const stored = yield* (yield* EventRepo).getWindow(EARLIEST_UTC, LATEST_UTC);
  const apple = yield* (yield* AppleCalendarEvents).eventsInRange(
    nowMs - APPLE_SPAN_MS,
    nowMs + APPLE_SPAN_MS,
  );
  const tasks = yield* (yield* TaskRepo).getVisible();
  const events = [...stored.singles, ...stored.masters, ...apple];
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
  return corpus;
});

const make = Effect.gen(function* () {
  const reactivity = yield* Reactivity;
  const context = yield* Effect.context<AppleCalendarEvents | EventRepo | TaskRepo>();
  // The corpus built last, and the UTC day it was built on: Apple's window moves with the day.
  let built: { readonly corpus: SearchCorpus; readonly day: number } | undefined;
  let changes = 0;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      reactivity.registerUnsafe([EVENTS_KEY, TASKS_KEY, CALENDARS_KEY, TASKLISTS_KEY], () => {
        changes += 1;
        built = undefined;
      }),
    ),
    (unregister) => Effect.sync(unregister),
  );

  const corpus = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const day = Math.floor(nowMs / DAY_MS);
    if (built !== undefined && built.day === day) {
      return built.corpus;
    }
    const before = changes;
    const fresh = yield* build(nowMs).pipe(Effect.provide(context));
    // A change while it was built leaves it stale: the next search builds again.
    if (changes === before) {
      built = { corpus: fresh, day };
    }
    return fresh;
  });

  return { corpus } satisfies SearchIndexShape;
});

export class SearchIndex extends Context.Service<SearchIndex, SearchIndexShape>()(
  'sync/SearchIndex',
) {
  static readonly layer: Layer.Layer<
    SearchIndex,
    never,
    AppleCalendarEvents | EventRepo | Reactivity | TaskRepo
  > = Layer.effect(SearchIndex)(make);
}
