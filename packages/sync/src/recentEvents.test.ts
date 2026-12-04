import { AppleCalendarAccessError, AppleCalendarRequestError } from '@calendar/apple-calendar';
import { Account, Attendee, CalendarInfo, Contact, EventRecord } from '@calendar/core';
import { AccountRepo, CalendarRepo, ContactRepo, EventRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { commonBackendHandlers } from './backendHandlers.ts';
import { DeviceContacts } from './deviceContacts.ts';
import { loadRecentEvents, RECENT_TTL_MS } from './recentEvents.ts';

const HOUR_MS = 3_600_000;

const meeting = (id: string, hoursAgo: number, guests: ReadonlyArray<string>, calendarId = 'cal') =>
  new EventRecord({
    accountId: 'acc',
    attendees: [
      new Attendee({ email: 'me@example.com', isSelf: true, responseStatus: 'accepted' }),
      ...guests.map((guest) => {
        const [email, displayName] = guest.split('|');
        return new Attendee({
          ...(displayName === undefined ? {} : { displayName }),
          email: email ?? '',
          responseStatus: 'accepted',
        });
      }),
    ],
    calendarId,
    endUtc: -hoursAgo * HOUR_MS + HOUR_MS,
    etag: null,
    id,
    isAllDay: false,
    startUtc: -hoursAgo * HOUR_MS,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
  });

/**
 * Three meetings on the user's calendar: Dana on two, Dan on one, and the
 * user's other account on all of them; one on a coworker's calendar the
 * user only sees, with Vera; one saved contact (Dan Saved) and one
 * unnamed "other contact" Gil, whom a meeting names.
 */
const setup = () => {
  const state = { appleDenied: false, appleFailing: false, windowMs: 0, windowReads: 0 };
  const layer = Layer.mergeAll(
    Layer.succeed(AccountRepo, {
      list: () =>
        Effect.succeed([
          new Account({
            contactsEnabled: true,
            createdAt: 0,
            email: 'Me@Work.example',
            id: 'acc-work',
            provider: 'google',
            status: 'ok',
            tasksEnabled: false,
          }),
        ]),
    } as unknown as AccountRepo['Service']),
    Layer.succeed(CalendarRepo, {
      list: () =>
        Effect.succeed(
          ['cal', 'vera-boss@example.com'].map(
            (id) =>
              new CalendarInfo({
                accessRole: id === 'cal' ? 'owner' : 'reader',
                accountId: 'acc',
                colorHex: '#4285f4',
                id,
                isPrimary: id === 'cal',
                isVisible: true,
                provider: 'google',
                summary: id,
                timeZone: 'UTC',
              }),
          ),
        ),
    } as unknown as CalendarRepo['Service']),
    Layer.succeed(EventRepo, {
      getWindow: () => {
        state.windowReads += 1;
        return Effect.as(Effect.sleep(state.windowMs), {
          masters: [],
          overrides: [],
          singles: [
            meeting('one', 50, ['dana@example.com|Dana Guest', 'me@work.example']),
            meeting('two', 30, [
              'dana@example.com|Dana Guest',
              'dan@example.com',
              'me@work.example',
              'gil@example.com|Gil Named',
            ]),
            meeting('three', 10, ['dora@example.com|Dora Guest', 'me@work.example']),
            meeting('boss', 5, ['vera@example.com|Vera Visitor'], 'vera-boss@example.com'),
          ],
        });
      },
    } as unknown as EventRepo['Service']),
    Layer.succeed(AppleCalendarEvents, {
      eventsInRangeOrFail: () =>
        state.appleDenied
          ? Effect.fail(new AppleCalendarAccessError({ authorization: 'denied' }))
          : state.appleFailing
            ? Effect.fail(new AppleCalendarRequestError({ message: 'timed out', method: 'events' }))
            : Effect.succeed([]),
    } as unknown as AppleCalendarEvents['Service']),
    Layer.succeed(ContactRepo, {
      listAll: () =>
        Effect.succeed([
          new Contact({
            displayName: 'Dan Saved',
            email: 'dan@example.com',
            id: 'google:dan',
            source: 'google',
          }),
          new Contact({
            email: 'gil@example.com',
            id: 'google:gil',
            isOtherContact: true,
            source: 'google',
          }),
        ]),
    } as unknown as ContactRepo['Service']),
    Layer.succeed(DeviceContacts, {
      list: () => Effect.succeed([]),
    } as unknown as DeviceContacts['Service']),
  );
  return { layer, state };
};

type Services =
  | AccountRepo
  | AppleCalendarEvents
  | CalendarRepo
  | ContactRepo
  | DeviceContacts
  | EventRepo;
const searchContacts = (query: string) =>
  commonBackendHandlers.searchContacts({ query }) as Effect.Effect<
    ReadonlyArray<Contact>,
    unknown,
    Services
  >;
const contactsNamed = (name: string) =>
  commonBackendHandlers.contactsNamed({ name }) as Effect.Effect<
    ReadonlyArray<Contact>,
    unknown,
    Services
  >;

describe('loadRecentEvents', () => {
  it.effect(
    'counts the people met on their calendars, leaving out the user and their accounts',
    () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const { met } = yield* loadRecentEvents;
        expect([...met.keys()].toSorted()).toEqual([
          'dan@example.com',
          'dana@example.com',
          'dora@example.com',
          'gil@example.com',
        ]);
        expect(met.get('dana@example.com')).toMatchObject({
          displayName: 'Dana Guest',
          meetings: 2,
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('keeps a whole read for a while, and never one EventKit failed', () => {
    const { layer, state } = setup();
    return Effect.gen(function* () {
      state.appleFailing = true;
      yield* loadRecentEvents;
      // Google's rows still count, but the read is not kept.
      expect((yield* loadRecentEvents).met.size).toBe(4);
      expect(state.windowReads).toBe(2);
      state.appleFailing = false;
      yield* loadRecentEvents;
      yield* loadRecentEvents;
      expect(state.windowReads).toBe(3);
      yield* TestClock.adjust(RECENT_TTL_MS);
      yield* loadRecentEvents;
      expect(state.windowReads).toBe(4);
    }).pipe(Effect.provide(layer));
  });

  it.effect('shares one read among the lookups that ask while it runs', () => {
    const { layer, state } = setup();
    state.windowMs = 50;
    return Effect.gen(function* () {
      const asked = yield* Effect.forkChild(
        Effect.all([loadRecentEvents, loadRecentEvents, loadRecentEvents], {
          concurrency: 'unbounded',
        }),
      );
      yield* TestClock.adjust(50);
      const answers = yield* Fiber.join(asked);
      expect(answers.map((answer) => answer.met.size)).toEqual([4, 4, 4]);
      expect(state.windowReads).toBe(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect('keeps a read while Calendar access is off: it stays off until the user acts', () => {
    const { layer, state } = setup();
    return Effect.gen(function* () {
      state.appleDenied = true;
      expect((yield* loadRecentEvents).met.size).toBe(4);
      yield* loadRecentEvents;
      expect(state.windowReads).toBe(1);
    }).pipe(Effect.provide(layer));
  });
});

describe('guest lookups', () => {
  it.effect('offer a guest no address book holds, the person met more often first', () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const typed = yield* searchContacts('da');
      expect(typed.map((contact) => [contact.displayName, contact.source])).toEqual([
        ['Dana Guest', 'calendar'],
        ['Dan Saved', 'google'],
      ]);
      // The unnamed "other contact" takes the name a meeting gives it.
      expect((yield* searchContacts('gil')).map((contact) => contact.displayName)).toEqual([
        'Gil Named',
      ]);
      expect((yield* searchContacts('  ')).length).toBe(0);
      // A said name finds the guest too, and every match stays.
      expect((yield* contactsNamed('Dora')).map((contact) => contact.email)).toEqual([
        'dora@example.com',
      ]);
      expect((yield* contactsNamed('Gil Named')).map((contact) => contact.id)).toEqual([
        'google:gil',
      ]);
    }).pipe(Effect.provide(layer));
  });
});
