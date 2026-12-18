import {
  ASK_ROW_LIMIT,
  type AskAnswer,
  type AskResult,
  cleanSearchQuery,
  daySpanRange,
  engineZoneId,
  type EventRecord,
  EventSearchHit,
  eventMatchesFilters,
  isNotOver,
  type SearchBestHit,
  type SearchQuery,
  searchWindow,
  seriesOccurrencesIn,
  type TaskRecord,
  Temporal,
  toZonedDateTime,
} from '@calendar/core';
import { Clock, Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { matchCorpus } from './search.ts';
import { SearchIndex } from './searchIndex.ts';

const DAY_MS = 86_400_000;

interface Placed {
  /** When it is, for the order: an event's start, a task's due day or when it was done. */
  readonly at: number | undefined;
  readonly row: SearchBestHit;
  readonly upcoming: boolean;
}

const dayStart = (date: string, zone: string): number =>
  Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: zone }).epochMilliseconds;

const placeEvent = (event: EventRecord, nowMs: number, today: string, zone: string): Placed => ({
  at:
    event.isAllDay && event.startDate !== undefined
      ? dayStart(event.startDate, zone)
      : event.startUtc,
  row: {
    hit: EventSearchHit.make({ event, repeating: event.recurringEventId !== undefined }),
    kind: 'event',
  },
  upcoming: isNotOver(event, nowMs, today),
});

/** A task is still to come while it is open and not due before today; undated open ones too. */
const placeTask = (task: TaskRecord, today: string, zone: string): Placed => ({
  at: task.dueDate === undefined ? task.completedAt : dayStart(task.dueDate, zone),
  row: { kind: 'task', task },
  upcoming: task.status !== 'completed' && (task.dueDate === undefined || task.dueDate >= today),
});

const soonestFirst = (a: Placed, b: Placed): number =>
  (a.at ?? Number.POSITIVE_INFINITY) - (b.at ?? Number.POSITIVE_INFINITY);
const latestFirst = (a: Placed, b: Placed): number =>
  (b.at ?? Number.NEGATIVE_INFINITY) - (a.at ?? Number.NEGATIVE_INFINITY);

/** The first entry with a time: what latest or next stands on. */
const timed = (entries: ReadonlyArray<Placed>) =>
  entries.filter((entry) => entry.at !== undefined).slice(0, 1);

/**
 * The `ask` rpc: what a question's plan finds (`AskResult`). The query
 * matches as a search does (`matchCorpus`), but a series stands as every
 * occurrence in the query's days — from its first one and up to the end
 * of the search window when the query names none — so a count is a count
 * of times. The latest needs nothing after now and the next nothing
 * before it, so neither expands that side. The latest is the match over
 * last, the next the match not over that comes first; a row without a
 * time (an undated task) is neither, but counts and is listed. A word
 * meets only its strongest kind of match ("ann" a whole "Ann" where one
 * is held, never "planning"), and one that matches nothing is read as its
 * near spelling, as in a search, and the result says so (`near`), for
 * the sentence to tell.
 */
export const askCalendar = (
  answer: AskAnswer,
  query: SearchQuery,
  timeZone: string,
): Effect.Effect<AskResult, SqlError, SearchIndex> =>
  Effect.gen(function* () {
    const clean = cleanSearchQuery(query);
    const zone = engineZoneId(timeZone);
    const nowMs = yield* Clock.currentTimeMillis;
    const today = toZonedDateTime(nowMs, zone).toPlainDate().toString();
    const corpus = yield* (yield* SearchIndex).corpus;
    const first =
      clean.from === undefined
        ? undefined
        : daySpanRange(Temporal.PlainDate.from(clean.from), 1, zone).startUtc;
    const last =
      clean.to === undefined
        ? searchWindow(nowMs, zone).endUtc
        : daySpanRange(Temporal.PlainDate.from(clean.to), 1, zone).endUtc;
    // A day either side of now: an all-day occurrence's UTC instants are hours off the zone's day.
    const end = answer === 'latest' ? Math.min(last, nowMs + DAY_MS) : last;
    const { events, near, skipped, tasks } = matchCorpus(
      corpus,
      clean,
      zone,
      (master) => {
        const start = Math.max(
          first ?? master.startUtc - DAY_MS,
          answer === 'next' ? nowMs - DAY_MS : Number.NEGATIVE_INFINITY,
        );
        return start >= end
          ? []
          : seriesOccurrencesIn(master, corpus.slotsOf(master), {
              rangeEndUtc: end,
              rangeStartUtc: start,
            }).filter((occurrence) => eventMatchesFilters(occurrence, clean, zone));
      },
      { strongest: true },
    );
    if (skipped.length > 0) {
      yield* Effect.logWarning('recurring masters skipped in a question', { skipped });
    }
    const placed = [
      ...[...events.keys()].map((event) => placeEvent(event, nowMs, today, zone)),
      ...[...tasks.keys()].map((task) => placeTask(task, today, zone)),
    ];
    const upcoming = placed.filter((entry) => entry.upcoming).sort(soonestFirst);
    const past = placed.filter((entry) => !entry.upcoming).sort(latestFirst);
    const rows =
      answer === 'latest'
        ? timed(past)
        : answer === 'next'
          ? timed(upcoming)
          : [...upcoming, ...past].slice(0, ASK_ROW_LIMIT);
    return {
      near,
      past: past.length,
      rows: rows.map((entry) => entry.row),
      upcoming: upcoming.length,
    };
  });
