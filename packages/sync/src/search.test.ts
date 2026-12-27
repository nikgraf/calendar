import {
  type AppleCalendarClientShape,
  type AppleCalendarJson,
  AppleCalendarRequestError,
  type AppleEventJson,
  makeFakeAppleCalendarClient,
} from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  APPLE_REMINDERS_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EMPTY_SEARCH_RESULTS,
  EventRecord,
  encodeMirrorUrl,
  mirrorKeyHash,
  mirrorTag,
  type SearchQuery,
  searchQueryFromText,
  type SearchResults,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  EventRepo,
  reposLayer,
  runMigrations,
  TaskRepo,
} from '@calendar/db';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { commonBackendHandlers } from './backendHandlers.ts';
import { SearchIndex } from './searchIndex.ts';

const VIENNA = 'Europe/Vienna';
const HOUR = 3_600_000;

/** The instant a wall-clock time names in Vienna. */
const at = (wall: string): number =>
  Temporal.PlainDateTime.from(wall).toZonedDateTime(VIENNA).epochMilliseconds;

// A Saturday evening, the day before Vienna leaves summer time: the
// weekly series below cross the change.
const NOW = at('2026-10-24T18:00');

const search = (query: string | SearchQuery) =>
  commonBackendHandlers.search({
    query: typeof query === 'string' ? searchQueryFromText(query) : query,
    timeZone: VIENNA,
  });

const account = (id: string, provider: 'apple' | 'google') =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email: provider === 'google' ? `${id}@example.com` : '',
    id,
    provider,
    status: 'ok',
    tasksEnabled: true,
  });

const calendar = (overrides: Partial<CalendarInfo>) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#4285f4',
    id: 'work',
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: 'Work',
    timeZone: VIENNA,
    ...overrides,
  });

const event = (id: string, start: number, overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    calendarId: 'work',
    endUtc: start + HOUR,
    etag: null,
    id,
    isAllDay: false,
    startTimeZone: VIENNA,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: id,
    updatedAt: 1,
    ...overrides,
  });

const list = (overrides: Partial<TaskListInfo>) =>
  TaskListInfo.make({
    accountId: 'acc',
    id: 'inbox',
    isVisible: true,
    provider: 'google',
    title: 'Inbox',
    ...overrides,
  });

const task = (id: string, overrides: Partial<TaskRecord> = {}) =>
  TaskRecord.make({
    accountId: 'acc',
    id,
    listId: 'inbox',
    provider: 'google',
    status: 'needsAction',
    title: id,
    updatedAt: 1,
    ...overrides,
  });

const appleCalendar = (overrides: Partial<AppleCalendarJson>): AppleCalendarJson => ({
  allowsModifications: true,
  colorHex: '#34c759',
  id: 'ek-home',
  isDefault: true,
  sourceTitle: 'iCloud',
  sourceType: 'calDAV',
  title: 'Home',
  type: 'calDAV',
  ...overrides,
});

const appleEvent = (id: string, start: number, overrides: Partial<AppleEventJson> = {}) => ({
  calendarId: 'ek-home',
  endUtc: start + HOUR,
  hasRecurrence: false,
  id,
  isAllDay: false,
  isDetached: false,
  startUtc: start,
  status: 'confirmed' as const,
  timeZone: VIENNA,
  title: id,
  updatedAt: 1,
  ...overrides,
});

// Team lunch: weekly on Saturdays from three weeks back. Today's (noon)
// is over; next week's was cancelled on its own, so the series' next
// occurrence is the one after.
const TEAM_LUNCH_START = at('2026-10-03T12:00');
const CANCELLED_SLOT = at('2026-10-31T12:00');

