import {
  buildSearchResults,
  cleanSearchQuery,
  daySpanRange,
  EMPTY_SEARCH_RESULTS,
  engineZoneId,
  type EventRecord,
  eventMatchesFilters,
  foldSearchText,
  isBlankSearchQuery,
  type NamedEntry,
  namesStartedBy,
  queryTerms,
  type SearchQuery,
  type SearchResults,
  type SearchSuggestion,
  searchWindow,
  seriesSearchOccurrences,
  type TaskRecord,
  taskMatchesFilters,
  Temporal,
} from '@calendar/core';
import { Clock, Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { type SearchCorpus, SearchIndex } from './searchIndex.ts';

const DAY_MS = 86_400_000;

/** People and places offered per kind while a word is typed. */
const SUGGESTION_LIMIT = 3;

/**
 * Where a matching series is walked for the occurrence that stands for
 * it: the query's days, else from its first occurrence to the end of the
 * search window (an endless series needs an end to look for its next one).
 */
const seriesRange = (
  master: EventRecord,
  query: SearchQuery,
  nowMs: number,
  zone: string,
): { readonly rangeEndUtc: number; readonly rangeStartUtc: number } => ({
  rangeEndUtc:
    query.to === undefined
      ? searchWindow(nowMs, zone).endUtc
      : daySpanRange(Temporal.PlainDate.from(query.to), 1, zone).endUtc,
  rangeStartUtc:
    query.from === undefined
      ? master.startUtc - DAY_MS
      : daySpanRange(Temporal.PlainDate.from(query.from), 1, zone).startUtc,
});

/**
 * The people and places the last words typed start, leaving out the ones
 * the query already filters on.
 */
const suggestionsFor = (corpus: SearchCorpus, query: SearchQuery): Array<SearchSuggestion> => {
  const taken = new Set(
    [...(query.people ?? []), ...(query.location === undefined ? [] : [query.location])].map(
      (value) => foldSearchText(value.trim()),
    ),
  );
  const offered = (kind: SearchSuggestion['kind'], names: ReadonlyArray<NamedEntry>) => {
    const found = namesStartedBy(
      names.filter((name) => !taken.has(foldSearchText(name.value.trim()))),
      query.terms,
      SUGGESTION_LIMIT,
    );
    if (found === undefined) {
      return [];
    }
    return found.names.map(({ count, label, value }): SearchSuggestion => ({
      count,
      kind,
      label,
      value,
      words: found.words,
    }));
  };
  return [
    ...(query.kind === 'task' ? [] : offered('person', corpus.people)),
    ...(query.kind === 'task' ? [] : offered('place', corpus.places)),
  ];
};

/**
 * The `search` rpc: what the views can show that answers `query` — every
 * word of it met in an item's text (`SearchIndex`: at a word's start,
 * inside it, or one edit away when it meets nothing as typed) and every
 * filter set — over every stored event whatever its age, the Apple events
 * of SEARCH_WINDOW_YEARS either side of today, and every task of the
 * visible lists. A matching series is not expanded over its whole life — an
 * hourly one would pass the expander's cap and drop out — but walked from
 * now to its next occurrence that is not over, else its latest one
 * (`seriesSearchOccurrences`), inside the query's days when it has some. An
 * override is a row of its own, found by its own text. Beside the hits:
 * how well each matched (the best come first), the people and places the
 * last words typed start, and the words read as a near spelling.
 */
export const searchCalendar = (
  query: SearchQuery,
  timeZone: string,
): Effect.Effect<SearchResults, SqlError, SearchIndex> =>
  Effect.gen(function* () {
    const clean = cleanSearchQuery(query);
    if (isBlankSearchQuery(clean)) {
      return EMPTY_SEARCH_RESULTS;
    }
    const zone = engineZoneId(timeZone);
    const nowMs = yield* Clock.currentTimeMillis;
    const corpus = yield* (yield* SearchIndex).corpus;
    const { near, scores } = corpus.text.match(queryTerms(clean), {
      exact: clean.exact === true,
    });

    const eventScores = new Map<EventRecord, number>();
    const taskScores = new Map<TaskRecord, number>();
    const skipped: Array<string> = [];
    for (const [position, score] of scores) {
      if (position >= corpus.events.length) {
        const task = corpus.tasks[position - corpus.events.length]!;
        if (taskMatchesFilters(task, clean)) {
          taskScores.set(task, score);
        }
        continue;
      }
      const event = corpus.events[position]!;
      if (!corpus.masters.has(event)) {
        if (eventMatchesFilters(event, clean, zone)) {
          eventScores.set(event, score);
        }
        continue;
      }
      // A master is judged on what all its occurrences share; the days are the walk's.
      const { from: _from, to: _to, ...undated } = clean;
      const range = seriesRange(event, clean, nowMs, zone);
      if (!eventMatchesFilters(event, undated, zone) || range.rangeStartUtc >= range.rangeEndUtc) {
        continue;
      }
      try {
        // The walk picks among occurrences inside the query's days: one hit per series, the right one.
        const occurrences = seriesSearchOccurrences(event, corpus.slotsOf(event), {
          accept: (occurrence) => eventMatchesFilters(occurrence, clean, zone),
          nowMs,
          timeZone: zone,
          ...range,
        });
        for (const occurrence of occurrences) {
          eventScores.set(occurrence, score);
        }
      } catch (error) {
        // As in the views: one broken rule must not fail the search.
        skipped.push(`${event.calendarId}/${event.id}: ${String(error)}`);
      }
    }
    if (skipped.length > 0) {
      yield* Effect.logWarning('recurring masters skipped in search', { skipped });
    }
    return buildSearchResults({
      events: [...eventScores.keys()],
      eventScore: (event) => eventScores.get(event) ?? 0,
      near,
      nowMs,
      suggestions: suggestionsFor(corpus, clean),
      tasks: [...taskScores.keys()],
      taskScore: (task) => taskScores.get(task) ?? 0,
      timeZone: zone,
    });
  });
