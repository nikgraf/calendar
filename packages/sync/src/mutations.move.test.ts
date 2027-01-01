import { AppleCalendarRequestError, makeFakeAppleCalendarClient } from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
  isLossy,
  plainDateToUtcMs,
  Temporal,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  EventRepo,
  PendingOpRepo,
  RejectedChangeRepo,
  reposLayer,
  runMigrations,
} from '@calendar/db';
import {
  ApiUnavailableError,
  TokenManager,
  type GcalEvent,
  GoogleApiError,
  GoogleCalendarClient,
  NotFoundError,
  type GoogleCalendarClientShape,
  GoogleTasksClient,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { DateTime, Deferred, Effect, Fiber, Layer, Result, Scheduler } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { TestClock } from 'effect/testing';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { commonBackendHandlers } from './backendHandlers.ts';
import { EventMutations } from './mutations.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Date-independent: everything hangs off a UTC day a week from today.
const base =
  plainDateToUtcMs(Temporal.Now.plainDateISO('UTC').add({ days: 7 }).toString()) + 9 * HOUR;

type Call = {
  readonly calendarId: string;
  readonly detail?: string | undefined;
  readonly kind: string;
};

const recordingGoogle = (
  calls: Array<Call>,
  overrides: Partial<GoogleCalendarClientShape> = {},
): GoogleCalendarClientShape => ({
  deleteCalendar: () => Effect.die('not used'),
  deleteEvent: ({ calendarId, eventId }) =>
    Effect.sync(() => {
      calls.push({ calendarId, detail: eventId, kind: 'delete' });
    }),
  getColors: () => Effect.succeed({ calendar: {} }),
  getEvent: () => Effect.die('unexpected get'),
  insertCalendar: () => Effect.die('not used'),
  insertEvent: ({ calendarId, event }) =>
    Effect.sync(() => {
      calls.push({ calendarId, detail: event.summary, kind: 'insert' });
      return { ...(event as GcalEvent), etag: '"new"', status: 'confirmed' };
    }),
  listCalendars: () => Effect.succeed({ items: [] }),
  listEvents: () => Effect.succeed({ items: [] }),
  moveEvent: ({ calendarId, destination, eventId }) =>
    Effect.sync(() => {
      calls.push({ calendarId, detail: destination, kind: 'move' });
      return {
        end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
        etag: '"moved"',
        id: eventId,
        organizer: { email: 'nik@example.com', self: true },
        start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
        status: 'confirmed',
        summary: 'Moved',
      };
    }),
  patchCalendar: () => Effect.die('not used'),
  patchCalendarListEntry: () => Effect.die('unexpected calendarList patch'),
  patchEvent: ({ calendarId, event, eventId }) =>
    Effect.sync(() => {
      calls.push({ calendarId, detail: event.summary, kind: 'patch' });
      return {
        end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
        etag: '"patched"',
        id: eventId,
        start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
        status: 'confirmed',
        summary: event.summary,
      };
    }),
  replaceEvent: () => Effect.die('not used'),
  unsubscribeCalendar: () => Effect.die('not used'),
  ...overrides,
});

const appleFake = () =>
  makeFakeAppleCalendarClient({
    calendars: ['ek-home', 'ek-work'].map((id) => ({
      allowsModifications: true,
      id,
      isDefault: id === 'ek-home',
      sourceTitle: 'iCloud',
      sourceType: 'calDAV' as const,
      supportsFree: true,
      title: id,
      type: 'calDAV' as const,
    })),
    events: [
      {
        event: {
          calendarId: 'ek-home',
          description: 'Bring the forms',
          endUtc: base + HOUR,
          hasRecurrence: false,
          id: 'ek-single',
          isAllDay: false,
          isDetached: false,
          location: 'Dr. Weiss',
          startUtc: base,
          status: 'confirmed',
          timeZone: 'Europe/Vienna',
          title: 'Dentist',
          updatedAt: 1,
          url: 'https://example.com/agenda',
        },
      },
      {
        event: {
          calendarId: 'ek-home',
          endUtc: base + HOUR,
          hasRecurrence: true,
          id: 'ek-series',
          isAllDay: false,
          isDetached: false,
          occurrenceStartUtc: base,
          startUtc: base,
          status: 'confirmed',
          timeZone: 'UTC',
          title: 'Standup',
          updatedAt: 1,
        },
        recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3'],
      },
    ],
  });

// The drain's worker must not run between a move and the queue assertion
// (see docs: every new migration moves the fiber yield point).
const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

const testLayer = (
  google: GoogleCalendarClientShape,
  apple: ReturnType<typeof makeFakeAppleCalendarClient>,
) =>
  EventMutations.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(apple.client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(Layer.succeed(GoogleCalendarClient, google)),
    Layer.provideMerge(
      Layer.succeed(GoogleTasksClient, {
        deleteTask: () => Effect.die('not used'),
        insertTask: () => Effect.die('not used'),
        listTaskLists: () => Effect.die('not used'),
        listTasks: () => Effect.die('not used'),
        moveTask: () => Effect.die('not used'),
        patchTask: () => Effect.die('not used'),
      }),
    ),
  );

const account = (id: string, email: string, provider: 'apple' | 'google' = 'google') =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email,
    id,
    provider,
    status: 'ok',
    tasksEnabled: false,
  });

const calendar = (accountId: string, id: string, provider: 'apple' | 'google' = 'google') =>
  CalendarInfo.make({
    accessRole: id === 'cal-readonly' ? 'reader' : 'owner',
    accountId,
    colorHex: '#3b82f6',
    id,
    isPrimary: false,
    isVisible: true,
    provider,
    summary: id,
    timeZone: 'Europe/Vienna',
  });

const googleEvent = (overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    endUtc: base + HOUR,
    etag: '"e1"',
    id: 'evt-a',
    isAllDay: false,
    organizerEmail: 'nik@example.com',
    startTimeZone: 'Europe/Vienna',
    startUtc: base,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: 'Planning',
    updatedAt: 1,
    ...overrides,
  });

const seed = (events: ReadonlyArray<EventRecord> = []) =>
  Effect.gen(function* () {
    const accounts = yield* AccountRepo;
    yield* accounts.upsert(account('acc-1', 'nik@example.com'));
    yield* accounts.upsert(account('acc-2', 'other@example.com'));
    yield* accounts.upsert(account(APPLE_CALENDAR_ACCOUNT_ID, '', 'apple'));
    yield* (yield* CalendarRepo).upsertMany([
      calendar('acc-1', 'cal-1'),
      calendar('acc-1', 'cal-2'),
      calendar('acc-1', 'cal-2b'),
      calendar('acc-1', 'cal-readonly'),
      calendar('acc-2', 'cal-3'),
      calendar(APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'apple'),
      calendar(APPLE_CALENDAR_ACCOUNT_ID, 'ek-work', 'apple'),
    ]);
    yield* (yield* EventRepo).upsertMany(events);
  });

const rowAt = (accountId: string, calendarId: string, eventId: string) =>
  Effect.gen(function* () {
    return yield* (yield* EventRepo).getById(accountId, calendarId, eventId);
  });

const queued = Effect.gen(function* () {
  return yield* (yield* PendingOpRepo).listAll;
});

const move = (from: [string, string, string], to: [string, string]) => ({
  accountId: from[0],
  calendarId: from[1],
  eventId: from[2],
  target: { accountId: to[0], calendarId: to[1] },
});

/**
 * Apple Calendar refusing to save into `calendarId` (a full store, a
 * calendar gone read-only): a refusal that is not a deleted calendar.
 */
const refusingIn = (
  apple: ReturnType<typeof makeFakeAppleCalendarClient>,
  calendarId: string,
): ReturnType<typeof makeFakeAppleCalendarClient> => ({
  ...apple,
  client: {
    ...apple.client,
    create: (params) =>
      params.calendarId === calendarId
        ? Effect.fail(
            AppleCalendarRequestError.make({
              answer: 'saveFailed: The calendar is full.',
              method: 'create',
            }),
          )
        : apple.client.create(params),
  },
});

/** Lunch, an Apple event in `ek-work`, beside the seeded Dentist in `ek-home`. */
const addLunch = (apple: ReturnType<typeof makeFakeAppleCalendarClient>) => {
  apple.state.series.set('ek-lunch', {
    deleted: new Set<number>(),
    detached: new Map(),
    event: {
      calendarId: 'ek-work',
      endUtc: base + 3 * HOUR,
      hasRecurrence: false,
      id: 'ek-lunch',
      isAllDay: false,
      isDetached: false,
      startUtc: base + 2 * HOUR,
      status: 'confirmed',
      timeZone: 'UTC',
      title: 'Lunch',
      updatedAt: 1,
    },
    rules: [],
  });
  return apple;
};

const moveBoth = Effect.gen(function* () {
  yield* seed();
  const mutations = yield* EventMutations;
  yield* mutations.moveEvent(
    move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
  );
  yield* mutations.moveEvent(
    move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-work', 'ek-lunch'], ['acc-1', 'cal-2']),
  );
  return mutations;
});