const fake = () =>
  makeFakeAppleCalendarClient({
    calendars: [
      appleCalendar({}),
      appleCalendar({ id: 'ek-hidden', isDefault: false, title: 'Hidden' }),
    ],
    events: [
      { event: appleEvent('Lunch at the lake', at('2026-10-27T12:30')) },
      {
        event: appleEvent('ek-yoga', at('2026-10-05T07:00'), {
          hasRecurrence: true,
          occurrenceStartUtc: at('2026-10-05T07:00'),
          title: 'Yoga before lunch',
        }),
        recurrence: ['RRULE:FREQ=WEEKLY'],
      },
      {
        event: appleEvent('Lunch in a hidden calendar', at('2026-10-26T12:00'), {
          calendarId: 'ek-hidden',
        }),
      },
      {
        // A calendar mirror's copy carries its marker in the URL.
        event: appleEvent('Lunch copy', at('2026-10-27T12:30'), {
          url: encodeMirrorUrl({
            contentHash: '0123456789abcdef',
            keyHash: mirrorKeyHash('mirror-1', 'g|work|lunch'),
            rev: 1000,
            tag: mirrorTag('mirror-1'),
          }),
        }),
      },
    ],
  });

const seed = Effect.gen(function* () {
  const accounts = yield* AccountRepo;
  for (const entry of [
    account('acc', 'google'),
    account(APPLE_CALENDAR_ACCOUNT_ID, 'apple'),
    account(APPLE_REMINDERS_ACCOUNT_ID, 'apple'),
  ]) {
    yield* accounts.upsert(entry);
  }
  yield* (yield* CalendarRepo).upsertMany([
    calendar({}),
    calendar({ id: 'hidden', isVisible: false, summary: 'Hidden' }),
    calendar({ id: 'family', summary: 'Family (mirror destination)' }),
    calendar({
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      id: 'ek-home',
      provider: 'apple',
      summary: 'Home',
    }),
    calendar({
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      id: 'ek-hidden',
      isVisible: false,
      provider: 'apple',
      summary: 'Hidden',
    }),
  ]);
  yield* (yield* EventRepo).upsertMany([
    event('Lunch with Anna', at('2026-10-29T12:00'), { location: 'Café Central' }),
    event('Lunch with Ben', at('2026-09-14T12:00')),
    event('Lunch, called off', at('2026-10-28T12:00'), { status: 'cancelled' }),
    event('Lunch in a hidden calendar', at('2026-10-26T12:00'), { calendarId: 'hidden' }),
    event('Lunch with Anna (copy)', at('2026-10-29T12:00'), {
      calendarId: 'family',
      id: 'slnvmrcopy',
      mirror: 'tag.1.hash',
    }),
    event('team-lunch', TEAM_LUNCH_START, {
      recurrence: ['RRULE:FREQ=WEEKLY'],
      title: 'Team lunch',
    }),
    event('team-lunch_20261031T110000Z', CANCELLED_SLOT, {
      originalStartUtc: CANCELLED_SLOT,
      recurringEventId: 'team-lunch',
      status: 'cancelled',
      title: 'Team lunch',
    }),
    // A series that does not match, with one occurrence renamed on its own.
    event('standup', at('2026-10-05T09:00'), {
      recurrence: ['RRULE:FREQ=DAILY'],
      title: 'Standup',
    }),
    event('standup_20261027T080000Z', at('2026-10-27T11:30'), {
      originalStartUtc: at('2026-10-27T09:00'),
      recurringEventId: 'standup',
      title: 'Standup over lunch',
    }),
  ]);
  const tasks = yield* TaskRepo;
  yield* tasks.upsertLists(
    [
      list({}),
      list({ id: 'someday', isVisible: false, title: 'Someday' }),
      list({
        accountId: APPLE_REMINDERS_ACCOUNT_ID,
        id: 'ek-reminders',
        provider: 'apple',
        title: 'Reminders',
      }),
    ],
    1,
  );
  yield* tasks.upsertTasks(
    [
      task('Book a lunch table', { dueDate: '2026-10-26' }),
      task('Lunch someday', { listId: 'someday' }),
      task('Groceries', {
        accountId: APPLE_REMINDERS_ACCOUNT_ID,
        listId: 'ek-reminders',
        notes: 'Bread, and something for the lunch box',
        provider: 'apple',
      }),
      task('Lunch receipts', {
        accountId: APPLE_REMINDERS_ACCOUNT_ID,
        completedAt: at('2026-10-20T10:00'),
        listId: 'ek-reminders',
        provider: 'apple',
        status: 'completed',
      }),
    ],
    1,
  );
});

