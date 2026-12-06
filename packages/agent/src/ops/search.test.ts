import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  SEARCH_GROUP_LIMIT,
  SEARCH_WINDOW_YEARS,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, EventRepo, TaskRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { callTool } from '../gateway.ts';
import { failureOf } from '../testing/calls.ts';
import {
  ACCOUNT,
  agentWith,
  base,
  baseDate,
  DAY,
  googleEvent,
  grantCalendar,
  grantList,
  HOUR,
  makeWorld,
  refs,
  seriesStart,
} from '../testing/harness.ts';
import type { SearchAnswer } from './search.ts';

/** Noon two days before the base day: the seeded events are still to come. */
const NOW = base - 2 * DAY + 12 * HOUR;

const NOTHING: SearchAnswer = { best: [], past: [], tasks: [], timeZone: 'UTC', upcoming: [] };

/** The titles of every hit, group by group. */
const titles = (answer: SearchAnswer): Array<string> => [
  ...answer.best.map((entry) => ('event' in entry ? entry.event.title : entry.task.title)),
  ...answer.upcoming.map((event) => event.title),
  ...answer.past.map((event) => event.title),
  ...answer.tasks.map((task) => task.title),
];

const searchAs = (agent: ReturnType<typeof agentWith>, input: Record<string, unknown>) =>
  Effect.map(callTool(agent, 'search', input), (answer) => answer as SearchAnswer);

/** Reads Work, Apple's Home and two lists; Private is free/busy only, the rest has no grant. */
const reader = () =>
  agentWith({
    calendars: [
      grantCalendar('work', 'read'),
      grantCalendar('private', 'freeBusy'),
      grantCalendar('hidden', 'write'),
      grantCalendar('ek-home', 'read', APPLE_CALENDAR_ACCOUNT_ID),
    ],
    taskLists: [grantList('list-a', 'read'), grantList('tl-1', 'read', ACCOUNT)],
  });

/** One event holding `word` in each Google calendar, and a task in each Reminders list. */
const seedEverywhere = (word: string) =>
  Effect.gen(function* () {
    yield* (yield* EventRepo).upsertMany(
      ['work', 'private', 'team', 'hidden'].map((calendar, index) =>
        googleEvent(`${word}-${calendar}`, calendar, `${word} in ${calendar}`, base + index * HOUR),
      ),
    );
    yield* (yield* TaskRepo).upsertTasks(
      ['list-a', 'list-b'].map(
        (list) =>
          new TaskRecord({
            accountId: APPLE_REMINDERS_ACCOUNT_ID,
            dueDate: baseDate,
            id: `${word}-${list}`,
            listId: list,
            provider: 'apple',
            status: 'needsAction',
            title: `${word} in ${list}`,
            updatedAt: 1,
          }),
      ),
      1,
    );
  });

/** More items titled `word` than a group lists: events in `calendar`, tasks in `list`. */
const seedMany = (word: string, calendar: string, list: string) =>
  Effect.gen(function* () {
    const many = Array.from({ length: SEARCH_GROUP_LIMIT + 1 }, (_, index) => index);
    yield* (yield* EventRepo).upsertMany(
      many.map((index) =>
        googleEvent(
          `${word}-${calendar}-${index}`,
          calendar,
          `${word} ${index}`,
          base + index * HOUR,
        ),
      ),
    );
    yield* (yield* TaskRepo).upsertTasks(
      many.map(
        (index) =>
          new TaskRecord({
            accountId: APPLE_REMINDERS_ACCOUNT_ID,
            id: `${word}-${list}-${index}`,
            listId: list,
            provider: 'apple',
            status: 'needsAction',
            title: `${word} ${index}`,
            updatedAt: 1,
          }),
      ),
      1,
    );
  });

/** A visible Google calendar of any account. */
const calendarOf = (accountId: string, id: string) =>
  new CalendarInfo({
    accessRole: 'owner',
    accountId,
    colorHex: '#3b82f6',
    id,
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: id,
    timeZone: 'UTC',
  });

/**
 * What the reader is answered for "therapy" in a world where Work holds
 * "Therapi notes" (one edit away) and the free/busy calendar's event is
 * called `privateTitle`.
 */
const therapyAnswerWith = (privateTitle: string) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* (yield* EventRepo).upsertMany([
      googleEvent('therapi', 'work', 'Therapi notes', base + 3 * HOUR),
      googleEvent('therapy', 'private', privateTitle, base + 10.5 * HOUR),
    ]);
    return yield* searchAs(reader(), { query: 'therapy' });
  }).pipe(Effect.provide(world.layer));
};

