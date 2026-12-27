import {
  CalendarInfo,
  EMPTY_SEARCH_RESULTS,
  type SearchNames,
  type SearchResults,
  TaskListInfo,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  clearSearchField,
  EMPTY_SEARCH_FIELD,
  removeLastSearchToken,
  type SearchFieldState,
  searchFieldExactly,
  searchFieldSuggestions,
  searchFieldWith,
  setSearchFieldQuery,
  setSearchFieldText,
  takeSearchSuggestion,
} from './searchField.ts';

// A Wednesday.
const TODAY = '2026-10-14';

const CALENDARS = [
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#4285f4',
    id: 'family',
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: 'Family',
    timeZone: 'Europe/Vienna',
  }),
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#4285f4',
    id: 'fasting',
    isPrimary: false,
    isVisible: false,
    provider: 'google',
    summary: 'Fasting',
    timeZone: 'Europe/Vienna',
  }),
];

const LISTS = [
  TaskListInfo.make({
    accountId: 'acc',
    id: 'groceries',
    isVisible: true,
    provider: 'google',
    title: 'Groceries',
  }),
];

const RESULTS: SearchResults = {
  ...EMPTY_SEARCH_RESULTS,
  suggestions: [
    {
      count: 4,
      kind: 'person',
      label: 'Sarah Keller',
      value: 'sarah@example.com',
      words: 1,
    },
    { count: 2, kind: 'place', label: 'Figlmüller', value: 'Figlmüller\nWollzeile 5', words: 1 },
  ],
};

const NAMES: SearchNames = { calendars: [], taskLists: [], today: TODAY };

const typed = (text: string): SearchFieldState => setSearchFieldText(EMPTY_SEARCH_FIELD, text);

const rows = (state: SearchFieldState, results: SearchResults | null = RESULTS) =>
  searchFieldSuggestions({
    calendars: CALENDARS,
    results,
    state,
    taskLists: LISTS,
    today: TODAY,
  });

describe('the search field', () => {
  it('keeps the words typed apart from the tokens', () => {
    const state = setSearchFieldQuery(typed('lunch anna'), { kind: 'task', terms: ['ignored'] });
    expect(state.query).toEqual({ kind: 'task', terms: ['lunch', 'anna'] });
    expect(setSearchFieldText(state, 'dinner').query).toEqual({ kind: 'task', terms: ['dinner'] });
  });

  it('keeps a place as it is typed, so that a second word can follow the space', () => {
    const kept = ['Café ', 'Café H', '  '].map(
      (location) => setSearchFieldQuery(typed(''), { location, terms: [] }).query.location,
    );
    expect(kept).toEqual(['Café ', 'Café H', undefined]);
  });

  it('searches the words exactly until they change', () => {
    const exact = searchFieldExactly(typed('lunhc'));
    expect(exact.query.exact).toBe(true);
    expect(setSearchFieldText(exact, 'lunh').query).toEqual({ terms: ['lunh'] });
  });

  it('takes a suggestion: its words out of the field, its filter a token, its name kept', () => {
    const state = typed('lunch sarah ke');
    const [person] = rows(state).filter((row) => row.kind === 'person');
    expect(person?.words).toEqual({ count: 2, first: 1 });
    const taken = takeSearchSuggestion(state, person!);
    expect(taken.text).toBe('lunch ');
    expect(taken.query).toEqual({ people: ['sarah@example.com'], terms: ['lunch'] });
    expect(taken.labels.get('sarah@example.com')).toBe('Sarah Keller');
    expect(taken.version).toBe(state.version + 1);
  });

  it('takes a date from the middle of the words', () => {
    const state = typed('lunch last month anna');
    const [dates] = rows(state, null);
    expect(dates).toMatchObject({
      from: '2026-09-01',
      kind: 'dates',
      label: 'Sep 1 – Sep 30',
      to: '2026-09-30',
    });
    const taken = takeSearchSuggestion(state, dates!);
    expect(taken.text).toBe('lunch anna ');
    expect(taken.query).toEqual({
      from: '2026-09-01',
      terms: ['lunch', 'anna'],
      to: '2026-09-30',
    });
  });

  it('removes the last token on ⌫, and clears all', () => {
    const state = setSearchFieldQuery(typed(''), {
      kind: 'event',
      people: ['anna@example.com', 'ben@example.com'],
      terms: [],
    });
    expect(removeLastSearchToken(state, NAMES).query).toEqual({
      kind: 'event',
      people: ['anna@example.com'],
      terms: [],
    });
    expect(removeLastSearchToken(typed(''), NAMES)).toEqual(typed(''));
    expect(clearSearchField(state)).toEqual({ ...EMPTY_SEARCH_FIELD, version: state.version + 1 });
  });

  it('shows a question’s query as words and tokens', () => {
    const state = searchFieldWith(
      typed('x'),
      { people: ['sarah@example.com'], terms: ['lunch', ''] },
      new Map([['sarah@example.com', 'Sarah Keller']]),
    );
    expect(state.text).toBe('lunch');
    expect(state.query).toEqual({ people: ['sarah@example.com'], terms: ['lunch'] });
    expect(state.labels.get('sarah@example.com')).toBe('Sarah Keller');
  });
});

const kinds = (state: SearchFieldState, results?: SearchResults | null) =>
  rows(state, results).map((row) => `${row.kind}:${row.label}`);

describe('searchFieldSuggestions', () => {
  it('offers the people and places the last words still start', () => {
    expect(kinds(typed('sar'))).toEqual(['person:Sarah Keller']);
    expect(kinds(typed('figl'))).toEqual(['place:Figlmüller']);
    // The answer was for "sar"; "sarx" starts no name any more.
    expect(kinds(typed('sarx'))).toEqual([]);
  });

  it('offers visible calendars and lists by their name, not their key', () => {
    expect(kinds(typed('dinner fam'))).toEqual(['calendar:Family']);
    expect(kinds(typed('gro'))).toEqual(['list:Groceries']);
    expect(kinds(typed('fas'))).toEqual([]);
    expect(kinds(typed('acc'))).toEqual([]);
  });

  it('offers nothing already a token, and nothing without words', () => {
    const state = setSearchFieldQuery(typed('sar fam'), {
      calendars: ['acc:family'],
      people: ['sarah@example.com'],
      terms: [],
    });
    expect(kinds(state)).toEqual([]);
    // The place as its field gives it back while it is typed in: on one line, a space at its end.
    const placed = { location: 'Figlmüller Wollzeile 5 ', terms: [] };
    expect(kinds(typed('figl'))).toEqual(['place:Figlmüller']);
    expect(kinds(setSearchFieldQuery(typed('figl'), placed))).toEqual([]);
    expect(kinds(typed(''))).toEqual([]);
  });
});