describe('moveEvent inside one Google account', () => {
  it.effect('queues a server move and re-queues a pending edit behind it', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Planning (edited)' },
        eventId: 'evt-a',
      });
      calls.length = 0;
      expect(
        yield* mutations.previewMove(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2'])),
      ).toEqual({
        attendees: 0,
        emailReminders: 0,
        freeMark: false,
        meetingLink: false,
        modifiedOccurrences: 0,
        privateMark: false,
        unsupportedRuleParts: [],
      });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));

      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.title).toBe('Planning (edited)');

      yield* mutations.processPendingOps;
      // The first drain may already have run from the kicks; either way the
      // server saw the move first, then the edit against the destination.
      yield* mutations.processPendingOps;
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
        'move:cal-1',
        'patch:cal-2',
      ]);
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle(calls), appleFake())));
  });

  it.effect('refuses a move into a calendar that holds an event of that id already', () =>
    // Review (Codex, round 5): Google's ids repeat across calendars (an
    // event with one of the user's own calendars as its guest). Moved into
    // the calendar that holds the other one, the event's row replaced that
    // one's, and the next page naming it there read as the move landed.
    Effect.gen(function* () {
      yield* seed([
        googleEvent(),
        googleEvent({ calendarId: 'cal-2', etag: '"other"', title: 'Planning (their copy)' }),
      ]);
      const mutations = yield* EventMutations;
      const result = yield* Effect.result(
        mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2'])),
      );
      expect(Result.isFailure(result) && result.failure._tag).toBe('EventAlreadyThereError');
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.title).toBe('Planning (their copy)');
    }).pipe(Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );

  it.effect('lets an event back into its calendar while its own create still waits there', () => {
    // Review (Opus, round 8): its create sent and unanswered, moved away
    // and back: the create queued in its calendar read as another event
    // of the id, and the move back was refused.
    const offline = recordingGoogle([], {
      insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline', status: 503 })),
      moveEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline', status: 503 })),
    });
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      const created = yield* mutations.createEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        endUtc: 2 * HOUR,
        isAllDay: false,
        startUtc: HOUR,
        title: 'New',
      });
      yield* mutations.processPendingOps;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', created.id], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', created.id], ['acc-1', 'cal-1']));
      expect((yield* rowAt('acc-1', 'cal-1', created.id))?.title).toBe('New');
    }).pipe(noYield, Effect.provide(testLayer(offline, appleFake())));
  });

  it.effect('refuses it while the destination still has a change of that id queued', () =>
    // Review (Codex, round 6): with the destination's own event deleted
    // offline there is no row to see, but its delete still waits.
    Effect.gen(function* () {
      yield* seed([googleEvent(), googleEvent({ calendarId: 'cal-2', etag: '"other"' })]);
      const mutations = yield* EventMutations;
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-2', eventId: 'evt-a' });
      const result = yield* Effect.result(
        mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2'])),
      );
      expect(Result.isFailure(result) && result.failure._tag).toBe('EventAlreadyThereError');
      expect((yield* queued).map((op) => op.kind)).toEqual(['delete']);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );

  it.effect('refuses it while another event of that id is moving between other calendars', () =>
    // Review (Codex, round 6): what a page brings for a moving event goes
    // to its rows by its id; two of one id moving at once took each
    // other's news.
    Effect.gen(function* () {
      yield* seed([googleEvent(), googleEvent({ calendarId: 'cal-2', etag: '"other"' })]);
      yield* (yield* CalendarRepo).upsertMany([
        calendar('acc-1', 'cal-3'),
        calendar('acc-1', 'cal-4'),
      ]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-3']));
      const result = yield* Effect.result(
        mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-4'])),
      );
      expect(Result.isFailure(result) && result.failure._tag).toBe('EventAlreadyThereError');
      expect((yield* queued).map((op) => `${op.kind} ${op.calendarId}`)).toEqual(['move cal-1']);
      // The first move stays queued: the drain `kick` forks would send it
      // once this fiber yields, and a move that landed is no longer moving.
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );

  it.effect('an edit queued behind a move waits while the move is in backoff', () => {
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      moveEvent: () =>
        Effect.sync(() => calls.push({ calendarId: 'cal-1', kind: 'move-failed' })).pipe(
          Effect.andThen(Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 }))),
        ),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'After the move' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;
      expect(calls.some((call) => call.kind === 'patch')).toBe(false);
      const ops = yield* queued;
      expect(ops.map((op) => op.kind)).toEqual(['move', 'update']);
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a parked edit stays parked behind a move; take theirs waits for the move', () => {
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      moveEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      const pending = yield* PendingOpRepo;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Parked edit' },
        eventId: 'evt-a',
      });
      const [edit] = yield* queued;
      yield* pending.setBefore(edit!.id, googleEvent({ title: 'Theirs' }));
      yield* pending.markConflict(edit!.id, 1);
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));

      const ops = yield* queued;
      expect(ops.map((op) => op.kind)).toEqual(['move', 'update']);
      const requeued = ops[1]!;
      expect(requeued.calendarId).toBe('cal-2');
      expect(requeued.conflictAt).toBe(1);
      expect(requeued.beforePayload?.calendarId).toBe('cal-2');

      const refused = yield* mutations
        .resolveConflict({ choice: 'theirs', opId: requeued.id })
        .pipe(Effect.flip);
      expect(refused._tag).toBe('ConflictNotResolvableError');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a rejected move puts the event back where the server has it', () => {
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      moveEvent: () =>
        Effect.fail(GoogleApiError.make({ message: 'forbiddenForNonOrganizer', status: 403 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.processPendingOps;
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
      expect(yield* queued).toEqual([]);
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a sent create stays in its calendar and moves once it lands', () => {
    // The first insert landed but its response was lost; the retry is a
    // 409. Re-keyed into the destination, the create would insert a
    // second copy there.
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      insertEvent: ({ calendarId, event }) =>
        Effect.suspend(() => {
          calls.push({ calendarId, detail: event.summary, kind: 'insert' });
          return Effect.fail(
            calls.length === 1
              ? ApiUnavailableError.make({ cause: 'response lost', status: 503 })
              : GoogleApiError.make({ message: 'duplicate', status: 409 }),
          );
        }),
    });
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      const pending = yield* PendingOpRepo;
      const created = yield* mutations.createEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        endUtc: base + HOUR,
        isAllDay: false,
        startTimeZone: 'Europe/Vienna',
        startUtc: base,
        title: 'Fresh',
      });
      yield* mutations.processPendingOps;
      expect((yield* queued)[0]?.dispatchedAt).toBeDefined();

      yield* mutations.moveEvent(move(['acc-1', 'cal-1', created.id], ['acc-1', 'cal-2']));
      expect((yield* queued).map((op) => `${op.kind}:${op.calendarId}`)).toEqual([
        'create:cal-1',
        'move:cal-1',
      ]);
      for (const op of yield* queued) {
        yield* pending.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
        'insert:cal-1',
        'insert:cal-1',
        'move:cal-1',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', created.id)).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', created.id))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a sent create that Google then rejects takes the move behind it along', () => {
    // The first insert never landed (offline); the retry is refused for
    // good. The move queued behind it has nothing to move, and its rows
    // must not come back as a synced event Google never had.
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      insertEvent: ({ calendarId, event }) =>
        Effect.suspend(() => {
          calls.push({ calendarId, detail: event.summary, kind: 'insert' });
          return Effect.fail(
            calls.length === 1
              ? ApiUnavailableError.make({ cause: 'offline', status: 503 })
              : GoogleApiError.make({ message: 'invalid', status: 400 }),
          );
        }),
    });
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      const pending = yield* PendingOpRepo;
      const created = yield* mutations.createEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        endUtc: base + HOUR,
        isAllDay: false,
        startTimeZone: 'Europe/Vienna',
        startUtc: base,
        title: 'Refused',
      });
      yield* mutations.processPendingOps;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', created.id], ['acc-1', 'cal-2']));
      for (const op of yield* queued) {
        yield* pending.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
        'insert:cal-1',
        'insert:cal-1',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', created.id)).toBeNull();
      expect(yield* rowAt('acc-1', 'cal-2', created.id)).toBeNull();
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('moves a series with its exceptions', () => {
    const calls: Array<Call> = [];
    const master = googleEvent({ id: 'ser', recurrence: ['RRULE:FREQ=DAILY;COUNT=5'] });
    const override = googleEvent({
      endUtc: base + DAY + 2 * HOUR,
      id: 'ser_20300101T090000Z',
      originalStartUtc: base + DAY,
      recurringEventId: 'ser',
      startUtc: base + DAY + HOUR,
    });
    return Effect.gen(function* () {
      yield* seed([master, override]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'ser'], ['acc-1', 'cal-2']));
      expect(yield* rowAt('acc-1', 'cal-2', override.id)).not.toBeNull();
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['move']);
      expect((yield* rowAt('acc-1', 'cal-2', override.id))?.syncStatus).toBe('synced');
    }).pipe(Effect.provide(testLayer(recordingGoogle(calls), appleFake())));
  });

  it.effect('an exception copy a pull put back goes with the delete still queued for it', () => {
    // "Delete this and following" cuts the series and deletes the
    // exception past the cut; that delete waits for the cut, which waits
    // out a 503 while a pull puts Google's copy back. Moved along as
    // pending, the copy outlived its delete in the target until the next
    // pull. The cut's landing takes both: Google cancelled the exception.
    const calls: Array<Call> = [];
    const failed = new Set<string>();
    const once = <A, E>(kind: string, then: Effect.Effect<A, E>) =>
      Effect.suspend((): Effect.Effect<A, E | ApiUnavailableError> => {
        if (failed.has(kind)) {
          return then;
        }
        failed.add(kind);
        return Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 }));
      });
    const plain = recordingGoogle(calls);
    const google = recordingGoogle(calls, {
      deleteEvent: (params) => once('delete', plain.deleteEvent(params)),
      patchEvent: (params) => once('patch', plain.patchEvent(params)),
    });
    const master = googleEvent({ id: 'ser', recurrence: ['RRULE:FREQ=DAILY;COUNT=5'] });
    const override = googleEvent({
      endUtc: base + 2 * DAY + 2 * HOUR,
      id: 'ser_20300102T090000Z',
      originalStartUtc: base + 2 * DAY,
      recurringEventId: 'ser',
      startUtc: base + 2 * DAY + HOUR,
      title: 'Moved standup',
    });
    return Effect.gen(function* () {
      yield* seed([master, override]);
      const mutations = yield* EventMutations;
      yield* mutations.deleteRecurring({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        masterId: 'ser',
        originalStartUtc: base + DAY,
        scope: 'following',
      });
      yield* mutations.processPendingOps;
      expect((yield* queued).map((op) => op.kind)).toEqual(['update']);
      yield* (yield* EventRepo).upsertMany([override], { mode: 'pull' });

      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'ser'], ['acc-1', 'cal-2']));
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;

      // The cut's patch cancels the exception on Google: its row goes with it.
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
        'move:cal-1',
        'patch:cal-2',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', override.id)).toBeNull();
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('refuses guests, single occurrences and read-only targets', () =>
    Effect.gen(function* () {
      yield* seed([
        googleEvent({ id: 'invite', organizerEmail: 'boss@example.com' }),
        googleEvent({ id: 'ser_1', originalStartUtc: base, recurringEventId: 'ser' }),
        googleEvent({ id: 'own' }),
      ]);
      const mutations = yield* EventMutations;
      const invite = yield* Effect.flip(
        mutations.moveEvent(move(['acc-1', 'cal-1', 'invite'], ['acc-1', 'cal-2'])),
      );
      expect(invite._tag).toBe('NotOrganizerError');
      const instance = yield* Effect.flip(
        mutations.moveEvent(move(['acc-1', 'cal-1', 'ser_1'], ['acc-1', 'cal-2'])),
      );
      expect(instance._tag).toBe('RecurringEditUnsupportedError');
      const readOnly = yield* Effect.flip(
        mutations.moveEvent(move(['acc-1', 'cal-1', 'own'], ['acc-1', 'cal-readonly'])),
      );
      expect(readOnly._tag).toBe('CalendarNotWritableError');
    }).pipe(Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );
});