describe('search', () => {
  it.effect('a read grant finds events of any age and tasks, by ref', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* (yield* EventRepo).upsertMany([
        googleEvent('old', 'work', 'Standup kickoff', base - 900 * DAY),
      ]);
      const agent = reader();

      const standup = yield* searchAs(agent, { query: 'standup' });
      expect(standup).toMatchObject({ best: [], tasks: [], timeZone: 'UTC' });
      expect(standup.upcoming.map((event) => [event.title, event.ref])).toEqual([
        ['Standup', refs.event('work', 'standup')],
      ]);
      // Older than any range read reaches.
      expect(standup.past.map((event) => event.title)).toEqual(['Standup kickoff']);
      expect(standup.truncated).toBeUndefined();

      // Guests are read too, and Apple events come through EventKit.
      expect(titles(yield* searchAs(agent, { query: 'ana@example' }))).toEqual(['Lunch with Ana']);
      const dentist = yield* searchAs(agent, { query: 'DENT' });
      expect(dentist.upcoming.map((event) => [event.title, event.ref])).toEqual([
        ['Dentist', refs.event('ek-home', 'ek-dentist', APPLE_CALENDAR_ACCOUNT_ID)],
      ]);

      const call = yield* searchAs(agent, { query: 'call mom' });
      expect(call.tasks.map((task) => [task.title, task.ref])).toEqual([
        ['Call mom', refs.task('list-a', 'rem-a')],
      ]);
      expect(titles(yield* searchAs(agent, { query: 'expenses' }))).toEqual(['File expenses']);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('a repeating event comes once, as the occurrence list_events names', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const weekly = yield* searchAs(reader(), { query: 'weekly' });
      expect(weekly.upcoming).toMatchObject([
        {
          recurring: true,
          ref: refs.occurrence('work', 'weekly', seriesStart + 7 * DAY),
          title: 'Weekly sync',
        },
      ]);
      expect(weekly.past).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('nothing comes from a free/busy, ungranted or hidden calendar or list', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seedEverywhere('Budget');
      const agent = reader();

      const budget = yield* searchAs(agent, { query: 'budget' });
      expect(titles(budget).sort()).toEqual(['Budget in list-a', 'Budget in work']);
      // Words only the calendars and lists it may not read hold.
      for (const query of ['therapy', 'offsite', 'hidden', 'secret', 'errand', 'private', 'team']) {
        expect(yield* searchAs(agent, { query })).toEqual(NOTHING);
      }
      // A write grant on a calendar hidden in the app reads nothing either.
      expect(JSON.stringify(budget)).not.toMatch(/private|team|hidden|list-b/u);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('an agent that may read nothing is answered nothing', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seedEverywhere('Budget');
      // More than a group lists, where no grant reaches: searched after all,
      // they would be cut short, and `truncated` would say so.
      yield* seedMany('Retreat', 'private', 'list-b');
      // No readable calendar and no readable list: an empty filter would mean "any".
      for (const agent of [
        agentWith({}),
        agentWith({ calendars: [grantCalendar('private', 'freeBusy')] }),
        agentWith({ calendars: [grantCalendar('hidden', 'write')] }),
      ]) {
        for (const query of ['budget', 'standup', 'call', 'dentist', 'retreat']) {
          expect(yield* searchAs(agent, { query })).toEqual(NOTHING);
        }
      }
      // Only lists, or only calendars: the other kind stays out.
      const lists = agentWith({ taskLists: [grantList('list-a', 'read')] });
      expect(titles(yield* searchAs(lists, { query: 'budget' }))).toEqual(['Budget in list-a']);
      expect(yield* searchAs(lists, { kind: 'event', query: 'budget' })).toEqual(NOTHING);
      expect(yield* searchAs(lists, { query: 'retreat' })).toEqual(NOTHING);
      const calendars = agentWith({ calendars: [grantCalendar('work', 'read')] });
      expect(titles(yield* searchAs(calendars, { query: 'budget' }))).toEqual(['Budget in work']);
      expect(yield* searchAs(calendars, { kind: 'task', query: 'budget' })).toEqual(NOTHING);
      expect(yield* searchAs(calendars, { query: 'retreat' })).toEqual(NOTHING);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('calendars and lists narrow by ref; one it may not read in full adds nothing', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* seedEverywhere('Budget');
      const agent = reader();
      const work = refs.calendar('work');
      const listA = refs.reminderList('list-a');

      // Calendars pick events, lists pick tasks, as in the app.
      expect(titles(yield* searchAs(agent, { calendars: [work], query: 'budget' }))).toEqual([
        'Budget in work',
      ]);
      expect(titles(yield* searchAs(agent, { lists: [listA], query: 'budget' }))).toEqual([
        'Budget in list-a',
      ]);
      expect(
        titles(
          yield* searchAs(agent, { calendars: [work], lists: [listA], query: 'budget' }),
        ).sort(),
      ).toEqual(['Budget in list-a', 'Budget in work']);
      expect(yield* searchAs(agent, { calendars: [], query: 'budget' })).toEqual(NOTHING);
      expect(
        yield* searchAs(agent, { calendars: [refs.appleHome], lists: [], query: 'budget' }),
      ).toEqual(NOTHING);

      // Free/busy only: named, it yields no details, and never "every calendar".
      expect(
        yield* searchAs(agent, { calendars: [refs.calendar('private')], query: 'budget' }),
      ).toEqual(NOTHING);
      expect(
        titles(
          yield* searchAs(agent, { calendars: [refs.calendar('private'), work], query: 'budget' }),
        ),
      ).toEqual(['Budget in work']);

      // No grant, hidden in the app and made up answer alike: not there.
      for (const calendar of ['team', 'hidden', 'nope']) {
        expect(
          yield* failureOf(
            callTool(agent, 'search', { calendars: [refs.calendar(calendar)], query: 'budget' }),
          ),
        ).toMatchObject({ _tag: 'NotFound', what: 'Calendar' });
      }
      expect(
        yield* failureOf(
          callTool(agent, 'search', { lists: [refs.reminderList('list-b')], query: 'budget' }),
        ),
      ).toMatchObject({ _tag: 'NotFound', what: 'Task list' });
      expect(
        (yield* failureOf(callTool(agent, 'search', { calendars: [listA], query: 'budget' })))._tag,
      ).toBe('InvalidInput');
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('what it may not read shapes neither the best matches nor what is cut short', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      // Seven it may read: one holds the word in its title, six in their notes.
      yield* (yield* EventRepo).upsertMany([
        googleEvent('titled', 'work', 'Retreat', base + HOUR),
        ...Array.from({ length: 6 }, (_, index) =>
          googleEvent(`noted-${index}`, 'work', `Planning ${index}`, base + (index + 2) * HOUR, {
            description: 'For the retreat',
          }),
        ),
      ]);
      // And more title matches than a group lists where it may not read.
      // Found first and dropped afterwards, they would tie with the one
      // titled match (no best match stands out), fill the fifty and report
      // a cut.
      yield* seedMany('Retreat', 'private', 'list-b');
      const answer = yield* searchAs(reader(), { query: 'retreat' });
      expect(answer.best).toMatchObject([{ event: { title: 'Retreat' } }]);
      expect(answer.upcoming.map((event) => event.title)).toEqual(
        Array.from({ length: 6 }, (_, index) => `Planning ${index}`),
      );
      expect(answer.tasks).toEqual([]);
      expect(answer.truncated).toBeUndefined();
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('a word is met as typed, whatever a calendar it may not read holds', () =>
    // The app's search reads a word as a near spelling only when nothing
    // holds it as typed. With near spellings on, "therapy" would find
    // "Therapi notes" exactly when the free/busy calendar holds no
    // "Therapy": a yes or no about text the agent may not read.
    Effect.gen(function* () {
      expect(yield* therapyAnswerWith('Therapy')).toEqual(NOTHING);
      expect(yield* therapyAnswerWith('Massage')).toEqual(NOTHING);
    }),
  );

  it.effect(
    'a hit is checked by its own account and calendar, not by a key that reads alike',
    () => {
      const world = makeWorld();
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        // "acc-1" + "a:b" and "acc-1:a" + "b" are one text key, "acc-1:a:b".
        yield* (yield* AccountRepo).upsert(
          new Account({
            contactsEnabled: false,
            createdAt: 1,
            email: 'other@example.com',
            id: `${ACCOUNT}:a`,
            provider: 'google',
            status: 'ok',
            tasksEnabled: false,
          }),
        );
        yield* (yield* CalendarRepo).upsertMany([
          calendarOf(ACCOUNT, 'a:b'),
          calendarOf(`${ACCOUNT}:a`, 'b'),
        ]);
        yield* (yield* EventRepo).upsertMany([
          googleEvent('mine', 'a:b', 'Colliding and granted', base + HOUR),
          googleEvent('theirs', 'b', 'Colliding and not granted', base + 2 * HOUR, {
            accountId: `${ACCOUNT}:a`,
          }),
        ]);
        const agent = agentWith({ calendars: [grantCalendar('a:b', 'read')] });
        expect(titles(yield* searchAs(agent, { query: 'colliding' }))).toEqual([
          'Colliding and granted',
        ]);
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect(
    'days and kind narrow; a task without a due day is found, unless days are asked',
    () => {
      const world = makeWorld();
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* (yield* EventRepo).upsertMany([
          googleEvent('call', 'work', 'Call with vendor', base + 3 * HOUR),
        ]);
        yield* (yield* TaskRepo).upsertTasks(
          [
            new TaskRecord({
              accountId: ACCOUNT,
              id: 'undated',
              listId: 'tl-1',
              provider: 'google',
              status: 'needsAction',
              title: 'Call the bank',
              updatedAt: 1,
            }),
          ],
          1,
        );
        const agent = reader();
        const found = (input: Record<string, unknown>) =>
          Effect.map(searchAs(agent, { query: 'call', ...input }), (answer) =>
            titles(answer).sort(),
          );

        expect(yield* found({})).toEqual(['Call mom', 'Call the bank', 'Call with vendor']);
        expect(yield* found({ kind: 'event' })).toEqual(['Call with vendor']);
        expect(yield* found({ kind: 'task' })).toEqual(['Call mom', 'Call the bank']);
        expect(yield* found({ fromDate: baseDate, toDate: baseDate })).toEqual([
          'Call mom',
          'Call with vendor',
        ]);
        const dayBefore = new Date(base - DAY).toISOString().slice(0, 10);
        expect(yield* found({ toDate: dayBefore })).toEqual([]);
        // Days are read in the zone asked for: 03:00 UTC is still the day before in New York.
        expect(yield* found({ timeZone: 'America/New_York', toDate: dayBefore })).toEqual([
          'Call with vendor',
        ]);
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect('the best matches lead, and a group cut short says so', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const many = SEARCH_GROUP_LIMIT + 1;
      yield* (yield* EventRepo).upsertMany([
        googleEvent('titled', 'work', 'Retro', base + HOUR),
        // The word only in the notes: a weaker match than a title's.
        ...Array.from({ length: many }, (_, index) =>
          googleEvent(`noted-${index}`, 'work', `Sprint ${index}`, base - (index + 5) * DAY, {
            description: 'Retro afterwards',
          }),
        ),
      ]);
      const answer = yield* searchAs(reader(), { query: 'retro' });
      expect(answer.best).toMatchObject([{ event: { title: 'Retro' } }]);
      // A best match is in no other group.
      expect(answer.upcoming).toEqual([]);
      expect(answer.past).toHaveLength(SEARCH_GROUP_LIMIT);
      expect(answer.truncated).toBe(true);
      expect(
        (yield* searchAs(reader(), { fromDate: baseDate, query: 'retro' })).truncated,
      ).toBeUndefined();
    }).pipe(Effect.provide(world.layer));
  });

  it.effect('refuses what it cannot search for', () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const agent = reader();
      // The last day the app's own search walks a series to: two years from today.
      const today = Temporal.Instant.fromEpochMilliseconds(NOW).toZonedDateTimeISO('UTC');
      const windowEnd = today.toPlainDate().add({ years: SEARCH_WINDOW_YEARS });
      expect(
        titles(yield* searchAs(agent, { query: 'standup', toDate: windowEnd.toString() })),
      ).toEqual(['Standup']);
      // A repeating event is looked for up to that day, from a first day inside it.
      const nextYear = today.toPlainDate().add({ years: 1 }).toString();
      expect(titles(yield* searchAs(agent, { fromDate: nextYear, query: 'weekly' }))).toEqual([
        'Weekly sync',
      ]);
      for (const input of [
        { query: '' },
        // No letter or digit: with the grant as its only filter this would list everything.
        { query: ' …!? ' },
        { query: 'a'.repeat(201) },
        { fromDate: '2026-02-30', query: 'standup' },
        { query: 'standup', toDate: 'tomorrow' },
        { fromDate: '2026-03-02', query: 'standup', toDate: '2026-03-01' },
        { query: 'standup', toDate: windowEnd.add({ days: 1 }).toString() },
        // Past that day no repeating event is looked for: refused, not answered without them.
        { fromDate: windowEnd.add({ days: 1 }).toString(), query: 'weekly' },
        { query: 'standup', toDate: '9999-12-31' },
        { query: 'standup', timeZone: 'Mars/Olympus' },
        { kind: 'reminder', query: 'standup' },
        { people: ['ana@example.com'], query: 'standup' },
        {},
      ]) {
        expect((yield* failureOf(callTool(agent, 'search', input)))._tag).toBe('InvalidInput');
      }
    }).pipe(Effect.provide(world.layer));
  });
});
