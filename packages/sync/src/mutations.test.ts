import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import {
  Account,
  Attendee,
  CalendarInfo,
  EventRecord,
  EventReminders,
  GeoLocation,
  plainDateToUtcMs,
  ReminderOverride,
  type EventDraft,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  EventRepo,
  forwardingReactivity,
  PendingOpRepo,
  RejectedChangeRepo,
  reposLayer,
  runMigrations,
} from '@calendar/db';
import { REJECTED_KEY } from '@calendar/db/keys';
import {
  ApiUnavailableError,
  ConflictError,
  type GcalEvent,
  GoogleApiError,
  GoogleCalendarClient,
  type GoogleCalendarClientShape,
  GoogleTasksClient,
  type GoogleTasksClientShape,
  NotFoundError,
  ReauthRequiredError,
  SyncTokenExpiredError,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Clock, Deferred, Effect, Exit, Fiber, Layer, Scheduler } from 'effect';
import { layer as reactivityLayer, type Reactivity } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { EventMutations } from './mutations.ts';

type ClientOverrides = Partial<GoogleCalendarClientShape>;

/** Google's reminders object with one popup override. */
const popupMinutes = (minutes: number) => ({
  overrides: [{ method: 'popup', minutes }],
  useDefault: false,
});

/**
 * Keeps the drain that createEvent forks from running before the next
 * call: a test of a never-sent create must not see it attempted (and
 * stamped as sent) in between.
 */
const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

const stubClient = (overrides: ClientOverrides): GoogleCalendarClientShape => ({
  deleteCalendar: () => Effect.die('not used'),
  deleteEvent: () => Effect.void,
  getColors: () => Effect.succeed({ calendar: {} }),
  getEvent: () => Effect.die('unexpected get'),
  insertCalendar: () => Effect.die('not used'),
  insertEvent: () => Effect.die('unexpected insert'),
  listCalendars: () => Effect.succeed({ items: [] }),
  listEvents: () => Effect.succeed({ items: [] }),
  moveEvent: () => Effect.die('unexpected move'),
  patchCalendar: () => Effect.die('not used'),
  patchCalendarListEntry: () => Effect.die('unexpected calendarList patch'),
  patchEvent: () => Effect.die('unexpected patch'),
  replaceEvent: () => Effect.die('not used'),
  unsubscribeCalendar: () => Effect.die('not used'),
  ...overrides,
});

const stubTasksClient: GoogleTasksClientShape = {
  deleteTask: () => Effect.die('tasks not used in this test'),
  insertTask: () => Effect.die('tasks not used in this test'),
  listTaskLists: () => Effect.die('tasks not used in this test'),
  listTasks: () => Effect.die('tasks not used in this test'),
  moveTask: () => Effect.die('tasks not used in this test'),
  patchTask: () => Effect.die('tasks not used in this test'),
};

const mutationsLayer = (
  client: GoogleCalendarClientShape,
  reactivity: Layer.Layer<Reactivity> = reactivityLayer,
) =>
  EventMutations.layer.pipe(
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivity),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(Layer.succeed(GoogleCalendarClient, client)),
    Layer.provideMerge(Layer.succeed(GoogleTasksClient, stubTasksClient)),
  );

const seedCalendar = Effect.gen(function* () {
  const accounts = yield* AccountRepo;
  yield* accounts.upsert(
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'nik@example.com',
      id: 'acc-1',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  );
  const calendars = yield* CalendarRepo;
  yield* calendars.upsertMany([
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-1',
      colorHex: '#3b82f6',
      id: 'cal-1',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'Europe/Vienna',
    }),
  ]);
});

const draft: EventDraft = {
  accountId: 'acc-1',
  calendarId: 'cal-1',
  endUtc: Date.parse('2026-07-03T11:00:00Z'),
  isAllDay: false,
  startTimeZone: 'Europe/Vienna',
  startUtc: Date.parse('2026-07-03T10:00:00Z'),
  title: 'New event',
};

const eventsNow = Effect.gen(function* () {
  const events = yield* EventRepo;
  const window = yield* events.getWindow(0, plainDateToUtcMs('2030-01-01'));
  return window.singles;
});

/** A patched time as Google stores it: fields sent as null are gone. */
const storedTime = (time: unknown): GcalEvent['start'] =>
  time === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(time as Record<string, unknown>).filter(
          ([, value]) => typeof value === 'string',
        ),
      );

/** What each echoed event holds so far: a PATCH names only what it changes. */
const echoed = new Map<string, { end?: unknown; start?: unknown; summary?: string | undefined }>();

/** Google's event after an insert or a PATCH of `event`: the body laid over what it had. */
const echo = (
  event: {
    readonly end?: unknown;
    readonly start?: unknown;
    readonly summary?: string | undefined;
  },
  id: string,
  etag: string,
): GcalEvent => {
  const had = echoed.get(id) ?? {};
  const has = {
    end: event.end ?? had.end,
    start: event.start ?? had.start,
    summary: event.summary ?? had.summary,
  };
  echoed.set(id, has);
  return {
    end: storedTime(has.end),
    etag,
    id,
    start: storedTime(has.start),
    status: 'confirmed',
    ...(has.summary === undefined ? {} : { summary: has.summary }),
  };
};

/**
 * Google as If-Match sees it: a patch or delete carrying the stale
 * etag is a 412; one without If-Match (keep-mine) lands.
 */
const conflictingGoogle = (
  server: { current: GcalEvent | undefined; fetchFails?: boolean },
  sent: Array<{ readonly baseEtag: string | undefined; readonly kind: string }>,
) =>
  stubClient({
    deleteEvent: ({ baseEtag }) => {
      sent.push({ baseEtag, kind: 'delete' });
      return baseEtag
        ? Effect.fail(ConflictError.make({ calendarId: 'cal-1', eventId: 'e' }))
        : Effect.void;
    },
    getEvent: () =>
      server.fetchFails
        ? Effect.fail(ApiUnavailableError.make({ cause: 'offline' }))
        : server.current
          ? Effect.succeed(server.current)
          : Effect.fail(NotFoundError.make({ resource: 'e' })),
    insertEvent: ({ event }) => {
      sent.push({ baseEtag: undefined, kind: 'insert' });
      return Effect.succeed(echo(event, event.id ?? 'x', '"server-1"'));
    },
    patchEvent: ({ baseEtag, event, eventId }) => {
      sent.push({ baseEtag, kind: 'patch' });
      return baseEtag
        ? Effect.fail(ConflictError.make({ calendarId: 'cal-1', eventId }))
        : Effect.succeed(echo(event, eventId, '"server-3"'));
    },
  });

/** A synced event, then a local edit that meets a 412. */
const parkEdit = Effect.gen(function* () {
  yield* seedCalendar;
  const mutations = yield* EventMutations;
  const record = yield* mutations.createEvent(draft);
  yield* mutations.processPendingOps;
  yield* mutations.updateEvent({
    accountId: 'acc-1',
    calendarId: 'cal-1',
    changes: { title: 'Conflicting edit' },
    eventId: record.id,
  });
  yield* mutations.processPendingOps;
  const ops = yield* (yield* PendingOpRepo).listAll;
  return { mutations, op: ops[0]!, ops, record };
});

const rowOf = (id: string) =>
  Effect.gen(function* () {
    const events = yield* EventRepo;
    return yield* events.getById('acc-1', 'cal-1', id);
  });