describe('moveEvent across accounts and providers', () => {
  it.effect(
    'Google → Apple copies without guests, keeps the link as the URL, deletes the source',
    () => {
      const apple = appleFake();
      const invited = googleEvent({
        attendees: [
          Attendee.make({
            email: 'nik@example.com',
            isOrganizer: true,
            isSelf: true,
            responseStatus: 'accepted',
          }),
          Attendee.make({ email: 'ana@example.com', responseStatus: 'accepted' }),
        ],
        hangoutLink: 'https://meet.google.com/abc-defg-hij',
      });
      return Effect.gen(function* () {
        yield* seed([invited]);
        const mutations = yield* EventMutations;
        const params = move(['acc-1', 'cal-1', 'evt-a'], [APPLE_CALENDAR_ACCOUNT_ID, 'ek-work']);
        expect(yield* mutations.previewMove(params)).toEqual({
          attendees: 1,
          emailReminders: 0,
          freeMark: false,
          meetingLink: false,
          modifiedOccurrences: 0,
          privateMark: false,
          unsupportedRuleParts: [],
        });
        yield* mutations.moveEvent(params);
        const created = [...apple.state.series.values()].find(
          (entry) => entry.event.title === 'Planning',
        );
        expect(created?.event.calendarId).toBe('ek-work');
        expect(created?.event.url).toBe('https://meet.google.com/abc-defg-hij');
        expect(created?.event.attendees).toBeUndefined();
        expect(created?.event.timeZone).toBe('Europe/Vienna');
        expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
        expect((yield* queued).map((op) => `${op.kind}:${op.eventId}`)).toEqual(['delete:evt-a']);
      }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
    },
  );

  it.effect(
    'Google → Apple moves a series as its rule, dropping what EventKit cannot store',
    () => {
      const apple = appleFake();
      const master = googleEvent({
        id: 'ser',
        recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE', 'EXDATE:20300101T090000Z'],
      });
      const override = googleEvent({
        id: 'ser_20300102T090000Z',
        originalStartUtc: base + 2 * DAY,
        recurringEventId: 'ser',
      });
      return Effect.gen(function* () {
        yield* seed([master, override]);
        const mutations = yield* EventMutations;
        const params = move(['acc-1', 'cal-1', 'ser'], [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home']);
        expect(yield* mutations.previewMove(params)).toMatchObject({
          modifiedOccurrences: 1,
          unsupportedRuleParts: ['EXDATE'],
        });
        yield* mutations.moveEvent(params);
        const created = [...apple.state.series.values()].find(
          (entry) => entry.event.title === 'Planning',
        );
        expect(created?.rules).toEqual([
          { byDay: [{ weekday: 'MO' }, { weekday: 'WE' }], freq: 'weekly', interval: 1 },
        ]);
        expect(yield* rowAt('acc-1', 'cal-1', 'ser')).toBeNull();
        expect(yield* rowAt('acc-1', 'cal-1', override.id)).toBeNull();
      }).pipe(Effect.provide(testLayer(recordingGoogle([]), apple)));
    },
  );

  it.effect('a move the server cannot find puts the rows back instead of deleting them', () => {
    const google = recordingGoogle([], {
      getEvent: () => Effect.fail(NotFoundError.make({ resource: 'event' })),
      moveEvent: () => Effect.fail(NotFoundError.make({ resource: 'event' })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.processPendingOps;
      // A 404 may be the destination calendar: the event is still where the
      // server last had it, and an incremental pull would never resend it.
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect(yield* queued).toEqual([]);
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a second move queued behind the first keeps the rows at its own target', () => {
    const calls: Array<Call> = [];
    let serverUp = false;
    const google = recordingGoogle(calls, {
      moveEvent: ({ calendarId, destination, eventId }) =>
        serverUp
          ? Effect.sync(() => {
              calls.push({ calendarId, detail: destination, kind: 'move' });
              return {
                end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
                etag: `"moved-${destination}"`,
                id: eventId,
                organizer: { email: 'nik@example.com', self: true },
                start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
                status: 'confirmed',
                summary: 'Planning',
              };
            })
          : Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-2b']));
      serverUp = true;
      const pending = yield* PendingOpRepo;
      // Both moves are due now (the failed first one is in backoff).
      for (const op of yield* pending.listAll) {
        yield* pending.markFailed(op.id, 0, 0, '');
      }
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;
      expect(calls.filter((call) => call.kind === 'move').map((call) => call.detail)).toEqual([
        'cal-2',
        'cal-2b',
      ]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2b', 'evt-a'))?.syncStatus).toBe('synced');
      expect(yield* queued).toEqual([]);
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect(
    'Apple → Google moves a meeting the user organizes, never one they were invited to',
    () => {
      const apple = makeFakeAppleCalendarClient({
        calendars: [
          {
            allowsModifications: true,
            id: 'ek-home',
            isDefault: true,
            sourceTitle: 'iCloud',
            sourceType: 'calDAV',
            title: 'Home',
            type: 'calDAV',
          },
        ],
        events: [
          {
            event: {
              attendees: [
                { email: 'ana@example.com', isOrganizer: false, isSelf: false, status: 'accepted' },
              ],
              calendarId: 'ek-home',
              endUtc: base + HOUR,
              hasRecurrence: false,
              id: 'ek-mine',
              isAllDay: false,
              isDetached: false,
              organizerEmail: 'me@example.com',
              organizerIsSelf: true,
              startUtc: base,
              status: 'confirmed',
              timeZone: 'UTC',
              title: 'My meeting',
              updatedAt: 1,
            },
          },
          {
            event: {
              attendees: [
                { email: 'me@example.com', isOrganizer: false, isSelf: true, status: 'accepted' },
              ],
              calendarId: 'ek-home',
              endUtc: base + HOUR,
              hasRecurrence: false,
              id: 'ek-theirs',
              isAllDay: false,
              isDetached: false,
              organizerEmail: 'boss@example.com',
              startUtc: base,
              status: 'confirmed',
              timeZone: 'UTC',
              title: 'Their meeting',
              updatedAt: 1,
            },
          },
        ],
      });
      return Effect.gen(function* () {
        yield* seed();
        const mutations = yield* EventMutations;
        const mine = move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-mine'], ['acc-1', 'cal-2']);
        expect((yield* mutations.previewMove(mine)).attendees).toBe(1);
        yield* mutations.moveEvent(mine);
        expect(apple.state.series.has('ek-mine')).toBe(false);
        expect((yield* queued).map((op) => op.payload?.title)).toEqual(['My meeting']);
        const theirs = yield* Effect.flip(
          mutations.moveEvent(
            move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-theirs'], ['acc-1', 'cal-2']),
          ),
        );
        expect(theirs._tag).toBe('NotOrganizerError');
      }).pipe(Effect.provide(testLayer(recordingGoogle([]), apple)));
    },
  );

  it.effect('Apple → Google queues a create and removes the event from EventKit', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      expect(apple.state.series.has('ek-single')).toBe(false);
      const ops = yield* queued;
      expect(ops.map((op) => op.kind)).toEqual(['create']);
      const created = ops[0]?.payload;
      expect(created?.calendarId).toBe('cal-2');
      expect(created?.title).toBe('Dentist');
      expect(created?.location).toBe('Dr. Weiss');
      expect(created?.description).toBe('Bring the forms\n\nhttps://example.com/agenda');
      expect(created?.startTimeZone).toBe('Europe/Vienna');
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect(
    'an Apple series to Google: the preview counts its changed occurrences, the move does not look for them',
    () => {
      const apple = appleFake();
      const WEEK = 7 * 24 * HOUR;
      return Effect.gen(function* () {
        yield* seed();
        const mutations = yield* EventMutations;
        // Two occurrences changed on their own; the organizer cancelled one of them.
        for (const slot of [base + WEEK, base + 2 * WEEK]) {
          yield* apple.client.update({
            changes: { title: 'Standup (late)' },
            ref: { id: 'ek-series', originalStartUtc: slot },
            span: 'thisEvent',
          });
        }
        const series = apple.state.series.get('ek-series')!;
        series.detached.set(base + 2 * WEEK, {
          ...series.detached.get(base + 2 * WEEK)!,
          status: 'cancelled',
        });
        const params = move(
          [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-series'],
          ['acc-1', 'cal-2'],
        );
        const reads = () => apple.state.calls.filter((call) => call === 'events').length;
        const before = reads();
        expect(yield* mutations.previewMove(params)).toMatchObject({ modifiedOccurrences: 1 });
        // The count is one range read, and only the preview pays for it.
        expect(reads()).toBe(before + 1);
        yield* mutations.moveEvent(params);
        expect(reads()).toBe(before + 1);
        expect(apple.state.series.has('ek-series')).toBe(false);
        expect((yield* queued).map((op) => op.payload?.title)).toEqual(['Standup']);
      }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
    },
  );

  it.effect('Apple → Apple re-homes the whole series inside EventKit', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      const params = move(
        [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-series'],
        [APPLE_CALENDAR_ACCOUNT_ID, 'ek-work'],
      );
      expect(yield* mutations.previewMove(params)).toMatchObject({ modifiedOccurrences: 0 });
      yield* mutations.moveEvent(params);
      expect(apple.state.series.get('ek-series')?.event.calendarId).toBe('ek-work');
      expect(yield* queued).toEqual([]);
    }).pipe(Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('Google → another Google account copies and deletes through the queue', () =>
    Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      const ops = yield* queued;
      expect(ops.map((op) => `${op.accountId}:${op.kind}`).sort()).toEqual([
        'acc-1:delete',
        'acc-2:create',
      ]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );
});

/** Dentist marked free, and `ek-local`, a calendar on the device that keeps no such mark. */
const freeDentist = () => {
  const apple = appleFake();
  const { calendars, series } = apple.state;
  calendars.set('ek-local', {
    ...calendars.get('ek-home')!,
    id: 'ek-local',
    isDefault: false,
    sourceTitle: 'On My Mac',
    sourceType: 'local',
    supportsFree: false,
    type: 'local',
  });
  const dentist = series.get('ek-single')!;
  dentist.event = { ...dentist.event, availability: 'free' };
  return apple;
};
const seedWithLocal = (events: ReadonlyArray<EventRecord> = []) =>
  Effect.gen(function* () {
    yield* seed(events);
    yield* (yield* CalendarRepo).upsertMany([
      calendar(APPLE_CALENDAR_ACCOUNT_ID, 'ek-local', 'apple'),
    ]);
  });
const DENTIST = [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'] satisfies [
  string,
  string,
  string,
];
const availabilityOf = (apple: ReturnType<typeof appleFake>, title: string) =>
  [...apple.state.series.values()].find((entry) => entry.event.title === title)?.event.availability;

describe('moving an event marked free', () => {
  it.effect('Apple → Google: the copy is free, and so is the source made again', () => {
    const apple = freeDentist();
    const sent: Array<string | undefined> = [];
    const google = recordingGoogle([], {
      insertEvent: ({ event }) => {
        sent.push(event.transparency);
        return Effect.fail(GoogleApiError.make({ message: 'forbidden', status: 403 }));
      },
    });
    return Effect.gen(function* () {
      yield* seedWithLocal();
      const mutations = yield* EventMutations;
      const params = move(DENTIST, ['acc-1', 'cal-2']);
      expect(yield* mutations.previewMove(params)).toMatchObject({ freeMark: false });
      yield* mutations.moveEvent(params);
      expect((yield* queued)[0]?.payload?.transparency).toBe('transparent');
      expect(availabilityOf(apple, 'Dentist')).toBeUndefined();
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['transparent']);
      expect(availabilityOf(apple, 'Dentist')).toBe('free');
    }).pipe(noYield, Effect.provide(testLayer(google, apple)));
  });

  it.effect('Google → Apple: free where the calendar keeps it, a named loss where not', () => {
    const apple = freeDentist();
    return Effect.gen(function* () {
      yield* seedWithLocal([
        googleEvent({ transparency: 'transparent' }),
        googleEvent({ id: 'evt-b', title: 'Review', transparency: 'opaque' }),
      ]);
      const mutations = yield* EventMutations;
      const free = ['acc-1', 'cal-1', 'evt-a'] satisfies [string, string, string];
      const local = move(free, [APPLE_CALENDAR_ACCOUNT_ID, 'ek-local']);
      expect(yield* mutations.previewMove(local)).toMatchObject({ freeMark: true });
      const kept = move(free, [APPLE_CALENDAR_ACCOUNT_ID, 'ek-work']);
      expect(yield* mutations.previewMove(kept)).toMatchObject({ freeMark: false });
      yield* mutations.moveEvent(kept);
      expect(availabilityOf(apple, 'Planning')).toBe('free');

      const busy = move(['acc-1', 'cal-1', 'evt-b'], [APPLE_CALENDAR_ACCOUNT_ID, 'ek-local']);
      expect(yield* mutations.previewMove(busy)).toMatchObject({ freeMark: false });
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('Apple → Apple: names the loss only toward a calendar without the mark', () => {
    const apple = freeDentist();
    return Effect.gen(function* () {
      yield* seedWithLocal();
      const mutations = yield* EventMutations;
      const preview = (event: [string, string, string], calendarId: string) =>
        mutations.previewMove(move(event, [APPLE_CALENDAR_ACCOUNT_ID, calendarId]));
      expect(yield* preview(DENTIST, 'ek-local')).toMatchObject({ freeMark: true });
      expect(yield* preview(DENTIST, 'ek-work')).toMatchObject({ freeMark: false });
      const standup = [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-series'] satisfies [
        string,
        string,
        string,
      ];
      expect(yield* preview(standup, 'ek-local')).toMatchObject({ freeMark: false });
      // One occurrence of it marked free on its own has a mark to lose too.
      yield* apple.client.update({
        changes: { availability: 'free' },
        ref: { id: 'ek-series', originalStartUtc: base + 7 * 24 * HOUR },
        span: 'thisEvent',
      });
      expect(yield* preview(standup, 'ek-local')).toMatchObject({ freeMark: true });
      expect(yield* preview(standup, 'ek-work')).toMatchObject({ freeMark: false });

      // A series years old: a mark still to come counts, however far from its
      // start. EventKit reads four years at a time, and the second four of this
      // one end tomorrow.
      const WEEK = 7 * 24 * HOUR;
      yield* TestClock.setTime(base);
      const old = base - 417 * WEEK;
      yield* apple.client.create({
        calendarId: 'ek-home',
        event: {
          endUtc: old + HOUR,
          recurrence: [{ freq: 'weekly', interval: 1 }],
          startUtc: old,
          timeZone: 'UTC',
          title: 'Choir',
        },
      });
      const choir = [...apple.state.series.keys()].at(-1)!;
      const choirRef = [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', choir] satisfies [
        string,
        string,
        string,
      ];
      expect(yield* preview(choirRef, 'ek-local')).toMatchObject({ freeMark: false });
      yield* apple.client.update({
        changes: { availability: 'free' },
        ref: { id: choir, originalStartUtc: base + 2 * WEEK },
        span: 'thisEvent',
      });
      expect(yield* preview(choirRef, 'ek-local')).toMatchObject({ freeMark: true });
    }).pipe(Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('Google → another Google account: the copy is free', () => {
    const sent: Array<string | undefined> = [];
    const google = recordingGoogle([], {
      insertEvent: ({ event }) => {
        sent.push(event.transparency);
        return Effect.succeed({ ...(event as GcalEvent), etag: '"new"', status: 'confirmed' });
      },
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent({ transparency: 'transparent' })]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['transparent']);
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });
});

describe('moving an event marked private', () => {
  it.effect('Google → another Google account: the copy keeps its visibility', () => {
    const sent: Array<string> = [];
    const google = recordingGoogle([], {
      insertEvent: ({ event }) => {
        sent.push(`${event.summary}: ${event.visibility ?? 'not sent'}`);
        return Effect.succeed({ ...(event as GcalEvent), etag: '"new"', status: 'confirmed' });
      },
    });
    return Effect.gen(function* () {
      yield* seed(
        (['confidential', 'default', 'private', 'public'] as const).map((visibility) =>
          googleEvent({ id: `evt-${visibility}`, title: visibility, visibility }),
        ),
      );
      const mutations = yield* EventMutations;
      const asked: Array<boolean> = [];
      for (const visibility of ['confidential', 'default', 'private', 'public']) {
        const params = move(['acc-1', 'cal-1', `evt-${visibility}`], ['acc-2', 'cal-3']);
        asked.push(isLossy(yield* mutations.previewMove(params)));
        yield* mutations.moveEvent(params);
      }
      yield* mutations.processPendingOps;
      expect(sent.sort()).toEqual([
        'confidential: confidential',
        'default: not sent',
        'private: private',
        'public: public',
      ]);
      expect(asked).toEqual([false, false, false, false]);
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('Google → Apple: a named loss, since EventKit has no such mark', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed([
        googleEvent({ visibility: 'private' }),
        googleEvent({ id: 'evt-b', title: 'Review', visibility: 'default' }),
      ]);
      const mutations = yield* EventMutations;
      const ekWork: [string, string] = [APPLE_CALENDAR_ACCOUNT_ID, 'ek-work'];
      const hidden = move(['acc-1', 'cal-1', 'evt-a'], ekWork);
      const plain = move(['acc-1', 'cal-1', 'evt-b'], ekWork);
      expect(yield* mutations.previewMove(hidden)).toMatchObject({ privateMark: true });
      expect(yield* mutations.previewMove(plain)).toMatchObject({ privateMark: false });
      // Agreed to, the move goes through without it.
      yield* mutations.moveEvent(hidden);
      expect([...apple.state.series.values()].map((entry) => entry.event.title)).toContain(
        'Planning',
      );
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });
});

/** Google turns every new event down, as for a calendar it no longer lets us write. */
const refusing = (calls: Array<Call>) =>
  recordingGoogle(calls, {
    insertEvent: ({ calendarId, event }) => {
      calls.push({ calendarId, detail: event.summary, kind: 'insert' });
      return Effect.fail(GoogleApiError.make({ message: 'forbidden', status: 403 }));
    },
  });

const dentists = (apple: ReturnType<typeof appleFake>) =>
  [...apple.state.series.values()].filter((entry) => entry.event.title === 'Dentist');

/**
 * Apple Calendar whose delete of the moved event does not answer as done:
 * `landed` — EventKit removed it and the answer was lost (the Mac helper
 * timed out or exited after the commit); otherwise nothing was removed.
 */
const deleteUnanswered = (
  apple: ReturnType<typeof makeFakeAppleCalendarClient>,
  landed: boolean,
): ReturnType<typeof makeFakeAppleCalendarClient> => ({
  ...apple,
  client: {
    ...apple.client,
    delete: (params) =>
      (landed ? apple.client.delete(params) : Effect.void).pipe(
        Effect.andThen(
          Effect.fail(
            AppleCalendarRequestError.make({
              answer: 'model helper timed out',
              method: 'delete',
            }),
          ),
        ),
      ),
  },
});

describe('a copy toward Google that does not land', () => {
  const makeDue = Effect.gen(function* () {
    const ops = yield* PendingOpRepo;
    for (const op of yield* ops.listAll) {
      yield* ops.markFailed(op.id, op.attempts, 0, 'test');
    }
  });

  it.effect('makes an Apple event again when Google turns its copy down', () => {
    const apple = appleFake();
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      expect(apple.state.series.has('ek-single')).toBe(false);
      expect((yield* queued)[0]?.copySource?.kind).toBe('appleEvent');
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'ek-single')).toBeNull();
      // A new EventKit item, where it was and as it was.
      const remade = [...apple.state.series.values()].filter(
        (entry) => entry.event.title === 'Dentist',
      );
      expect(remade).toHaveLength(1);
      expect(remade[0]?.event.calendarId).toBe('ek-home');
      expect(remade[0]?.event.location).toBe('Dr. Weiss');
      expect(remade[0]?.event.url).toBe('https://example.com/agenda');
      // Kept as a copy: the words say the event is back, not that a new one was removed.
      expect(yield* (yield* RejectedChangeRepo).list).toMatchObject([
        { cause: 'forbidden', copy: true, kind: 'create', title: 'Dentist' },
      ]);
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), apple)));
  });

  it.effect('makes an Apple event again when its copy is discarded', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      yield* mutations.discardPendingOp(copy!.id);
      expect(
        [...apple.state.series.values()].filter((entry) => entry.event.title === 'Dentist'),
      ).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('makes an Apple event again when its delete landed unanswered', () => {
    const apple = deleteUnanswered(appleFake(), true);
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      // The person is told the move failed; the copy is queued all the same.
      const failure = yield* Effect.flip(
        mutations.moveEvent(
          move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
        ),
      );
      expect(failure._tag).toBe('AppleCalendarRequestError');
      expect(dentists(apple)).toHaveLength(0);
      expect((yield* queued).map((op) => op.kind)).toEqual(['create']);
      // Google turns the copy down: the event must not be in neither place.
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), apple)));
  });

  it.effect('does not make an Apple event twice when its delete never ran', () => {
    const apple = deleteUnanswered(appleFake(), false);
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* Effect.flip(
        mutations.moveEvent(
          move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
        ),
      );
      expect(dentists(apple)).toHaveLength(1);
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), apple)));
  });

  it.effect('does not make an Apple event twice when the app quit before its delete', () => {
    const fake = appleFake();
    // The delete is asked for and the process ends before EventKit ran it.
    const apple = { ...fake, client: { ...fake.client, delete: () => Effect.never } };
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      const moving = yield* Effect.forkChild(
        mutations.moveEvent(
          move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
        ),
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 50 });
      yield* Fiber.interrupt(moving);
      // On disk: the copy, holding the source. In EventKit: the source.
      expect((yield* queued).map((op) => op.copySource?.kind)).toEqual(['appleEvent']);
      expect(dentists(apple)).toHaveLength(1);
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(Effect.provide(testLayer(refusing(calls), apple)));
  });

  // Calendar access revoked (or the helper down) while the copy waited:
  // the copy, and what it holds of its source, stay until Apple takes the
  // event back. Released anyway, the event was in neither place.
  it.effect('keeps a refused copy queued while Apple will not take its source back', () => {
    const apple = appleFake();
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      apple.state.authorization = 'denied';
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      const [copy] = yield* queued;
      expect(copy?.copySource?.kind).toBe('appleEvent');
      expect(copy?.lastError).toContain(
        'Apple Calendar did not take “Dentist” back, so its copy stays queued. Maytide has no access to Apple Calendar.',
      );
      expect((yield* rowAt('acc-1', 'cal-2', copy!.eventId))?.title).toBe('Dentist');
      expect(dentists(apple)).toHaveLength(0);
      // Access back: refused again, the source is made again this time.
      apple.state.authorization = 'fullAccess';
      yield* makeDue;
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert', 'insert']);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', copy!.eventId)).toBeNull();
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), apple)));
  });

  it.effect('keeps a discarded copy while Apple will not take its source back', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      apple.state.authorization = 'denied';
      const error = yield* Effect.flip(mutations.discardPendingOp(copy!.id));
      expect(error._tag).toBe('SourceNotRestoredError');
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
      expect((yield* rowAt('acc-1', 'cal-2', copy!.eventId))?.title).toBe('Dentist');
      apple.state.authorization = 'fullAccess';
      yield* mutations.discardPendingOp(copy!.id);
      expect(yield* queued).toEqual([]);
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('keeps an account with a queued copy while Apple will not take its source back', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      apple.state.authorization = 'denied';
      const error = yield* Effect.flip(mutations.releaseAccountCopies('acc-1'));
      expect(error._tag).toBe('SourceNotRestoredError');
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
      apple.state.authorization = 'fullAccess';
      yield* mutations.releaseAccountCopies('acc-1');
      expect(yield* queued).toEqual([]);
      expect(dentists(apple)).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect(
    'an account removal keeps only the copies whose source Apple would not take back',
    () => {
      const apple = refusingIn(addLunch(appleFake()), 'ek-work');
      return Effect.gen(function* () {
        const mutations = yield* moveBoth;
        const [dentistCopy] = yield* queued;
        // Apple refuses Lunch back; Dentist's calendar takes it.
        const error = yield* Effect.flip(mutations.releaseAccountCopies('acc-1'));
        expect(error._tag).toBe('SourceNotRestoredError');
        expect(error.message).toContain('Lunch');
        // Dentist was made again, so its copy went: kept, it landed on
        // Google beside the event made again, or a second removal made it twice.
        expect(dentists(apple)).toHaveLength(1);
        expect((yield* queued).map((op) => op.payload?.title)).toEqual(['Lunch']);
        // Its row went too: the account stays, and a pending row no op
        // owns drew Dentist a second time, for good.
        expect(yield* rowAt('acc-1', 'cal-2', dentistCopy!.eventId)).toBeNull();
        yield* Effect.flip(mutations.releaseAccountCopies('acc-1'));
        expect(dentists(apple)).toHaveLength(1);
      }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
    },
  );

  it.effect('a refusal blocks an account removal before it asks about a deleted calendar', () => {
    const apple = refusingIn(addLunch(appleFake()), 'ek-home');
    return Effect.gen(function* () {
      const mutations = yield* moveBoth;
      // Dentist: Apple refuses it back. Lunch: its calendar was deleted.
      apple.state.calendars.delete('ek-work');
      const asked = yield* Effect.flip(mutations.releaseAccountCopies('acc-1'));
      // No question the removal could not honor: the refusal comes first.
      expect(asked._tag).toBe('SourceNotRestoredError');
      expect(asked.message).toContain('Dentist');
      const agreed = yield* Effect.flip(
        mutations.releaseAccountCopies('acc-1', { confirmSourceLoss: true }),
      );
      expect(agreed._tag).toBe('SourceNotRestoredError');
      // Lunch went, as agreed; Dentist stays, holding its source.
      expect((yield* queued).map((op) => op.payload?.title)).toEqual(['Dentist']);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  // The list shows this line under the copy: words, not the cause's name.
  it.effect('says in words why a kept copy was given up when Google was never asked', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      // A stored change this build no longer reads.
      yield* (yield* SqlClient)`UPDATE pending_ops SET payload = '{}'`;
      apple.state.authorization = 'denied';
      yield* mutations.processPendingOps;
      const [copy] = yield* queued;
      expect(copy?.copySource?.kind).toBe('appleEvent');
      expect(copy?.lastError).toMatch(
        /^The saved change could not be read on this device; Apple Calendar did not take /,
      );
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  // The source's calendar deleted while the copy waited: EventKit has no
  // calendar at that identifier any more (`notFound: calendar …`, probed on
  // the simulator), so making it again can never work. The copy says so,
  // and goes only once the user agrees to lose the event.
  it.effect('says a refused copy’s Apple calendar was deleted', () => {
    const apple = appleFake();
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      apple.state.calendars.delete('ek-home');
      yield* mutations.processPendingOps;
      const [copy] = yield* queued;
      expect(copy?.copySource?.kind).toBe('appleEvent');
      expect(copy?.lastError).toContain(
        'Its Apple calendar can no longer be found. Delete this event to finish.',
      );
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), apple)));
  });

  it.effect('discards a copy whose Apple calendar was deleted only once the user agrees', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      apple.state.calendars.delete('ek-home');
      const error = yield* Effect.flip(mutations.discardPendingOp(copy!.id));
      expect(error._tag).toBe('ConfirmSourceLossError');
      expect(error.message).toBe(
        'The original calendar can no longer be found, so this event will be deleted for good.',
      );
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
      expect((yield* rowAt('acc-1', 'cal-2', copy!.eventId))?.title).toBe('Dentist');
      yield* mutations.discardPendingOp(copy!.id, { confirmSourceLoss: true });
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', copy!.eventId)).toBeNull();
      expect(dentists(apple)).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('an agreed loss still keeps a copy Apple refused for another reason', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      apple.state.authorization = 'denied';
      const error = yield* Effect.flip(
        mutations.discardPendingOp(copy!.id, { confirmSourceLoss: true }),
      );
      expect(error._tag).toBe('SourceNotRestoredError');
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
      const removal = yield* Effect.flip(
        mutations.releaseAccountCopies('acc-1', { confirmSourceLoss: true }),
      );
      expect(removal._tag).toBe('SourceNotRestoredError');
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('an account removal names the copies whose Apple calendar was deleted', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      apple.state.calendars.delete('ek-home');
      const error = yield* Effect.flip(mutations.releaseAccountCopies('acc-1'));
      expect(error._tag).toBe('ConfirmSourceLossError');
      expect(error.message).toBe(
        'These items’ original calendars or lists can no longer be found, so they will be deleted for good: “Dentist”.',
      );
      expect((yield* queued).map((op) => op.id)).toEqual([copy!.id]);
      yield* mutations.releaseAccountCopies('acc-1', { confirmSourceLoss: true });
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', copy!.eventId)).toBeNull();
      expect(dentists(apple)).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  it.effect('leaves an Apple event gone when the user deletes the copy before it goes', () => {
    const apple = appleFake();
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      yield* mutations.deleteEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        eventId: copy!.eventId,
      });
      yield* mutations.processPendingOps;
      expect(yield* queued).toEqual([]);
      expect(
        [...apple.state.series.values()].filter((entry) => entry.event.title === 'Dentist'),
      ).toHaveLength(0);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), apple)));
  });

  // Deleted while its create was out, the item is gone as the person
  // meant: Google's no to the create is no news, and nothing came back.
  it.effect('lists nothing for a refused copy the user deleted while it was out', () => {
    const apple = appleFake();
    let during: Effect.Effect<void> = Effect.void;
    const google = recordingGoogle([], {
      insertEvent: () =>
        Effect.andThen(
          Effect.suspend(() => during),
          Effect.fail(GoogleApiError.make({ message: 'forbidden', status: 403 })),
        ),
    });
    return Effect.gen(function* () {
      yield* seed();
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(
        move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
      );
      const [copy] = yield* queued;
      during = Effect.orDie(
        mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-2', eventId: copy!.eventId }),
      );
      yield* mutations.processPendingOps;
      yield* makeDue;
      yield* mutations.processPendingOps;
      expect(yield* queued).toEqual([]);
      expect(dentists(apple)).toHaveLength(0);
      expect(yield* (yield* RejectedChangeRepo).list).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(google, apple)));
  });

  it.effect('holds a Google source until its copy in another account lands', () => {
    let up = false;
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      insertEvent: ({ calendarId, event }) => {
        calls.push({ calendarId, detail: event.summary, kind: 'insert' });
        return up
          ? Effect.succeed({ ...(event as GcalEvent), etag: '"new"', status: 'confirmed' })
          : Effect.fail(ApiUnavailableError.make({ cause: 'offline' }));
      },
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      yield* mutations.processPendingOps;
      // The copy did not go, so neither does the delete of the source.
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect((yield* queued).find((op) => op.kind === 'delete')?.lastError).toBe(
        'waiting for its copy to land',
      );
      up = true;
      yield* makeDue;
      yield* mutations.processPendingOps;
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
        'insert:cal-3',
        'insert:cal-3',
        'delete:cal-1',
      ]);
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('puts a Google source back when Google turns its copy down', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      yield* mutations.processPendingOps;
      yield* makeDue;
      yield* mutations.processPendingOps;
      // Never deleted on Google, and back here as Google has it.
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect(yield* queued).toEqual([]);
      const source = yield* rowAt('acc-1', 'cal-1', 'evt-a');
      expect(source?.syncStatus).toBe('synced');
      expect(source?.title).toBe('Planning');
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), appleFake())));
  });

  it.effect('a copy moved on before it went still holds the first source', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      const copy = (yield* queued).find((op) => op.kind === 'create')!;
      // Onwards, back into the first account: the unsent copy goes, its hold passes on.
      yield* mutations.moveEvent(move(['acc-2', 'cal-3', copy.eventId], ['acc-1', 'cal-2']));
      const ops = yield* queued;
      expect(ops.map((op) => `${op.accountId}:${op.kind}`).sort()).toEqual([
        'acc-1:create',
        'acc-1:delete',
      ]);
      const sourceDelete = ops.find((op) => op.kind === 'delete')!;
      expect(ops.find((op) => op.kind === 'create')?.copySource).toEqual({
        kind: 'held',
        opIds: [sourceDelete.id],
      });
      yield* mutations.processPendingOps;
      yield* makeDue;
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['insert']);
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.title).toBe('Planning');
    }).pipe(noYield, Effect.provide(testLayer(refusing(calls), appleFake())));
  });

  // The first copy's refusal is no news: the item is on its way elsewhere.
  // Only the copy that gives the source back is listed.
  it.effect('lists a copy moved on while it was out once, where it ended', () => {
    let during: Effect.Effect<void> = Effect.void;
    const google = recordingGoogle([], {
      insertEvent: () =>
        Effect.andThen(
          Effect.suspend(() => {
            const now = during;
            during = Effect.void;
            return now;
          }),
          Effect.fail(GoogleApiError.make({ message: 'forbidden', status: 403 })),
        ),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      const copy = (yield* queued).find((op) => op.kind === 'create')!;
      during = Effect.orDie(
        mutations.moveEvent(move(['acc-2', 'cal-3', copy.eventId], ['acc-1', 'cal-2'])),
      );
      yield* mutations.processPendingOps;
      yield* makeDue;
      yield* mutations.processPendingOps;
      expect(yield* queued).toEqual([]);
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.title).toBe('Planning');
      expect(yield* (yield* RejectedChangeRepo).list).toMatchObject([
        { accountId: 'acc-1', calendarId: 'cal-2', copy: true, kind: 'create' },
      ]);
      expect(yield* (yield* RejectedChangeRepo).list).toHaveLength(1);
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('deleting the copy before it goes deletes the Google source too', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
      const copy = (yield* queued).find((op) => op.kind === 'create')!;
      yield* mutations.deleteEvent({
        accountId: 'acc-2',
        calendarId: 'cal-3',
        eventId: copy.eventId,
      });
      yield* mutations.processPendingOps;
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual(['delete:cal-1']);
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle(calls), appleFake())));
  });
});

