import { describe, expect, it } from 'vite-plus/test';
import { plainDateToUtcMs } from '../time/convert.ts';
import { Temporal } from '../time/temporal.ts';
import { Attendee, EventRecord, GeoLocation, TaskRecord } from '../types.ts';
import {
  cleanSearchQuery,
  EMPTY_SEARCH_QUERY,
  eventInDateRange,
  eventMatchesFilters,
  hasSearchFilters,
  isBlankSearchQuery,
  placeOnOneLine,
  queryTerms,
  searchQueryKey,
  searchQueryOfKey,
  taskMatchesFilters,
  toggleSearchKey,
  withoutSearchFilter,
} from './query.ts';

const VIENNA = 'Europe/Vienna';
const at = (wall: string): number =>
  Temporal.PlainDateTime.from(wall).toZonedDateTime(VIENNA).epochMilliseconds;

const event = (overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'work',
    endUtc: at('2026-10-14T10:00'),
    etag: null,
    id: 'e1',
    isAllDay: false,
    startUtc: at('2026-10-14T09:00'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Harbour planning',
    updatedAt: 0,
    ...overrides,
  });

const task = (overrides: Partial<TaskRecord> = {}) =>
  TaskRecord.make({
    accountId: 'acc',
    id: 't1',
    listId: 'groceries',
    provider: 'google',
    status: 'needsAction',
    title: 'Harbour fish',
    updatedAt: 0,
    ...overrides,
  });

describe('the query struct', () => {
  it('cleans blanks away, so equal searches are equal values and keys', () => {
    expect(
      cleanSearchQuery({
        calendars: [],
        location: '  ',
        people: [' Anna ', ''],
        terms: [' a ', ''],
      }),
    ).toEqual({ people: ['Anna'], terms: ['a'] });
    // A name given twice is one token.
    expect(cleanSearchQuery({ people: ['Anna', 'Anna '], terms: [] }).people).toEqual(['Anna']);
    expect(searchQueryKey({ calendars: ['b', 'a'], terms: ['x'] })).toBe(
      searchQueryKey({ calendars: ['a', 'b'], location: '', terms: ['x'] }),
    );
  });

  it('reads a key back, and nothing from a key that does not parse', () => {
    const query = { from: '2026-10-01', kind: 'task' as const, terms: ['fish'] };
    expect(searchQueryOfKey(searchQueryKey(query))).toEqual(query);
    expect(searchQueryOfKey('not json')).toEqual(EMPTY_SEARCH_QUERY);
    expect(searchQueryOfKey('{"kind":"note","terms":[]}')).toEqual(EMPTY_SEARCH_QUERY);
  });

  it('tells filters, words and a blank query apart', () => {
    expect(hasSearchFilters({ terms: ['a'] })).toBe(false);
    expect(hasSearchFilters({ allDay: false, terms: [] })).toBe(true);
    expect(isBlankSearchQuery({ terms: ['  '] })).toBe(true);
    expect(isBlankSearchQuery({ kind: 'event', terms: [] })).toBe(false);
    expect(queryTerms({ terms: ['Café harbour', 'X'] })).toEqual(['cafe', 'harbour', 'x']);
    expect(queryTerms({ terms: ['max@example.com'] })).toEqual(['max', 'example', 'com']);
    expect(isBlankSearchQuery({ terms: ['…'] })).toBe(true);
  });

  it('keeps words as typed apart from the filters, and in the key', () => {
    expect(cleanSearchQuery({ exact: false, terms: ['lunhc'] })).toEqual({ terms: ['lunhc'] });
    expect(hasSearchFilters({ exact: true, terms: ['lunhc'] })).toBe(false);
    expect(searchQueryKey({ exact: true, terms: ['lunhc'] })).not.toBe(
      searchQueryKey({ terms: ['lunhc'] }),
    );
  });
});

describe('eventInDateRange', () => {
  it('reads an all-day event by its dates, the end date exclusive', () => {
    const span = {
      endDate: '2026-10-03',
      endUtc: plainDateToUtcMs('2026-10-03'),
      isAllDay: true,
      startDate: '2026-10-01',
      startUtc: plainDateToUtcMs('2026-10-01'),
    };
    expect(eventInDateRange(span, '2026-10-02', '2026-10-02', VIENNA)).toBe(true);
    expect(eventInDateRange(span, '2026-10-03', undefined, VIENNA)).toBe(false);
    expect(eventInDateRange(span, undefined, '2026-09-30', VIENNA)).toBe(false);
  });

  it('reads a timed event by its days in the zone; one ending at midnight is its start day’s', () => {
    const late = {
      endUtc: at('2026-10-15T00:00'),
      isAllDay: false,
      startUtc: at('2026-10-14T22:00'),
    };
    expect(eventInDateRange(late, '2026-10-15', '2026-10-15', VIENNA)).toBe(false);
    expect(eventInDateRange(late, '2026-10-14', '2026-10-14', VIENNA)).toBe(true);
    // 23:30 Vienna is 21:30 UTC: still the 14th in Vienna, whatever UTC says.
    const night = {
      endUtc: at('2026-10-14T23:45'),
      isAllDay: false,
      startUtc: at('2026-10-14T23:30'),
    };
    expect(eventInDateRange(night, '2026-10-14', '2026-10-14', VIENNA)).toBe(true);
    expect(eventInDateRange(night, undefined, undefined, VIENNA)).toBe(true);
  });
});

