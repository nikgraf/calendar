import { searchDatesIn } from '@calendar/ai';
import {
  type CalendarInfo,
  calendarKey,
  cleanSearchQuery,
  EMPTY_SEARCH_QUERY,
  foldFilterText,
  type NamedEntry,
  namesStartedBy,
  searchDateLabel,
  searchFilterChips,
  type SearchNames,
  type SearchQuery,
  searchQueryFromText,
  type SearchResults,
  searchWords,
  type TaskListInfo,
  withoutSearchFilter,
} from '@calendar/core';
import { useState } from 'react';
import { useToday } from './hooks.ts';

/**
 * The search field: the words typed and the filters as tokens beside
 * them, and the rows that offer to turn typed words into a token — a
 * person or place the user's own events hold (the search's own
 * suggestions), a calendar or list by its name, the days a date in the
 * words names. Taking one takes its words out of the field. Nothing reads
 * what the words mean: names are looked up, dates are a closed
 * vocabulary.
 *
 * Pure state and transitions here, tested without React; `useSearchField`
 * holds them.
 */

/** The typed words (split on spaces) a suggestion stands for: `count` from the `first`. */
export interface TypedWords {
  readonly count: number;
  readonly first: number;
}

export type SearchFieldSuggestion = {
  /** Unique among the rows: the field and the value. */
  readonly id: string;
  readonly label: string;
  readonly words: TypedWords;
} & (
  | { readonly key: string; readonly kind: 'calendar' | 'list' }
  | { readonly from: string; readonly kind: 'dates'; readonly to: string }
  | {
      readonly kind: 'person' | 'place';
      /** How many events hold it. */
      readonly uses: number;
      readonly value: string;
    }
);

export interface SearchFieldState {
  /** Names of values taken from a suggestion (a guest's address → their name), for the tokens. */
  readonly labels: ReadonlyMap<string, string>;
  readonly query: SearchQuery;
  /** What the field shows. */
  readonly text: string;
  /** Moves when the field must take `text` over (a token taken, Clear), never while typing. */
  readonly version: number;
}

export const EMPTY_SEARCH_FIELD: SearchFieldState = {
  labels: new Map(),
  query: EMPTY_SEARCH_QUERY,
  text: '',
  version: 0,
};

/** Rows of each kind offered at most: a few, so the results stay in view. */
const SUGGESTIONS_PER_KIND = 3;

/** Typing: the words are the field's, read as typed again; the filters stay. */
export const setSearchFieldText = (state: SearchFieldState, text: string): SearchFieldState => {
  const { exact: _exact, ...filters } = state.query;
  return { ...state, query: { ...filters, terms: searchQueryFromText(text).terms }, text };
};

/**
 * A token edited by hand (its popover, the Filters sheet): the filters as
 * edited, the words kept. The place stays as typed, its spaces too: the
 * field being typed in shows it, and one trimmed at every key could never
 * hold a second word. Whoever reads the query cleans it.
 */
export const setSearchFieldQuery = (
  state: SearchFieldState,
  query: SearchQuery,
): SearchFieldState => {
  const clean = cleanSearchQuery({
    ...query,
    exact: state.query.exact,
    terms: state.query.terms,
  });
  return {
    ...state,
    query: clean.location === undefined ? clean : { ...clean, location: query.location },
  };
};

/** "Search for lunhc": the words as typed, no near spelling. */
export const searchFieldExactly = (state: SearchFieldState): SearchFieldState => ({
  ...state,
  query: { ...state.query, exact: true },
});

const added = (keys: ReadonlyArray<string> | undefined, key: string): ReadonlyArray<string> =>
  keys?.includes(key) ? keys : [...(keys ?? []), key];

/** The filter a suggestion sets, on top of `query`. */
const withSuggestion = (query: SearchQuery, suggestion: SearchFieldSuggestion): SearchQuery => {
  switch (suggestion.kind) {
    case 'calendar':
      return { ...query, calendars: added(query.calendars, suggestion.key) };
    case 'dates':
      return { ...query, from: suggestion.from, to: suggestion.to };
    case 'list':
      return { ...query, lists: added(query.lists, suggestion.key) };
    case 'person':
      return { ...query, people: added(query.people, suggestion.value) };
    case 'place':
      return { ...query, location: suggestion.value };
  }
};

/**
 * A suggestion taken: its words out of the field, its filter a token. The
 * field keeps the other words, with a space after them to type on.
 */
export const takeSearchSuggestion = (
  state: SearchFieldState,
  suggestion: SearchFieldSuggestion,
): SearchFieldState => {
  const terms = searchQueryFromText(state.text).terms;
  const { count, first } = suggestion.words;
  const kept = [...terms.slice(0, first), ...terms.slice(first + count)];
  const labels =
    suggestion.kind === 'person' || suggestion.kind === 'place'
      ? new Map([...state.labels, [suggestion.value, suggestion.label]])
      : state.labels;
  return {
    labels,
    query: cleanSearchQuery(withSuggestion({ ...state.query, terms: kept }, suggestion)),
    text: kept.length === 0 ? '' : `${kept.join(' ')} `,
    version: state.version + 1,
  };
};

/** ⌫ in an empty field: the last token goes. */
export const removeLastSearchToken = (
  state: SearchFieldState,
  names: SearchNames,
): SearchFieldState => {
  const last = searchFilterChips(state.query, names).at(-1);
  return last === undefined
    ? state
    : { ...state, query: withoutSearchFilter(state.query, last.field, last.key) };
};