/** The copy's id holds nothing on Google. */
const gone: GoogleCalendarClientShape['getEvent'] = () =>
  Effect.fail(NotFoundError.make({ resource: 'event' }));
/** Google holds an event at the copy's id, live or cancelled. */
const held =
  (status: 'cancelled' | 'confirmed'): GoogleCalendarClientShape['getEvent'] =>
  ({ eventId }) =>
    Effect.succeed({
      end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
      etag: '"landed"',
      id: eventId,
      start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
      status,
      summary: 'Planning',
    });

/** The source was never deleted on Google, and it is back here as Google has it. */
const sourceKept = (calls: ReadonlyArray<Call>, copyId: string) =>
  Effect.gen(function* () {
    expect(calls.map((call) => call.kind).filter((kind) => kind !== 'insert')).toEqual([]);
    expect(yield* queued).toEqual([]);
    const source = yield* rowAt('acc-1', 'cal-1', 'evt-a');
    expect(source?.syncStatus).toBe('synced');
    expect(source?.title).toBe('Planning');
    expect(yield* rowAt('acc-2', 'cal-3', copyId)).toBeNull();
  });

/**
 * A copy into another account whose insert Google answers 409, and what
 * a fetch of the copy's id then finds. `editBehind`: the first insert
 * went unanswered (503), and the copy was renamed before its retry.
 * `check` looks at the calls Google saw and the copy's id.
 */