describe('eventMatchesFilters', () => {
  it('ignores the words: the index matches those', () => {
    expect(eventMatchesFilters(event(), { terms: ['lunch'] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(event(), { kind: 'event', terms: [] }, VIENNA)).toBe(true);
  });

  it('picks events by calendar; a lists filter alone leaves events out; kind task too', () => {
    expect(eventMatchesFilters(event(), { calendars: ['acc:work'], terms: [] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(event(), { calendars: ['acc:home'], terms: [] }, VIENNA)).toBe(
      false,
    );
    expect(eventMatchesFilters(event(), { lists: ['acc:groceries'], terms: [] }, VIENNA)).toBe(
      false,
    );
    expect(
      eventMatchesFilters(
        event(),
        { calendars: ['acc:work'], lists: ['acc:groceries'], terms: [] },
        VIENNA,
      ),
    ).toBe(true);
    expect(eventMatchesFilters(event(), { kind: 'task', terms: [] }, VIENNA)).toBe(false);
  });

  it('reads all-day or not, the place (text or picked name) and the people, folded', () => {
    expect(eventMatchesFilters(event(), { allDay: true, terms: [] }, VIENNA)).toBe(false);
    expect(eventMatchesFilters(event(), { allDay: false, terms: [] }, VIENNA)).toBe(true);
    const placed = event({ location: 'Café Central, Wien' });
    expect(eventMatchesFilters(placed, { location: 'cafe central', terms: [] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(placed, { location: 'Graz', terms: [] }, VIENNA)).toBe(false);
    const lines = event({ location: 'Figlmüller\nWollzeile 5' });
    const shown = placeOnOneLine('Figlmüller\nWollzeile 5');
    expect(shown).toBe('Figlmüller Wollzeile 5');
    expect(eventMatchesFilters(lines, { location: shown, terms: [] }, VIENNA)).toBe(true);
    const named = event({
      geo: GeoLocation.make({ lat: 0, lng: 0, name: 'Hafen Wien', source: 'x' }),
    });
    expect(eventMatchesFilters(named, { location: 'hafen', terms: [] }, VIENNA)).toBe(true);
    const guests = event({
      attendees: [
        Attendee.make({
          displayName: 'Anna Ëxample',
          email: 'anna@example.com',
          responseStatus: 'accepted',
        }),
      ],
      organizerEmail: 'boss@example.com',
    });
    expect(eventMatchesFilters(guests, { people: ['anna example'], terms: [] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(guests, { people: ['boss@'], terms: [] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(guests, { people: ['anna', 'bob'], terms: [] }, VIENNA)).toBe(false);
  });

  it('applies the date range', () => {
    expect(eventMatchesFilters(event(), { from: '2026-10-14', terms: [] }, VIENNA)).toBe(true);
    expect(eventMatchesFilters(event(), { from: '2026-10-15', terms: [] }, VIENNA)).toBe(false);
  });
});

describe('taskMatchesFilters', () => {
  it('picks tasks by list and by kind; calendars alone leave tasks out', () => {
    expect(taskMatchesFilters(task(), { lists: ['acc:groceries'], terms: [] })).toBe(true);
    expect(taskMatchesFilters(task(), { lists: ['acc:work'], terms: [] })).toBe(false);
    expect(taskMatchesFilters(task(), { calendars: ['acc:work'], terms: [] })).toBe(false);
    expect(taskMatchesFilters(task(), { kind: 'event', terms: [] })).toBe(false);
    expect(taskMatchesFilters(task(), { kind: 'task', terms: [] })).toBe(true);
  });

  it('leaves tasks out of a filter only events can answer', () => {
    expect(taskMatchesFilters(task(), { location: 'Hafen', terms: [] })).toBe(false);
    expect(taskMatchesFilters(task(), { people: ['Anna'], terms: [] })).toBe(false);
    expect(taskMatchesFilters(task(), { allDay: true, terms: [] })).toBe(false);
  });

  it('needs a due day inside a date range', () => {
    expect(taskMatchesFilters(task(), { from: '2026-10-01', terms: [] })).toBe(false);
    expect(
      taskMatchesFilters(task({ dueDate: '2026-10-05' }), {
        from: '2026-10-01',
        terms: [],
        to: '2026-10-31',
      }),
    ).toBe(true);
    expect(
      taskMatchesFilters(task({ dueDate: '2026-11-01' }), { terms: [], to: '2026-10-31' }),
    ).toBe(false);
  });
});

describe('withoutSearchFilter and toggleSearchKey', () => {
  const full = {
    allDay: true,
    calendars: ['acc:work', 'acc:home'],
    from: '2026-10-01',
    kind: 'event' as const,
    location: 'Hafen',
    people: ['Anna'],
    terms: ['x'],
    to: '2026-10-31',
  };

  it('takes one filter away, a calendar by its key, the rest kept', () => {
    expect(withoutSearchFilter(full, 'dates')).not.toHaveProperty('from');
    expect(withoutSearchFilter(full, 'dates')).not.toHaveProperty('to');
    expect(withoutSearchFilter(full, 'calendar', 'acc:work').calendars).toEqual(['acc:home']);
    expect(
      withoutSearchFilter({ calendars: ['acc:work'], terms: [] }, 'calendar', 'acc:work'),
    ).toEqual({
      terms: [],
    });
    expect(withoutSearchFilter(full, 'people')).toEqual({
      ...full,
      people: undefined,
      terms: ['x'],
    });
    expect(
      withoutSearchFilter({ ...full, people: ['Anna', 'Bob'] }, 'people', 'Anna').people,
    ).toEqual(['Bob']);
  });

  it('toggles a key', () => {
    expect(toggleSearchKey(undefined, 'a')).toEqual(['a']);
    expect(toggleSearchKey(['a', 'b'], 'a')).toEqual(['b']);
  });
});