const testLayer = (apple = fake()) =>
  SearchIndex.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(apple.client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const titles = (group: SearchResults['upcoming']) => group.hits.map((hit) => hit.event.title);

const starts = (group: SearchResults['upcoming']) =>
  group.hits.map((hit) => [hit.event.title, hit.event.startUtc]);

const accountsOf = (found: SearchResults) =>
  new Set([...found.upcoming.hits, ...found.past.hits].map((hit) => hit.event.accountId));

describe('search handler', () => {
  it.effect('finds what the views show, one hit per series', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const found = yield* search('lunch');

      expect(titles(found.upcoming)).toEqual([
        'Yoga before lunch',
        'Standup over lunch',
        'Lunch at the lake',
        'Lunch with Anna',
        'Team lunch',
      ]);
      expect(titles(found.past)).toEqual(['Lunch with Ben']);

      const byTitle = new Map(found.upcoming.hits.map((hit) => [hit.event.title, hit]));
      // The cancelled occurrence is skipped: the next one is a week later,
      // in winter time.
      expect(byTitle.get('Team lunch')).toMatchObject({
        event: { recurringEventId: 'team-lunch', startUtc: at('2026-11-07T12:00') },
        repeating: true,
      });
      // EventKit's series, read through: Monday's occurrence.
      expect(byTitle.get('Yoga before lunch')).toMatchObject({
        event: {
          accountId: APPLE_CALENDAR_ACCOUNT_ID,
          recurringEventId: 'ek-yoga',
          startUtc: at('2026-10-26T07:00'),
        },
        repeating: true,
      });
      // The one renamed occurrence of a series that does not match.
      expect(byTitle.get('Standup over lunch')).toMatchObject({
        event: { id: 'standup_20261027T080000Z', recurringEventId: 'standup' },
        repeating: true,
      });
      expect(byTitle.get('Lunch at the lake')?.repeating).toBe(false);
      expect(found.upcoming.total).toBe(5);

      expect(found.tasks.tasks.map((entry) => entry.title)).toEqual([
        'Book a lunch table',
        'Groceries',
        'Lunch receipts',
      ]);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('matches every word, across the fields, accents and case aside', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      expect(titles((yield* search('LUNCH cafe')).upcoming)).toEqual(['Lunch with Anna']);
      expect(titles((yield* search('anna ben')).upcoming)).toEqual([]);
      expect((yield* search('box')).tasks.tasks.map((entry) => entry.title)).toEqual(['Groceries']);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('finds a series too frequent to expand over the whole window at once', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      yield* (yield* EventRepo).upsertMany([
        // Every hour since three weeks ago: tens of thousands of occurrences
        // over the search window, past the expander's iteration cap.
        event('hourly-ping', at('2026-10-03T00:30'), {
          endUtc: at('2026-10-03T00:45'),
          recurrence: ['RRULE:FREQ=HOURLY'],
          title: 'Hourly ping',
        }),
        // Hourly too, but over since last year: its latest occurrence stands for it.
        event('hourly-old', at('2025-01-01T00:30'), {
          endUtc: at('2025-01-01T00:45'),
          recurrence: ['RRULE:FREQ=HOURLY;UNTIL=20250601T000000Z'],
          title: 'Hourly backup',
        }),
      ]);
      const found = yield* search('hourly');
      expect(found.upcoming.hits).toHaveLength(1);
      expect(found.upcoming.hits[0]).toMatchObject({
        // 17:30 is over at 18:00; the next one is half past six.
        event: { recurringEventId: 'hourly-ping', startUtc: at('2026-10-24T18:30') },
        repeating: true,
      });
      expect(found.past.hits).toHaveLength(1);
      expect(found.past.hits[0]).toMatchObject({
        event: { recurringEventId: 'hourly-old', startUtc: Date.UTC(2025, 4, 31, 23, 30) },
        repeating: true,
      });
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('shows a series by its next matching occurrence, a renamed one on its own', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      // Mondays at ten; Monday's occurrence is renamed for an offsite.
      const renamedSlot = at('2026-10-26T10:00');
      yield* (yield* EventRepo).upsertMany([
        event('weekly-sync', at('2026-10-05T10:00'), {
          recurrence: ['RRULE:FREQ=WEEKLY'],
          title: 'Weekly sync',
        }),
        event('weekly-sync_20261026T090000Z', renamedSlot, {
          originalStartUtc: renamedSlot,
          recurringEventId: 'weekly-sync',
          title: 'Offsite',
        }),
      ]);
      expect((yield* search('weekly')).upcoming.hits).toMatchObject([
        { event: { startUtc: at('2026-11-02T10:00'), title: 'Weekly sync' }, repeating: true },
      ]);
      expect((yield* search('offsite')).upcoming.hits).toMatchObject([
        { event: { id: 'weekly-sync_20261026T090000Z', title: 'Offsite' }, repeating: true },
      ]);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('counts an Apple occurrence changed on its own to its series: still one hit', () => {
    const apple = fake();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      // Next week's yoga starts two hours later. EventKit gives an
      // occurrence changed on its own an identifier of its own.
      const slot = at('2026-11-02T07:00');
      yield* apple.client.update({
        changes: { endUtc: slot + 3 * HOUR, startUtc: slot + 2 * HOUR },
        ref: { id: 'ek-yoga', originalStartUtc: slot },
        span: 'thisEvent',
      });
      expect(apple.state.series.get('ek-yoga')?.detached.get(slot)?.id).not.toBe('ek-yoga');
      const found = yield* search('yoga');
      expect(found.upcoming.hits).toMatchObject([
        {
          event: { recurringEventId: 'ek-yoga', startUtc: at('2026-10-26T07:00') },
          repeating: true,
        },
      ]);
      expect(found.upcoming.total).toBe(1);
    }).pipe(Effect.provide(testLayer(apple)));
  });

  it.effect('finds by filters alone: calendars, kind, all-day, people, place', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      yield* (yield* EventRepo).upsertMany([
        event('Harbour walk', at('2026-10-30T15:00'), {
          attendees: [
            Attendee.make({
              displayName: 'Ana Ëxample',
              email: 'ana@example.com',
              responseStatus: 'accepted',
            }),
          ],
          calendarId: 'family',
          organizerEmail: 'teo@example.com',
        }),
        event('Hafen day', at('2026-10-31T00:00'), {
          endDate: '2026-11-01',
          isAllDay: true,
          startDate: '2026-10-31',
        }),
      ]);
      // Only the family calendar: its own event, no tasks.
      const family = yield* search({ calendars: ['acc:family'], terms: [] });
      // (the mirror copy in it stays hidden, as everywhere)
      expect(titles(family.upcoming)).toEqual(['Harbour walk']);
      expect(family.tasks.total).toBe(0);
      // A guest's name (accents folded) or the organizer's address.
      expect(titles((yield* search({ people: ['ana example'], terms: [] })).upcoming)).toEqual([
        'Harbour walk',
      ]);
      expect(titles((yield* search({ people: ['teo@'], terms: [] })).upcoming)).toEqual([
        'Harbour walk',
      ]);
      // All-day only, with a word.
      expect(titles((yield* search({ allDay: true, terms: ['hafen'] })).upcoming)).toEqual([
        'Hafen day',
      ]);
      // The place text.
      expect(titles((yield* search({ location: 'central', terms: [] })).upcoming)).toEqual([
        'Lunch with Anna',
      ]);
      // Tasks only: no event read at all; a list picks tasks.
      const onlyTasks = yield* search({ kind: 'task', terms: ['lunch'] });
      expect(onlyTasks.upcoming.total + onlyTasks.past.total).toBe(0);
      expect(onlyTasks.tasks.tasks.map((entry) => entry.title)).toEqual([
        'Book a lunch table',
        'Groceries',
        'Lunch receipts',
      ]);
      const reminders = yield* search({
        lists: [`${APPLE_REMINDERS_ACCOUNT_ID}:ek-reminders`],
        terms: [],
      });
      expect(reminders.upcoming.total).toBe(0);
      expect(reminders.tasks.tasks.map((entry) => entry.title)).toEqual([
        'Groceries',
        'Lunch receipts',
      ]);
      // A place filter leaves tasks out: a task has none.
      expect((yield* search({ location: 'central', terms: ['lunch'] })).tasks.total).toBe(0);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect(
    'a date range narrows the read: a past range finds a series by its occurrence there',
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* seed;
        // Team lunch is weekly on Saturdays; Oct 10 is its occurrence in this past week.
        const lastWeek = yield* search({ from: '2026-10-05', terms: ['team'], to: '2026-10-11' });
        expect(lastWeek.upcoming.total).toBe(0);
        expect(lastWeek.past.hits).toMatchObject([
          { event: { startUtc: at('2026-10-10T12:00'), title: 'Team lunch' }, repeating: true },
        ]);
        // A range ahead finds the first occurrence in it, the cancelled slot skipped.
        const ahead = yield* search({ from: '2026-10-30', terms: ['team'], to: '2026-11-10' });
        expect(ahead.upcoming.hits).toMatchObject([
          { event: { startUtc: at('2026-11-07T12:00') }, repeating: true },
        ]);
        // Singles by their day; tasks by their due day, undated ones out.
        const week = yield* search({ from: '2026-10-26', terms: ['lunch'], to: '2026-10-29' });
        // Monday's yoga (Apple, its own series) and the standup renamed for that day come along.
        expect(titles(week.upcoming)).toEqual([
          'Yoga before lunch',
          'Standup over lunch',
          'Lunch at the lake',
          'Lunch with Anna',
        ]);
        expect(week.tasks.tasks.map((entry) => entry.title)).toEqual(['Book a lunch table']);
        // A daily all-day series on one day in Vienna: the day's span starts
        // at 23:00 UTC the evening before, where yesterday's occurrence still
        // runs; the walk takes the occurrence the day asked for.
        yield* (yield* EventRepo).upsertMany([
          event('daily-journal', Date.UTC(2026, 9, 1), {
            endDate: '2026-10-02',
            endUtc: Date.UTC(2026, 9, 2),
            isAllDay: true,
            recurrence: ['RRULE:FREQ=DAILY'],
            startDate: '2026-10-01',
            title: 'Daily journal',
          }),
        ]);
        const onDay = yield* search({ from: '2026-11-01', terms: ['journal'], to: '2026-11-01' });
        expect(onDay.upcoming.hits).toMatchObject([
          { event: { startDate: '2026-11-01' }, repeating: true },
        ]);
        const pastDay = yield* search({ from: '2026-10-10', terms: ['journal'], to: '2026-10-10' });
        expect(pastDay.past.hits).toMatchObject([{ event: { startDate: '2026-10-10' } }]);
        // Outside the window: no event read, nothing found.
        const far = yield* search({ from: '2031-01-01', terms: ['lunch'] });
        expect(far.upcoming.total + far.past.total).toBe(0);
      }).pipe(Effect.provide(testLayer())),
  );

  it.effect(
    'days years away find a series by its occurrence there, one still under way as upcoming',
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* seed;
        const seasonStart = at('2018-06-01T09:00');
        yield* (yield* EventRepo).upsertMany([
          event('swim', at('2018-10-01T07:00'), {
            recurrence: ['RRULE:FREQ=DAILY'],
            title: 'Morning swim',
          }),
          // From June the first for two hundred days, every year: this year's still runs.
          event('season', seasonStart, {
            endUtc: seasonStart + 200 * 24 * HOUR,
            recurrence: ['RRULE:FREQ=YEARLY'],
            title: 'Swim season',
          }),
        ]);

        const day = yield* search({ from: '2020-03-10', terms: ['swim'], to: '2020-03-10' });
        expect(day.upcoming.total).toBe(0);
        expect(starts(day.past)).toEqual([['Morning swim', at('2020-03-10T07:00')]]);
        // No first day: the latest of each up to the last one.
        const until = yield* search({ terms: ['swim'], to: '2020-03-10' });
        expect(until.upcoming.total).toBe(0);
        expect(starts(until.past)).toEqual([
          ['Morning swim', at('2020-03-10T07:00')],
          ['Swim season', at('2019-06-01T09:00')],
        ]);
        // Days in June, long over, in which this year's season began: it is not over.
        const june = yield* search({ from: '2026-06-01', terms: ['swim'], to: '2026-06-30' });
        expect(starts(june.upcoming)).toEqual([['Swim season', at('2026-06-01T09:00')]]);
        expect(starts(june.past)).toEqual([['Morning swim', at('2026-06-30T07:00')]]);
        // A day decades ahead.
        const ahead = yield* search({ from: '2060-07-01', terms: ['swim'], to: '2060-07-01' });
        expect(starts(ahead.upcoming)).toEqual([
          ['Swim season', at('2060-06-01T09:00')],
          ['Morning swim', at('2060-07-01T07:00')],
        ]);
        expect(ahead.past.total).toBe(0);
      }).pipe(Effect.provide(testLayer())),
  );

  it.effect('reads every stored event whatever its age, and builds again after a change', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      expect((yield* search('picnic')).past.total).toBe(0);
      yield* (yield* EventRepo).upsertMany([
        event('Picnic', at('2019-05-10T12:00')),
        event('Picnic ahead', at('2031-05-10T12:00')),
      ]);
      const found = yield* search('picnic');
      expect(titles(found.past)).toEqual(['Picnic']);
      expect(titles(found.upcoming)).toEqual(['Picnic ahead']);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('reads Apple events SEARCH_WINDOW_YEARS either side of today, as the day moves', () => {
    const later = NOW + 760 * 24 * HOUR;
    const apple = makeFakeAppleCalendarClient({
      calendars: [appleCalendar({})],
      events: [{ event: appleEvent('Concert far ahead', later) }],
    });
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      expect((yield* search('concert')).upcoming.total).toBe(0);
      yield* TestClock.setTime(NOW + 40 * 24 * HOUR);
      expect(titles((yield* search('concert')).upcoming)).toEqual(['Concert far ahead']);
    }).pipe(Effect.provide(testLayer(apple)));
  });

  it.effect('forgets the events and tasks of an account removed since the last search', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const before = yield* search('lunch');
      expect(accountsOf(before).has('acc')).toBe(true);
      expect(before.tasks.total).toBeGreaterThan(0);
      yield* (yield* AccountRepo).remove('acc');
      const after = yield* search('lunch');
      expect(accountsOf(after).has('acc')).toBe(false);
      expect(after.tasks.tasks.every((entry) => entry.accountId !== 'acc')).toBe(true);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('asks EventKit again on the next search after it failed to answer', () => {
    const apple = fake();
    let failing = true;
    const client: AppleCalendarClientShape = {
      ...apple.client,
      events: (params) =>
        failing
          ? Effect.fail(AppleCalendarRequestError.make({ answer: 'timed out', method: 'events' }))
          : apple.client.events(params),
    };
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      // The rest is found without them…
      expect(titles((yield* search('lunch')).upcoming)).not.toContain('Lunch at the lake');
      failing = false;
      // …and nothing changed since, yet the next search has them.
      expect(titles((yield* search('lunch')).upcoming)).toContain('Lunch at the lake');
    }).pipe(Effect.provide(testLayer({ ...apple, client })));
  });

  it.effect('reads a word that meets nothing as its near spelling, unless asked exactly', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const typo = yield* search('lunhc anna');
      expect(titles(typo.upcoming)).toEqual(['Lunch with Anna']);
      expect(typo.near).toEqual([{ read: 'lunch', typed: 'lunhc' }]);
      const exact = yield* search({ exact: true, terms: ['lunhc', 'anna'] });
      expect(exact.upcoming.total + exact.past.total).toBe(0);
      expect(exact.near).toEqual([]);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('lists the few hits that match better than the rest first', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const anna = [
        Attendee.make({
          displayName: 'Anna Berg',
          email: 'anna@example.com',
          responseStatus: 'accepted',
        }),
      ];
      yield* (yield* EventRepo).upsertMany(
        ['Review', 'Planning', 'Retro', 'Budget', 'Kickoff', 'Demo'].map((title, day) =>
          event(title, at(`2026-11-0${day + 1}T09:00`), { attendees: anna }),
        ),
      );
      const found = yield* search('anna');
      // Anna in a title beats Anna as a guest.
      expect(found.best).toMatchObject([
        { hit: { event: { title: 'Lunch with Anna' } }, kind: 'event' },
      ]);
      expect(titles(found.upcoming)).not.toContain('Lunch with Anna');
      expect(found.upcoming.total).toBe(6);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('offers the people and places the last words start, most used first', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      const sarah = Attendee.make({
        displayName: 'Sarah Keller',
        email: 'sarah.keller@example.com',
        responseStatus: 'accepted',
      });
      yield* (yield* EventRepo).upsertMany([
        event('Lunch at Figlmüller', at('2026-11-03T12:00'), {
          attendees: [sarah],
          location: 'Figlmüller\nWollzeile 5, 1010 Wien',
        }),
        event('Design review', at('2026-11-04T10:00'), { attendees: [sarah] }),
        event('Sardinia trip', at('2027-05-01T10:00')),
      ]);
      expect((yield* search('lunch sarah kel')).suggestions).toEqual([
        {
          count: 2,
          kind: 'person',
          label: 'Sarah Keller',
          value: 'sarah.keller@example.com',
          words: 2,
        },
      ]);
      expect((yield* search('figl')).suggestions).toEqual([
        {
          count: 1,
          kind: 'place',
          label: 'Figlmüller',
          value: 'Figlmüller\nWollzeile 5, 1010 Wien',
          words: 1,
        },
      ]);
      // A person already filtered on is not offered again; tasks have no guests.
      expect(
        (yield* search({ people: ['sarah.keller@example.com'], terms: ['sar'] })).suggestions,
      ).toEqual([]);
      // The place as its one-line field gives it back.
      expect(
        (yield* search({ location: 'Figlmüller Wollzeile 5, 1010 Wien', terms: ['figl'] }))
          .suggestions,
      ).toEqual([]);
      expect((yield* search({ kind: 'task', terms: ['sar'] })).suggestions).toEqual([]);
    }).pipe(Effect.provide(testLayer())),
  );

  it.effect('finds nothing for a blank query', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seed;
      expect(yield* search('   ')).toEqual(EMPTY_SEARCH_RESULTS);
      expect(yield* search({ location: ' ', people: [], terms: [' '] })).toEqual(
        EMPTY_SEARCH_RESULTS,
      );
    }).pipe(Effect.provide(testLayer())),
  );
});