const copyMeets409 = (
  found: GoogleCalendarClientShape['getEvent'],
  editBehind: boolean,
  check: (
    calls: ReadonlyArray<Call>,
    copyId: string,
  ) => Effect.Effect<void, SqlError, EventRepo | PendingOpRepo>,
) => {
  const calls: Array<Call> = [];
  const google = recordingGoogle(calls, {
    getEvent: found,
    insertEvent: ({ calendarId, event }) =>
      Effect.suspend(() => {
        calls.push({ calendarId, detail: event.summary, kind: 'insert' });
        return Effect.fail(
          editBehind && calls.length === 1
            ? ApiUnavailableError.make({ cause: 'response lost', status: 503 })
            : GoogleApiError.make({ message: 'duplicate', status: 409 }),
        );
      }),
  });
  return Effect.gen(function* () {
    yield* seed([googleEvent()]);
    const mutations = yield* EventMutations;
    const pending = yield* PendingOpRepo;
    yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-2', 'cal-3']));
    const copy = (yield* queued).find((op) => op.kind === 'create')!;
    if (editBehind) {
      yield* mutations.processPendingOps;
      yield* mutations.updateEvent({
        accountId: 'acc-2',
        calendarId: 'cal-3',
        changes: { title: 'Renamed copy' },
        eventId: copy.eventId,
      });
    }
    for (const op of yield* queued) {
      yield* pending.markFailed(op.id, op.attempts, 0, 'test');
    }
    yield* mutations.processPendingOps;
    yield* mutations.processPendingOps;
    yield* check(calls, copy.eventId);
  }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
};

describe('a copy toward Google answered 409', () => {
  it.effect('keeps the source when Google has no event at the copy’s id', () =>
    copyMeets409(gone, false, sourceKept),
  );

  it.effect('keeps the source when the event at the copy’s id is cancelled', () =>
    copyMeets409(held('cancelled'), false, sourceKept),
  );

  it.effect('asks Google even when a change of the copy waits behind its create', () =>
    copyMeets409(gone, true, sourceKept),
  );

  it.effect('leaves an Apple source gone when its copy landed and was deleted since', () =>
    // The Apple item left EventKit when the copy was queued, so other
    // devices showed only the copy. A 409 at the copy's own random id
    // means it landed; nothing live there means someone deleted it.
    Effect.forEach(
      [gone, held('cancelled')],
      (found) => {
        const apple = appleFake();
        const calls: Array<Call> = [];
        const google = recordingGoogle(calls, {
          getEvent: found,
          insertEvent: ({ calendarId, event }) =>
            Effect.suspend(() => {
              calls.push({ calendarId, detail: event.summary, kind: 'insert' });
              return Effect.fail(
                calls.length === 1
                  ? ApiUnavailableError.make({ cause: 'response lost', status: 503 })
                  : GoogleApiError.make({ message: 'duplicate', status: 409 }),
              );
            }),
        });
        return Effect.gen(function* () {
          yield* seed();
          const mutations = yield* EventMutations;
          const pending = yield* PendingOpRepo;
          yield* mutations.moveEvent(
            move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-1', 'cal-2']),
          );
          yield* mutations.processPendingOps;
          for (const op of yield* queued) {
            yield* pending.markFailed(op.id, op.attempts, 0, 'test');
          }
          yield* mutations.processPendingOps;
          expect(calls.map((call) => call.kind)).toEqual(['insert', 'insert']);
          expect(yield* queued).toEqual([]);
          expect(
            [...apple.state.series.values()].filter((entry) => entry.event.title === 'Dentist'),
          ).toEqual([]);
        }).pipe(noYield, Effect.provide(testLayer(google, apple)));
      },
      { concurrency: 1, discard: true },
    ),
  );

  it.effect('deletes the source once Google shows it holds the copy', () =>
    copyMeets409(held('confirmed'), false, (calls, copyId) =>
      Effect.gen(function* () {
        expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual([
          'insert:cal-3',
          'delete:cal-1',
        ]);
        expect(yield* queued).toEqual([]);
        expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
        expect((yield* rowAt('acc-2', 'cal-3', copyId))?.syncStatus).toBe('synced');
      }),
    ),
  );
});

describe('discarding an edit re-queued behind a move', () => {
  it.effect('puts the row back in the destination, still pending for the move', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      const original = googleEvent();
      yield* seed([original]);
      const mutations = yield* EventMutations;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Planning (edited)' },
        eventId: 'evt-a',
      });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      const edit = (yield* queued).find((op) => op.kind === 'update');
      // The snapshot moved with the op: a discard writes where the row is now.
      expect(edit?.beforePayload?.calendarId).toBe('cal-2');
      expect(edit?.beforePayload?.title).toBe(original.title);

      yield* mutations.discardPendingOp(edit!.id);
      const row = yield* rowAt('acc-1', 'cal-2', 'evt-a');
      expect(row?.title).toBe(original.title);
      expect(row?.syncStatus).toBe('pending');
      expect((yield* queued).map((op) => op.kind)).toEqual(['move']);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle(calls), appleFake())));
  });
});