const attempt = (status: number) =>
  Effect.gen(function* () {
    const mutations = yield* EventMutations;
    const record = yield* mutations.createEvent({
      ...draft,
      title: `evt-${status}`,
    });
    yield* mutations.processPendingOps;
    const remaining = (yield* (yield* PendingOpRepo).listAll).filter(
      (op) => op.eventId === record.id,
    );
    return remaining;
  }).pipe(
    Effect.provide(
      mutationsLayer(
        stubClient({
          // A 409 makes the drain fetch what the create already made.
          getEvent: ({ eventId }) =>
            Effect.succeed({
              end: { dateTime: '2026-07-03T11:00:00Z', timeZone: 'Europe/Vienna' },
              etag: '"landed"',
              id: eventId,
              start: { dateTime: '2026-07-03T10:00:00Z', timeZone: 'Europe/Vienna' },
              status: 'confirmed',
              summary: `evt-${status}`,
            }),
          insertEvent: () => Effect.fail(GoogleApiError.make({ message: 'boom', status })),
        }),
      ),
    ),
  );

describe('EventMutations', () => {
  it.effect('keeps occurrence edits behind a re-enqueued unsent series create', () => {
    const patched: Array<string> = [];
    const client = stubClient({
      insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
      patchEvent: ({ eventId }) => {
        patched.push(eventId);
        return Effect.fail(ApiUnavailableError.make({ cause: 'offline' }));
      },
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const created = yield* mutations.createEvent({
        ...draft,
        recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
      });
      const at = { accountId: 'acc-1', calendarId: 'cal-1', masterId: created.id };
      yield* mutations.updateRecurring({
        ...at,
        changes: { title: 'Pilates' },
        originalStartUtc: Date.parse('2026-07-04T10:00:00Z'),
        scope: 'instance',
      });
      yield* mutations.updateRecurring({
        ...at,
        changes: { title: 'Run' },
        originalStartUtc: Date.parse('2026-07-05T10:00:00Z'),
        scope: 'following',
      });
      const queued = yield* (yield* PendingOpRepo).listAll;
      const updateIndex = queued.findIndex((op) => op.kind === 'update');
      expect(updateIndex).toBeGreaterThanOrEqual(0);
      expect(updateIndex).toBeLessThan(
        queued.findIndex((op) => op.kind === 'create' && op.eventId === created.id),
      );
      yield* mutations.processPendingOps;
      expect(patched).toEqual([]);
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('createEvent writes optimistically and syncs through the queue', () => {
    const inserted: Array<string> = [];
    const client = stubClient({
      insertEvent: ({ event }) => {
        inserted.push(event.id ?? '');
        return Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'server-id',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        });
      },
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      expect(record.syncStatus).toBe('pending');

      yield* mutations.processPendingOps;

      const singles = yield* eventsNow;
      expect(singles).toHaveLength(1);
      expect(singles[0]!.syncStatus).toBe('synced');
      expect(singles[0]!.etag).toBe('"server-1"');
      expect(inserted).toEqual([record.id]);

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(0);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('keeps the op queued with backoff while the API is unavailable', () => {
    const client = stubClient({
      insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(1);
      expect(ops[0]!.attempts).toBe(1);
      expect(ops[0]!.nextAttemptAt).toBeGreaterThan(0);

      const singles = yield* eventsNow;
      expect(singles[0]!.syncStatus).toBe('pending');
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('a timed event keeps its zone; one turning timed takes the edit’s', () => {
    const client = stubClient({});
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const timed = yield* mutations.createEvent(draft);
      // Moved an hour from a Mac set to Los Angeles: still a Vienna event.
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: {
          endUtc: draft.endUtc + 3_600_000,
          startTimeZone: 'America/Los_Angeles',
          startUtc: draft.startUtc + 3_600_000,
        },
        eventId: timed.id,
      });
      expect((yield* rowOf(timed.id))!.startTimeZone).toBe('Europe/Vienna');

      const allDay = yield* mutations.createEvent({
        ...draft,
        endDate: '2026-07-04',
        endUtc: plainDateToUtcMs('2026-07-04'),
        isAllDay: true,
        startDate: '2026-07-03',
        startTimeZone: undefined,
        startUtc: plainDateToUtcMs('2026-07-03'),
      });
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: {
          endUtc: draft.endUtc,
          isAllDay: false,
          startTimeZone: 'America/Los_Angeles',
          startUtc: draft.startUtc,
        },
        eventId: allDay.id,
      });
      expect(yield* rowOf(allDay.id)).toMatchObject({
        endDate: undefined,
        isAllDay: false,
        startDate: undefined,
        startTimeZone: 'America/Los_Angeles',
      });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('updateEvent coalesces into a queued create', () => {
    const client = stubClient({});
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Renamed' },
        eventId: record.id,
      });

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(1);
      expect(ops[0]!.kind).toBe('create');
      expect(ops[0]!.payload?.title).toBe('Renamed');

      const singles = yield* eventsNow;
      expect(singles[0]!.title).toBe('Renamed');
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('a sent create may be on Google: an edit and a delete queue behind it', () => {
    // The first insert landed but its response was lost; the retry is a
    // 409 — "done" without sending anything new.
    const sent: Array<string> = [];
    const client = stubClient({
      deleteEvent: ({ eventId }) => {
        sent.push(`delete:${eventId}`);
        return Effect.void;
      },
      insertEvent: ({ event }) => {
        sent.push(`insert:${event.summary}`);
        return Effect.fail(
          sent.length === 1
            ? ApiUnavailableError.make({ cause: 'response lost' })
            : GoogleApiError.make({ message: 'duplicate', status: 409 }),
        );
      },
      patchEvent: ({ event, eventId }) => {
        sent.push(`patch:${event.summary}`);
        return Effect.succeed(echo(event, eventId, '"after-patch"'));
      },
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const ops = yield* PendingOpRepo;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      expect((yield* ops.listAll)[0]!.dispatchedAt).toBeDefined();

      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Renamed' },
        eventId: record.id,
      });
      expect((yield* ops.listAll).map((op) => op.kind)).toEqual(['create', 'update']);
      for (const op of yield* ops.listAll) {
        yield* ops.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      // The rename reaches Google after the create's 409, instead of
      // riding in an insert Google ignores.
      expect(sent).toEqual(['insert:New event', 'insert:New event', 'patch:Renamed']);
      expect(yield* ops.listAll).toEqual([]);
      expect((yield* rowOf(record.id))?.title).toBe('Renamed');

      // And a delete of a sent create is sent too.
      const second = yield* mutations.createEvent({ ...draft, title: 'Second' });
      sent.length = 0;
      yield* mutations.processPendingOps;
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-1', eventId: second.id });
      expect((yield* ops.listAll).map((op) => op.kind)).toEqual(['create', 'delete']);
      for (const op of yield* ops.listAll) {
        yield* ops.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['insert:Second', 'insert:Second', `delete:${second.id}`]);
      expect(yield* rowOf(second.id)).toBeNull();
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('a 410 on an edit reads as deleted on Google, not as done', () => {
    // failForStatus reads every 410 as an expired sync token; on a write
    // it means the event is gone.
    const client = stubClient({
      insertEvent: ({ event }) => Effect.succeed(echo(event, event.id ?? 'x', '"server-1"')),
      patchEvent: () => Effect.fail(SyncTokenExpiredError.make({ calendarId: 'cal-1' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Too late' },
        eventId: record.id,
      });
      yield* mutations.processPendingOps;
      expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      // It used to stay, pending: pulls skip pending rows, so the deletion
      // never showed.
      expect(yield* rowOf(record.id)).toBeNull();
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('an empty location clears the field and reaches the patch body', () => {
    const patched: Array<Record<string, unknown>> = [];
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'x',
          location: event.location,
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
      patchEvent: ({ event }) => {
        patched.push(event);
        return Effect.succeed({
          end: storedTime(event.end),
          etag: '"server-2"',
          id: 'e',
          location: event.location,
          start: storedTime(event.start),
          status: 'confirmed',
          summary: event.summary,
        });
      },
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent({ ...draft, location: 'Room 1' });
      yield* mutations.processPendingOps;

      // Undefined means "unchanged" — the location must survive.
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Kept' },
        eventId: record.id,
      });
      expect((yield* eventsNow)[0]!.location).toBe('Room 1');

      // An empty string is an explicit clear.
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { location: '' },
        eventId: record.id,
      });
      expect((yield* eventsNow)[0]!.location).toBe('');

      yield* mutations.processPendingOps;
      expect(patched.at(-1)?.location).toBe('');
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('location coordinates follow the location text on every write', () => {
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          extendedProperties: event.extendedProperties as GcalEvent['extendedProperties'],
          id: event.id ?? 'x',
          location: event.location,
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
      patchEvent: () => Effect.die('stays queued'),
    });
    const geo = GeoLocation.make({
      lat: 48.2,
      lng: 16.37,
      name: 'Naschmarkt',
      source: 'Naschmarkt',
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const pendingOps = yield* PendingOpRepo;

      // Coordinates that do not match the draft's location are never stored.
      const stray = yield* mutations.createEvent({ ...draft, geo, location: 'Office' });
      expect(stray.geo).toBeUndefined();

      const record = yield* mutations.createEvent({ ...draft, geo, location: 'Naschmarkt' });
      expect(record.geo).toEqual(geo);
      const queued = (yield* pendingOps.listAll).find((op) => op.eventId === record.id);
      expect(queued?.payload?.geo).toEqual(geo);
      // Synced, so the edits below queue as updates (a queued create
      // absorbs edits and needs no delete flag: it sends no keys).
      yield* mutations.processPendingOps;

      const update = (changes: Parameters<typeof mutations.updateEvent>[0]['changes']) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes,
          eventId: record.id,
        });
      const current = Effect.map(eventsNow, (events) => events.find((e) => e.id === record.id));

      const queuedFlag = Effect.map(
        pendingOps.listAll,
        (ops) => ops.find((op) => op.eventId === record.id)?.geoCleared,
      );

      yield* update({ title: 'Lunch' });
      expect((yield* current)?.geo).toEqual(geo);
      expect(yield* queuedFlag).toBeUndefined();

      // Dropping coordinates flags the queued update to delete the keys…
      yield* update({ geo: null });
      expect((yield* current)?.geo).toBeUndefined();
      expect(yield* queuedFlag).toBe(true);
      // …and a later unrelated edit that replaces that op inherits the flag.
      yield* update({ title: 'Lunch again' });
      expect(yield* queuedFlag).toBe(true);

      yield* update({ geo, location: 'naschmarkt ' });
      expect((yield* current)?.geo).toEqual(geo);

      yield* update({ location: 'Somewhere else' });
      expect((yield* current)?.geo).toBeUndefined();
      expect(yield* queuedFlag).toBe(true);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  describe('412 conflicts', () => {
    it.effect("parks the op with Google's version instead of dropping the edit", () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server = { current: undefined as GcalEvent | undefined };
      return Effect.gen(function* () {
        const pending = yield* parkEdit;
        expect(pending.ops).toHaveLength(1);
        expect(pending.op.conflictAt).toBeDefined();
        expect(pending.op.lastError).toBe('changed on Google');
        // The user's version stays on screen, protected from pulls.
        const row = yield* rowOf(pending.record.id);
        expect(row?.title).toBe('Conflicting edit');
        expect(row?.syncStatus).toBe('pending');

        // Parked ops are not retried.
        const before = sent.length;
        yield* pending.mutations.processPendingOps;
        expect(sent.length).toBe(before);
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('stores the server copy for the comparison', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      const client = conflictingGoogle(server, sent);
      return Effect.gen(function* () {
        server.current = {
          end: { dateTime: '2026-07-03T12:00:00Z' },
          etag: '"server-2"',
          id: 'placeholder',
          start: { dateTime: '2026-07-03T11:00:00Z' },
          status: 'confirmed',
          summary: 'Server title',
        };
        const { op, record } = yield* parkEdit;
        expect(op.eventId).toBe(record.id);
        expect(op.beforePayload?.title).toBe('Server title');
        expect(op.beforePayload?.etag).toBe('"server-2"');
      }).pipe(Effect.provide(mutationsLayer(client)));
    });

    it.effect("retries instead of parking when Google's version cannot be fetched", () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server = { current: undefined, fetchFails: true };
      return Effect.gen(function* () {
        const { op } = yield* parkEdit;
        expect(op.conflictAt).toBeUndefined();
        expect(op.attempts).toBe(1);
        expect(op.lastError).toBe("Solunivo couldn't reach Google.");
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('keep mine re-sends the edit without If-Match', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        // Google still has the event (the fetch said so when parking).
        yield* (yield* PendingOpRepo).setBefore(op.id, record);
        yield* (yield* PendingOpRepo).markConflict(op.id, 1);
        yield* mutations.resolveConflict({ choice: 'mine', opId: op.id });
        yield* mutations.processPendingOps;

        expect(sent.at(-1)).toEqual({ baseEtag: undefined, kind: 'patch' });
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const row = yield* rowOf(record.id);
        expect(row?.title).toBe('Conflicting edit');
        expect(row?.syncStatus).toBe('synced');
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('keep mine on a title the user cleared clears the one Google got meanwhile', () => {
      let server: GcalEvent | undefined;
      const client = stubClient({
        getEvent: () => Effect.succeed(server!),
        insertEvent: ({ event }) => {
          server = { ...echo(event, event.id ?? 'x', '"v1"') };
          return Effect.succeed(server);
        },
        patchEvent: ({ baseEtag, event, eventId }) =>
          Effect.gen(function* () {
            if (baseEtag !== undefined && baseEtag !== server!.etag) {
              return yield* ConflictError.make({ calendarId: 'cal-1', eventId });
            }
            server = {
              ...server!,
              ...(event.summary === undefined ? {} : { summary: event.summary }),
              etag: '"v3"',
            };
            return server;
          }),
      });
      return Effect.gen(function* () {
        yield* seedCalendar;
        const mutations = yield* EventMutations;
        const record = yield* mutations.createEvent({ ...draft, title: 'Draft' });
        yield* mutations.processPendingOps;
        expect((yield* rowOf(record.id))?.title).toBe('Draft');
        // The user clears the title while someone renames the event on
        // Google: both changed the title, so the edit waits for a choice.
        yield* mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title: '(no title)' },
          eventId: record.id,
        });
        server = { ...server!, etag: '"v2"', summary: 'Lunch' };
        yield* mutations.processPendingOps;
        const [parked] = yield* (yield* PendingOpRepo).listAll;
        expect(parked?.conflictAt).toBeDefined();
        // The user keeps the untitled version: Google's title is cleared,
        // not kept and written over the local row.
        yield* mutations.resolveConflict({ choice: 'mine', opId: parked!.id });
        yield* mutations.processPendingOps;
        expect(server?.summary).toBe('');
        expect((yield* rowOf(record.id))?.title).toBe('(no title)');
      }).pipe(noYield, Effect.provide(mutationsLayer(client)));
    });

    it.effect('restore mine re-creates an event Google deleted', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        // Google has it no more: no copy is left.
        expect(op.beforePayload).toBeNull();
        yield* mutations.resolveConflict({ choice: 'mine', opId: op.id });
        yield* mutations.processPendingOps;

        expect(sent.at(-1)?.kind).toBe('insert');
        expect(yield* rowOf(record.id)).toBeNull();
        const titles = (yield* eventsNow).map((event) => event.title);
        expect(titles).toEqual(['Conflicting edit']);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect("take theirs replaces the local copy with Google's current version", () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        // Google moved on again after the op was parked: the live copy wins.
        server.current = {
          end: { dateTime: '2026-07-03T12:00:00Z' },
          etag: '"server-4"',
          id: record.id,
          start: { dateTime: '2026-07-03T11:00:00Z' },
          status: 'confirmed',
          summary: 'Server title, later',
        };
        yield* mutations.resolveConflict({ choice: 'theirs', opId: op.id });

        const row = yield* rowOf(record.id);
        expect(row?.title).toBe('Server title, later');
        expect(row?.etag).toBe('"server-4"');
        expect(row?.syncStatus).toBe('synced');
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        // Resolving twice (the banner raced the queue) is a no-op.
        yield* mutations.resolveConflict({ choice: 'theirs', opId: op.id });
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('take theirs drops the local copy of an event Google deleted', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        yield* mutations.resolveConflict({ choice: 'theirs', opId: op.id });
        expect(yield* rowOf(record.id)).toBeNull();
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('a new edit of a parked event re-queues it and parks again', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, record } = yield* parkEdit;
        yield* mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title: 'Second edit' },
          eventId: record.id,
        });
        yield* mutations.processPendingOps;
        const ops = yield* (yield* PendingOpRepo).listAll;
        expect(ops).toHaveLength(1);
        expect(ops[0]?.conflictAt).toBeDefined();
        expect(ops[0]?.payload?.title).toBe('Second edit');
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect("discarding a parked edit shows Google's version", () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = {
        current: {
          end: { dateTime: '2026-07-03T12:00:00Z' },
          etag: '"server-2"',
          id: 'placeholder',
          start: { dateTime: '2026-07-03T11:00:00Z' },
          status: 'confirmed',
          summary: 'Conflicting title',
        },
      };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        yield* mutations.discardPendingOp(op.id);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const row = yield* rowOf(record.id);
        expect(row?.syncStatus).toBe('synced');
        expect(row?.title).toBe('Conflicting title');
        expect(row?.etag).toBe('"server-2"');
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });

    it.effect('discarding an edit of an event Google deleted leaves no row', () => {
      const sent: Array<{ baseEtag: string | undefined; kind: string }> = [];
      const server: { current: GcalEvent | undefined } = { current: undefined };
      return Effect.gen(function* () {
        const { mutations, op, record } = yield* parkEdit;
        yield* mutations.discardPendingOp(op.id);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        // Put back as it was before the edit, it stayed for good: Google's
        // list had already told of the delete, or tells it to a row that
        // is not there.
        expect(yield* rowOf(record.id)).toBeNull();
      }).pipe(Effect.provide(mutationsLayer(conflictingGoogle(server, sent))));
    });
  });

  it.effect('a permanent 4xx drops the op and keeps what it was for the person', () => {
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'x',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
      patchEvent: () =>
        Effect.fail(GoogleApiError.make({ message: 'Invalid value for field', status: 400 })),
    });
    const seen: Array<unknown> = [];
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Rejected edit' },
        eventId: record.id,
      });
      yield* mutations.processPendingOps;

      // Dropped, not pinned in the queue — and the UI hears which change
      // it was and why, where it used to say only that there was one.
      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(0);
      expect(seen).toContain(REJECTED_KEY);
      const rejected = yield* (yield* RejectedChangeRepo).list;
      expect(rejected).toMatchObject([
        {
          accountId: 'acc-1',
          calendarId: 'cal-1',
          cause: 'refused',
          detail: '400: Invalid value for field',
          diff: [{ after: 'Rejected edit', before: 'New event', label: 'Title' }],
          eventId: record.id,
          kind: 'update',
          title: 'Rejected edit',
        },
      ]);
      // The row shows what Google has, not the edit it refused.
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('New event');
      expect(row?.syncStatus).toBe('synced');
    }).pipe(
      Effect.provide(
        mutationsLayer(
          client,
          forwardingReactivity((keys) => {
            seen.push(...keys);
          }),
        ),
      ),
    );
  });

  it.effect('a write that landed with an unreadable response keeps the change', () => {
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'x',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
      // What the client reports for a 2xx whose body did not decode.
      patchEvent: () =>
        Effect.fail(GoogleApiError.make({ message: 'unexpected body', status: 200 })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Landed edit' },
        eventId: record.id,
      });
      yield* mutations.processPendingOps;

      expect(yield* (yield* PendingOpRepo).listAll).toHaveLength(0);
      // Google has the edit: putting the old title back would lie until the next pull.
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('Landed edit');
      expect(row?.syncStatus).toBe('synced');
      // Nothing was rejected, so nothing is listed as rejected.
      expect(yield* (yield* RejectedChangeRepo).list).toEqual([]);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  // Discard marks the change and waits for the drain: the answer to the
  // request that was out is no news to the person who gave it up.
  it.effect('a change discarded while its request was out is not listed as rejected', () => {
    let discard: Effect.Effect<void> = Effect.void;
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'x',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
      patchEvent: () =>
        Effect.andThen(
          Effect.suspend(() => discard),
          Effect.fail(GoogleApiError.make({ message: 'Forbidden', status: 403 })),
        ),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Given up' },
        eventId: record.id,
      });
      const ops = yield* PendingOpRepo;
      const [update] = yield* ops.listAll;
      discard = Effect.orDie(ops.markDiscarded(update!.id, 'discarded'));
      yield* mutations.processPendingOps;

      expect(yield* ops.listAll).toHaveLength(0);
      expect((yield* rowOf(record.id))?.title).toBe('New event');
      expect(yield* (yield* RejectedChangeRepo).list).toEqual([]);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('a create Google rejects for good takes its optimistic event with it', () => {
    const client = stubClient({
      insertEvent: () =>
        Effect.fail(GoogleApiError.make({ message: 'Invalid value for start', status: 400 })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      expect(yield* (yield* PendingOpRepo).listAll).toHaveLength(0);
      const events = yield* EventRepo;
      expect(yield* events.getById('acc-1', 'cal-1', record.id)).toBeNull();
      // The event is gone from the calendar; what it held is still readable.
      const [rejected] = yield* (yield* RejectedChangeRepo).list;
      expect(rejected).toMatchObject({ cause: 'refused', kind: 'create', title: 'New event' });
      expect(rejected?.diff?.map((line) => line.label)).toEqual(['Title', 'Time']);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('a failed queue write rolls the local edit back with it', () => {
    const client = stubClient({
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-1"',
          id: event.id ?? 'x',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      // Break the queue between the local write and the enqueue: the
      // row must not stay behind as a pending edit no op will ever push.
      const sql = yield* SqlClient;
      yield* sql`DROP TABLE pending_ops`;
      const outcome = yield* Effect.exit(
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title: 'Lost edit' },
          eventId: record.id,
        }),
      );
      expect(Exit.isFailure(outcome)).toBe(true);
      const events = yield* EventRepo;
      const row = yield* events.getById('acc-1', 'cal-1', record.id);
      expect(row?.title).toBe(record.title);
      expect(row?.syncStatus).toBe('synced');
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('a transient failure records its reason on the queued op', () => {
    const client = stubClient({
      insertEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'connection reset' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      const [op] = yield* (yield* PendingOpRepo).listAll;
      expect(op?.attempts).toBe(1);
      expect(op?.lastError).toBe("Solunivo couldn't reach Google.");
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('a 401 during an op flags the account and keeps the op queued', () => {
    const client = stubClient({
      insertEvent: () => Effect.fail(ReauthRequiredError.make({ accountId: 'acc-1' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      const accounts = yield* (yield* AccountRepo).list;
      expect(accounts[0]!.status).toBe('reauth_required');
      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(1);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('drops permanently-rejected ops but keeps transient failures queued', () =>
    Effect.gen(function* () {
      // 4xx (except 429) are the app's fault and would pin the queue forever.
      for (const status of [400, 403, 404]) {
        expect(yield* attempt(status), `status ${status}`).toHaveLength(0);
      }
      // 409 means the idempotent create already landed.
      expect(yield* attempt(409)).toHaveLength(0);
      // Server-side and rate-limit failures must be retried.
      for (const status of [429, 500, 503]) {
        const remaining = yield* attempt(status);
        expect(remaining, `status ${status}`).toHaveLength(1);
        expect(remaining[0]!.attempts).toBe(1);
        // Backed off rather than hammered.
        expect(remaining[0]!.nextAttemptAt).toBeGreaterThan(0);
      }
    }),
  );

  it.effect('refuses edits, deletes and moves of an event in a read-only calendar', () => {
    const client = stubClient({});
    return Effect.gen(function* () {
      yield* seedCalendar;
      yield* (yield* CalendarRepo).upsertMany([
        CalendarInfo.make({
          accessRole: 'reader',
          accountId: 'acc-1',
          colorHex: '#16a765',
          id: 'shared',
          isPrimary: false,
          isVisible: true,
          provider: 'google',
          summary: 'Team (view only)',
          timeZone: 'Europe/Vienna',
        }),
      ]);
      const stored = EventRecord.make({
        accountId: 'acc-1',
        calendarId: 'shared',
        endUtc: draft.endUtc,
        etag: '"s-1"',
        id: 'shared-1',
        isAllDay: false,
        startTimeZone: 'Europe/Vienna',
        startUtc: draft.startUtc,
        status: 'confirmed',
        syncedAt: 1,
        syncStatus: 'synced',
        title: 'Their meeting',
        updatedAt: 1,
      });
      const events = yield* EventRepo;
      yield* events.upsertMany([stored]);
      const mutations = yield* EventMutations;
      const ref = { accountId: 'acc-1', calendarId: 'shared', eventId: 'shared-1' };
      // Each mutation fails its own way; all must fail as not writable.
      const refusals: ReadonlyArray<Effect.Effect<void, { readonly _tag: string }>> = [
        // A drag: Google would 403, and the drop marked the moved row synced.
        mutations.updateEvent({
          ...ref,
          changes: { endUtc: draft.endUtc + 3_600_000, startUtc: draft.startUtc + 3_600_000 },
        }),
        mutations.deleteEvent(ref),
        mutations.updateRecurring({
          ...ref,
          changes: { title: 'x' },
          masterId: 'shared-1',
          originalStartUtc: draft.startUtc,
          scope: 'instance',
        }),
        mutations.moveEvent({ ...ref, target: { accountId: 'acc-1', calendarId: 'cal-1' } }),
      ];
      for (const refusal of refusals) {
        expect((yield* Effect.flip(refusal))._tag).toBe('CalendarNotWritableError');
      }
      expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      expect(yield* events.getById('acc-1', 'shared', 'shared-1')).toEqual(stored);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });

  it.effect('deleting a never-synced event needs no server op', () => {
    const client = stubClient({});
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.deleteEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        eventId: record.id,
      });

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops).toHaveLength(0);
      const singles = yield* eventsNow;
      expect(singles).toHaveLength(0);
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  /** A synced event on Google at etag "v1", built through the queue. */
  const syncedEvent = Effect.gen(function* () {
    yield* seedCalendar;
    const mutations = yield* EventMutations;
    const record = yield* mutations.createEvent(draft);
    yield* mutations.processPendingOps;
    return record;
  });
  const insertAtV1: Partial<GoogleCalendarClientShape> = {
    insertEvent: ({ event }) => Effect.succeed(echo(event, event.id ?? 'x', '"v1"')),
  };

  it.effect('a second drag while the first is in flight follows it, not conflicts with it', () => {
    const sent: Array<string | undefined> = [];
    let duringFirstPatch: Effect.Effect<void> | undefined;
    const client = stubClient({
      ...insertAtV1,
      patchEvent: ({ baseEtag, event, eventId }) =>
        Effect.gen(function* () {
          sent.push(baseEtag);
          // Google accepts only the etag it holds.
          if (baseEtag !== `"v${sent.length}"`) {
            return yield* ConflictError.make({ calendarId: 'cal-1', eventId });
          }
          const during = duringFirstPatch;
          duringFirstPatch = undefined;
          if (during) {
            yield* during;
          }
          return echo(event, eventId, `"v${sent.length + 1}"`);
        }),
    });
    return Effect.gen(function* () {
      const record = yield* syncedEvent;
      const mutations = yield* EventMutations;
      const move = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* move('First drag');
      duringFirstPatch = Effect.orDie(move('Second drag'));
      yield* mutations.processPendingOps;
      // The first response did not paint over the second drag…
      expect((yield* rowOf(record.id))?.title).toBe('Second drag');
      // …and the second drag now sends the etag the first one produced.
      const [queued] = yield* (yield* PendingOpRepo).listAll;
      expect(queued?.baseEtag).toBe('"v2"');
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['"v1"', '"v2"']);
      expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      expect(yield* rowOf(record.id)).toMatchObject({
        etag: '"v3"',
        syncStatus: 'synced',
        title: 'Second drag',
      });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('a third drag keeps the etag the first one produced (review of #118)', () => {
    const sent: Array<string | undefined> = [];
    let duringPatch: Effect.Effect<void> | undefined;
    const client = stubClient({
      ...insertAtV1,
      patchEvent: ({ baseEtag, event, eventId }) =>
        Effect.gen(function* () {
          sent.push(baseEtag);
          if (baseEtag !== `"v${sent.length}"`) {
            return yield* ConflictError.make({ calendarId: 'cal-1', eventId });
          }
          const during = duringPatch;
          duringPatch = undefined;
          if (during) {
            yield* during;
          }
          return echo(event, eventId, `"v${sent.length + 1}"`);
        }),
    });
    return Effect.gen(function* () {
      const record = yield* syncedEvent;
      const mutations = yield* EventMutations;
      const move = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* move('First drag');
      duringPatch = Effect.orDie(move('Second drag'));
      yield* mutations.processPendingOps;
      // Replaces the second drag's op: it must start from v2 too, which
      // only the row (still pending) can tell it.
      yield* move('Third drag');
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['"v1"', '"v2"']);
      expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      expect(yield* rowOf(record.id)).toMatchObject({
        etag: '"v3"',
        syncStatus: 'synced',
        title: 'Third drag',
      });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('an edit made during a 409 recovery fetch keeps its row (review of #118)', () => {
    let duringGet: Effect.Effect<void> | undefined;
    const client = stubClient({
      getEvent: ({ eventId }) =>
        Effect.gen(function* () {
          const during = duringGet;
          duringGet = undefined;
          if (during) {
            yield* during;
          }
          return {
            end: { dateTime: '2026-07-03T11:00:00Z', timeZone: 'Europe/Vienna' },
            etag: '"landed"',
            id: eventId,
            start: { dateTime: '2026-07-03T10:00:00Z', timeZone: 'Europe/Vienna' },
            status: 'confirmed',
            summary: 'New event',
          };
        }),
      insertEvent: () => Effect.fail(GoogleApiError.make({ message: 'duplicate', status: 409 })),
      patchEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      duringGet = Effect.orDie(
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title: 'Edited while fetching' },
          eventId: record.id,
        }),
      );
      yield* mutations.processPendingOps;
      expect(yield* rowOf(record.id)).toMatchObject({
        syncStatus: 'pending',
        title: 'Edited while fetching',
      });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect(
    "a 412 that matches our own write does not let a follower overwrite another client's change",
    () => {
      let server: GcalEvent | undefined;
      let duringGet: Effect.Effect<void> | undefined;
      let patches = 0;
      const client = stubClient({
        getEvent: () =>
          Effect.gen(function* () {
            const during = duringGet;
            duringGet = undefined;
            if (during) {
              yield* during;
            }
            return server!;
          }),
        insertEvent: ({ event }) => {
          server = { ...echo(event, event.id ?? 'x', '"v1"'), reminders: popupMinutes(10) };
          return Effect.succeed(server);
        },
        patchEvent: ({ baseEtag, event, eventId }) =>
          Effect.gen(function* () {
            if (baseEtag !== server?.etag) {
              return yield* ConflictError.make({ calendarId: 'cal-1', eventId });
            }
            patches += 1;
            server = {
              ...echo(event, eventId, patches === 1 ? '"v2"' : '"v4"'),
              reminders: event.reminders ?? server?.reminders,
            };
            if (patches === 1) {
              return yield* ApiUnavailableError.make({ cause: 'response lost' });
            }
            return server;
          }),
      });
      return Effect.gen(function* () {
        const record = yield* syncedEvent;
        const mutations = yield* EventMutations;
        yield* mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title: 'Renamed' },
          eventId: record.id,
        });
        yield* mutations.processPendingOps;
        // Another client changes a field the rename did not touch.
        server = { ...server!, etag: '"v3"', reminders: popupMinutes(5) };
        // A reminders edit queued while the retry's 412 is being checked.
        duringGet = Effect.orDie(
          mutations.updateEvent({
            accountId: 'acc-1',
            calendarId: 'cal-1',
            changes: {
              reminders: EventReminders.make({
                overrides: [ReminderOverride.make({ method: 'popup', minutes: 15 })],
                useDefault: false,
              }),
            },
            eventId: record.id,
          }),
        );
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        yield* mutations.processPendingOps;
        // The other client's reminder survives; the user is asked.
        expect(server?.reminders?.overrides?.[0]?.minutes).toBe(5);
        const queued = yield* (yield* PendingOpRepo).listAll;
        expect(queued).toHaveLength(1);
        expect(queued[0]?.conflictAt).toBeDefined();
      }).pipe(noYield, Effect.provide(mutationsLayer(client)));
    },
  );

  it.effect('a retry whose first attempt landed is done, not a conflict with itself', () => {
    let server: GcalEvent | undefined;
    const client = stubClient({
      ...insertAtV1,
      getEvent: () => Effect.succeed(server!),
      patchEvent: ({ baseEtag, event, eventId }) =>
        Effect.gen(function* () {
          if (server === undefined) {
            // The patch lands; its response is lost on the way back.
            server = echo(event, eventId, '"v2"');
            return yield* ApiUnavailableError.make({ cause: 'response lost' });
          }
          return baseEtag === server.etag
            ? server
            : yield* ConflictError.make({ calendarId: 'cal-1', eventId });
        }),
    });
    return Effect.gen(function* () {
      const record = yield* syncedEvent;
      const mutations = yield* EventMutations;
      const ops = yield* PendingOpRepo;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Renamed' },
        eventId: record.id,
      });
      yield* mutations.processPendingOps;
      for (const op of yield* ops.listAll) {
        yield* ops.markFailed(op.id, op.attempts, 0, 'test');
      }
      yield* mutations.processPendingOps;
      expect(yield* ops.listAll).toEqual([]);
      expect(yield* rowOf(record.id)).toMatchObject({
        etag: '"v2"',
        syncStatus: 'synced',
        title: 'Renamed',
      });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('a create answered 409 takes what Google has and stops being unsynced', () => {
    const client = stubClient({
      getEvent: ({ eventId }) =>
        Effect.succeed({
          ...echo({ end: undefined, start: undefined, summary: 'New event' }, eventId, '"landed"'),
          end: { dateTime: '2026-07-03T11:00:00Z', timeZone: 'Europe/Vienna' },
          start: { dateTime: '2026-07-03T10:00:00Z', timeZone: 'Europe/Vienna' },
        }),
      insertEvent: () => Effect.fail(GoogleApiError.make({ message: 'duplicate', status: 409 })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      // Pulls skip pending rows: left pending, it would never see a
      // remote edit again.
      expect(yield* rowOf(record.id)).toMatchObject({ etag: '"landed"', syncStatus: 'synced' });
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect("an edit as one account leaves another account's queued edit of a shared event", () => {
    const client = stubClient({
      patchEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      yield* (yield* AccountRepo).upsert(
        Account.make({
          contactsEnabled: false,
          createdAt: 1,
          email: 'other@example.com',
          id: 'acc-2',
          provider: 'google',
          status: 'ok',
          tasksEnabled: false,
        }),
      );
      // One shared calendar, subscribed by both accounts: same ids.
      const shared = EventRecord.make({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        endUtc: draft.endUtc,
        etag: '"s-1"',
        id: 'shared-1',
        isAllDay: false,
        startTimeZone: 'Europe/Vienna',
        startUtc: draft.startUtc,
        status: 'confirmed',
        syncedAt: 1,
        syncStatus: 'synced',
        title: 'Shared',
        updatedAt: 1,
      });
      yield* (yield* CalendarRepo).upsertMany([
        CalendarInfo.make({
          accessRole: 'owner',
          accountId: 'acc-2',
          colorHex: '#3b82f6',
          id: 'cal-1',
          isPrimary: false,
          isVisible: true,
          provider: 'google',
          summary: 'Work',
          timeZone: 'Europe/Vienna',
        }),
      ]);
      yield* (yield* EventRepo).upsertMany([
        shared,
        EventRecord.make({ ...shared, accountId: 'acc-2' }),
      ]);
      const mutations = yield* EventMutations;
      const rename = (accountId: string, title: string) =>
        mutations.updateEvent({
          accountId,
          calendarId: 'cal-1',
          changes: { title },
          eventId: 'shared-1',
        });
      yield* rename('acc-1', 'Mine');
      yield* rename('acc-2', 'Theirs');
      const queued = (yield* (yield* PendingOpRepo).listAll).map(
        (op) => `${op.accountId}:${op.payload?.title}`,
      );
      expect(queued.sort()).toEqual(['acc-1:Mine', 'acc-2:Theirs']);
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('retryPendingOps sends a change that was backing off now', () => {
    const sent: Array<string> = [];
    const client = stubClient({
      ...insertAtV1,
      patchEvent: ({ event, eventId }) => {
        sent.push(event.summary ?? '');
        return Effect.succeed(echo(event, eventId, '"v2"'));
      },
    });
    return Effect.gen(function* () {
      const record = yield* syncedEvent;
      const mutations = yield* EventMutations;
      const ops = yield* PendingOpRepo;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Offline edit' },
        eventId: record.id,
      });
      // Failed while signed out: due again only half an hour from now.
      const [op] = yield* ops.listAll;
      const failedAt = yield* Clock.currentTimeMillis;
      yield* ops.markFailed(op!.id, 6, failedAt + 30 * 60_000, 'signed out');
      yield* mutations.processPendingOps;
      expect(sent).toEqual([]);
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
      expect(sent).toEqual(['Offline edit']);
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });

  it.effect('deleting a synced event enqueues a delete with If-Match', () => {
    const deletes: Array<string | undefined> = [];
    const client = stubClient({
      deleteEvent: ({ baseEtag }) => {
        deletes.push(baseEtag);
        return Effect.void;
      },
      insertEvent: ({ event }) =>
        Effect.succeed({
          end: event.end,
          etag: '"server-9"',
          id: event.id ?? 'x',
          start: event.start,
          status: 'confirmed',
          summary: event.summary,
        }),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;

      yield* mutations.deleteEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        eventId: record.id,
      });
      yield* mutations.processPendingOps;

      expect(deletes).toEqual(['"server-9"']);
      const singles = yield* eventsNow;
      expect(singles).toHaveLength(0);
    }).pipe(Effect.provide(mutationsLayer(client)));
  });
});

/** An invitation's guests: our own answer, and the organizer's. */
const inviteGuests = (responseStatus: Attendee['responseStatus']) => [
  Attendee.make({ email: 'nik@example.com', isSelf: true, responseStatus }),
  Attendee.make({ email: 'host@example.com', isOrganizer: true, responseStatus: 'accepted' }),
];

describe('discarding a change puts the row back', () => {
  // The create lands; edits and deletes stay queued (offline).
  const landing = stubClient({
    deleteEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    insertEvent: ({ event }) =>
      Effect.succeed({
        end: event.end,
        etag: '"server-1"',
        id: event.id ?? 'x',
        start: event.start,
        status: 'confirmed',
        summary: event.summary,
      }),
    patchEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
  });

  const synced = Effect.gen(function* () {
    yield* seedCalendar;
    const mutations = yield* EventMutations;
    const record = yield* mutations.createEvent(draft);
    yield* mutations.processPendingOps;
    return { mutations, record };
  });

  const ops = Effect.gen(function* () {
    return yield* (yield* PendingOpRepo).listAll;
  });

  it.effect('an edit: the row shows what Google acknowledged, with its etag', () =>
    Effect.gen(function* () {
      const { mutations, record } = yield* synced;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { location: 'Room 4', title: 'Edited' },
        eventId: record.id,
      });
      const [op] = yield* ops;
      expect(op?.beforePayload?.title).toBe('New event');
      expect((yield* rowOf(record.id))?.title).toBe('Edited');

      yield* mutations.discardPendingOp(op!.id);
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('New event');
      expect(row?.location).toBeUndefined();
      expect(row?.etag).toBe('"server-1"');
      expect(row?.syncStatus).toBe('synced');
      expect(yield* ops).toEqual([]);
    }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
  );

  it.effect('a second edit keeps the first one’s snapshot: one discard undoes both', () =>
    Effect.gen(function* () {
      const { mutations, record } = yield* synced;
      const edit = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* edit('First');
      yield* edit('Second');
      const queued = yield* ops;
      expect(queued).toHaveLength(1);
      expect(queued[0]?.beforePayload?.title).toBe('New event');

      yield* mutations.discardPendingOp(queued[0]!.id);
      expect((yield* rowOf(record.id))?.title).toBe('New event');
    }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
  );

  it.effect('a delete: the event comes back', () =>
    Effect.gen(function* () {
      const { mutations, record } = yield* synced;
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-1', eventId: record.id });
      expect(yield* rowOf(record.id)).toBeNull();
      const [op] = yield* ops;
      expect(op?.kind).toBe('delete');

      yield* mutations.discardPendingOp(op!.id);
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('New event');
      expect(row?.syncStatus).toBe('synced');
    }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
  );

  describe('of the copy a pull put back while a delete waited', () => {
    // The delete waits out a backoff; Google's newer copy comes back.
    const deleteThenPull = Effect.gen(function* () {
      const { mutations, record } = yield* synced;
      const acked = yield* rowOf(record.id);
      yield* mutations.deleteEvent({ accountId: 'acc-1', calendarId: 'cal-1', eventId: record.id });
      yield* (yield* EventRepo).upsertMany(
        [EventRecord.make({ ...acked!, etag: '"server-2"', title: 'From Google' })],
        { mode: 'pull' },
      );
      return { mutations, record };
    });

    it.effect('an edit: the row shows Google’s copy, not what the delete saw', () =>
      Effect.gen(function* () {
        const { mutations, record } = yield* deleteThenPull;
        yield* mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { location: 'Room 4' },
          eventId: record.id,
        });
        const [op] = yield* ops;
        expect(op?.kind).toBe('update');
        expect(op?.beforePayload?.title).toBe('From Google');

        yield* mutations.discardPendingOp(op!.id);
        const row = yield* rowOf(record.id);
        expect(row?.title).toBe('From Google');
        expect(row?.location).toBeUndefined();
        expect(row?.etag).toBe('"server-2"');
        expect(row?.syncStatus).toBe('synced');
      }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
    );

    it.effect('a second delete: Google’s copy comes back', () =>
      Effect.gen(function* () {
        const { mutations, record } = yield* deleteThenPull;
        yield* mutations.deleteEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          eventId: record.id,
        });
        const [op] = yield* ops;
        expect(op?.kind).toBe('delete');
        expect(op?.beforePayload?.title).toBe('From Google');

        yield* mutations.discardPendingOp(op!.id);
        const row = yield* rowOf(record.id);
        expect(row?.title).toBe('From Google');
        expect(row?.etag).toBe('"server-2"');
        expect(row?.syncStatus).toBe('synced');
      }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
    );

    describe('with an answer queued ahead of the delete', () => {
      const invite = EventRecord.make({
        accountId: 'acc-1',
        attendees: inviteGuests('needsAction'),
        calendarId: 'cal-1',
        endUtc: Date.parse('2026-07-03T11:00:00Z'),
        etag: '"inv-1"',
        id: 'invite1',
        isAllDay: false,
        organizerEmail: 'host@example.com',
        startTimeZone: 'Europe/Vienna',
        startUtc: Date.parse('2026-07-03T10:00:00Z'),
        status: 'confirmed',
        syncedAt: 1,
        syncStatus: 'synced',
        title: 'Planning',
        updatedAt: 1,
      });
      const address = { accountId: 'acc-1', calendarId: 'cal-1', eventId: 'invite1' };
      const ownAnswer = Effect.map(
        rowOf('invite1'),
        (row) => row?.attendees?.find((attendee) => attendee.isSelf)?.responseStatus,
      );
      // Accepted here, then deleted; declined on another device meanwhile.
      const answerDeleteThenPull = Effect.gen(function* () {
        yield* seedCalendar;
        const mutations = yield* EventMutations;
        const events = yield* EventRepo;
        yield* events.upsertMany([invite]);
        yield* mutations.respondToEvent({ ...address, response: 'accepted' });
        // The delete keeps the answer queued ahead of it.
        yield* mutations.deleteEvent(address);
        yield* events.upsertMany(
          [
            EventRecord.make({
              ...invite,
              attendees: inviteGuests('declined'),
              etag: '"inv-2"',
              title: 'From Google',
            }),
          ],
          { mode: 'pull' },
        );
        expect((yield* ops).map((op) => op.kind)).toEqual(['rsvp', 'delete']);
        return mutations;
      });

      it.effect('discarding the answer leaves Google’s copy as it is', () =>
        Effect.gen(function* () {
          const mutations = yield* answerDeleteThenPull;
          const rsvp = (yield* ops).find((op) => op.kind === 'rsvp');
          yield* mutations.discardPendingOp(rsvp!.id);
          expect(yield* ownAnswer).toBe('declined');
          expect((yield* rowOf('invite1'))?.syncStatus).toBe('synced');

          // And the next edit takes it as what it replaced.
          yield* mutations.updateEvent({ ...address, changes: { location: 'Room 4' } });
          const [update] = yield* ops;
          expect(update?.kind).toBe('update');
          expect(update?.beforePayload?.title).toBe('From Google');
        }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
      );

      it.effect('an answer that lands after the pull settles Google’s copy too', () => {
        let online = false;
        const client = stubClient({
          deleteEvent: () => Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
          patchEvent: ({ eventId }) =>
            online
              ? Effect.succeed({
                  attendees: [
                    { email: 'nik@example.com', responseStatus: 'accepted', self: true },
                    { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
                  ],
                  end: { dateTime: '2026-07-03T11:00:00Z' },
                  etag: '"inv-3"',
                  id: eventId,
                  organizer: { email: 'host@example.com' },
                  start: { dateTime: '2026-07-03T10:00:00Z' },
                  status: 'confirmed',
                  summary: 'From Google',
                })
              : Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
        });
        return Effect.gen(function* () {
          const mutations = yield* answerDeleteThenPull;
          online = true;
          yield* mutations.processPendingOps;
          expect((yield* ops).map((op) => op.kind)).toEqual(['delete']);
          // What landed is newer than the pull's copy: the copy takes it.
          expect(yield* ownAnswer).toBe('accepted');

          yield* mutations.deleteEvent(address);
          const [again] = yield* ops;
          expect(again?.beforePayload?.etag).toBe('"inv-3"');
          yield* mutations.discardPendingOp(again!.id);
          expect(yield* ownAnswer).toBe('accepted');
          expect((yield* rowOf('invite1'))?.syncStatus).toBe('synced');
        }).pipe(noYield, Effect.provide(mutationsLayer(client)));
      });

      it.effect('a new answer takes Google’s copy as what it replaced', () =>
        Effect.gen(function* () {
          const mutations = yield* answerDeleteThenPull;
          yield* mutations.respondToEvent({ ...address, response: 'tentative' });
          const [rsvp] = yield* ops;
          expect(rsvp?.kind).toBe('rsvp');
          expect(rsvp?.beforePayload?.title).toBe('From Google');

          yield* mutations.discardPendingOp(rsvp!.id);
          expect(yield* ownAnswer).toBe('declined');
          expect((yield* rowOf('invite1'))?.syncStatus).toBe('synced');
        }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
      );
    });
  });

  it.effect('an edit of a row a pull deleted meanwhile does not bring it back', () =>
    Effect.gen(function* () {
      const { mutations, record } = yield* synced;
      yield* mutations.updateEvent({
        accountId: 'acc-1',
        calendarId: 'cal-1',
        changes: { title: 'Edited' },
        eventId: record.id,
      });
      // Google deleted the event; the pull removed the row, pending or not.
      yield* (yield* EventRepo).deleteEvent('acc-1', 'cal-1', record.id);
      const [op] = yield* ops;
      yield* mutations.discardPendingOp(op!.id);
      expect(yield* rowOf(record.id)).toBeNull();
    }).pipe(noYield, Effect.provide(mutationsLayer(landing))),
  );
});

describe('a snapshot follows what lands', () => {
  it.effect('a second edit discarded after the first one landed keeps what landed', () => {
    let release: (() => void) | undefined;
    let patches = 0;
    const client = stubClient({
      insertEvent: ({ event }) => Effect.succeed(echo(event, event.id ?? 'x', '"server-1"')),
      // The first patch hangs until the test releases it; later ones are offline.
      patchEvent: ({ event, eventId }) =>
        patches++ === 0
          ? Effect.promise(
              () =>
                new Promise<GcalEvent>((resolve) => {
                  release = () => resolve(echo(event, eventId, '"server-2"'));
                }),
            )
          : Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      const edit = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* edit('First');
      const drain = yield* Effect.forkChild(mutations.processPendingOps);
      while (release === undefined) {
        yield* Effect.yieldNow;
      }
      // The second edit replaces the first while its PATCH is in flight.
      yield* edit('Second');
      release();
      yield* Fiber.join(drain);

      const [second] = yield* (yield* PendingOpRepo).listAll;
      expect(second?.payload?.title).toBe('Second');
      // What landed is what the second edit replaces now.
      expect(second?.beforePayload?.title).toBe('First');
      expect(second?.baseEtag).toBe('"server-2"');

      yield* mutations.discardPendingOp(second!.id);
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('First');
      expect(row?.etag).toBe('"server-2"');
      expect(row?.syncStatus).toBe('synced');
    }).pipe(Effect.provide(mutationsLayer(client)));
  });
});

describe('a rejection of an edit replaced while in flight', () => {
  it.effect('puts nothing back: the replacement owns the row', () => {
    let release: (() => void) | undefined;
    let patches = 0;
    const client = stubClient({
      insertEvent: ({ event }) => Effect.succeed(echo(event, event.id ?? 'x', '"server-1"')),
      // The first patch hangs, then Google refuses it for good; later ones are offline.
      patchEvent: () =>
        patches++ === 0
          ? Effect.flatMap(
              Effect.promise(
                () =>
                  new Promise<void>((resolve) => {
                    release = resolve;
                  }),
              ),
              () => Effect.fail(GoogleApiError.make({ message: 'Invalid value', status: 400 })),
            )
          : Effect.fail(ApiUnavailableError.make({ cause: 'offline' })),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent(draft);
      yield* mutations.processPendingOps;
      const edit = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* edit('First');
      const drain = yield* Effect.forkChild(mutations.processPendingOps);
      while (release === undefined) {
        yield* Effect.yieldNow;
      }
      yield* edit('Second');
      release();
      yield* Fiber.join(drain);

      const ops = yield* (yield* PendingOpRepo).listAll;
      expect(ops.map((op) => op.payload?.title)).toEqual(['Second']);
      const row = yield* rowOf(record.id);
      expect(row?.title).toBe('Second');
      expect(row?.syncStatus).toBe('pending');
    }).pipe(Effect.provide(mutationsLayer(client)));
  });
});

describe('an edit made while an earlier one of the event is out', () => {
  it.effect('a rename back to the old title is sent once the rename has landed', () => {
    // Review (Opus): the second rename replaced the one in flight and was
    // measured against Google's copy, which still had the old title: it
    // changed nothing, so nothing was sent, and the title the user had
    // taken back stayed on Google and on the row.
    const sent: Array<Record<string, unknown>> = [];
    let duringFirstPatch: Effect.Effect<void> | undefined;
    const client = stubClient({
      insertEvent: ({ event }) => Effect.succeed(echo(event, event.id ?? 'x', '"v1"')),
      patchEvent: ({ event, eventId }) =>
        Effect.gen(function* () {
          sent.push({ ...event });
          const during = duringFirstPatch;
          duringFirstPatch = undefined;
          if (during) {
            yield* during;
          }
          return echo(event, eventId, `"v${sent.length + 1}"`);
        }),
    });
    return Effect.gen(function* () {
      yield* seedCalendar;
      const mutations = yield* EventMutations;
      const record = yield* mutations.createEvent({ ...draft, title: 'Original' });
      yield* mutations.processPendingOps;
      const rename = (title: string) =>
        mutations.updateEvent({
          accountId: 'acc-1',
          calendarId: 'cal-1',
          changes: { title },
          eventId: record.id,
        });
      yield* rename('Renamed');
      duringFirstPatch = Effect.orDie(rename('Original'));
      yield* mutations.processPendingOps;
      yield* mutations.processPendingOps;
      expect(sent.map((body) => body['summary'])).toEqual(['Renamed', 'Original']);
      const final = yield* rowOf(record.id);
      expect([final?.title, final?.syncStatus]).toEqual(['Original', 'synced']);
      expect(echoed.get(record.id)?.summary).toBe('Original');
    }).pipe(noYield, Effect.provide(mutationsLayer(client)));
  });
});

describe('drain requests', () => {
  /** Lets every fiber run up to the point where it waits again. */
  const settle = Effect.gen(function* () {
    for (let turn = 0; turn < 200; turn++) {
      yield* Effect.yieldNow;
    }
  });

  it.effect(
    'a burst of edits while a drain waits on Google runs one more drain, not one each',
    () => {
      let drains = 0;
      let inserts = 0;
      const held = Deferred.makeUnsafe<void>();
      const client = stubClient({
        insertEvent: ({ event }) =>
          Effect.gen(function* () {
            inserts += 1;
            if (inserts === 1) {
              yield* Deferred.await(held);
            }
            return echo(event, event.id ?? 'x', '"server-1"');
          }),
      });
      // Every drain lists what is due first: one list, one drain.
      const countedDrains = Layer.effect(PendingOpRepo)(
        Effect.map(PendingOpRepo, (repo) => ({
          ...repo,
          listDue: (now: number) =>
            Effect.tap(
              repo.listDue(now),
              Effect.sync(() => {
                drains += 1;
              }),
            ),
        })),
      );
      const layer = EventMutations.layer.pipe(
        Layer.provideMerge(countedDrains),
        Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
        Layer.provideMerge(reposLayer),
        Layer.provideMerge(Layer.effectDiscard(runMigrations)),
        Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
        Layer.provideMerge(reactivityLayer),
        Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
        Layer.provideMerge(Layer.succeed(GoogleCalendarClient, client)),
        Layer.provideMerge(Layer.succeed(GoogleTasksClient, stubTasksClient)),
      );
      return Effect.gen(function* () {
        yield* seedCalendar;
        const mutations = yield* EventMutations;
        yield* mutations.createEvent(draft);
        yield* settle;
        expect([drains, inserts]).toEqual([1, 1]);
        for (let edit = 0; edit < 5; edit++) {
          yield* mutations.createEvent({ ...draft, title: `Edit ${edit}` });
        }
        yield* settle;
        Deferred.doneUnsafe(held, Exit.void);
        yield* settle;
        expect([drains, inserts]).toEqual([2, 6]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }).pipe(Effect.provide(layer));
    },
  );
});