/** "Clear": no words, no tokens. */
export const clearSearchField = (state: SearchFieldState): SearchFieldState => ({
  ...EMPTY_SEARCH_FIELD,
  version: state.version + 1,
});

/** A field holding `query` — its words typed, its filters as tokens: a question's "Looked for". */
export const searchFieldWith = (
  state: SearchFieldState,
  query: SearchQuery,
  labels: ReadonlyMap<string, string> = new Map(),
): SearchFieldState => {
  const clean = cleanSearchQuery(query);
  return {
    labels: new Map([...state.labels, ...labels]),
    query: clean,
    text: clean.terms.join(' '),
    version: state.version + 1,
  };
};

const named = (label: string, value: string): NamedEntry => ({
  count: 0,
  label,
  value,
  words: [...new Set([...searchWords(label), ...searchWords(value)])],
});

/** The trailing typed words that start `entry`'s name, if any. */
const startedWords = (entry: NamedEntry, terms: ReadonlyArray<string>): TypedWords | undefined => {
  const found = namesStartedBy([entry], terms, 1);
  return found && { count: found.words, first: terms.length - found.words };
};

/**
 * The rows the field offers for its words, in order: the days a date in
 * them names, the people and places the search found (re-checked against
 * the words as they stand now, since its answer may be for a few letters
 * earlier), then calendars and lists by name. A filter already set is not
 * offered again.
 */
export const searchFieldSuggestions = ({
  calendars,
  results,
  state,
  taskLists,
  today,
}: {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  /** The search's latest answer: its people and places. */
  readonly results: SearchResults | null;
  readonly state: SearchFieldState;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly today: string;
}): ReadonlyArray<SearchFieldSuggestion> => {
  const terms = searchQueryFromText(state.text).terms;
  if (terms.length === 0) {
    return [];
  }
  const { query } = state;
  const rows: Array<SearchFieldSuggestion> = [];
  const dates = searchDatesIn(terms, today);
  if (dates !== undefined && !(dates.from === query.from && dates.to === query.to)) {
    rows.push({
      from: dates.from,
      id: `dates:${dates.from}..${dates.to}`,
      kind: 'dates',
      label: searchDateLabel(dates.from, dates.to, today) ?? '',
      to: dates.to,
      words: { count: dates.count, first: dates.first },
    });
  }
  for (const kind of ['person', 'place'] as const) {
    const set = kind === 'person' ? (query.people ?? []) : [query.location ?? ''];
    const taken = new Set(set.map(foldFilterText));
    for (const offered of (results?.suggestions ?? []).filter((entry) => entry.kind === kind)) {
      const words = startedWords(named(offered.label, offered.value), terms);
      if (words !== undefined && !taken.has(foldFilterText(offered.value))) {
        rows.push({
          id: `${kind}:${offered.value}`,
          kind,
          label: offered.label,
          uses: offered.count,
          value: offered.value,
          words,
        });
      }
    }
  }
  const containers = [
    ...calendars
      .filter((calendar) => calendar.isVisible && !query.calendars?.includes(calendarKey(calendar)))
      .map((calendar) => ({
        entry: named(calendar.summary, calendarKey(calendar)),
        kind: 'calendar' as const,
      })),
    ...taskLists
      .filter((list) => list.isVisible && !query.lists?.includes(`${list.accountId}:${list.id}`))
      .map((list) => ({
        entry: named(list.title, `${list.accountId}:${list.id}`),
        kind: 'list' as const,
      })),
  ];
  for (const kind of ['calendar', 'list'] as const) {
    let offered = 0;
    for (const container of containers.filter((entry) => entry.kind === kind)) {
      // By the name only: a key's account id is no word the user typed.
      const words = startedWords(
        { ...container.entry, words: searchWords(container.entry.label) },
        terms,
      );
      if (words !== undefined && offered < SUGGESTIONS_PER_KIND) {
        offered += 1;
        rows.push({
          id: `${kind}:${container.entry.value}`,
          key: container.entry.value,
          kind,
          label: container.entry.label,
          words,
        });
      }
    }
  }
  return rows;
};

/**
 * The field as a hook, with the names its tokens are labelled by. The
 * search itself is the app's (`useSearch` on `state.query`), so going
 * back from a result finds the same words, tokens and results.
 */
export const useSearchField = ({
  calendars,
  taskLists,
  timeZone,
}: {
  calendars: ReadonlyArray<CalendarInfo>;
  taskLists: ReadonlyArray<TaskListInfo>;
  timeZone: string;
}) => {
  const [state, setState] = useState<SearchFieldState>(EMPTY_SEARCH_FIELD);
  const today = useToday(timeZone);
  const names: SearchNames = {
    calendars: calendars.map(({ accountId, id, summary }) => ({ accountId, id, summary })),
    labels: state.labels,
    taskLists: taskLists.map(({ accountId, id, title }) => ({ accountId, id, title })),
    today,
  };
  return {
    clear: () => setState(clearSearchField),
    exactly: () => setState(searchFieldExactly),
    names,
    removeLast: () => setState((latest) => removeLastSearchToken(latest, names)),
    setQuery: (query: SearchQuery) => setState((latest) => setSearchFieldQuery(latest, query)),
    setText: (text: string) => setState((latest) => setSearchFieldText(latest, text)),
    showQuery: (query: SearchQuery, labels?: ReadonlyMap<string, string>) =>
      setState((latest) => searchFieldWith(latest, query, labels)),
    state,
    take: (suggestion: SearchFieldSuggestion) =>
      setState((latest) => takeSearchSuggestion(latest, suggestion)),
    today,
  };
};