describe('discarding a move that replaced a queued delete', () => {
  it.effect('leaves Google’s copy in the source, and the delete stays gone', () => {
    const google = recordingGoogle([], {
      deleteEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-1', eventId: 'evt-a' });
      yield* mutations.processPendingOps;
      // A page answered before the delete reached Google put the event back.
      yield* (yield* EventRepo).upsertMany([googleEvent()], { mode: 'pull' });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      const ops = yield* queued;
      expect(ops.map((op) => op.kind)).toEqual(['move']);

      yield* mutations.discardPendingOp(ops[0]!.id);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });
});

// Google still has the event in cal-1: anything sent elsewhere is a 404.
const notInSource = (calendarId: string) =>
  calendarId === 'cal-1' ? Effect.void : Effect.fail(NotFoundError.make({ resource: 'event' }));

const sourceOnly = (
  calls: Array<Call>,
  moveEvent: GoogleCalendarClientShape['moveEvent'],
): GoogleCalendarClientShape => {
  const plain = recordingGoogle(calls);
  return recordingGoogle(calls, {
    deleteEvent: (params) => Effect.tap(plain.deleteEvent(params), notInSource(params.calendarId)),
    getEvent: ({ calendarId }) =>
      Effect.andThen(notInSource(calendarId), Effect.die('unexpected get in the source')),
    moveEvent,
    patchEvent: (params) => Effect.tap(plain.patchEvent(params), notInSource(params.calendarId)),
  });
};

const refused = () =>
  Effect.fail(GoogleApiError.make({ message: 'forbiddenForNonOrganizer', status: 403 }));

describe('a move Google never makes', () => {
  const series = googleEvent({ id: 'ser', recurrence: ['RRULE:FREQ=DAILY;COUNT=5'] });
  const exception = googleEvent({
    endUtc: base + 2 * DAY + 2 * HOUR,
    id: 'ser_20300102T090000Z',
    originalStartUtc: base + 2 * DAY,
    recurringEventId: 'ser',
    startUtc: base + 2 * DAY + HOUR,
    title: 'Moved standup',
  });

  it.effect('removing the destination leaves a series and its edited occurrence in place', () =>
    Effect.gen(function* () {
      yield* seed([series, exception]);
      const mutations = yield* EventMutations;
      const accounts = yield* AccountRepo;
      const failure = yield* Effect.flip(
        accounts.whileRemoving(
          'acc-2',
          mutations.moveEvent(move(['acc-1', 'cal-1', series.id], ['acc-2', 'cal-3'])),
        ),
      );
      expect(failure._tag).toBe('CopyDestinationUnavailableError');
      expect((yield* rowAt('acc-1', 'cal-1', series.id))?.recurrence).toEqual(series.recurrence);
      expect((yield* rowAt('acc-1', 'cal-1', exception.id))?.title).toBe(exception.title);
      expect(yield* queued).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );

  it.effect('an edit queued behind a refused move goes back to the source', () => {
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'patch:cal-1:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      const row = yield* rowAt('acc-1', 'cal-1', 'evt-a');
      expect(row?.title).toBe('Renamed');
      expect(row?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(sourceOnly(calls, refused), appleFake())));
  });

  it.effect('a this-and-following cut carried behind a move Google cannot find goes back', () => {
    // A pull put the exception past the cut back while the cut waited: the
    // move carries the master update along, and the exception with it.
    const calls: Array<Call> = [];
    const google = sourceOnly(calls, () => Effect.fail(NotFoundError.make({ resource: 'event' })));
    const down = recordingGoogle(calls, {
      deleteEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
      moveEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
      patchEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 })),
    });
    let online = false;
    const switching: GoogleCalendarClientShape = {
      ...google,
      deleteEvent: (params) => (online ? google : down).deleteEvent(params),
      moveEvent: (params) => (online ? google : down).moveEvent(params),
      patchEvent: (params) => (online ? google : down).patchEvent(params),
    };
    return Effect.gen(function* () {
      yield* seed([series, exception]);
      const mutations = yield* EventMutations;
      yield* mutations.deleteRecurring({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        masterId: 'ser',
        originalStartUtc: base + DAY,
        scope: 'following',
      });
      yield* mutations.processPendingOps;
      yield* (yield* EventRepo).upsertMany([exception], { mode: 'pull' });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'ser'], ['acc-1', 'cal-2']));
      expect((yield* queued).map((op) => `${op.kind}:${op.calendarId}`)).toEqual([
        'move:cal-1',
        'update:cal-2',
      ]);
      online = true;
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      // Back in the source, the cut lands there and takes the exception along.
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual(['patch:cal-1']);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'ser')).toBeNull();
      expect(yield* rowAt('acc-1', 'cal-2', exception.id)).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'ser'))?.syncStatus).toBe('synced');
      expect(yield* rowAt('acc-1', 'cal-1', exception.id)).toBeNull();
    }).pipe(Effect.provide(testLayer(switching, appleFake())));
  });

  it.effect('a cut moved along puts its exceptions back where it is discarded', () => {
    // The cut holds Google's copy of the exception past it, and the move
    // takes both to the destination: discarded there, the exception shows
    // again, and nothing cancels it on Google.
    const calls: Array<Call> = [];
    let online = false;
    const plain = recordingGoogle(calls);
    const down = Effect.fail(ApiUnavailableError.make({ cause: 'down', status: 503 }));
    const google = recordingGoogle(calls, {
      deleteEvent: (params) => (online ? plain.deleteEvent(params) : down),
      moveEvent: (params) => (online ? plain.moveEvent(params) : down),
      patchEvent: (params) => (online ? plain.patchEvent(params) : down),
    });
    return Effect.gen(function* () {
      yield* seed([series, exception]);
      const mutations = yield* EventMutations;
      yield* mutations.deleteRecurring({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        masterId: 'ser',
        originalStartUtc: base + DAY,
        scope: 'following',
      });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'ser'], ['acc-1', 'cal-2']));
      expect(
        (yield* queued).map((op) => [
          `${op.kind}:${op.calendarId}`,
          op.beforeOverrides?.map((copy) => copy.calendarId),
        ]),
      ).toEqual([
        ['move:cal-1', undefined],
        ['update:cal-2', ['cal-2']],
      ]);
      expect(yield* rowAt('acc-1', 'cal-2', exception.id)).toBeNull();
      yield* mutations.discardPendingOp((yield* queued).find((op) => op.kind === 'update')!.id);
      expect((yield* queued).map((op) => op.kind)).toEqual(['move']);
      expect(yield* rowAt('acc-1', 'cal-2', exception.id)).not.toBeNull();
      online = true;
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;
      expect(calls.map((call) => call.kind)).toEqual(['move']);
      expect(yield* queued).toEqual([]);
    }).pipe(Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('discarding a move hands the edit behind it back to the source, snapshot too', () => {
    const original = googleEvent();
    return Effect.gen(function* () {
      yield* seed([original]);
      const mutations = yield* EventMutations;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      const moving = (yield* queued).find((op) => op.kind === 'move');
      yield* mutations.discardPendingOp(moving!.id);

      const [edit, ...rest] = yield* queued;
      expect(rest).toEqual([]);
      expect(edit?.calendarId).toBe('cal-1');
      expect(edit?.payload?.calendarId).toBe('cal-1');
      expect(edit?.beforePayload?.calendarId).toBe('cal-1');
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      // The edit still owns the row: a pull must not put Google's title back.
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('pending');

      yield* mutations.discardPendingOp(edit!.id);
      expect(yield* queued).toEqual([]);
      const row = yield* rowAt('acc-1', 'cal-1', 'evt-a');
      expect(row?.title).toBe(original.title);
      expect(row?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake())));
  });

  it.effect('a move back queued behind a discarded move has nothing left to move', () => {
    // Moved to cal-2 and back while offline, then the first move discarded:
    // the second would move the event onto its own calendar.
    const calls: Array<Call> = [];
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-1']));
      const [first] = yield* queued;
      yield* mutations.discardPendingOp(first!.id);

      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
      yield* mutations.processPendingOps;
      expect(calls).toEqual([]);
    }).pipe(noYield, Effect.provide(testLayer(sourceOnly(calls, refused), appleFake())));
  });

  it.effect('rows a later move brought back into the destination stay with it', () => {
    const offline = recordingGoogle([], {
      moveEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline', status: 503 })),
    });
    // cal-1 → cal-2 → cal-2b → cal-2 while offline, all in one millisecond
    // (the test clock stands still): the first move's discard re-keys the
    // second in its place, and the rows belong to the third.
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-2b']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2b', 'evt-a'], ['acc-1', 'cal-2']));
      const [first] = yield* queued;
      yield* mutations.discardPendingOp(first!.id);

      expect(
        (yield* queued).map((op) => `${op.kind}:${op.calendarId}:${op.targetCalendarId}`),
      ).toEqual(['move:cal-1:cal-2b', 'move:cal-2b:cal-2']);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.syncStatus).toBe('pending');
    }).pipe(noYield, Effect.provide(testLayer(offline, appleFake())));
  });

  it.effect('discarding a move onwards leaves the rows pending for the move ahead', () =>
    Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-2b']));
      const [, onwards] = yield* queued;
      yield* mutations.discardPendingOp(onwards!.id);

      expect((yield* queued).map((op) => `${op.kind}:${op.calendarId}`)).toEqual(['move:cal-1']);
      expect(yield* rowAt('acc-1', 'cal-2b', 'evt-a')).toBeNull();
      // The first move settles the row once it lands; a pull of cal-2
      // has nothing to put there before.
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.syncStatus).toBe('pending');
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake()))),
  );

  it.effect('discarding the move back of a round trip keeps the move out', () => {
    // cal-1 → cal-2 → cal-1 while offline, renamed after; the user takes
    // back only the second move, so the event still goes to cal-2.
    const offline = recordingGoogle([], {
      moveEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline', status: 503 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-1']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      const back = (yield* queued).find((op) => op.targetCalendarId === 'cal-1');
      yield* mutations.discardPendingOp(back!.id);

      expect(
        (yield* queued).map((op) => `${op.kind}:${op.calendarId}:${op.targetCalendarId}`),
      ).toEqual(['move:cal-1:cal-2', 'update:cal-2:undefined']);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      const row = yield* rowAt('acc-1', 'cal-2', 'evt-a');
      expect(row?.title).toBe('Renamed');
      expect(row?.syncStatus).toBe('pending');
    }).pipe(noYield, Effect.provide(testLayer(offline, appleFake())));
  });

  it.effect('a series split off in Google’s own UI keeps its queued edit', () => {
    // Google names the tail of a "this and following" split <id>_R<time>:
    // its own series, moved on its own, not an occurrence of the first.
    const tail = googleEvent({ id: 'ser_R20300103T090000', recurrence: ['RRULE:FREQ=DAILY'] });
    return Effect.gen(function* () {
      yield* seed([series, tail]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'ser'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', tail.id], ['acc-1', 'cal-2']));
      yield* mutations.updateRecurring({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Tail renamed' },
        masterId: tail.id,
        originalStartUtc: tail.startUtc,
        scope: 'series',
      });
      const first = (yield* queued).find((op) => op.eventId === 'ser');
      yield* mutations.discardPendingOp(first!.id);

      expect((yield* queued).map((op) => `${op.kind}:${op.eventId}:${op.calendarId}`)).toEqual([
        `move:${tail.id}:cal-1`,
        `update:${tail.id}:cal-2`,
      ]);
      expect((yield* rowAt('acc-1', 'cal-1', 'ser'))?.syncStatus).toBe('synced');
      expect((yield* rowAt('acc-1', 'cal-2', tail.id))?.title).toBe('Tail renamed');
    }).pipe(noYield, Effect.provide(testLayer(recordingGoogle([]), appleFake())));
  });

  it.effect('a move whose answer was lost settles when its retry meets a 404', () => {
    // The first attempt moved the event, but its answer never came; the
    // retry asks cal-1, which has nothing any more.
    const calls: Array<Call> = [];
    const plain = recordingGoogle(calls);
    let at = 'cal-1';
    let answered = false;
    const here = (calendarId: string) =>
      calendarId === at ? Effect.void : Effect.fail(NotFoundError.make({ resource: 'event' }));
    const google = recordingGoogle(calls, {
      getEvent: ({ calendarId, eventId }) =>
        Effect.as(here(calendarId), {
          end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
          etag: '"moved"',
          id: eventId,
          organizer: { email: 'nik@example.com', self: true },
          start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
          status: 'confirmed',
          summary: 'Planning',
        }),
      moveEvent: (params) => {
        if (!answered) {
          answered = true;
          at = params.destination;
          return Effect.fail(ApiUnavailableError.make({ cause: 'answer lost', status: 503 }));
        }
        return Effect.andThen(here(params.calendarId), plain.moveEvent(params));
      },
      patchEvent: (params) => Effect.tap(plain.patchEvent(params), here(params.calendarId)),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'patch:cal-2:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      const row = yield* rowAt('acc-1', 'cal-2', 'evt-a');
      expect(row?.title).toBe('Renamed');
      expect(row?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a move whose answer did not decode keeps the edits behind it', () => {
    // A 2xx whose body did not decode landed: the event is in cal-2.
    const calls: Array<Call> = [];
    const google = recordingGoogle(calls, {
      moveEvent: () => Effect.fail(GoogleApiError.make({ message: 'undecodable', status: 200 })),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'patch:cal-2:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a discard of a move whose request is out waits for its answer', () => {
    // Google makes the move while the user discards it: the edit behind it
    // must still go to cal-2, where the event now is.
    const calls: Array<Call> = [];
    const plain = recordingGoogle(calls);
    let duringMove: Effect.Effect<void> = Effect.void;
    let discarding: Fiber.Fiber<void> | undefined;
    const google = recordingGoogle(calls, {
      moveEvent: (params) =>
        Effect.gen(function* () {
          discarding = yield* Effect.forkChild(duringMove);
          yield* Effect.repeat(Effect.yieldNow, { times: 20 });
          return yield* plain.moveEvent(params);
        }),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      const moving = (yield* queued).find((op) => op.kind === 'move');
      duringMove = Effect.orDie(mutations.discardPendingOp(moving!.id));
      yield* mutations.processPendingOps;
      yield* Fiber.join(discarding!);
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'move:cal-1:cal-2',
        'patch:cal-2:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a move the drain has not sent yet is discarded at once', () => {
    // The drain is busy with another event's edit when the user discards
    // the move queued after it: the move must never go out.
    const calls: Array<Call> = [];
    const plain = recordingGoogle(calls);
    let duringPatch: Effect.Effect<void> = Effect.void;
    let discarding: Fiber.Fiber<void> | undefined;
    const google = recordingGoogle(calls, {
      patchEvent: (params) =>
        Effect.gen(function* () {
          if (params.eventId === 'evt-b') {
            discarding = yield* Effect.forkChild(duringPatch);
            yield* Effect.repeat(Effect.yieldNow, { times: 20 });
          }
          return yield* plain.patchEvent(params);
        }),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent(), googleEvent({ id: 'evt-b', title: 'Other' })]);
      const mutations = yield* EventMutations;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Other (edited)' },
        eventId: 'evt-b',
      });
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      const moving = (yield* queued).find((op) => op.kind === 'move');
      duringPatch = Effect.orDie(mutations.discardPendingOp(moving!.id));
      yield* mutations.processPendingOps;
      yield* Fiber.join(discarding!);
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'patch:cal-1:Other (edited)',
        'patch:cal-1:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('discarding a sent move asks Google whether it already happened', () => {
    // The first attempt moved the event but its answer never came; the user
    // then discards the move while it waits to retry. Google has it in cal-2,
    // so the edit behind it stays there.
    const calls: Array<Call> = [];
    const plain = recordingGoogle(calls);
    let at = 'cal-1';
    const here = (calendarId: string) =>
      calendarId === at ? Effect.void : Effect.fail(NotFoundError.make({ resource: 'event' }));
    const google = recordingGoogle(calls, {
      getEvent: ({ calendarId, eventId }) =>
        Effect.as(here(calendarId), {
          end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base + HOUR)) },
          etag: '"moved"',
          id: eventId,
          organizer: { email: 'nik@example.com', self: true },
          start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(base)) },
          status: 'confirmed',
          summary: 'Planning',
        }),
      moveEvent: (params) =>
        Effect.suspend(() => {
          at = params.destination;
          return Effect.fail(ApiUnavailableError.make({ cause: 'answer lost', status: 503 }));
        }),
      patchEvent: (params) => Effect.tap(plain.patchEvent(params), here(params.calendarId)),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      const moving = (yield* queued).find((op) => op.kind === 'move');
      yield* mutations.discardPendingOp(moving!.id);
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'patch:cal-2:Renamed',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.title).toBe('Renamed');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('discarding a sent move Google cannot be asked about waits for its answer', () => {
    // The attempt may have reached Google, its answer lost. Put back at
    // once, an event that had moved showed in its source, and a change made
    // there met a 404 and was lost. Given up, the move is never sent
    // again: it stays queued until Google says where the event is.
    const offline = ApiUnavailableError.make({ cause: 'offline', status: 503 });
    const calls: Array<Call> = [];
    let online = false;
    const plain = recordingGoogle(calls);
    const google = recordingGoogle(calls, {
      getEvent: () =>
        online ? Effect.fail(NotFoundError.make({ resource: 'event' })) : Effect.fail(offline),
      moveEvent: () => Effect.fail(offline),
      patchEvent: (params) => (online ? plain.patchEvent(params) : Effect.fail(offline)),
    });
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-2',
        changes: { title: 'Renamed' },
        eventId: 'evt-a',
      });
      yield* mutations.processPendingOps;
      const moving = (yield* queued).find((op) => op.kind === 'move');
      yield* mutations.discardPendingOp(moving!.id);

      expect(
        (yield* queued).map((op) => `${op.kind}:${op.calendarId}:${op.discarded === true}`),
      ).toEqual(['move:cal-1:true', 'update:cal-2:false']);
      expect((yield* rowAt('acc-1', 'cal-2', 'evt-a'))?.title).toBe('Renamed');

      // Google answers: the event is not in the destination, so the move
      // never happened. Everything goes back, and the rename with it.
      online = true;
      calls.length = 0;
      yield* (yield* PendingOpRepo).retryNow();
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;
      expect(calls.map((call) => `${call.kind}:${call.calendarId}`)).toEqual(['patch:cal-1']);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.title).toBe('Renamed');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });

  it.effect('a move onwards queued behind a move Google cannot find leaves from the source', () => {
    // cal-2 is gone on Google; the event went on to cal-2b from there.
    const calls: Array<Call> = [];
    const plain = recordingGoogle(calls);
    const google = sourceOnly(calls, (params) =>
      params.calendarId === 'cal-1' && params.destination !== 'cal-2'
        ? plain.moveEvent(params)
        : Effect.fail(NotFoundError.make({ resource: 'calendar' })),
    );
    return Effect.gen(function* () {
      yield* seed([googleEvent()]);
      const mutations = yield* EventMutations;
      yield* mutations.moveEvent(move(['acc-1', 'cal-1', 'evt-a'], ['acc-1', 'cal-2']));
      yield* mutations.moveEvent(move(['acc-1', 'cal-2', 'evt-a'], ['acc-1', 'cal-2b']));
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;

      expect(calls.map((call) => `${call.kind}:${call.calendarId}:${call.detail}`)).toEqual([
        'move:cal-1:cal-2b',
      ]);
      expect(yield* queued).toEqual([]);
      expect(yield* rowAt('acc-1', 'cal-1', 'evt-a')).toBeNull();
      expect(yield* rowAt('acc-1', 'cal-2', 'evt-a')).toBeNull();
      expect((yield* rowAt('acc-1', 'cal-2b', 'evt-a'))?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(testLayer(google, appleFake())));
  });
});

describe('a move into an account being removed', () => {
  for (const source of ['apple', 'google'] as const) {
    it.effect(`keeps the ${source} original when a move overlaps token removal`, () => {
      const apple = appleFake();
      const calls: Array<Call> = [];
      const google = recordingGoogle(calls, {
        insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
      });
      return Effect.gen(function* () {
        yield* seed([googleEvent()]);
        const removing = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const tokenManager = Layer.mock(TokenManager, {
          removeTokens: () =>
            Effect.andThen(Deferred.succeed(removing, undefined), Deferred.await(resume)),
        });
        const fiber = yield* Effect.forkChild(
          commonBackendHandlers
            .removeAccount({ accountId: 'acc-2' })
            .pipe(Effect.provide(tokenManager)),
        );
        yield* Deferred.await(removing);
        const mutations = yield* EventMutations;
        const from: [string, string, string] =
          source === 'apple'
            ? [APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single']
            : ['acc-1', 'cal-1', 'evt-a'];
        const result = yield* Effect.result(mutations.moveEvent(move(from, ['acc-2', 'cal-3'])));
        yield* Deferred.succeed(resume, undefined);
        yield* Fiber.join(fiber);
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(yield* (yield* AccountRepo).get('acc-2')).toBeUndefined();
        expect(dentists(apple)).toHaveLength(1);
        expect(calls.filter((call) => call.kind === 'delete')).toEqual([]);
        expect((yield* rowAt('acc-1', 'cal-1', 'evt-a'))?.title).toBe('Planning');
        expect(yield* queued).toEqual([]);
        expect(Result.isFailure(result)).toBe(true);
      }).pipe(noYield, Effect.provide(testLayer(google, apple)));
    });
  }
});

it.effect('a failed removal drops only its own guard and permits a later move', () => {
  const apple = appleFake();
  const google = recordingGoogle([], {
    insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
  });
  return Effect.gen(function* () {
    yield* seed([googleEvent()]);
    const repo = yield* AccountRepo;
    const mutations = yield* EventMutations;
    yield* repo.whileRemoving(
      'acc-2',
      Effect.gen(function* () {
        yield* Effect.flip(repo.whileRemoving('acc-2', Effect.fail('failure')));
        expect(yield* repo.isRemoving('acc-2')).toBe(true);
        expect(yield* repo.isRemoving('acc-1')).toBe(false);
      }),
    );
    expect(yield* repo.isRemoving('acc-2')).toBe(false);
    yield* mutations.moveEvent(
      move([APPLE_CALENDAR_ACCOUNT_ID, 'ek-home', 'ek-single'], ['acc-2', 'cal-3']),
    );
    expect(dentists(apple)).toHaveLength(0);
    expect((yield* queued).some((op) => op.copySource !== undefined)).toBe(true);
    yield* mutations.releaseAccountCopies('acc-2');
    expect(dentists(apple)).toHaveLength(1);
    expect(yield* queued).toEqual([]);
  }).pipe(noYield, Effect.provide(testLayer(google, apple)));
});
