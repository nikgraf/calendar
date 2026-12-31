import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unavailableAppleCalendarClient } from '@calendar/apple-calendar';
import {
  Account,
  Attendee,
  type EventInstance,
  expandRecurringEvent,
  failureText,
  googleInstanceId,
  PendingOp,
  type RecurrenceMaster,
  recurrenceMasterOf,
} from '@calendar/core';
import {
  AccountRepo,
  EventRepo,
  PendingOpRepo,
  reposLayer,
  rowsOf,
  runMigrations,
} from '@calendar/db';
import {
  type GcalEvent,
  type GcalTask,
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  mapGcalEvent,
  mapGcalTask,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { DateTime, Deferred, Effect, Fiber, Layer, Result, Scheduler, Schema } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { TestClock } from 'effect/testing';
import { describe, vi } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { SyncEngine, type SyncEngineShape } from './engine.ts';
import type { EventMutationsShape } from './mutationTypes.ts';
import { EventMutations } from './mutations.ts';
import { type FakeCall, type FakeFault, FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * Seeded random sequences over the pending-op queue, against the fake
 * Google: a user edits, creates, deletes and moves events and tasks and
 * discards queued changes; the network lands writes, loses their answers
 * or refuses them; another device edits and deletes; pulls land in
 * between. After every step, with no drain running:
 *
 * 1. every pending row is owned by a queued op;
 * 2. (at the end) after a full drain and a pull, the rows equal Google's,
 *    and what the user did last to an item nobody else touched is what
 *    Google has;
 * 3. what Google last told the client about an item no op owns is what
 *    the client shows (a discard leaves Google's version showing), and a
 *    synced row at Google's current etag has Google's content;
 * 4. no write meets a 404 or another refusal unless another device, or a
 *    write of ours whose answer was lost, removed the item: an op sent
 *    before what it depends on (a move before its edit, an edit before its
 *    create or after its move) meets one; and no op parks a conflict on an
 *    item nobody else changed.
 *
 * Series are in: the user creates one, edits or deletes one occurrence,
 * edits all events (their text or their time), gives it another rule, edits "this and following", deletes
 * it, moves it; another device renames or deletes a series, changes or
 * cancels an occurrence. A series is judged by what it draws: every
 * occurrence is an item under Google's id for it (`<masterId>_<original
 * start>`), an exception by its own row and a plain one by its master's
 * rule, on the client as on Google (`events.instances`). The sequences
 * stay on what is recorded of Google (docs/google-sync-and-testing.md,
 * Events & recurrence): no rule
 * draws a slot again that an earlier one dropped, nobody edits an
 * occurrence Google holds cancelled, nothing is done to a series on the
 * etag one of its exceptions had before the series moved — and the fake's
 * `unverified` stays empty, or the sequence fails as one that left that
 * ground. What a list reports for the exceptions of a series that left a
 * calendar is not recorded either: what the client then shows of them is
 * not judged (World.unjudged).
 *
 * A failing seed prints its whole sequence; rerun it alone with
 * `QUEUE_SEQUENCE_SEED=<seed> pnpm exec vp test run packages/sync/src/queueSequence.test.ts`
 * (`QUEUE_SEQUENCE_RUNS` and `QUEUE_SEQUENCE_STEPS` widen the search).
 */

const ACCOUNT_ID = 'acc-1';
const EMAIL = 'sequence@example.com';
const CALENDARS = ['cal-1', 'cal-2'] as const;
const LISTS = ['list-1', 'list-2'] as const;
/** The fake's own clock; the TestClock starts here too. */
const START = Date.parse('2026-08-24T10:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The days every series is compared over: further than any rule here reaches. */
const WINDOW_FROM = START - 2 * DAY;
const WINDOW_TO = START + 60 * DAY;

const envNumber = (name: string): number | undefined => {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? undefined : Number(raw);
};

const SEEDS: ReadonlyArray<number> = (() => {
  const one = envNumber('QUEUE_SEQUENCE_SEED');
  if (one !== undefined) {
    return [one];
  }
  return Array.from({ length: envNumber('QUEUE_SEQUENCE_RUNS') ?? 50 }, (_, index) => index + 1);
})();
const STEPS = envNumber('QUEUE_SEQUENCE_STEPS') ?? 40;
/** Every step's requests in the report, not only the failing step's. */
const VERBOSE = process.env['QUEUE_SEQUENCE_VERBOSE'] === '1';
/** Run the seeds KNOWN_FAILING skips (to check a change that closes their gap). */
const RUN_KNOWN = process.env['QUEUE_SEQUENCE_KNOWN'] === '1';

const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

/** mulberry32: small, fast and the same on every machine. */
const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const pick = <A>(random: () => number, items: ReadonlyArray<A>): A | undefined =>
  items.length === 0 ? undefined : items[Math.floor(random() * items.length)];

/**
 * Event and op ids come from `crypto.getRandomValues`: seeded here, a
 * failing sequence replays with the same ids.
 */
const withSeededIds =
  (seed: number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const random = seededRandom(seed ^ 0x5e_ed);
        return vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((
          array: ArrayBufferView | null,
        ) => {
          if (array !== null) {
            const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
            for (let index = 0; index < bytes.length; index += 1) {
              bytes[index] = Math.floor(random() * 256);
            }
          }
          return array;
        }) as Crypto['getRandomValues']);
      }),
      () => effect,
      (spy) => Effect.sync(() => spy.mockRestore()),
    );

const iso = (ms: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(ms)).replace('.000Z', 'Z');

const timed = (id: string, day: number, hour: number, summary: string): GcalEvent => ({
  end: { dateTime: iso(START + day * DAY + (hour + 1) * HOUR) },
  id,
  organizer: { email: EMAIL, self: true },
  start: { dateTime: iso(START + day * DAY + hour * HOUR) },
  status: 'confirmed',
  summary,
});

/** A daily series of `count`, UTC as the live suite's (an instance id carries the UTC instant). */
const daily = (
  id: string,
  day: number,
  hour: number,
  count: number,
  summary: string,
): GcalEvent => ({
  ...timed(id, day, hour, summary),
  end: { dateTime: iso(START + day * DAY + (hour + 1) * HOUR), timeZone: 'UTC' },
  recurrence: [`RRULE:FREQ=DAILY;COUNT=${count}`],
  start: { dateTime: iso(START + day * DAY + hour * HOUR), timeZone: 'UTC' },
});

const due = (day: number): string =>
  `${DateTime.formatIso(DateTime.makeUnsafe(START + day * DAY)).slice(0, 10)}T00:00:00.000Z`;

/** The fake the sequences run against; `cal-3` only for a scripted test that needs three. */
const newFake = (
  options: {
    readonly pageSize?: number;
    readonly taskPageSize?: number;
    readonly thirdCalendar?: boolean;
  } = {},
): FakeGoogle => {
  const google = new FakeGoogle({
    ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
    ...(options.taskPageSize === undefined ? {} : { taskPageSize: options.taskPageSize }),
    calendars: [
      { accessRole: 'owner', id: 'cal-1', primary: true, summary: 'Personal' },
      { accessRole: 'owner', id: 'cal-2', summary: 'Work' },
      ...(options.thirdCalendar === true
        ? [{ accessRole: 'owner', id: 'cal-3', summary: 'Family' }]
        : []),
    ],
    organizerEmail: EMAIL,
    taskLists: [
      { id: 'list-1', title: 'My Tasks' },
      { id: 'list-2', title: 'Errands' },
    ],
  });
  google.putEvent('cal-1', timed('e1', 1, 9, 'Standup'));
  google.putEvent('cal-1', timed('e2', 2, 11, 'Lunch'));
  google.putEvent('cal-2', timed('e3', 3, 14, 'Review'));
  google.putEvent('cal-1', daily('r1', 2, 5, 6, 'Yoga'));
  // One with exceptions already: its second occurrence three hours later,
  // its third cancelled.
  google.putEvent('cal-2', daily('r2', 4, 1, 5, 'Sprint'));
  const second = START + 5 * DAY + HOUR;
  google.patchEventServerSide('cal-2', googleInstanceId('r2', second, false), {
    end: { dateTime: iso(second + 4 * HOUR), timeZone: 'UTC' },
    start: { dateTime: iso(second + 3 * HOUR), timeZone: 'UTC' },
  });
  google.deleteEventServerSide('cal-2', googleInstanceId('r2', second + DAY, false));
  google.putTask('list-1', {
    due: due(5),
    id: 'p',
    position: '00000000000000000000',
    title: 'Trip',
  });
  google.putTask('list-1', {
    due: due(5),
    id: 's1',
    parent: 'p',
    position: '00000000000000000000',
    title: 'Pack',
  });
  google.putTask('list-1', {
    due: due(5),
    id: 's2',
    parent: 'p',
    position: '00000000000000000001',
    title: 'Book',
  });
  google.putTask('list-1', {
    due: due(6),
    id: 't1',
    position: '00000000000000000001',
    title: 'Rent',
  });
  google.putTask('list-2', {
    due: due(7),
    id: 't2',
    position: '00000000000000000000',
    title: 'Call',
  });
  return google;
};

/**
 * A store slow enough to let other work in: `pause.current` runs after
 * every read of one task's queued ops, where a rebuild of its row has read
 * the queue and not yet written. The desktop's SQLite answers within the
 * fiber's turn; the iPhone's does not.
 */
interface Pause {
  current: Effect.Effect<void>;
  /** The same before every write of event rows. */
  events?: Effect.Effect<void>;
}

const pausingReads = (pause: Pause) =>
  Layer.effect(PendingOpRepo)(
    Effect.gen(function* () {
      const repo = yield* PendingOpRepo;
      return {
        ...repo,
        listForTask: (accountId: string, taskId: string) =>
          Effect.tap(repo.listForTask(accountId, taskId), () =>
            Effect.suspend(() => pause.current),
          ),
      };
    }),
  );

const pausingWrites = (pause: Pause) =>
  Layer.effect(EventRepo)(
    Effect.gen(function* () {
      const repo = yield* EventRepo;
      return {
        ...repo,
        upsertMany: (...args: Parameters<typeof repo.upsertMany>) =>
          Effect.andThen(
            Effect.suspend(() => pause.events ?? Effect.void),
            repo.upsertMany(...args),
          ),
      };
    }),
  );

const layerFor = (google: FakeGoogle, pause: Pause = { current: Effect.void }) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(pausingReads(pause)),
    Layer.provideMerge(pausingWrites(pause)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(google.layer),
  );

// ---- what the client shows, what Google has ----

const EventRow = Schema.Struct({
  calendar_id: Schema.String,
  description: Schema.NullOr(Schema.String),
  end_utc: Schema.Finite,
  etag: Schema.NullOr(Schema.String),
  id: Schema.String,
  is_all_day: Schema.Finite,
  location: Schema.NullOr(Schema.String),
  original_start_utc: Schema.NullOr(Schema.Finite),
  /** The rule lines, a JSON array. */
  recurrence: Schema.NullOr(Schema.String),
  recurring_event_id: Schema.NullOr(Schema.String),
  start_time_zone: Schema.NullOr(Schema.String),
  start_utc: Schema.Finite,
  status: Schema.String,
  sync_status: Schema.String,
  title: Schema.String,
});
type EventRow = typeof EventRow.Type;

const TaskRow = Schema.Struct({
  due_date: Schema.NullOr(Schema.String),
  id: Schema.String,
  list_id: Schema.String,
  notes: Schema.NullOr(Schema.String),
  parent_id: Schema.NullOr(Schema.String),
  status: Schema.String,
  sync_status: Schema.String,
  title: Schema.String,
});
type TaskRow = typeof TaskRow.Type;

/** Google's copy of a task a queued change holds (`task_copies`). */
const CopyRow = Schema.Struct({
  id: Schema.String,
  list_id: Schema.String,
  parent: Schema.NullOr(Schema.String),
});

/** The fields an item shows, as text: what the checks compare. */
type Fields = Readonly<Record<string, string>>;

const recurrenceOf = (row: EventRow): ReadonlyArray<string> =>
  row.recurrence === null ? [] : (JSON.parse(row.recurrence) as ReadonlyArray<string>);

const eventRowFields = (row: EventRow): Fields => ({
  allDay: String(row.is_all_day === 1),
  description: row.description ?? '',
  end: String(row.end_utc),
  location: row.location ?? '',
  repeat: recurrenceOf(row).join('\n'),
  start: String(row.start_utc),
  title: row.title,
});

const gcalEventFields = (calendarId: string, event: GcalEvent): Fields | undefined => {
  const record = mapGcalEvent(event, {
    accountId: ACCOUNT_ID,
    calendarId,
    defaultTimeZone: 'UTC',
    syncedAt: 0,
  });
  return record === null
    ? undefined
    : {
        allDay: String(record.isAllDay),
        description: record.description ?? '',
        end: String(record.endUtc),
        location: record.location ?? '',
        repeat: (record.recurrence ?? []).join('\n'),
        start: String(record.startUtc),
        title: record.title,
      };
};

const taskRowFields = (row: TaskRow): Fields => ({
  due: row.due_date ?? '',
  notes: row.notes ?? '',
  parent: row.parent_id ?? '',
  status: row.status,
  title: row.title,
});

const gcalTaskFields = (listId: string, task: GcalTask): Fields | undefined => {
  const record = mapGcalTask(task, { accountId: ACCOUNT_ID, taskListId: listId });
  return record === null
    ? undefined
    : {
        due: record.dueDate ?? '',
        notes: record.notes ?? '',
        parent: record.parentId ?? '',
        status: record.status,
        title: record.title,
      };
};

const sameFields = (left: Fields, right: Fields): boolean =>
  Object.keys(left).length === Object.keys(right).length &&
  Object.entries(left).every(([key, value]) => right[key] === value);

const showFields = (fields: Fields): string =>
  Object.entries(fields)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(' ');

interface Snapshot {
  /** Google's copies of the tasks a queued change holds (`task_copies`). */
  readonly copies: ReadonlyArray<typeof CopyRow.Type>;
  readonly events: ReadonlyArray<EventRow>;
  readonly ops: ReadonlyArray<PendingOp>;
  readonly tasks: ReadonlyArray<TaskRow>;
}

const EVENT_KINDS: ReadonlySet<PendingOp['kind']> = new Set([
  'create',
  'delete',
  'move',
  'rsvp',
  'update',
]);

/** `<masterId>_<original start>`: one occurrence of a series (the series here are timed). */
const OCCURRENCE_ID = /^(.+)_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

/** The series an occurrence's id names; undefined for any other id. */
const masterIdOf = (id: string): string | undefined => OCCURRENCE_ID.exec(id)?.[1];

const isOccurrenceOf = (id: string, masterId: string): boolean => masterIdOf(id) === masterId;

/** The original start an occurrence's id names. */
const slotOfId = (id: string): number | undefined => {
  const match = OCCURRENCE_ID.exec(id);
  if (!match) {
    return undefined;
  }
  const [year, month, day, hour, minute, second] = match.slice(2).map(Number);
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day, hour, minute, second);
};

/**
 * Whether the op holds this event row: its own, or the one its move put
 * in the target — a series' move puts its exceptions there too.
 */
const ownsEvent = (op: PendingOp, calendarId: string, eventId: string): boolean =>
  EVENT_KINDS.has(op.kind) &&
  ((op.eventId === eventId &&
    (op.calendarId === calendarId || (op.kind === 'move' && op.targetCalendarId === calendarId))) ||
    (op.kind === 'move' &&
      op.targetCalendarId === calendarId &&
      isOccurrenceOf(eventId, op.eventId)));

// ---- what a series draws ----

const isSingle = (row: EventRow): boolean =>
  row.status !== 'cancelled' && row.recurring_event_id === null && recurrenceOf(row).length === 0;

const isMaster = (row: EventRow): boolean =>
  row.status !== 'cancelled' && row.recurring_event_id === null && recurrenceOf(row).length > 0;

/** What the expansion reads of a master row, under `recurrence` (its own unless given). */
const ruleMaster = (
  row: EventRow,
  recurrence: ReadonlyArray<string> = recurrenceOf(row),
): RecurrenceMaster => ({
  endUtc: row.end_utc,
  id: row.id,
  isAllDay: false,
  recurrence,
  startTimeZone: row.start_time_zone ?? 'UTC',
  startUtc: row.start_utc,
});

/** The occurrences a rule draws in the window but `taken`; none when it does not expand. */
const drawnBy = (master: RecurrenceMaster, taken?: ReadonlySet<number>): Array<EventInstance> => {
  try {
    return expandRecurringEvent(master, WINDOW_FROM, WINDOW_TO, taken);
  } catch {
    return [];
  }
};

/** Whether the rule draws an occurrence at `slot`. */
const drawsAt = (master: RecurrenceMaster, slot: number): boolean => {
  try {
    return expandRecurringEvent(master, slot - 1, slot + 1).some(
      (instance) => instance.originalStartUtc === slot,
    );
  } catch {
    return false;
  }
};

interface Occurrence {
  readonly end: number;
  /** Google's id for it, whether or not a row exists. */
  readonly id: string;
  /** Its exception row, when it was changed on its own. */
  readonly row: EventRow | undefined;
  /** Its original start. */
  readonly slot: number;
  readonly start: number;
}

/** A series as the client has it: the master row, its exception rows, and what it draws. */
interface ClientSeries {
  readonly master: EventRow;
  /** In slot order; a cancelled occurrence is not among them. */
  readonly occurrences: ReadonlyArray<Occurrence>;
  /** Its exception rows, cancelled ones included. */
  readonly overrides: ReadonlyArray<EventRow>;
}

const clientSeries = (events: ReadonlyArray<EventRow>): Array<ClientSeries> =>
  events.filter(isMaster).map((master) => {
    const overrides = events.filter(
      (row) => row.calendar_id === master.calendar_id && row.recurring_event_id === master.id,
    );
    const taken = new Set(
      overrides.flatMap((row) => (row.original_start_utc === null ? [] : [row.original_start_utc])),
    );
    const occurrences: Array<Occurrence> = [
      ...drawnBy(ruleMaster(master), taken).map((instance) => ({
        end: instance.endUtc,
        id: googleInstanceId(master.id, instance.originalStartUtc, false),
        row: undefined,
        slot: instance.originalStartUtc,
        start: instance.startUtc,
      })),
      ...overrides
        .filter((row) => row.status !== 'cancelled')
        .map((row) => ({
          end: row.end_utc,
          id: row.id,
          row,
          slot: row.original_start_utc ?? row.start_utc,
          start: row.start_utc,
        })),
    ];
    return { master, occurrences: occurrences.sort((a, b) => a.slot - b.slot), overrides };
  });

/**
 * What a calendar shows, by id: its single events, its series' masters
 * (with their rule) and every occurrence a series draws.
 */
type View = ReadonlyMap<string, Fields>;

const clientView = (events: ReadonlyArray<EventRow>, calendarId: string): View => {
  const view = new Map<string, Fields>();
  for (const row of events) {
    if (row.calendar_id === calendarId && row.status !== 'cancelled') {
      view.set(row.id, eventRowFields(row));
    }
  }
  for (const { master, occurrences } of clientSeries(events)) {
    for (const occurrence of occurrences) {
      if (master.calendar_id === calendarId && occurrence.row === undefined) {
        view.set(occurrence.id, {
          ...eventRowFields(master),
          end: String(occurrence.end),
          repeat: '',
          start: String(occurrence.start),
        });
      }
    }
  }
  return view;
};

const googleView = (google: FakeGoogle, calendarId: string): View => {
  const view = new Map<string, Fields>();
  for (const event of google.eventsOf(calendarId)) {
    const fields = gcalEventFields(calendarId, event);
    if (fields !== undefined) {
      view.set(event.id, fields);
    }
    for (const instance of google.instancesOf(calendarId, event.id, WINDOW_FROM, WINDOW_TO)) {
      const drawn = gcalEventFields(calendarId, instance);
      if (drawn !== undefined) {
        view.set(instance.id, drawn);
      }
    }
  }
  return view;
};

/** Both sides' views of a moment, each calendar's computed once. */
interface Views {
  readonly client: (calendarId: string) => View;
  readonly google: (calendarId: string) => View;
}

const memoized = (compute: (calendarId: string) => View) => {
  const known = new Map<string, View>();
  return (calendarId: string): View => {
    const view = known.get(calendarId) ?? compute(calendarId);
    known.set(calendarId, view);
    return view;
  };
};

const viewsOf = (google: FakeGoogle, events: ReadonlyArray<EventRow>): Views => ({
  client: memoized((calendarId) => clientView(events, calendarId)),
  google: memoized((calendarId) => googleView(google, calendarId)),
});

/** Whether the op holds this task row: its own, or one its move carries (the task, its subtasks). */
const ownsTask = (
  op: PendingOp,
  listId: string,
  task: { readonly id: string; readonly parent: string | undefined },
): boolean =>
  !EVENT_KINDS.has(op.kind) &&
  op.kind !== 'calendarColor' &&
  ((op.calendarId === listId && op.eventId === task.id) ||
    (op.kind === 'moveTask' &&
      (op.calendarId === listId || op.targetTaskListId === listId) &&
      (op.eventId === task.id || op.eventId === task.parent)));

const describeOp = (op: PendingOp): string =>
  `${op.kind} ${op.eventId} in ${op.calendarId}` +
  ((op.targetCalendarId ?? op.targetTaskListId)
    ? ` → ${op.targetCalendarId ?? op.targetTaskListId}`
    : '') +
  (op.conflictAt === undefined ? '' : ' (parked)') +
  (op.dispatchedAt === undefined ? '' : ' (sent)') +
  (op.attempts > 0 ? ` (${op.attempts} failed)` : '');

// ---- the world the sequence runs in ----

/** What the user did last to an item, while nobody else touched it since. */
type Intent =
  | { readonly kind: 'deleted' }
  | { readonly container: string | undefined; readonly fields: Fields; readonly kind: 'set' };

interface Told {
  /** Google's copy as it was told, or null: told deleted. */
  readonly item: GcalEvent | GcalTask | null;
  readonly json: string;
}

interface World {
  /** The subtasks of the task the request in flight deletes or moves, read before Google answers it. */
  children: ReadonlyArray<string>;
  /** Series the answer to a delete of ours said are gone: Google took their occurrences. */
  readonly deletedSeries: Set<string>;
  /** The same as `calendar|id`: where the client knows it from its own delete, not from a list. */
  readonly deletedSlots: Set<string>;
  /** Items another device changed, or a write of ours whose answer was lost touched. */
  readonly disturbed: Set<string>;
  /** The etag each exception row had when the user last moved its series (see movedSincePulled). */
  readonly etagsAtMove: Map<string, string>;
  readonly google: FakeGoogle;
  readonly intents: Map<string, Intent>;
  network: { readonly lost: number; readonly name: string; readonly refused: number };
  /** Faults the next writes meet, in order, before the network's odds apply. */
  readonly nextWrites: Array<FakeFault>;
  /** The request that took the sequence off what is recorded of Google (see OFF_GROUND). */
  offGround?: string;
  readonly random: () => number;
  /** Items another device removed, or a lost delete or move of ours took away: a 404 there is no surprise. */
  readonly removed: Set<string>;
  /**
   * Series a PATCH of ours reached, answered or not: Google gave each of
   * their exceptions a new etag (verified live), which the client's rows
   * learn at the next pull. A delete of such an occurrence that goes on
   * the old etag is parked, by decision: a DELETE takes along what the
   * app does not keep, so it asks whenever the version moved
   * (docs/architecture.md, 412 Conflict).
   */
  readonly retagged: Set<string>;
  /**
   * The series a this-and-following edit split off, by id, with the id of
   * the series it was split from: it lands, or goes, with that one's cut.
   */
  readonly splitSources: Map<string, string>;
  step: number;
  /** Requests this step, for the report. */
  stepLog: Array<string>;
  /** What Google last told the client, per `container|id`: answers it applies. */
  readonly told: Map<string, Told>;
  readonly trace: Array<string>;
  /**
   * Series whose cut may have been undone since (a rule that draws past it
   * again, a discarded or given-up change): the app then takes back what
   * was split off there, and what was split off that in turn.
   */
  readonly uncut: Set<string>;
  /**
   * Series (`calendar|id`) a list named gone, with the live exceptions
   * they took along, where the client had not deleted the series itself.
   * What a list reports for those exceptions is not recorded
   * (FakeGoogle.goneWithExceptions), so what the client then shows of
   * them in that calendar is not judged. A delete of its own it settles
   * itself; a move of its own takes the rows it has along, and one it
   * left behind (a pull's, under a rule cleared offline) is the list's.
   */
  readonly unjudged: Set<string>;
  /** Items deleted on Google behind the user's back (another device, a lost delete of ours): no later edit keeps them. */
  readonly vanished: Set<string>;
  readonly violations: Array<string>;
}

const eventKey = (id: string): string => `event:${id}`;
const taskKey = (id: string): string => `task:${id}`;

/** The series an occurrence's key belongs to, as a key; undefined for any other item. */
const seriesKeyOf = (key: string): string | undefined => {
  const masterId = key.startsWith('event:') ? masterIdOf(key.slice('event:'.length)) : undefined;
  return masterId === undefined ? undefined : eventKey(masterId);
};

/**
 * Whether the set names the item or, for an occurrence, its series: what
 * happens to a series on Google happens to every occurrence of it.
 */
const touches = (set: ReadonlySet<string>, key: string): boolean => {
  const series = seriesKeyOf(key);
  return set.has(key) || (series !== undefined && set.has(series));
};

/** The item a request addresses: `{ key, container }`, or undefined for a list or a create. */
const itemOf = (
  call: FakeCall,
): { readonly container: string; readonly id: string; readonly key: string } | undefined => {
  const path = new URL(call.url).pathname;
  const event = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)(?:\/move)?$/.exec(path);
  if (event) {
    const id = decodeURIComponent(event[2]!);
    return { container: decodeURIComponent(event[1]!), id, key: eventKey(id) };
  }
  const task = /^\/tasks\/v1\/lists\/([^/]+)\/tasks\/([^/]+)(?:\/move)?$/.exec(path);
  if (task) {
    const id = decodeURIComponent(task[2]!);
    return { container: decodeURIComponent(task[1]!), id, key: taskKey(id) };
  }
  return undefined;
};

/** A request as the report shows it: method, path and the parameters that matter. */
const showCall = (call: FakeCall): string => {
  const url = new URL(call.url);
  const params = [
    'syncToken',
    'destination',
    'destinationTasklist',
    'updatedMin',
    'parent',
    'previous',
  ]
    .filter((name) => url.searchParams.has(name))
    .map((name) => `${name}=${url.searchParams.get(name)}`);
  // What a PATCH names: a change sends only the fields it set.
  const named =
    call.method === 'PATCH' && call.body ? ` {${Object.keys(call.body).join(',')}}` : '';
  return `${call.method} ${url.pathname}${params.length > 0 ? `?${params.join('&')}` : ''}${named}`;
};

const isListRead = (call: FakeCall): boolean => call.method === 'GET' && itemOf(call) === undefined;

const isCalendar = (container: string): boolean =>
  (CALENDARS as ReadonlyArray<string>).includes(container);

const remember = (
  world: World,
  container: string,
  id: string,
  item: GcalEvent | GcalTask | null,
  applied: boolean,
) => {
  const slot = `${container}|${id}`;
  if (applied) {
    world.told.set(slot, { item, json: JSON.stringify(item) });
    // A series back in the calendar (moved back) is judged again.
    if (item !== null) {
      world.unjudged.delete(slot);
    }
  }
};

/**
 * The answer to a delete of the client's own said the series is gone: it
 * took its exceptions along, and the client knows.
 */
const toldGone = (world: World, container: string, id: string) => {
  for (const slot of world.told.keys()) {
    const [where = '', otherId = ''] = slot.split('|');
    if (where === container && isOccurrenceOf(otherId, id)) {
      world.told.set(slot, { item: null, json: 'null' });
    }
  }
};

/** What a 2xx tells the client about the items it carries. */
const learn = (world: World, call: FakeCall, status: number, json: unknown) => {
  const url = new URL(call.url);
  const path = url.pathname;
  const target = itemOf(call);
  const body = json as {
    readonly id?: string;
    readonly items?: ReadonlyArray<GcalEvent & GcalTask>;
  };
  if (target === undefined) {
    const events = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(path);
    const tasks = /^\/tasks\/v1\/lists\/([^/]+)\/tasks$/.exec(path);
    const container = events?.[1] ?? tasks?.[1];
    if (container === undefined || url.searchParams.has('fields')) {
      return;
    }
    const calendarOrList = decodeURIComponent(container);
    if (call.method === 'GET') {
      // An events page is a pull, applied wherever no op holds the row. A
      // task listing may be one too, or the drain looking for a create
      // whose answer was lost, which applies nothing: it only counts as
      // a copy sent while held.
      //
      // A series this page names gone that took live exceptions along:
      // unless the client deleted it itself, what it makes of those
      // exceptions is the list's to say, and not judged.
      const tookExceptions = new Set(world.google.goneWithExceptions.splice(0));
      for (const item of body.items ?? []) {
        const gone = item.status === 'cancelled' || item.deleted === true;
        const slot = `${calendarOrList}|${item.id}`;
        if (gone && tookExceptions.has(slot) && !world.deletedSlots.has(slot)) {
          world.unjudged.add(slot);
        }
        remember(world, calendarOrList, item.id, gone ? null : item, events !== null);
      }
      // A full events list (after a 410) says gone by leaving out: what it
      // does not name, it no longer has (one page here).
      if (events !== null && !url.searchParams.has('syncToken')) {
        const named = new Set((body.items ?? []).map((item) => item.id));
        for (const slot of world.told.keys()) {
          const [container = '', id = ''] = slot.split('|');
          if (container === calendarOrList && !named.has(id)) {
            remember(world, container, id, null, true);
          }
        }
      }
    } else if (body.id !== undefined) {
      remember(world, calendarOrList, body.id, json as GcalEvent, true);
    }
    return;
  }
  if (call.method === 'DELETE') {
    remember(world, target.container, target.id, null, true);
    if (target.key.startsWith('event:') && masterIdOf(target.id) === undefined) {
      toldGone(world, target.container, target.id);
      world.deletedSeries.add(target.key);
      world.deletedSlots.add(`${target.container}|${target.id}`);
    }
    return;
  }
  const destination =
    url.searchParams.get('destination') ?? url.searchParams.get('destinationTasklist');
  if (status === 200) {
    // Every answer about one event is kept, also one the client only
    // asked for (the fetch after a 412, a split-off series asking where
    // its source ends, a discard asking what Google has): laid under what
    // is queued for the event, or the row where nothing is.
    remember(world, destination ?? target.container, target.id, json as GcalEvent, true);
    if (url.searchParams.has('destination')) {
      // The event left its calendar: the answer to the move says so.
      world.told.set(`${target.container}|${target.id}`, { item: null, json: 'null' });
    }
  }
};

const makeWorld = (seed: number, google: FakeGoogle): World => {
  const random = seededRandom(seed);
  const world: World = {
    children: [],
    deletedSeries: new Set(),
    deletedSlots: new Set(),
    disturbed: new Set(),
    etagsAtMove: new Map(),
    google,
    intents: new Map(),
    network: { lost: 0, name: 'good', refused: 0 },
    nextWrites: [],
    random,
    removed: new Set(),
    retagged: new Set(),
    splitSources: new Map(),
    step: 0,
    stepLog: [],
    told: new Map(),
    trace: [],
    uncut: new Set(),
    unjudged: new Set(),
    vanished: new Set(),
    violations: [],
  };
  google.fault = (call) => {
    if (isListRead(call)) {
      return undefined;
    }
    const scripted = call.method === 'GET' ? undefined : world.nextWrites.shift();
    // Google deletes (and moves) a parent's subtasks with it: which they
    // are can only be read before it answers.
    const target = itemOf(call);
    world.children =
      target?.key.startsWith('task:') === true
        ? LISTS.flatMap((list) =>
            google.tasksIn(list).filter((task) => task.parent === target.id),
          ).map((task) => task.id)
        : [];
    const roll = random();
    const fault =
      scripted ??
      (roll < world.network.refused
        ? 'refused'
        : roll < world.network.refused + world.network.lost
          ? 'lost'
          : undefined);
    return fault;
  };
  google.onAnswer = (call, { json, lost, status }) => {
    world.stepLog.push(`${showCall(call)} → ${status}${lost ? ', the answer lost' : ''}`);
    if (call.method === 'PATCH' && status >= 200 && status < 300) {
      const patched = itemOf(call)?.key;
      if (patched?.startsWith('event:') === true) {
        world.retagged.add(patched);
      }
    }
    if (lost) {
      if (call.method !== 'GET' && status >= 200 && status < 300) {
        lostLanded(world, call);
      }
      return;
    }
    if (status >= 200 && status < 300) {
      learn(world, call, status, json);
      return;
    }
    if (call.method === 'GET' || status === 409 || status === 412 || status >= 500) {
      return;
    }
    const target = itemOf(call);
    const series = target === undefined ? undefined : seriesKeyOf(target.key);
    const explained =
      target !== undefined &&
      (status === 404 || status === 410) &&
      (touches(world.removed, target.key) ||
        // An occurrence's delete may follow its series' (the drain does
        // not order the two): the series took it.
        (call.method === 'DELETE' && series !== undefined && world.deletedSeries.has(series)));
    if (!explained) {
      world.violations.push(
        `${call.method} ${new URL(call.url).pathname} was refused with ${status}, but nothing ` +
          `removed ${target?.key ?? 'the item'} from Google: an op went before what it depends on`,
      );
    }
  };
  return world;
};

/** A write of ours landed with its answer lost: Google has changed under the client. */
const lostLanded = (world: World, call: FakeCall) => {
  const target = itemOf(call);
  if (target === undefined) {
    return;
  }
  const deletes = call.method === 'DELETE';
  const keys = [target.key];
  if (deletes || call.url.includes('/move')) {
    keys.push(...world.children.map(taskKey));
    for (const key of keys) {
      world.removed.add(key);
      if (deletes) {
        world.vanished.add(key);
      }
    }
  }
  for (const key of keys) {
    world.disturbed.add(key);
  }
};

const setIntent = (
  world: World,
  key: string,
  change: Partial<Omit<Intent & { kind: 'set' }, 'kind'>>,
) => {
  // Gone from Google behind the user's back: no later edit brings it back.
  if (touches(world.vanished, key)) {
    return;
  }
  const before = world.intents.get(key);
  const base = before?.kind === 'set' ? before : { container: undefined, fields: {} };
  world.intents.set(key, {
    container: change.container ?? base.container,
    fields: { ...base.fields, ...change.fields },
    kind: 'set',
  });
};

/** Another device touched the item: the user's last word on it no longer decides. */
const disturb = (world: World, key: string, removed: boolean) => {
  world.disturbed.add(key);
  world.intents.delete(key);
  if (removed) {
    world.removed.add(key);
    world.vanished.add(key);
  }
};

/** The user's last word on a series and on each of its occurrences no longer decides. */
const forgetSeries = (world: World, masterId: string) => {
  world.intents.delete(eventKey(masterId));
  for (const key of world.intents.keys()) {
    if (seriesKeyOf(key) === eventKey(masterId)) {
      world.intents.delete(key);
    }
  }
};

/** Another device touched a series: Google carries that onto its occurrences, or takes them. */
const disturbSeries = (world: World, masterId: string, removed: boolean) => {
  disturb(world, eventKey(masterId), removed);
  forgetSeries(world, masterId);
};

/**
 * The user acts on a series again whose delete still waits (a pull put
 * Google's copy back): deleting it is no longer their last word.
 */
const actsOn = (world: World, masterId: string) => {
  if (world.intents.get(eventKey(masterId))?.kind === 'deleted') {
    world.intents.delete(eventKey(masterId));
  }
};

/** The user's last word no longer names this field (the app derives it now). */
const dropIntentField = (world: World, key: string, field: string) => {
  const intent = world.intents.get(key);
  if (intent?.kind === 'set' && field in intent.fields) {
    const { [field]: _dropped, ...fields } = intent.fields;
    world.intents.set(key, { ...intent, fields });
  }
};

// ---- the checks ----

const readSnapshot = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const events = yield* sql`SELECT calendar_id, description, end_utc, etag, id,
    is_all_day, location, original_start_utc, recurrence, recurring_event_id, start_time_zone,
    start_utc, status, sync_status, title
    FROM events WHERE account_id = ${ACCOUNT_ID} ORDER BY calendar_id, id`.pipe(rowsOf(EventRow));
  const tasks = yield* sql`SELECT due_date, id, list_id, notes, parent_id, status,
    sync_status, title FROM tasks WHERE account_id = ${ACCOUNT_ID} ORDER BY list_id, id`.pipe(
    rowsOf(TaskRow),
  );
  const copies = yield* sql`SELECT id, list_id,
    json_extract(payload, '$.parentId') AS parent FROM task_copies
    WHERE account_id = ${ACCOUNT_ID} ORDER BY list_id, id`.pipe(rowsOf(CopyRow));
  const ops = yield* (yield* PendingOpRepo).listAll;
  return { copies, events, ops, tasks } satisfies Snapshot;
}).pipe(Effect.orDie);

/** 1: a pending row is a change still on its way, so a queued op holds it. */
const checkOwned = (world: World, snapshot: Snapshot) => {
  for (const row of snapshot.events) {
    if (
      row.sync_status === 'pending' &&
      !snapshot.ops.some((op) => ownsEvent(op, row.calendar_id, row.id))
    ) {
      world.violations.push(
        `event ${row.id} in ${row.calendar_id} is pending, but no queued op owns it`,
      );
    }
  }
  for (const row of snapshot.tasks) {
    const task = { id: row.id, parent: row.parent_id ?? undefined };
    if (
      row.sync_status === 'pending' &&
      !snapshot.ops.some((op) => ownsTask(op, row.list_id, task))
    ) {
      world.violations.push(
        `task ${row.id} in ${row.list_id} is pending, but no queued op owns it`,
      );
    }
  }
  // Google's copy of a task is kept only while a change of it waits: its
  // own, in whichever list, or a move of the task Google has it under.
  for (const copy of snapshot.copies) {
    if (
      !snapshot.ops.some(
        (op) =>
          !EVENT_KINDS.has(op.kind) &&
          op.kind !== 'calendarColor' &&
          (op.eventId === copy.id || (op.kind === 'moveTask' && op.eventId === copy.parent)),
      )
    ) {
      world.violations.push(
        `Google's copy of task ${copy.id} in ${copy.list_id} is kept, but no queued op holds the task`,
      );
    }
  }
};

/** Google's copy now, null when it has none (deleted, moved away). */
const googleNow = (world: World, container: string, id: string): GcalEvent | GcalTask | null => {
  if ((CALENDARS as ReadonlyArray<string>).includes(container)) {
    const event = world.google.eventOf(container, id);
    return event === undefined || event.status === 'cancelled' ? null : event;
  }
  return world.google.tasksIn(container).find((task) => task.id === id) ?? null;
};

/** Whether a queued op holds the event: its own, or its series' (a series op reaches every occurrence). */
const holdsEvent = (op: PendingOp, eventId: string): boolean =>
  EVENT_KINDS.has(op.kind) && (op.eventId === eventId || isOccurrenceOf(eventId, op.eventId));

/**
 * 3: a synced event row at Google's current etag has Google's content, and
 * whatever Google last told the client about an item no op holds — still
 * Google's copy — is what shows: after a discard, Google's version. An
 * occurrence shows by its exception row or, without one, by its master's
 * rule.
 */
const checkShown = (world: World, snapshot: Snapshot, views: Views) => {
  for (const row of snapshot.events) {
    const theirs = world.google.eventOf(row.calendar_id, row.id);
    if (
      row.sync_status !== 'synced' ||
      row.status === 'cancelled' ||
      theirs === undefined ||
      theirs.status === 'cancelled' ||
      theirs.etag !== row.etag ||
      // An exception shows the text a queued edit of its series carries
      // onto it, as Google will once that lands.
      (row.recurring_event_id !== null &&
        snapshot.ops.some((op) => op.eventId === row.recurring_event_id))
    ) {
      continue;
    }
    const fields = gcalEventFields(row.calendar_id, theirs);
    if (fields !== undefined && !sameFields(eventRowFields(row), fields)) {
      world.violations.push(
        `event ${row.id} in ${row.calendar_id} is synced at Google's etag ${row.etag} but shows ` +
          `${showFields(eventRowFields(row))}; Google has ${showFields(fields)}`,
      );
    }
  }
  for (const [slot, told] of world.told) {
    const [container = '', id = ''] = slot.split('|');
    if (JSON.stringify(googleNow(world, container, id)) !== told.json) {
      continue; // Google moved on since; a pull brings it
    }
    const isEvent = isCalendar(container);
    const parent =
      isEvent || told.item === null || !('parent' in told.item) ? undefined : told.item.parent;
    const held = snapshot.ops.some((op) =>
      isEvent
        ? holdsEvent(op, id)
        : op.eventId === id || (op.kind === 'moveTask' && op.eventId === parent),
    );
    if (held) {
      continue;
    }
    const task = isEvent
      ? undefined
      : snapshot.tasks.find((row) => row.list_id === container && row.id === id);
    const mine = isEvent ? views.client(container).get(id) : task && taskRowFields(task);
    const what = `${isEvent ? 'event' : 'task'} ${id} in ${container}`;
    const key = slot;
    if (told.item === null) {
      if (mine !== undefined) {
        staleOrBroken(
          world,
          key,
          `${what} still shows, though Google said it is gone and no op holds it`,
        );
      }
      continue;
    }
    const theirs = isEvent
      ? gcalEventFields(container, told.item)
      : gcalTaskFields(container, told.item);
    if (theirs === undefined) {
      continue;
    }
    if (mine === undefined) {
      staleOrBroken(
        world,
        key,
        `${what} does not show, though Google has it (and said so) and no op holds it`,
      );
      continue;
    }
    if (!sameFields(mine, theirs)) {
      staleOrBroken(
        world,
        key,
        `${what} shows ${showFields(mine)}, but Google said ${showFields(theirs)} and no op holds it`,
      );
    }
  }
};

/** A difference from Google, unless what the client shows there is not judged (World.unjudged). */
const staleOrBroken = (world: World, slotOrKey: string, message: string) => {
  const [container = '', id = ''] = slotOrKey.split('|');
  // An exception of a series a list reported gone: see World.unjudged.
  if (world.unjudged.has(`${container}|${masterIdOf(id) ?? ''}`)) {
    return;
  }
  world.violations.push(message);
};

/** 4 (parks): a conflict is parked only on an item someone else changed. */
const checkParks = (world: World, snapshot: Snapshot) => {
  for (const op of snapshot.ops) {
    const key = EVENT_KINDS.has(op.kind) ? eventKey(op.eventId) : taskKey(op.eventId);
    // See World.retagged.
    const series = seriesKeyOf(key);
    if (op.kind === 'delete' && series !== undefined && world.retagged.has(series)) {
      continue;
    }
    if (op.conflictAt !== undefined && !touches(world.disturbed, key)) {
      world.violations.push(`${describeOp(op)} parked a conflict, but nobody else changed ${key}`);
    }
  }
};

/**
 * A write on the etag an exception had before its series moved: whether
 * Google gives the exceptions new etags with `events.move` is not
 * recorded (the fake does, and says so). The app is safe either way (a
 * 412 fetches Google's version and lays the change over it, or asks), but
 * what the fake answers from there on is its own guess, so the sequence
 * ends there, judged up to that step and no further.
 */
const OFF_GROUND = 'on its etag from before its series moved';

/** The sequence is judged by what is recorded of Google only (see FakeGoogle.unverified). */
const checkRecorded = (world: World) => {
  for (const request of world.google.unverified.splice(0)) {
    if (request.includes(OFF_GROUND)) {
      world.offGround = request;
      continue;
    }
    world.violations.push(
      `the sequence left what is recorded of Google: ${request} (a step to leave out, not a bug)`,
    );
  }
};

const checkStep = (world: World, snapshot: Snapshot) => {
  checkOwned(world, snapshot);
  checkShown(world, snapshot, viewsOf(world.google, snapshot.events));
  checkParks(world, snapshot);
  checkRecorded(world);
};

/** 2: drained and pulled, the client shows what Google has, each series' occurrences included. */
const checkConverged = (world: World, snapshot: Snapshot, views: Views) => {
  for (const op of snapshot.ops) {
    world.violations.push(
      `never drained: ${describeOp(op)}${op.lastError ? ` — ${op.lastError}` : ''}`,
    );
  }
  const compare = (
    what: string,
    mine: ReadonlyMap<string, Fields>,
    theirs: ReadonlyMap<string, Fields>,
  ) => {
    const keyOf = (id: string) => `${what}|${id}`;
    for (const [id, fields] of theirs) {
      const shown = mine.get(id);
      if (shown === undefined) {
        staleOrBroken(
          world,
          keyOf(id),
          `${what}: Google has ${id} (${showFields(fields)}), the client does not`,
        );
      } else if (!sameFields(shown, fields)) {
        staleOrBroken(
          world,
          keyOf(id),
          `${what}: ${id} shows ${showFields(shown)}, Google has ${showFields(fields)}`,
        );
      }
    }
    for (const [id, fields] of mine) {
      if (!theirs.has(id)) {
        staleOrBroken(
          world,
          keyOf(id),
          `${what}: the client shows ${id} (${showFields(fields)}), Google does not`,
        );
      }
    }
  };
  for (const calendarId of CALENDARS) {
    compare(calendarId, views.client(calendarId), views.google(calendarId));
  }
  for (const listId of LISTS) {
    const theirs = new Map<string, Fields>();
    for (const task of world.google.tasksIn(listId)) {
      const fields = gcalTaskFields(listId, task);
      if (fields !== undefined) {
        theirs.set(task.id, fields);
      }
    }
    const mine = new Map(
      snapshot.tasks
        .filter((row) => row.list_id === listId)
        .map((row) => [row.id, taskRowFields(row)] as const),
    );
    compare(listId, mine, theirs);
  }
  for (const row of [...snapshot.events, ...snapshot.tasks]) {
    if (row.sync_status !== 'synced') {
      world.violations.push(`${row.id} is still ${row.sync_status} with the queue empty`);
    }
  }
};

/**
 * Whether the series this one was split from, or that one's own source,
 * may no longer end where the split started: another device touched it,
 * or its cut may have been undone (World.uncut).
 */
const sourceUnsettled = (world: World, key: string): boolean => {
  const seen = new Set<string>();
  let id = world.splitSources.get((seriesKeyOf(key) ?? key).slice('event:'.length));
  while (id !== undefined && !seen.has(id)) {
    if (world.disturbed.has(eventKey(id)) || world.uncut.has(id)) {
      return true;
    }
    seen.add(id);
    id = world.splitSources.get(id);
  }
  return false;
};

/**
 * 2 (intent): what the user did last to an item nobody else touched is
 * what Google has. An occurrence is there when
 * Google draws it, by an exception or by the rule.
 */
const checkIntents = (world: World, views: Views) => {
  for (const [key, intent] of world.intents) {
    const [kind = '', id = ''] = key.split(':');
    // A split-off series lands or goes with its source's cut.
    if (kind === 'event' && sourceUnsettled(world, key)) {
      continue;
    }
    const places: ReadonlyArray<{
      readonly container: string;
      readonly fields: Fields | undefined;
    }> =
      kind === 'event'
        ? CALENDARS.flatMap((calendarId) => {
            const fields = views.google(calendarId).get(id);
            return fields === undefined ? [] : [{ container: calendarId, fields }];
          })
        : LISTS.flatMap((listId) =>
            world.google
              .tasksIn(listId)
              .filter((task) => task.id === id)
              .map((task) => ({ container: listId, fields: gcalTaskFields(listId, task) })),
          );
    if (intent.kind === 'deleted') {
      if (places.length > 0) {
        staleOrBroken(
          world,
          key,
          `the user deleted ${key}, Google still has it in ${places[0]!.container}`,
        );
      }
      continue;
    }
    const place = places[0];
    if (place === undefined || places.length > 1) {
      staleOrBroken(world, key, `the user kept ${key}, Google has it ${places.length} times`);
      continue;
    }
    if (intent.container !== undefined && place.container !== intent.container) {
      staleOrBroken(
        world,
        key,
        `the user moved ${key} to ${intent.container}, Google has it in ${place.container}`,
      );
    }
    for (const [field, value] of Object.entries(intent.fields)) {
      if (place.fields?.[field] !== value) {
        staleOrBroken(
          world,
          key,
          `the user set ${key} ${field}=${JSON.stringify(value)}, Google has ` +
            `${JSON.stringify(place.fields?.[field])}`,
        );
      }
    }
  }
};

// ---- the steps ----

type Services = EventMutations | EventRepo | PendingOpRepo | SqlClient | SyncEngine;

interface Action {
  readonly label: string;
  readonly run: Effect.Effect<void, never, Services>;
}

/**
 * Runs a user action, then `onDone` with what it returned; a refusal the
 * app shows the user is no failure, a database error is.
 */
const attemptThen = <A, E extends { readonly _tag: string }>(
  world: World,
  effect: Effect.Effect<A, E, Services>,
  onDone: (value: A) => Effect.Effect<void, never, Services>,
): Effect.Effect<void, never, Services> =>
  Effect.flatMap(Effect.result(effect), (result) => {
    if (Result.isSuccess(result)) {
      return onDone(result.success);
    }
    return Effect.sync(() => {
      const tag = result.failure._tag;
      world.trace.push(`      refused: ${tag}`);
      if (tag === 'SqlError') {
        world.violations.push(`the database refused a user action: ${failureText(result.failure)}`);
      }
    });
  });

const attempt = <A, E extends { readonly _tag: string }>(
  world: World,
  effect: Effect.Effect<A, E, Services>,
  onDone: (value: A) => void,
): Effect.Effect<void, never, Services> =>
  attemptThen(world, effect, (value) => Effect.sync(() => onDone(value)));

/**
 * The items whose queued ops a step removed or added: a discard's, a
 * keep-theirs'. A task move carried its subtasks, so undoing it is the
 * user's last word on where they are too.
 */
const forgetChanged = (world: World, before: ReadonlyArray<PendingOp>) =>
  Effect.map(readSnapshot, (after) => {
    const ids = new Set(after.ops.map((op) => op.id));
    const was = new Set(before.map((op) => op.id));
    // A move given up after it was sent stays queued while Google cannot
    // be asked whether it landed (PendingOp.discarded): where the item
    // ends is Google's word then, not the user's last.
    const givenUp = new Set(
      before.filter((entry) => entry.discarded !== true).map((entry) => entry.id),
    );
    for (const op of [
      ...before.filter((entry) => !ids.has(entry.id)),
      ...after.ops.filter((entry) => !was.has(entry.id)),
      ...after.ops.filter((entry) => entry.discarded === true && givenUp.has(entry.id)),
    ]) {
      if (!EVENT_KINDS.has(op.kind)) {
        world.intents.delete(taskKey(op.eventId));
        if (op.kind === 'moveTask') {
          for (const row of after.tasks) {
            if (row.parent_id === op.eventId) {
              world.intents.delete(taskKey(row.id));
            }
          }
        }
        continue;
      }
      // A series' change undone takes back what it did to its occurrences
      // (text it carried, exceptions it dropped), and the series a
      // this-and-following edit split off goes or stays with its cut.
      forgetSeries(world, op.eventId);
      world.uncut.add(op.eventId);
    }
  });

const isTemp = (id: string): boolean => id.startsWith('local-');

/** One occurrence of a series, as updateRecurring and deleteRecurring name it. */
const occurrenceAt = (entry: ClientSeries, originalStartUtc: number) => ({
  accountId: ACCOUNT_ID,
  calendarId: entry.master.calendar_id,
  masterId: entry.master.id,
  originalStartUtc,
});

/** The occurrences after a series' first: at the first, "this and following" is an edit of all events. */
const afterFirst = (entry: ClientSeries): ReadonlyArray<Occurrence> =>
  entry.occurrences.filter((occurrence) => occurrence.slot > entry.master.start_utc);

/** An event time two hours on, as a PATCH sends it. */
const twoHoursLater = (time: GcalEvent['start']) => ({
  dateTime: iso(Date.parse(time?.dateTime ?? '') + 2 * HOUR),
});

/** The rules a step gives a series; `lines: null` is "does not repeat". */
const RULES: ReadonlyArray<{
  readonly label: string;
  readonly lines: ReadonlyArray<string> | null;
}> = [
  { label: 'daily, eight times', lines: ['RRULE:FREQ=DAILY;COUNT=8'] },
  { label: 'every other day, four times', lines: ['RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4'] },
  { label: 'does not repeat', lines: null },
];

/** Google's copy of a series wherever it is, as the expansion reads it, with its exceptions. */
const googleSeries = (world: World, masterId: string) =>
  CALENDARS.flatMap((calendarId) => {
    const event = world.google.eventOf(calendarId, masterId);
    const record =
      event === undefined || event.status === 'cancelled'
        ? null
        : mapGcalEvent(event, {
            accountId: ACCOUNT_ID,
            calendarId,
            defaultTimeZone: 'UTC',
            syncedAt: 0,
          });
    return record === null
      ? []
      : [
          {
            exceptions: world.google.exceptionsOf(calendarId, masterId),
            master: recurrenceMasterOf(record),
            startUtc: record.startUtc,
          },
        ];
  });

/**
 * Whether the rule would draw a slot again at which Google's own rule
 * dropped an exception: Google then shows a plain occurrence there, and
 * what its list reports for it is not recorded.
 */
const redrawsDropped = (
  world: World,
  master: EventRow,
  lines: ReadonlyArray<string> | null,
): boolean =>
  lines !== null &&
  googleSeries(world, master.id).some((theirs) =>
    theirs.exceptions.some((exception) => {
      const slot = slotOfId(exception.id);
      return (
        slot !== undefined &&
        exception.status === 'cancelled' &&
        !drawsAt(theirs.master, slot) &&
        drawsAt(ruleMaster(master, lines), slot)
      );
    }),
  );

/**
 * Whether one of the series' exception rows still has the etag it had
 * when the series moved, and Google's copy another: the move's answer
 * names the master's new etag only, and whether Google gives the
 * exceptions new ones (the fake does) is not recorded. Until a pull
 * brings their copies, nothing that sends such an etag is done to the
 * series.
 */
const movedSincePulled = (world: World, series: ClientSeries): boolean =>
  series.overrides.some(
    (row) =>
      row.etag !== null &&
      world.etagsAtMove.get(row.id) === row.etag &&
      world.google.eventOf(row.calendar_id, row.id)?.etag !== row.etag,
  );

/** Whether Google holds the occurrence cancelled: what a PATCH of it does is not recorded. */
const cancelledOnGoogle = (world: World, occurrenceId: string): boolean =>
  CALENDARS.some(
    (calendarId) => world.google.eventOf(calendarId, occurrenceId)?.status === 'cancelled',
  );

/**
 * Whether a queued change of one of the series' occurrences waits on a
 * version of that occurrence the client has not seen: Google holds an
 * exception with another etag than the change knows. A pull while the
 * series moves hands the change that etag, the source calendar's, and
 * whether it holds once the move landed is not recorded (the fake gives
 * the exceptions new ones, and the change is refused once, then laid over
 * Google's version). Such a series is not moved until a pull brought it.
 */
const unseenOccurrenceNews = (world: World, snapshot: Snapshot, masterId: string): boolean =>
  snapshot.ops.some((op) => {
    const theirs = isOccurrenceOf(op.eventId, masterId)
      ? world.google.eventOf(op.calendarId, op.eventId)?.etag
      : undefined;
    return theirs !== undefined && theirs !== (op.beforePayload?.etag ?? undefined);
  });

/** The one of two calendars (or lists) that is not `current`. */
const otherOf = <A extends string>(all: ReadonlyArray<A>, current: string): A =>
  all.find((entry) => entry !== current)!;

const userActions = (
  world: World,
  snapshot: Snapshot,
  mutations: EventMutationsShape,
): Record<string, () => Action | undefined> => {
  const { random, step } = world;
  // A series' rows take their own steps: the app refuses a plain edit or
  // delete of one, and a move takes the whole series.
  const singles = snapshot.events.filter(isSingle);
  const allSeries = clientSeries(snapshot.events);
  const movable = [
    ...singles,
    ...allSeries
      .map((entry) => entry.master)
      .filter((master) => !unseenOccurrenceNews(world, snapshot, master.id)),
  ];
  // What a step does to a series or an occurrence may send an exception's
  // etag (see movedSincePulled).
  const series = allSeries.filter((entry) => !movedSincePulled(world, entry));
  return {
    changeRule: () => {
      const entry = pick(random, series);
      if (!entry) {
        return undefined;
      }
      const { master } = entry;
      const current = recurrenceOf(master).join('\n');
      const rule = pick(
        random,
        RULES.filter(
          (candidate) =>
            (candidate.lines ?? []).join('\n') !== current &&
            !redrawsDropped(world, master, candidate.lines),
        ),
      );
      if (!rule) {
        return undefined;
      }
      return {
        label: `user changes the rule of ${master.id} (${master.calendar_id}): ${rule.label}`,
        run: attempt(
          world,
          mutations.updateRecurring({
            ...occurrenceAt(entry, entry.occurrences[0]?.slot ?? master.start_utc),
            changes: { recurrence: rule.lines },
            scope: 'series',
          }),
          () => {
            setIntent(world, eventKey(master.id), {
              fields: { repeat: (rule.lines ?? []).join('\n') },
            });
            // A rule that draws past a cut again undoes it, and the app
            // then takes the series split off there back.
            world.uncut.add(master.id);
            // An exception the new rule still draws stays as it is, a
            // cancelled one cancelled; the others go with their slots.
            const drawn = (id: string) => {
              const slot = slotOfId(id);
              return (
                rule.lines !== null &&
                slot !== undefined &&
                drawsAt(ruleMaster(master, rule.lines), slot)
              );
            };
            for (const [key, intent] of world.intents) {
              const id = key.slice('event:'.length);
              const stays =
                intent.kind === 'set' ||
                entry.overrides.some((row) => row.id === id && row.status === 'cancelled');
              if (seriesKeyOf(key) === eventKey(master.id) && !(stays && drawn(id))) {
                world.intents.delete(key);
              }
            }
          },
        ),
      };
    },
    completeTask: () => {
      const row = pick(random, snapshot.tasks);
      if (!row) {
        return undefined;
      }
      const status = row.status === 'completed' ? 'needsAction' : 'completed';
      return {
        label: `user marks task ${row.id} (${row.list_id}) ${status}`,
        run: attempt(
          world,
          mutations.completeTask({
            accountId: ACCOUNT_ID,
            status,
            taskId: row.id,
            taskListId: row.list_id,
          }),
          () => {
            if (!isTemp(row.id)) {
              setIntent(world, taskKey(row.id), { fields: { status } });
            }
          },
        ),
      };
    },
    createEvent: () => {
      const calendarId = pick(random, CALENDARS)!;
      const startUtc = START + (8 + (step % 5)) * DAY + 10 * HOUR;
      const title = `New ${step}`;
      return {
        label: `user creates "${title}" in ${calendarId}`,
        run: attempt(
          world,
          mutations.createEvent({
            accountId: ACCOUNT_ID,
            calendarId,
            endUtc: startUtc + HOUR,
            isAllDay: false,
            startTimeZone: 'UTC',
            startUtc,
            title,
          }),
          (record) => {
            world.trace.push(`      → ${record.id}`);
            setIntent(world, eventKey(record.id), {
              container: calendarId,
              fields: { end: String(startUtc + HOUR), start: String(startUtc), title },
            });
          },
        ),
      };
    },
    createSeries: () => {
      // A few at a time: the sequence is about what happens to them.
      if (allSeries.length >= 3) {
        return undefined;
      }
      const calendarId = pick(random, CALENDARS)!;
      const startUtc = START + (3 + (step % 6)) * DAY + 3 * HOUR;
      const title = `Series ${step}`;
      const recurrence = ['RRULE:FREQ=DAILY;COUNT=5'];
      return {
        label: `user creates the series "${title}" in ${calendarId} (daily, five times)`,
        run: attempt(
          world,
          mutations.createEvent({
            accountId: ACCOUNT_ID,
            calendarId,
            endUtc: startUtc + HOUR,
            isAllDay: false,
            recurrence,
            startTimeZone: 'UTC',
            startUtc,
            title,
          }),
          (record) => {
            world.trace.push(`      → ${record.id}`);
            setIntent(world, eventKey(record.id), {
              container: calendarId,
              fields: {
                end: String(startUtc + HOUR),
                repeat: recurrence.join('\n'),
                start: String(startUtc),
                title,
              },
            });
          },
        ),
      };
    },
    createTask: () => {
      const taskListId = pick(random, LISTS)!;
      const title = `Task ${step}`;
      return {
        label: `user creates task "${title}" in ${taskListId}`,
        run: attempt(
          world,
          mutations.createTask({
            accountId: ACCOUNT_ID,
            dueDate: `2026-09-${String(10 + (step % 15)).padStart(2, '0')}`,
            taskListId,
            title,
          }),
          (record) => world.trace.push(`      → ${record.id}`),
        ),
      };
    },
    deleteEvent: () => {
      const row = pick(random, singles);
      if (!row) {
        return undefined;
      }
      return {
        label: `user deletes ${row.id} (${row.calendar_id})`,
        run: attempt(
          world,
          mutations.deleteEvent({
            accountId: ACCOUNT_ID,
            calendarId: row.calendar_id,
            eventId: row.id,
          }),
          () => world.intents.set(eventKey(row.id), { kind: 'deleted' }),
        ),
      };
    },
    deleteOccurrence: () => {
      const entry = pick(
        random,
        series.filter((candidate) => candidate.occurrences.length > 0),
      );
      const occurrence = entry && pick(random, entry.occurrences);
      if (!entry || !occurrence) {
        return undefined;
      }
      return {
        label: `user deletes the occurrence ${occurrence.id} (${entry.master.calendar_id})`,
        run: attempt(
          world,
          mutations.deleteRecurring({ ...occurrenceAt(entry, occurrence.slot), scope: 'instance' }),
          () => {
            actsOn(world, entry.master.id);
            world.intents.set(eventKey(occurrence.id), { kind: 'deleted' });
          },
        ),
      };
    },
    deleteSeries: () => {
      const entry = pick(random, series);
      if (!entry) {
        return undefined;
      }
      const { master } = entry;
      return {
        label: `user deletes the series ${master.id} (${master.calendar_id})`,
        run: attempt(
          world,
          mutations.deleteRecurring({ ...occurrenceAt(entry, master.start_utc), scope: 'series' }),
          () => {
            forgetSeries(world, master.id);
            world.intents.set(eventKey(master.id), { kind: 'deleted' });
          },
        ),
      };
    },
    deleteTask: () => {
      const row = pick(random, snapshot.tasks);
      if (!row) {
        return undefined;
      }
      const subtasks = snapshot.tasks.filter(
        (task) => task.list_id === row.list_id && task.parent_id === row.id,
      );
      return {
        label: `user deletes task ${row.id} (${row.list_id})${subtasks.length > 0 ? ` with ${subtasks.map((task) => task.id).join(', ')}` : ''}`,
        run: attempt(
          world,
          mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: row.id, taskListId: row.list_id }),
          () => {
            for (const task of [row, ...subtasks]) {
              if (!isTemp(task.id)) {
                world.intents.set(taskKey(task.id), { kind: 'deleted' });
              }
            }
          },
        ),
      };
    },
    discard: () => {
      const op = pick(random, snapshot.ops);
      if (!op) {
        return undefined;
      }
      return {
        label: `user discards ${describeOp(op)}`,
        run: Effect.andThen(
          Effect.orDie(mutations.discardPendingOp(op.id)),
          forgetChanged(world, snapshot.ops),
        ),
      };
    },
    editEvent: () => {
      const row = pick(random, singles);
      if (!row) {
        return undefined;
      }
      const field = pick(random, ['title', 'location', 'description', 'time'] as const)!;
      const text = `${field} ${step}`;
      const [changes, fields] =
        field === 'time'
          ? [
              { endUtc: row.end_utc + HOUR, startUtc: row.start_utc + HOUR },
              { end: String(row.end_utc + HOUR), start: String(row.start_utc + HOUR) },
            ]
          : [{ [field]: text }, { [field]: text }];
      return {
        label: `user edits ${row.id} (${row.calendar_id}): ${showFields(fields)}`,
        run: attempt(
          world,
          mutations.updateEvent({
            accountId: ACCOUNT_ID,
            calendarId: row.calendar_id,
            changes,
            eventId: row.id,
          }),
          () => setIntent(world, eventKey(row.id), { fields }),
        ),
      };
    },
    editFollowing: () => {
      const entry = pick(
        random,
        series.filter((candidate) => afterFirst(candidate).length > 0),
      );
      const occurrence = entry && pick(random, afterFirst(entry));
      if (!entry || !occurrence) {
        return undefined;
      }
      const { master } = entry;
      const title = `following ${step}`;
      return {
        label: `user renames ${master.id} (${master.calendar_id}) "${title}" from ${occurrence.id} on`,
        run: attemptThen(
          world,
          mutations.updateRecurring({
            ...occurrenceAt(entry, occurrence.slot),
            changes: { title },
            scope: 'following',
          }),
          () =>
            Effect.map(readSnapshot, (after) => {
              actsOn(world, master.id);
              // From there on the old series draws nothing, whatever it
              // drew or the user had made of an occurrence; the app
              // writes its new end into the rule.
              for (const key of [
                ...entry.occurrences.map((drawn) => eventKey(drawn.id)),
                ...world.intents.keys(),
              ]) {
                const slot = slotOfId(key.slice('event:'.length));
                if (
                  seriesKeyOf(key) === eventKey(master.id) &&
                  slot !== undefined &&
                  slot >= occurrence.slot
                ) {
                  world.intents.set(key, { kind: 'deleted' });
                }
              }
              dropIntentField(world, eventKey(master.id), 'repeat');
              // The new series starts at the occurrence's slot.
              const known = new Set(snapshot.events.map((row) => row.id));
              const split = after.events.find(
                (row) =>
                  !known.has(row.id) &&
                  row.calendar_id === master.calendar_id &&
                  row.recurring_event_id === null,
              );
              if (split) {
                world.trace.push(`      → ${split.id}`);
                world.splitSources.set(split.id, master.id);
                setIntent(world, eventKey(split.id), {
                  container: master.calendar_id,
                  fields: {
                    end: String(occurrence.slot + master.end_utc - master.start_utc),
                    start: String(occurrence.slot),
                    title,
                  },
                });
              }
            }),
        ),
      };
    },
    editOccurrence: () => {
      const entry = pick(
        random,
        series.filter((candidate) => candidate.occurrences.length > 0),
      );
      const occurrence = entry && pick(random, entry.occurrences);
      if (!entry || !occurrence || cancelledOnGoogle(world, occurrence.id)) {
        return undefined;
      }
      const field = pick(random, ['title', 'location', 'description', 'time'] as const)!;
      const text = `${field} ${step}`;
      const [changes, fields] =
        field === 'time'
          ? [
              { endUtc: occurrence.end + HOUR, startUtc: occurrence.start + HOUR },
              { end: String(occurrence.end + HOUR), start: String(occurrence.start + HOUR) },
            ]
          : [{ [field]: text }, { [field]: text }];
      return {
        label: `user edits the occurrence ${occurrence.id} (${entry.master.calendar_id}): ${showFields(fields)}`,
        run: attempt(
          world,
          mutations.updateRecurring({
            ...occurrenceAt(entry, occurrence.slot),
            changes,
            scope: 'instance',
          }),
          () => {
            actsOn(world, entry.master.id);
            setIntent(world, eventKey(occurrence.id), { fields });
          },
        ),
      };
    },
    editSeries: () => {
      const entry = pick(random, series);
      if (!entry) {
        return undefined;
      }
      const { master } = entry;
      const field = pick(random, ['title', 'location', 'description', 'time'] as const)!;
      const text = `${field} ${step}`;
      const [changes, fields] =
        field === 'time'
          ? [
              { endUtc: master.end_utc + HOUR, startUtc: master.start_utc + HOUR },
              { end: String(master.end_utc + HOUR), start: String(master.start_utc + HOUR) },
            ]
          : [{ [field]: text }, { [field]: text }];
      return {
        label: `user edits all events of ${master.id} (${master.calendar_id}): ${showFields(fields)}`,
        run: attempt(
          world,
          mutations.updateRecurring({
            ...occurrenceAt(entry, master.start_utc),
            changes,
            scope: 'series',
          }),
          () => {
            setIntent(world, eventKey(master.id), { fields });
            if (field === 'time') {
              // The app moves a rule's end with its occurrences.
              dropIntentField(world, eventKey(master.id), 'repeat');
              // No slot is drawn where it was: Google cancels every
              // exception, and what the user made of an occurrence goes.
              for (const key of world.intents.keys()) {
                if (seriesKeyOf(key) === eventKey(master.id)) {
                  world.intents.delete(key);
                }
              }
              return;
            }
            // Google copies a series' changed text onto every exception:
            // the later word on that field, the user's too.
            for (const [key, intent] of world.intents) {
              if (seriesKeyOf(key) === eventKey(master.id) && intent.kind === 'set') {
                world.intents.set(key, { ...intent, fields: { ...intent.fields, ...fields } });
              }
            }
          },
        ),
      };
    },
    editTask: () => {
      const row = pick(random, snapshot.tasks);
      if (!row) {
        return undefined;
      }
      const field = pick(random, ['title', 'notes', 'due'] as const)!;
      const value =
        field === 'due'
          ? `2026-09-${String(10 + (step % 15)).padStart(2, '0')}`
          : `${field} ${step}`;
      return {
        label: `user edits task ${row.id} (${row.list_id}): ${field}=${JSON.stringify(value)}`,
        run: attempt(
          world,
          mutations.updateTask({
            accountId: ACCOUNT_ID,
            changes: field === 'due' ? { dueDate: value } : { [field]: value },
            taskId: row.id,
            taskListId: row.list_id,
          }),
          () => {
            if (!isTemp(row.id)) {
              setIntent(world, taskKey(row.id), { fields: { [field]: value } });
            }
          },
        ),
      };
    },
    moveEvent: () => {
      const row = pick(random, movable);
      if (!row) {
        return undefined;
      }
      const target = otherOf(CALENDARS, row.calendar_id);
      return {
        label: `user moves ${row.id} from ${row.calendar_id} to ${target}`,
        run: attempt(
          world,
          mutations.moveEvent({
            accountId: ACCOUNT_ID,
            calendarId: row.calendar_id,
            eventId: row.id,
            target: { accountId: ACCOUNT_ID, calendarId: target },
          }),
          () => {
            setIntent(world, eventKey(row.id), { container: target });
            for (const override of snapshot.events) {
              if (override.recurring_event_id === row.id && override.etag !== null) {
                world.etagsAtMove.set(override.id, override.etag);
              }
            }
            // And the exceptions a queued change of the series holds off
            // the table: given up, it puts them back with these etags.
            for (const op of snapshot.ops) {
              for (const copy of op.eventId === row.id ? (op.beforeOverrides ?? []) : []) {
                if (copy.etag !== null) {
                  world.etagsAtMove.set(copy.id, copy.etag);
                }
              }
            }
          },
        ),
      };
    },
    moveTask: () => {
      const row = pick(random, snapshot.tasks);
      if (!row) {
        return undefined;
      }
      const target = otherOf(LISTS, row.list_id);
      const retitle = random() < 0.3;
      const title = retitle ? `moved ${step}` : row.title;
      const subtasks = snapshot.tasks.filter(
        (task) => task.list_id === row.list_id && task.parent_id === row.id,
      );
      return {
        label: `user moves task ${row.id} from ${row.list_id} to ${target}${retitle ? `, retitled "${title}"` : ''}`,
        run: attempt(
          world,
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: row.due_date ?? '', notes: row.notes ?? undefined, title },
            target: { accountId: ACCOUNT_ID, taskListId: target },
            taskId: row.id,
            taskListId: row.list_id,
          }),
          () => {
            if (!isTemp(row.id)) {
              setIntent(world, taskKey(row.id), {
                container: target,
                fields: retitle ? { parent: '', title } : { parent: '' },
              });
            }
            for (const task of subtasks) {
              if (!isTemp(task.id)) {
                setIntent(world, taskKey(task.id), { container: target });
              }
            }
          },
        ),
      };
    },
    resolve: () => {
      const op = pick(
        random,
        snapshot.ops.filter((entry) => entry.conflictAt !== undefined),
      );
      if (!op) {
        return undefined;
      }
      const choice = random() < 0.5 ? 'mine' : 'theirs';
      return {
        label: `user keeps ${choice} on ${describeOp(op)}`,
        run: Effect.andThen(
          attempt(world, mutations.resolveConflict({ choice, opId: op.id }), () => undefined),
          choice === 'theirs' ? forgetChanged(world, snapshot.ops) : Effect.void,
        ),
      };
    },
  };
};

const NETWORKS = [
  { lost: 0, name: 'good', refused: 0 },
  { lost: 0.25, name: 'flaky', refused: 0.25 },
  { lost: 0, name: 'down', refused: 1 },
] as const;

/** Moves the client's clock and the fake's together (task `updated` stamps). */
const tick = (world: World, ms: number) =>
  Effect.suspend(() => {
    world.google.now += ms;
    return TestClock.adjust(`${ms} millis`);
  });

const worldActions = (
  world: World,
  snapshot: Snapshot,
  mutations: EventMutationsShape,
  engine: SyncEngineShape,
): Record<string, () => Action | undefined> => {
  const { google, random, step } = world;
  const eventsOnGoogle = () =>
    CALENDARS.flatMap((calendarId) =>
      google.eventsOf(calendarId).map((event) => ({ calendarId, event })),
    );
  // Single events take a raw write; a series and its occurrences take
  // Google's own semantics (the fake's server-side writes).
  const liveEvents = () =>
    eventsOnGoogle().filter(
      ({ event }) => event.recurringEventId === undefined && !event.recurrence?.length,
    );
  const liveSeries = () =>
    eventsOnGoogle().filter(
      ({ event }) => event.recurringEventId === undefined && (event.recurrence?.length ?? 0) > 0,
    );
  /** A series another device may change an occurrence of, and one of the occurrences Google draws. */
  const anOccurrence = () => {
    const series = pick(random, liveSeries());
    // One a queued change holds while its series moves: see
    // unseenOccurrenceNews.
    const moving = snapshot.ops.some((op) => op.kind === 'move' && op.eventId === series?.event.id);
    const instance =
      series &&
      pick(
        random,
        google
          .instancesOf(series.calendarId, series.event.id, WINDOW_FROM, WINDOW_TO)
          .filter((one) => !(moving && snapshot.ops.some((op) => op.eventId === one.id))),
      );
    return series && instance ? { calendarId: series.calendarId, instance } : undefined;
  };
  const liveTasks = () =>
    LISTS.flatMap((listId) => google.tasksIn(listId).map((task) => ({ listId, task })));
  const drain = (fault: FakeFault | undefined): Action => ({
    label: `drain${fault === undefined ? '' : `, the first write ${fault === 'lost' ? 'lands but its answer is lost' : 'is refused (503)'}`} (network ${world.network.name})`,
    run: Effect.suspend(() => {
      if (fault !== undefined) {
        world.nextWrites.push(fault);
      }
      return Effect.ensuring(
        mutations.processPendingOps,
        Effect.sync(() => {
          world.nextWrites.length = 0;
        }),
      );
    }),
  });
  return {
    drain: () => drain(undefined),
    drainLost: () => drain('lost'),
    drainRefused: () => drain('refused'),
    expireTokens: () => {
      const calendarId = pick(random, CALENDARS)!;
      return {
        label: `Google expires the sync tokens of ${calendarId} (410: a full pass next)`,
        run: Effect.sync(() => google.expireSyncTokens(calendarId)),
      };
    },
    network: () => {
      const next = pick(random, NETWORKS)!;
      return {
        label: `the network turns ${next.name}`,
        run: Effect.sync(() => {
          world.network = next;
        }),
      };
    },
    otherDeleteEvent: () => {
      const target = pick(random, liveEvents());
      if (!target) {
        return undefined;
      }
      return {
        label: `another device deletes ${target.event.id} (${target.calendarId})`,
        run: Effect.sync(() => {
          google.cancelEvent(target.calendarId, target.event.id);
          disturb(world, eventKey(target.event.id), true);
        }),
      };
    },
    otherDeleteOccurrence: () => {
      const target = anOccurrence();
      // A PATCH of ours that goes without an etag would meet the cancelled
      // occurrence, which is not recorded (see cancelledOnGoogle): one on
      // its way without one, or parked, which keep-mine sends without.
      if (
        !target ||
        snapshot.ops.some(
          (op) =>
            op.eventId === target.instance.id &&
            op.kind === 'update' &&
            (op.baseEtag === undefined || op.conflictAt !== undefined),
        )
      ) {
        return undefined;
      }
      return {
        label: `another device deletes the occurrence ${target.instance.id} (${target.calendarId})`,
        run: Effect.sync(() => {
          google.deleteEventServerSide(target.calendarId, target.instance.id);
          disturb(world, eventKey(target.instance.id), true);
        }),
      };
    },
    otherDeleteSeries: () => {
      const target = pick(random, liveSeries());
      if (!target) {
        return undefined;
      }
      return {
        label: `another device deletes the series ${target.event.id} (${target.calendarId})`,
        run: Effect.sync(() => {
          google.deleteEventServerSide(target.calendarId, target.event.id);
          disturbSeries(world, target.event.id, true);
        }),
      };
    },
    otherDeleteTask: () => {
      const target = pick(random, liveTasks());
      if (!target) {
        return undefined;
      }
      return {
        label: `another device deletes task ${target.task.id} (${target.listId})`,
        run: Effect.sync(() => {
          // Google deletes a parent's subtasks with it.
          for (const task of google.tasksIn(target.listId)) {
            if (task.parent === target.task.id) {
              google.deleteTaskServerSide(target.listId, task.id);
              disturb(world, taskKey(task.id), true);
            }
          }
          google.deleteTaskServerSide(target.listId, target.task.id);
          disturb(world, taskKey(target.task.id), true);
        }),
      };
    },
    otherEditEvent: () => {
      const target = pick(random, liveEvents());
      if (!target) {
        return undefined;
      }
      const summary = `elsewhere ${step}`;
      return {
        label: `another device renames ${target.event.id} (${target.calendarId}) "${summary}"`,
        run: Effect.sync(() => {
          google.putEvent(target.calendarId, { ...target.event, summary });
          disturb(world, eventKey(target.event.id), false);
        }),
      };
    },
    otherEditOccurrence: () => {
      const target = anOccurrence();
      if (!target) {
        return undefined;
      }
      const { instance } = target;
      const moves = random() < 0.4;
      const summary = `elsewhere ${step}`;
      return {
        label: `another device ${moves ? 'moves' : 'renames'} the occurrence ${instance.id} (${target.calendarId})${moves ? ' two hours later' : ` "${summary}"`}`,
        run: Effect.sync(() => {
          google.patchEventServerSide(
            target.calendarId,
            instance.id,
            moves
              ? { end: twoHoursLater(instance.end), start: twoHoursLater(instance.start) }
              : { summary },
          );
          disturb(world, eventKey(instance.id), false);
        }),
      };
    },
    otherEditSeries: () => {
      const target = pick(random, liveSeries());
      if (!target) {
        return undefined;
      }
      const summary = `elsewhere ${step}`;
      return {
        label: `another device renames the series ${target.event.id} (${target.calendarId}) "${summary}"`,
        run: Effect.sync(() => {
          google.patchEventServerSide(target.calendarId, target.event.id, { summary });
          disturbSeries(world, target.event.id, false);
        }),
      };
    },
    otherEditTask: () => {
      const target = pick(random, liveTasks());
      if (!target) {
        return undefined;
      }
      const stored = google.taskOf(target.listId, target.task.id)!;
      const completes = random() < 0.3;
      const changed: GcalTask = completes
        ? { ...stored, status: stored.status === 'completed' ? 'needsAction' : 'completed' }
        : { ...stored, title: `elsewhere ${step}` };
      return {
        label: `another device ${completes ? `marks task ${target.task.id} ${changed.status}` : `renames task ${target.task.id} "${changed.title}"`} (${target.listId})`,
        run: Effect.sync(() => {
          google.putTask(target.listId, changed);
          disturb(world, taskKey(target.task.id), false);
        }),
      };
    },
    pull: () => ({
      label: `sync pass: push, then pull (network ${world.network.name})`,
      run: engine.syncAll,
    }),
    syncNow: () => ({
      label: `the app comes back: retry now, push, pull (network ${world.network.name})`,
      run: engine.syncNow,
    }),
    wait: () => {
      const minutes = 1 + Math.floor(random() * 45);
      return {
        label: `${minutes} minutes pass`,
        run: tick(world, minutes * MINUTE),
      };
    },
  };
};

const WEIGHTS: ReadonlyArray<readonly [string, number]> = [
  ['editEvent', 12],
  ['createEvent', 4],
  ['deleteEvent', 5],
  ['moveEvent', 6],
  ['createSeries', 3],
  ['editOccurrence', 8],
  ['deleteOccurrence', 4],
  ['editSeries', 6],
  ['changeRule', 3],
  ['editFollowing', 3],
  ['deleteSeries', 2],
  ['editTask', 8],
  ['completeTask', 4],
  ['createTask', 4],
  ['deleteTask', 4],
  ['moveTask', 5],
  ['discard', 12],
  ['resolve', 5],
  ['drain', 6],
  ['drainLost', 5],
  ['drainRefused', 3],
  ['pull', 7],
  ['syncNow', 2],
  ['wait', 4],
  ['network', 4],
  ['otherEditEvent', 3],
  ['otherDeleteEvent', 1],
  ['otherEditSeries', 2],
  ['otherEditOccurrence', 2],
  ['otherDeleteOccurrence', 1],
  ['otherDeleteSeries', 1],
  ['otherEditTask', 3],
  ['otherDeleteTask', 1],
  ['expireTokens', 1],
];
const TOTAL_WEIGHT = WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0);

const chooseAction = (world: World, actions: Record<string, () => Action | undefined>): Action => {
  let roll = world.random() * TOTAL_WEIGHT;
  const [name] = WEIGHTS.find(([, weight]) => (roll -= weight) < 0) ?? WEIGHTS[0]!;
  return actions[name]?.() ?? actions['drain']!()!;
};

// ---- one sequence ----

const report = (seed: number, world: World, snapshot: Snapshot | undefined): Error =>
  new Error(
    [
      `queue sequence ${seed} broke at step ${world.step}:`,
      ...world.violations.map((violation) => `  ✗ ${violation}`),
      '',
      `replay: QUEUE_SEQUENCE_SEED=${seed} pnpm exec vp test run packages/sync/src/queueSequence.test.ts`,
      'sequence:',
      ...world.trace,
      'requests in that step:',
      ...world.stepLog.map((line) => `  ${line}`),
      'queue after it:',
      ...(snapshot?.ops ?? []).map((op) => `  ${describeOp(op)}`),
    ].join('\n'),
  );

const runSequence = (seed: number) => {
  const google = newFake();
  const world = makeWorld(seed, google);
  return Effect.gen(function* () {
    const mutations = yield* EventMutations;
    const engine = yield* SyncEngine;
    yield* TestClock.setTime(START);
    yield* (yield* AccountRepo)
      .upsert(
        Account.make({
          contactsEnabled: false,
          createdAt: 1,
          email: EMAIL,
          id: ACCOUNT_ID,
          provider: 'google',
          status: 'ok',
          tasksEnabled: true,
        }),
      )
      .pipe(Effect.orDie);

    /** Lets kicked drains finish, then checks with none running. */
    const settleAndCheck = Effect.gen(function* () {
      for (let round = 0; round < 3; round += 1) {
        yield* Effect.yieldNow;
        yield* mutations.whileQueueHeld(Effect.void);
      }
      const snapshot = yield* mutations.whileQueueHeld(
        Effect.tap(readSnapshot, (current) =>
          Effect.sync(() => {
            checkStep(world, current);
          }),
        ),
      );
      // Off recorded ground first: what else this step shows may only
      // follow from the fake's guess.
      if (world.offGround !== undefined) {
        return yield* Effect.fail('off ground' as const);
      }
      if (world.violations.length > 0) {
        return yield* Effect.die(report(seed, world, snapshot));
      }
      return snapshot;
    });

    world.trace.push('#0 first sync pass');
    yield* engine.syncAll;
    let snapshot = yield* settleAndCheck;

    for (let step = 1; step <= STEPS; step += 1) {
      world.step = step;
      world.stepLog = [];
      yield* tick(world, pick(world.random, [0, 0, 1000, 5000, 20_000])!);
      const action = chooseAction(world, {
        ...userActions(world, snapshot, mutations),
        ...worldActions(world, snapshot, mutations, engine),
      });
      world.trace.push(`#${step} ${action.label}`);
      yield* action.run;
      snapshot = yield* settleAndCheck;
      if (VERBOSE) {
        world.trace.push(...world.stepLog.map((line) => `      ${line}`));
      }
    }

    // The end: the network recovers, every conflict is settled, the
    // queue drains and a pull brings what Google has.
    world.step = STEPS + 1;
    world.network = NETWORKS[0];
    world.trace.push(`#${world.step} the network recovers; drain, settle conflicts, pull`);
    for (let round = 0; round < 8 && snapshot.ops.length > 0; round += 1) {
      world.stepLog = [];
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
      snapshot = yield* settleAndCheck;
      for (const op of snapshot.ops.filter((entry) => entry.conflictAt !== undefined)) {
        const choice = world.random() < 0.5 ? 'mine' : 'theirs';
        world.trace.push(`    keeps ${choice} on ${describeOp(op)}`);
        yield* attempt(world, mutations.resolveConflict({ choice, opId: op.id }), () => undefined);
        if (choice === 'theirs') {
          yield* forgetChanged(world, snapshot.ops);
        }
      }
      yield* tick(world, 31 * MINUTE);
      yield* engine.syncAll;
      snapshot = yield* settleAndCheck;
      if (VERBOSE) {
        world.trace.push(...world.stepLog.map((line) => `      ${line}`));
      }
    }
    for (let round = 0; round < 2; round += 1) {
      world.stepLog = [];
      yield* tick(world, 2 * MINUTE);
      yield* engine.syncAll;
      snapshot = yield* settleAndCheck;
    }
    const views = viewsOf(world.google, snapshot.events);
    checkConverged(world, snapshot, views);
    checkIntents(world, views);
    if (world.violations.length > 0) {
      return yield* Effect.die(report(seed, world, snapshot));
    }
  }).pipe(
    // Off recorded ground: judged up to there (see OFF_GROUND).
    Effect.ignore,
    noYield,
    Effect.provide(layerFor(google)),
    withSeededIds(seed),
  );
};

/**
 * Seeds that still fail, with the open gap each one meets: none in the
 * first 7,000 (QUEUE_SEQUENCE_RUNS=7000, 2026-11-22; the Queue search
 * workflow runs them nightly). A change to the steps, their odds or the
 * requests the app sends reshuffles every sequence, so search again
 * rather than trust a seed number after one.
 */
const KNOWN_FAILING: ReadonlyMap<number, string> = new Map<number, string>();

describe('pending-op queue: seeded random sequences', () => {
  for (const seed of new Set([...SEEDS, ...KNOWN_FAILING.keys()])) {
    const known = KNOWN_FAILING.get(seed);
    if (known === undefined || RUN_KNOWN) {
      it.effect(`sequence ${seed}`, () => runSequence(seed));
    } else {
      it.effect.skip(`sequence ${seed} (open: ${known})`, () => runSequence(seed));
    }
  }
});

// ---- what the sequences found, each on its own ----

/** Writes fail (503) while true; reads always answer. */
const writesDown = (google: FakeGoogle) => {
  const state = { down: false };
  google.fault = (call) => (state.down && call.method !== 'GET' ? 'refused' : undefined);
  return state;
};

/** The fake with the account signed in and a first pass done, for a scripted run. */
const scripted = <A, E>(google: FakeGoogle, body: Effect.Effect<A, E, Services>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    yield* (yield* AccountRepo).upsert(
      Account.make({
        contactsEnabled: false,
        createdAt: 1,
        email: EMAIL,
        id: ACCOUNT_ID,
        provider: 'google',
        status: 'ok',
        tasksEnabled: true,
      }),
    );
    yield* (yield* SyncEngine).syncAll;
    return yield* body;
  }).pipe(noYield, Effect.provide(layerFor(google)));

const writes = (google: FakeGoogle): Array<string> =>
  google.requests
    .filter((call) => call.method !== 'GET')
    .map((call) => {
      const url = new URL(call.url);
      const destination =
        url.searchParams.get('destination') ?? url.searchParams.get('destinationTasklist');
      return `${call.method} ${url.pathname.replace(/^\/(calendar|tasks)\/v\d\//, '')}${destination ? ` → ${destination}` : ''}`;
    });

describe('pending-op queue: what the sequences found', () => {
  it.effect('discarding a move a subtask came back from puts it back under its parent', () => {
    // Review (Opus, Codex): s1 moved out to list-2 and back, offline, or
    // its parent moved to list-2 and s1 back alone; then the first move
    // discarded. Neither move reached Google, which still has s1 under p
    // in list-1; the move back was re-keyed into a move into its own list
    // (whose answer took the row away), or dropped with the row left out
    // of p, synced — p's delete then took a task shown as one of its own.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const sql = yield* SqlClient;
        const move = (taskId: string, title: string, from: string, to: string) =>
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(5).slice(0, 10), title },
            target: { accountId: ACCOUNT_ID, taskListId: to },
            taskId,
            taskListId: from,
          });
        const rows = () =>
          sql`SELECT id, list_id, parent_id, sync_status FROM tasks
            WHERE id IN ('p', 's1', 's2') ORDER BY id`.pipe(
            rowsOf(
              Schema.Struct({
                id: Schema.String,
                list_id: Schema.String,
                parent_id: Schema.NullOr(Schema.String),
                sync_status: Schema.String,
              }),
            ),
          );
        const asGoogleHasThem = [
          { id: 'p', list_id: 'list-1', parent_id: null, sync_status: 'synced' },
          { id: 's1', list_id: 'list-1', parent_id: 'p', sync_status: 'synced' },
          { id: 's2', list_id: 'list-1', parent_id: 'p', sync_status: 'synced' },
        ];
        network.down = true;
        // The subtask there and back.
        yield* move('s1', 'Pack', 'list-1', 'list-2');
        yield* move('s1', 'Pack', 'list-2', 'list-1');
        yield* mutations.discardPendingOp((yield* ops.listAll)[0]!.id);
        expect(yield* ops.listAll).toEqual([]);
        expect(yield* rows()).toEqual(asGoogleHasThem);
        // The parent there, the subtask back alone.
        yield* move('p', 'Trip', 'list-1', 'list-2');
        yield* move('s1', 'Pack', 'list-2', 'list-1');
        yield* mutations.discardPendingOp((yield* ops.listAll)[0]!.id);
        expect(yield* ops.listAll).toEqual([]);
        expect(yield* rows()).toEqual(asGoogleHasThem);
        network.down = false;
        google.requests.length = 0;
        yield* mutations.processPendingOps;
        expect(writes(google)).toEqual([]);
      }),
    );
  });

  it.effect('a move released keeps the etag an edit is checked against', () => {
    // Review (Codex, Opus): with the moved rows' etag cleared, or the If-Match
    // of an edit made while the move waited dropped, a discarded move left
    // the edit unchecked: after another device's change it overwrote that
    // change. Checked, the edit meets Google's newer version and is laid
    // over it: both changes hold. e1: edited after the discard, e2: while
    // the move waited.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        for (const eventId of ['e1', 'e2']) {
          yield* mutations.moveEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId,
            target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
          });
        }
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          changes: { description: 'Agenda' },
          eventId: 'e2',
        });
        yield* mutations.processPendingOps;
        for (const move of (yield* ops.listAll).filter((op) => op.kind === 'move')) {
          yield* mutations.discardPendingOp(move.id);
        }
        for (const eventId of ['e1', 'e2']) {
          google.putEvent('cal-1', {
            ...google.eventOf('cal-1', eventId)!,
            summary: 'Renamed elsewhere',
          });
        }
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { description: 'Agenda' },
          eventId: 'e1',
        });
        network.down = false;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        for (const eventId of ['e1', 'e2']) {
          expect(google.eventOf('cal-1', eventId)).toMatchObject({
            description: 'Agenda',
            summary: 'Renamed elsewhere',
          });
        }
        expect(yield* ops.listAll).toEqual([]);
      }),
    );
  });

  it.effect('a move landing under a parked conflict leaves the row Google’s version', () => {
    // Sequence 514 (review round 2's fix): another device renamed the event,
    // the user's rename parked, the event was moved and the move landed. Had
    // the row taken the move's etag, discarding the edit left it synced at
    // Google's current etag with the old title.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.putEvent('cal-1', {
          ...google.eventOf('cal-1', 'e1')!,
          summary: 'Renamed elsewhere',
        });
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Renamed here' },
          eventId: 'e1',
        });
        yield* mutations.processPendingOps;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'e1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        yield* mutations.processPendingOps;
        expect(google.eventOf('cal-2', 'e1')?.summary).toBe('Renamed elsewhere');
        const [parked] = yield* (yield* PendingOpRepo).listAll;
        expect(parked?.conflictAt).toBeDefined();
        yield* mutations.discardPendingOp(parked!.id);
        const [row] =
          yield* (yield* SqlClient)`SELECT etag, title FROM events WHERE id = 'e1'`.pipe(
            rowsOf(Schema.Struct({ etag: Schema.NullOr(Schema.String), title: Schema.String })),
          );
        // At Google's etag only with Google's title.
        const theirs = google.eventOf('cal-2', 'e1')!;
        expect(row?.etag === theirs.etag && row?.title !== theirs.summary).toBe(false);
      }),
    );
  });

  it.effect('an edit after a move landed under a waiting edit goes on the new etag', () => {
    // Review (Opus): the move landed while an edit made during the wait
    // still held the row, which kept the etag from before the move; the
    // next edit sent that one, met a 412 and parked a conflict nobody
    // caused.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ref = { accountId: ACCOUNT_ID, calendarId: 'cal-2', eventId: 'e1' };
        network.down = true;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'e1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        yield* mutations.updateEvent({ ...ref, changes: { description: 'Agenda' } });
        // The move lands; the edit meets a 503.
        google.fault = (call) => (call.method === 'PATCH' ? 'refused' : undefined);
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(google.eventOf('cal-2', 'e1')).toBeDefined();
        yield* mutations.updateEvent({ ...ref, changes: { location: 'Room 4' } });
        google.fault = undefined;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-2', 'e1')).toMatchObject({
          description: 'Agenda',
          location: 'Room 4',
        });
      }),
    );
  });

  it.effect('a discarded create takes a chain of moves along, and the rows at its end', () => {
    // Review (Codex, Opus): created, refused, moved cal-1 → cal-2 → cal-3,
    // the create discarded: only the first move's destination was cleared,
    // and the event stayed in cal-3, pending with no op, for good.
    const google = newFake({ thirdCalendar: true });
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Dentist',
        });
        yield* mutations.processPendingOps;
        for (const [from, to] of [
          ['cal-1', 'cal-2'],
          ['cal-2', 'cal-3'],
        ] as const) {
          yield* mutations.moveEvent({
            accountId: ACCOUNT_ID,
            calendarId: from,
            eventId: created.id,
            target: { accountId: ACCOUNT_ID, calendarId: to },
          });
        }
        const create = (yield* ops.listAll).find((op) => op.kind === 'create')!;
        yield* mutations.discardPendingOp(create.id);
        expect(yield* ops.listAll).toEqual([]);
        expect(
          yield* (yield* SqlClient)`SELECT calendar_id FROM events WHERE id = ${created.id}`,
        ).toEqual([]);
      }),
    );
  });

  it.effect("discarding the first of a task's moves there and back sends nothing", () => {
    // Review (Opus): the move back was re-keyed to leave from the list it
    // went to — a move into its own list, whose answer took the row away.
    // It has nothing left to move, as an event's move back does.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const move = (from: string, to: string) =>
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(7).slice(0, 10), title: 'Call' },
            target: { accountId: ACCOUNT_ID, taskListId: to },
            taskId: 't2',
            taskListId: from,
          });
        network.down = true;
        yield* move('list-2', 'list-1');
        yield* move('list-1', 'list-2');
        const [first] = yield* ops.listAll;
        yield* mutations.discardPendingOp(first!.id);
        expect(yield* ops.listAll).toEqual([]);
        network.down = false;
        google.requests.length = 0;
        yield* mutations.processPendingOps;
        expect(writes(google)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT list_id, sync_status FROM tasks WHERE id = 't2'`.pipe(
            rowsOf(Schema.Struct({ list_id: Schema.String, sync_status: Schema.String })),
          );
        expect(rows).toEqual([{ list_id: 'list-2', sync_status: 'synced' }]);
      }),
    );
  });

  it.effect('a task deleted after moving away and back keeps the moves ahead of its delete', () => {
    // Sequence 920: list-2 → list-1 → list-2 → delete, offline. The delete
    // dropped everything queued for the task in its list, the first move
    // out of it included, so the move back met a 404 — and the delete too.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const move = (from: string, to: string) =>
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(7).slice(0, 10), title: 'Call' },
            target: { accountId: ACCOUNT_ID, taskListId: to },
            taskId: 't2',
            taskListId: from,
          });
        network.down = true;
        yield* move('list-2', 'list-1');
        yield* move('list-1', 'list-2');
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 't2', taskListId: 'list-2' });
        network.down = false;
        google.requests.length = 0;
        for (let round = 0; round < 3; round += 1) {
          yield* mutations.retryPendingOps;
          yield* mutations.processPendingOps;
        }
        expect(writes(google)).toEqual([
          'POST lists/list-2/tasks/t2/move → list-1',
          'POST lists/list-1/tasks/t2/move → list-2',
          'DELETE lists/list-2/tasks/t2',
        ]);
        expect(google.taskOf('list-2', 't2')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect("discarding an event's sent create takes what was queued behind it along", () => {
    // Sequence 38: an event created offline (its insert went out and met a
    // 503), edited, deleted; then the create discarded, then the delete.
    // The delete's discard put its snapshot back as a synced event Google
    // never had, and no pull ever took it away.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        const ops = yield* PendingOpRepo;
        network.down = true;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Dentist',
        });
        yield* mutations.processPendingOps;
        const ref = { accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: created.id };
        yield* mutations.updateEvent({ ...ref, changes: { title: 'Dentist (moved)' } });
        yield* mutations.deleteEvent(ref);
        // Sequence 231: one moved too, with an edit re-queued behind the move.
        const other = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 10 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 10 * DAY + 10 * HOUR,
          title: 'Haircut',
        });
        yield* mutations.processPendingOps;
        const otherRef = { accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: other.id };
        yield* mutations.updateEvent({ ...otherRef, changes: { location: 'Salon' } });
        yield* mutations.moveEvent({
          ...otherRef,
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        const otherCreate = (yield* ops.listAll).find(
          (op) => op.kind === 'create' && op.eventId === other.id,
        )!;
        yield* mutations.discardPendingOp(otherCreate.id);
        const create = (yield* ops.listAll).find(
          (op) => op.kind === 'create' && op.eventId === created.id,
        )!;
        expect(create.dispatchedAt).toBeDefined();
        yield* mutations.discardPendingOp(create.id);
        expect(yield* ops.listAll).toEqual([]);
        network.down = false;
        yield* TestClock.adjust('1 minute');
        yield* engine.syncNow;
        expect(
          yield* (yield* SqlClient)`SELECT id FROM events WHERE id IN (${created.id}, ${other.id})`,
        ).toEqual([]);
        expect(google.eventOf('cal-1', created.id)).toBeUndefined();
        expect(google.requests.some((call) => call.url.includes(other.id))).toBe(false);
      }),
    );
  });

  it.effect("discarding a task's sent create takes what was queued behind it along", () => {
    // Sequence 171: the edit queued behind a create that went out names the
    // task's temp id and waits for Google's; with the create discarded it
    // waited for good.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        const created = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          dueDate: '2026-09-12',
          taskListId: 'list-1',
          title: 'Groceries',
        });
        yield* mutations.processPendingOps;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Groceries and wine' },
          taskId: created.id,
          taskListId: 'list-1',
        });
        const create = (yield* ops.listAll).find((op) => op.kind === 'createTask')!;
        expect(create.dispatchedAt).toBeDefined();
        yield* mutations.discardPendingOp(create.id);
        expect(yield* ops.listAll).toEqual([]);
      }),
    );
  });

  it.effect("a parent's delete waits for the move that takes a subtask out of it", () => {
    // Sequences 117 and 140: the subtask's move waited out a 503 while the
    // parent's delete, queued after it, went: Google deleted the subtask
    // with its parent, and the move met a 404.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: due(5).slice(0, 10), title: 'Book' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
          taskId: 's2',
          taskListId: 'list-1',
        });
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        network.down = false;
        // The move meets one more 503; the deletes are due.
        let refuseMove = true;
        google.fault = (call) => {
          if (refuseMove && call.url.includes('/move')) {
            refuseMove = false;
            return 'refused';
          }
          return undefined;
        };
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(google.taskOf('list-2', 's2')).toMatchObject({ title: 'Book' });
        expect(google.taskOf('list-2', 's2')?.deleted).toBeUndefined();
        expect(google.taskOf('list-1', 'p')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect('discarding a task moved back leaves the move it undid in place', () => {
    // Sequence 103: there and back while offline, then the way back
    // discarded. Its release re-keyed everything of the task in the list it
    // had moved to — the first move included, which became a move from
    // list-1 into list-1 and met a 404: the task stayed where it started.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const move = (from: string, to: string) =>
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(7).slice(0, 10), title: 'Call' },
            target: { accountId: ACCOUNT_ID, taskListId: to },
            taskId: 't2',
            taskListId: from,
          });
        network.down = true;
        yield* move('list-2', 'list-1');
        yield* move('list-1', 'list-2');
        const ops = yield* (yield* PendingOpRepo).listAll;
        yield* mutations.discardPendingOp(ops.at(-1)!.id);
        network.down = false;
        google.requests.length = 0;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(writes(google)).toEqual(['POST lists/list-2/tasks/t2/move → list-1']);
        expect(google.taskOf('list-1', 't2')?.title).toBe('Call');
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect('a task whose delete waits stays deleted through a pull', () => {
    // Sequence 13, as it was: the delete waited out a 503, a pull put
    // Google's copy back as a row, the user completed that copy, and the
    // delete, still ahead, landed: the completion met a 404. Google's copy
    // of a held task goes beside its row now, so nothing comes back to act
    // on and the delete lands as the user left it.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        const sql = yield* SqlClient;
        const shown = sql`
          SELECT id FROM tasks WHERE id IN ('t1', 'p', 's1', 's2')`.pipe(
          rowsOf(Schema.Struct({ id: Schema.String })),
        );
        network.down = true;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 't1', taskListId: 'list-1' });
        // A parent goes with its subtasks.
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* engine.syncAll;
        expect(yield* shown).toEqual([]);
        // Nothing is there to move, either.
        const moved = yield* Effect.result(
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(5).slice(0, 10), title: 'Trip' },
            target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
            taskId: 'p',
            taskListId: 'list-1',
          }),
        );
        expect(Result.isFailure(moved)).toBe(true);
        network.down = false;
        for (let round = 0; round < 3; round += 1) {
          yield* mutations.retryPendingOps;
          yield* mutations.processPendingOps;
        }
        expect(google.taskOf('list-1', 't1')?.deleted).toBe(true);
        expect(google.taskOf('list-1', 'p')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* shown).toEqual([]);
        // Google's copies went with the deletes that held them.
        expect(yield* sql`SELECT id FROM task_copies`).toEqual([]);
      }),
    );
  });

  it.effect('a pull leaves out an event a queued move takes out of the calendar', () => {
    // Sequences 32, 97, 176 and 182: the pull wrote Google's copy of the
    // moving event back into its source, so it showed in both calendars;
    // the user deleted or edited the copy, and that op met a 404 there
    // once the move landed — or, discarded, left a pending row no op owned.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        // An edit that lands: Google's copy is newer than the last pull's.
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Lunch with Ana' },
          eventId: 'e2',
        });
        yield* mutations.processPendingOps;
        network.down = true;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'e2',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        yield* TestClock.adjust('1 minute');
        yield* engine.syncAll;
        const sql = yield* SqlClient;
        const where = () =>
          Effect.map(
            sql`SELECT calendar_id FROM events WHERE id = 'e2'`.pipe(
              rowsOf(Schema.Struct({ calendar_id: Schema.String })),
            ),
            (rows) => rows.map((row) => row.calendar_id),
          );
        expect(yield* where()).toEqual(['cal-2']);
        network.down = false;
        yield* TestClock.adjust('1 minute');
        yield* engine.syncNow;
        expect(yield* where()).toEqual(['cal-2']);
        expect(google.eventOf('cal-2', 'e2')?.summary).toBe('Lunch with Ana');
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect("an edit or a delete made while a move waits follows the move's new etag", () => {
    // Sequences 149 and 100: the moved row kept the source's etag, the
    // edit (or delete) made after the move sent it as its If-Match, and
    // once the move landed — with a new etag — it met a 412 and parked a
    // conflict nobody caused.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        for (const eventId of ['e1', 'e2']) {
          yield* mutations.moveEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId,
            target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
          });
        }
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          changes: { title: 'Moved standup' },
          eventId: 'e1',
        });
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-2', eventId: 'e2' });
        yield* mutations.processPendingOps;
        network.down = false;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        yield* mutations.processPendingOps;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-2', 'e1')?.summary).toBe('Moved standup');
        expect(google.eventOf('cal-2', 'e2')?.status).toBe('cancelled');
      }),
    );
  });

  it.effect(
    'a move made while an earlier move out of its calendar waits leaves that move first',
    () => {
      // Sequence 35: there and back and there again while offline. The
      // third move re-keyed the first as its follower — a move from cal-2 to
      // cal-2 behind it — so the move back went first, met a 404 and counted
      // as landed, and the stray move gave the event a new etag.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const move = (from: string, to: string) =>
            mutations.moveEvent({
              accountId: ACCOUNT_ID,
              calendarId: from,
              eventId: 'e1',
              target: { accountId: ACCOUNT_ID, calendarId: to },
            });
          network.down = true;
          yield* move('cal-1', 'cal-2');
          yield* move('cal-2', 'cal-1');
          yield* move('cal-1', 'cal-2');
          yield* mutations.processPendingOps;
          network.down = false;
          google.requests.length = 0;
          yield* mutations.retryPendingOps;
          yield* mutations.processPendingOps;
          yield* mutations.processPendingOps;
          expect(writes(google)).toEqual([
            'POST calendars/cal-1/events/e1/move → cal-2',
            'POST calendars/cal-2/events/e1/move → cal-1',
            'POST calendars/cal-1/events/e1/move → cal-2',
          ]);
          expect(google.eventOf('cal-2', 'e1')?.status).toBe('confirmed');
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        }),
      );
    },
  );
});

describe('pending-op queue: a held task and Google’s copy of it', () => {
  it.effect(
    'a to-do another device moved to another list stays there when its edit is discarded',
    () => {
      // Review (Codex, round 5): renamed here while offline, moved to the
      // other list on another device. The pull wrote Google's row in the new
      // list, the copy stayed with the old one, and discarding the rename
      // deleted the row Google has and put the old list's copy back.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const sql = yield* SqlClient;
          const rows = Effect.map(
            sql`SELECT list_id, sync_status FROM tasks WHERE id = 't1' ORDER BY list_id`.pipe(
              rowsOf(Schema.Struct({ list_id: Schema.String, sync_status: Schema.String })),
            ),
            (found) => found.map((row) => `${row.list_id} ${row.sync_status}`),
          );
          network.down = true;
          yield* mutations.updateTask({
            accountId: ACCOUNT_ID,
            changes: { title: 'Call the bank' },
            taskId: 't1',
            taskListId: 'list-1',
          });
          google.now += MINUTE;
          google.moveTaskServerSide('list-1', 't1', { destination: 'list-2' });
          google.now += MINUTE;
          yield* TestClock.adjust('2 minutes');
          yield* (yield* SyncEngine).syncAll;
          const [op] = yield* (yield* PendingOpRepo).listAll;
          yield* mutations.discardPendingOp(op!.id);
          expect(yield* rows).toEqual(['list-2 synced']);
          expect(yield* sql`SELECT id FROM task_copies`).toEqual([]);
        }),
      );
    },
  );

  it.effect(
    'a to-do deleted here and moved to another list elsewhere shows where Google has it',
    () => {
      // Review (Opus, round 8): the other list's pull left out every task
      // with a delete queued. The delete then met a 404 in the old list and
      // was done, and the task, still on Google, showed nowhere.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const sql = yield* SqlClient;
          network.down = true;
          yield* mutations.deleteTask({
            accountId: ACCOUNT_ID,
            taskId: 't1',
            taskListId: 'list-1',
          });
          google.now += MINUTE;
          google.moveTaskServerSide('list-1', 't1', { destination: 'list-2' });
          google.now += MINUTE;
          yield* TestClock.adjust('2 minutes');
          yield* (yield* SyncEngine).syncAll;
          network.down = false;
          yield* drainAll(mutations);
          expect(
            yield* sql`SELECT list_id, sync_status FROM tasks WHERE id = 't1' ORDER BY list_id`,
          ).toEqual([{ list_id: 'list-2', sync_status: 'synced' }]);
          expect(google.taskOf('list-2', 't1')?.deleted).toBeUndefined();
        }),
      );
    },
  );

  it.effect(
    'a tick on the row a pull wrote in the new list keeps one copy, and its discard undoes it',
    () => {
      // Review (Opus, round 8): renamed here, moved to the other list on
      // another device, then ticked there. A second copy was made beside the
      // old list's, the discard read the old one, and the row stayed ticked
      // and pending with no change behind it.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const sql = yield* SqlClient;
          network.down = true;
          yield* mutations.updateTask({
            accountId: ACCOUNT_ID,
            changes: { title: 'Call the bank' },
            taskId: 't1',
            taskListId: 'list-1',
          });
          google.now += MINUTE;
          google.moveTaskServerSide('list-1', 't1', { destination: 'list-2' });
          google.now += MINUTE;
          yield* TestClock.adjust('2 minutes');
          yield* (yield* SyncEngine).syncAll;
          yield* mutations.completeTask({
            accountId: ACCOUNT_ID,
            status: 'completed',
            taskId: 't1',
            taskListId: 'list-2',
          });
          expect(yield* sql`SELECT list_id FROM task_copies WHERE id = 't1'`).toEqual([
            { list_id: 'list-2' },
          ]);
          const tick = (yield* (yield* PendingOpRepo).listAll).find(
            (op) => op.kind === 'completeTask',
          );
          yield* mutations.discardPendingOp(tick!.id);
          expect(
            yield* sql`SELECT status FROM tasks WHERE id = 't1' AND list_id = 'list-2'`,
          ).toEqual([{ status: 'needsAction' }]);
        }),
      );
    },
  );

  it.effect('discarding the tick of a to-do Google has not got yet opens it again', () => {
    // Review (Codex, round 4): made and ticked while offline, then the tick
    // discarded. With no copy of Google's to rebuild the row from, nothing
    // rebuilt it: it stayed completed until its create landed.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const sql = yield* SqlClient;
        const state = (id: string) =>
          Effect.map(
            sql`SELECT title, status, completed_at, sync_status FROM tasks WHERE id = ${id}`.pipe(
              rowsOf(
                Schema.Struct({
                  completed_at: Schema.NullOr(Schema.Finite),
                  status: Schema.String,
                  sync_status: Schema.String,
                  title: Schema.String,
                }),
              ),
            ),
            (rows) =>
              rows.map(
                (row) =>
                  `${row.title} ${row.status} ${row.completed_at === null ? 'open' : 'ticked'} ${row.sync_status}`,
              ),
          );
        network.down = true;
        const created = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: 'list-1',
          title: 'Groceries',
        });
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: created.id,
          taskListId: 'list-1',
        });
        expect(yield* state(created.id)).toEqual(['Groceries completed ticked pending']);
        const tick = (yield* ops.listAll).find((op) => op.kind === 'completeTask');
        yield* mutations.discardPendingOp(tick!.id);
        expect(yield* state(created.id)).toEqual(['Groceries needsAction open pending']);
        expect((yield* ops.listAll).map((op) => op.kind)).toEqual(['createTask']);
      }),
    );
  });

  it.effect('a pull that brings the task a lost create made settles the create', () => {
    // The create landed with its answer lost: a pull wrote Google's task
    // beside the temporary row, and until the create's retry adopted it
    // the to-do showed twice, each open to edits of its own.
    const google = newFake();
    lostThenRefused(google, (call) => call.method !== 'GET');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const sql = yield* SqlClient;
        const created = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: 'list-1',
          title: 'Groceries',
        });
        yield* mutations.processPendingOps;
        // Renamed while the create is out: the change waits behind it.
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { notes: 'Oat milk' },
          taskId: created.id,
          taskListId: 'list-1',
        });
        // The pull comes before the create's retry is due.
        yield* (yield* SyncEngine).syncAll;
        const theirs = google.tasksIn('list-1').find((task) => task.title === 'Groceries');
        expect(
          yield* sql`SELECT id, notes, sync_status FROM tasks WHERE title = 'Groceries'`,
        ).toEqual([{ id: theirs?.id, notes: 'Oat milk', sync_status: 'pending' }]);
        expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.kind)).toEqual([
          'updateTask',
        ]);
      }),
    );
  });

  it.effect('a lost create does not take over a to-do whose delete still waits here', () => {
    // Review (Opus): a to-do made and landed, deleted offline, and another
    // of the same name and day made after it. The second create, tried
    // and refused, took the first one's task for its own lost attempt
    // (same fields, changed since the stamp, no row here): the waiting
    // delete then removed it, and the second to-do was gone on both sides.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const milk = { accountId: ACCOUNT_ID, taskListId: 'list-1', title: 'Milk' };
        yield* mutations.createTask(milk);
        yield* drainAll(mutations);
        const first = google.tasksIn('list-1').find((task) => task.title === 'Milk')!;
        network.down = true;
        yield* mutations.deleteTask({
          accountId: ACCOUNT_ID,
          taskId: first.id,
          taskListId: 'list-1',
        });
        yield* mutations.createTask(milk);
        yield* mutations.processPendingOps;
        network.down = false;
        yield* (yield* SyncEngine).syncAll;
        yield* drainAll(mutations);
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const theirs = google.tasksIn('list-1').filter((task) => task.title === 'Milk');
        expect(theirs.map((task) => task.id === first.id)).toEqual([false]);
        expect(yield* (yield* SqlClient)`SELECT id FROM tasks WHERE title = 'Milk'`).toEqual([
          { id: theirs[0]?.id },
        ]);
      }),
    );
  });

  it.effect('a pull decides nothing between two tasks alike on different pages', () => {
    // Review (Codex): the create landed with its answer lost and the user
    // deleted the to-do; another device made one just like it. Taken
    // from the page it came in alone, that other one was the create's,
    // and the delete behind the create removed it on Google.
    const google = newFake({ taskPageSize: 1 });
    lostThenRefused(google, (call) => call.method !== 'GET');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const created = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          taskListId: 'list-1',
          title: 'Milk',
        });
        yield* mutations.processPendingOps;
        yield* mutations.deleteTask({
          accountId: ACCOUNT_ID,
          taskId: created.id,
          taskListId: 'list-1',
        });
        google.insertTaskServerSide('list-1', {
          id: 'their-milk',
          status: 'needsAction',
          title: 'Milk',
          updated: DateTime.formatIso(DateTime.makeUnsafe(google.now)),
        });
        yield* (yield* SyncEngine).syncAll;
        google.fault = undefined;
        yield* drainAll(mutations);
        // Neither is taken for the create's, so the delete removes neither:
        // which of the two the create made is not for the app to guess.
        expect(google.taskOf('list-1', 'their-milk')?.deleted).toBeUndefined();
        expect(google.tasksIn('list-1').filter((task) => task.title === 'Milk')).toHaveLength(2);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
      }),
    );
  });

  it.effect('a pull shows Google’s newer copy under a queued edit, and a discard leaves it', () => {
    // The gap the event rows still have (below), closed for tasks: the
    // pull used to skip a row a queued op held, its watermark moved past
    // Google's copy, and a discard put back the older snapshot.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        const sql = yield* SqlClient;
        const row = Effect.map(
          sql`SELECT notes, sync_status, title FROM tasks WHERE id = 't1'`.pipe(
            rowsOf(
              Schema.Struct({
                notes: Schema.NullOr(Schema.String),
                sync_status: Schema.String,
                title: Schema.String,
              }),
            ),
          ),
          (rows) => rows[0],
        );
        network.down = true;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Call the bank' },
          taskId: 't1',
          taskListId: 'list-1',
        });
        google.now += MINUTE;
        google.putTask('list-1', { ...google.taskOf('list-1', 't1')!, notes: 'Before noon' });
        google.now += MINUTE;
        yield* TestClock.adjust('2 minutes');
        yield* engine.syncAll;
        // Both hold: the rename made here, the notes made elsewhere.
        expect(yield* row).toEqual({
          notes: 'Before noon',
          sync_status: 'pending',
          title: 'Call the bank',
        });
        const [op] = yield* (yield* PendingOpRepo).listAll;
        yield* mutations.discardPendingOp(op!.id);
        const theirs = google.taskOf('list-1', 't1')!;
        expect(yield* row).toEqual({
          notes: 'Before noon',
          sync_status: 'synced',
          title: theirs.title,
        });
        expect(yield* sql`SELECT id FROM task_copies`).toEqual([]);
      }),
    );
  });

  it.effect('an edit sent after a pull keeps what another device changed', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        network.down = true;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Call the bank' },
          taskId: 't1',
          taskListId: 'list-1',
        });
        google.now += MINUTE;
        google.putTask('list-1', { ...google.taskOf('list-1', 't1')!, notes: 'Before noon' });
        google.now += MINUTE;
        yield* TestClock.adjust('2 minutes');
        yield* engine.syncAll;
        network.down = false;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(google.taskOf('list-1', 't1')).toMatchObject({
          notes: 'Before noon',
          title: 'Call the bank',
        });
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const sql = yield* SqlClient;
        expect(yield* sql`SELECT notes, sync_status, title FROM tasks WHERE id = 't1'`).toEqual([
          { notes: 'Before noon', sync_status: 'synced', title: 'Call the bank' },
        ]);
      }),
    );
  });
});

/** A move of a fixture task as its form sends it: nothing but the list changes. */
const moveOf = (
  mutations: EventMutationsShape,
  task: { readonly day: number; readonly id: string; readonly title: string },
  from: string,
  to: string,
) =>
  mutations.moveTask({
    accountId: ACCOUNT_ID,
    draft: { dueDate: due(task.day).slice(0, 10), title: task.title },
    target: { accountId: ACCOUNT_ID, taskListId: to },
    taskId: task.id,
    taskListId: from,
  });
const drainAll = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    for (let round = 0; round < 3; round += 1) {
      yield* mutations.retryPendingOps;
      yield* mutations.processPendingOps;
    }
  });
/** The first move lands with its answer lost; writes are refused from then on, until `up`. */
const losingFirstMove = (google: FakeGoogle) => {
  const state = { down: false, lost: false };
  google.fault = (call) => {
    if (call.method === 'GET') {
      return undefined;
    }
    if (!state.lost && call.url.includes('/move')) {
      state.lost = true;
      state.down = true;
      return 'lost';
    }
    return state.down ? 'refused' : undefined;
  };
  return state;
};

describe('pending-op queue: task moves and the subtasks they carry', () => {
  const TRIP = { day: 5, id: 'p', title: 'Trip' };
  const PACK = { day: 5, id: 's1', title: 'Pack' };
  /** Where the rows of the trip and its subtasks are, as `list/id` (`/parent`). */
  const placed = Effect.gen(function* () {
    const rows =
      yield* (yield* SqlClient)`SELECT id, list_id, parent_id FROM tasks WHERE id IN ('p', 's1', 's2') ORDER BY id, list_id`.pipe(
        rowsOf(
          Schema.Struct({
            id: Schema.String,
            list_id: Schema.String,
            parent_id: Schema.NullOr(Schema.String),
          }),
        ),
      );
    return rows.map(
      (row) => `${row.list_id}/${row.id}${row.parent_id === null ? '' : `/${row.parent_id}`}`,
    );
  });
  const copies = Effect.flatMap(SqlClient, (sql) => sql`SELECT id FROM task_copies`);
  it.effect('a pull shows a carried subtask where its parent’s last queued move puts it', () => {
    // Sequence 38: the parent moved, moved back and moved again; a pull
    // then rebuilt a subtask's row from the first of the two queued moves
    // alone and left a second row of it in the list it had left.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        yield* mutations.processPendingOps;
        expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-2/s2/p']);
        network.down = true;
        yield* moveOf(mutations, TRIP, 'list-2', 'list-1');
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-2/s2/p']);
      }),
    );
  });

  it.effect(
    'a discard made while a pull rebuilds the task’s row leaves no pending row behind',
    () => {
      // A pull rebuilds a held task's row from Google's copy and the queue.
      // Read and written apart, a discard could come in between: it put
      // Google's copy back and took the op and the copy away, and the pull
      // then wrote the row with the change just taken back — pending, with
      // no op, for good.
      const google = newFake();
      const network = writesDown(google);
      const pause: Pause = { current: Effect.void };
      return Effect.gen(function* () {
        yield* TestClock.setTime(START);
        yield* (yield* AccountRepo).upsert(
          Account.make({
            contactsEnabled: false,
            createdAt: 1,
            email: EMAIL,
            id: ACCOUNT_ID,
            provider: 'google',
            status: 'ok',
            tasksEnabled: true,
          }),
        );
        const engine = yield* SyncEngine;
        yield* engine.syncAll;
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Mine' },
          taskId: 't1',
          taskListId: 'list-1',
        });
        const [edit] = yield* (yield* PendingOpRepo).listAll;
        google.putTask('list-1', { ...google.taskOf('list-1', 't1')!, title: 'Theirs' });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        // The discard starts once the pull has read the task's queue.
        const reading = yield* Deferred.make<void>();
        pause.current = Effect.suspend(() => {
          pause.current = Effect.void;
          return Effect.andThen(
            Deferred.succeed(reading, undefined),
            Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
              concurrency: 1,
              discard: true,
            }),
          );
        });
        const discard = yield* Effect.forkChild(
          Effect.andThen(Deferred.await(reading), mutations.discardPendingOp(edit!.id)),
        );
        yield* engine.syncAll;
        yield* Fiber.join(discard);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT sync_status, title FROM tasks WHERE id = 't1'`.pipe(
            rowsOf(Schema.Struct({ sync_status: Schema.String, title: Schema.String })),
          );
        expect(rows).toEqual([{ sync_status: 'synced', title: 'Theirs' }]);
      }).pipe(Effect.provide(layerFor(google, pause)));
    },
  );

  it.effect(
    'a subtask taken out of its parent elsewhere does not stay behind in the destination',
    () => {
      // The parent's move waits; another device drags a subtask out of it in
      // the source. Google then leaves that task where it is. The move's
      // landing put its row back in the source and left the one it had
      // taken to the destination: pending under the parent, with no op.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
          expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-2/s2/p']);
          google.moveTaskServerSide('list-1', 's2', {});
          google.now += MINUTE;
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          network.down = false;
          yield* drainAll(mutations);
          expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
          expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-1/s2']);
        }),
      );
    },
  );

  it.effect('a subtask moved out and back stays out of its parent when the order is read', () => {
    // Sequence 1813: the subtask moved to another list and back while
    // offline, which takes it out of its parent. A pass that read the
    // list's order wrote Google's on the rows, where the subtask is still
    // under that parent, and the parent's next move took it along here:
    // its edits then went to a list Google never had it in.
    const google = newFake();
    const network = writesDown(google);
    const BOOK = { day: 5, id: 's2', title: 'Book' };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveOf(mutations, BOOK, 'list-1', 'list-2');
        yield* moveOf(mutations, BOOK, 'list-2', 'list-1');
        expect(yield* placed).toEqual(['list-1/p', 'list-1/s1/p', 'list-1/s2']);
        // Another device changes the list, so its order is read again.
        google.insertTaskServerSide('list-1', {
          id: 'other',
          status: 'needsAction',
          title: 'Other',
        });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* placed).toEqual(['list-1/p', 'list-1/s1/p', 'list-1/s2']);
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-1/s2']);
      }),
    );
  });

  it.effect(
    'a subtask’s own move undone while its parent’s move waits goes with its parent',
    () => {
      // Sequence 2710: the subtask went back to the source while its parent's
      // row was already in the destination — Google takes it along once the
      // parent's move lands — and its next move met a row of it in each list.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* moveOf(mutations, PACK, 'list-1', 'list-2');
          yield* mutations.processPendingOps;
          yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
          const [own] = yield* (yield* PendingOpRepo).listAll;
          expect(own).toMatchObject({ eventId: 's1', kind: 'moveTask' });
          yield* mutations.discardPendingOp(own!.id);
          expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p', 'list-2/s2/p']);
          network.down = false;
          yield* drainAll(mutations);
          expect(
            google
              .tasksIn('list-2')
              .map((task) => task.id)
              .sort(),
          ).toEqual(['p', 's1', 's2', 't2']);
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
          expect(yield* copies).toEqual([]);
        }),
      );
    },
  );

  it.effect('a subtask gone on Google does not keep the parent the user deleted', () => {
    // Review (Opus, round 7): a subtask moved out while offline, deleted on
    // another device, and its parent deleted here. The move met a 404 and
    // was put back, which read as "the subtask is back under its parent":
    // the parent's delete was dropped, and the parent stayed for good.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveOf(mutations, PACK, 'list-1', 'list-2');
        google.now += MINUTE;
        google.deleteTaskServerSide('list-1', 's1');
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        network.down = false;
        yield* drainAll(mutations);
        expect(google.taskOf('list-1', 'p')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect(
    'a subtask deleted on Google long before its move does not keep the parent either',
    () => {
      // Review (Opus, round 8): the source was asked only for what changed
      // since the move was queued, and a deletion from before it went unseen.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          google.deleteTaskServerSide('list-1', 's1');
          google.now += 5 * MINUTE;
          yield* TestClock.adjust('5 minutes');
          yield* moveOf(mutations, PACK, 'list-1', 'list-2');
          yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
          network.down = false;
          yield* drainAll(mutations);
          expect(google.taskOf('list-1', 'p')?.deleted).toBe(true);
          const rows = yield* (yield* SqlClient)`SELECT id FROM tasks WHERE id = 's1'`;
          expect(rows).toEqual([]);
        }),
      );
    },
  );

  it.effect("discarding a parent's move leaves a subtask's own move back alone", () => {
    // Review (Opus, round 7): a subtask moved to the other list, its parent
    // moved after it, the subtask moved back, then the parent's move
    // discarded. Google still has the subtask under that parent, so its
    // move back was taken for one the parent's move had carried, and went:
    // the subtask ended in the other list, against the user's last move.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveOf(mutations, PACK, 'list-1', 'list-2');
        yield* TestClock.adjust('1 second');
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        yield* TestClock.adjust('1 second');
        yield* moveOf(mutations, PACK, 'list-2', 'list-1');
        const parentMove = (yield* (yield* PendingOpRepo).listAll).find(
          (op) => op.kind === 'moveTask' && op.eventId === 'p',
        );
        yield* mutations.discardPendingOp(parentMove!.id);
        expect((yield* placed).filter((row) => row.includes('/s1'))).toEqual(['list-1/s1']);
        network.down = false;
        yield* drainAll(mutations);
        expect(google.taskOf('list-1', 's1')?.deleted).toBeUndefined();
        expect(google.taskOf('list-2', 's1')).toBeUndefined();
      }),
    );
  });

  it.effect('a subtask an earlier reorder puts back under its parent keeps the parent too', () => {
    // Review (Codex, round 3): the subtask reordered under its parent, then
    // taken out of it, the parent deleted without it, and the second
    // reorder undone. The first one, replayed, put the subtask back under
    // the parent, but only an undo with no reorder left looked at the
    // parent's delete: it went on, and Google deleted the subtask with it.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const place = (to: { parentId?: string; previousId?: string }) =>
          mutations.reorderTask({
            accountId: ACCOUNT_ID,
            taskId: 's1',
            taskListId: 'list-1',
            ...to,
          });
        network.down = true;
        yield* place({ parentId: 'p', previousId: 's2' });
        yield* place({});
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        const outdent = (yield* (yield* PendingOpRepo).listAll).findLast(
          (op) => op.kind === 'reorderTask' && op.eventId === 's1',
        );
        yield* mutations.discardPendingOp(outdent!.id);
        expect(yield* placed).toContain('list-1/s1/p');
        network.down = false;
        yield* drainAll(mutations);
        expect(google.taskOf('list-1', 'p')?.deleted).toBeUndefined();
        expect(google.taskOf('list-1', 's1')?.deleted).toBeUndefined();
      }),
    );
  });

  it.effect('a subtask back under a parent whose delete waits keeps the parent', () => {
    // Sequence 880: the subtask moved out, its parent was deleted without
    // it, and the move was undone. Google deletes a parent's subtasks with
    // it: the delete went on and took the subtask the user had kept.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveOf(mutations, PACK, 'list-1', 'list-2');
        yield* mutations.processPendingOps;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        const [own] = yield* (yield* PendingOpRepo).listAll;
        yield* mutations.discardPendingOp(own!.id);
        expect(yield* placed).toEqual(['list-1/p', 'list-1/s1/p']);
        network.down = false;
        yield* drainAll(mutations);
        expect(google.taskOf('list-1', 'p')?.deleted).toBeUndefined();
        expect(google.taskOf('list-1', 's1')?.deleted).toBeUndefined();
        // The subtask deleted with the parent stays deleted.
        expect(google.taskOf('list-1', 's2')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect(
    'a subtask that had moved back keeps the parent too when its first move is undone',
    () => {
      // Sequence 6715: the subtask moved out and back, its parent was deleted
      // without it, and the first move was undone. The move back went with
      // it, the subtask was Google's again, under the parent, and the
      // parent's delete took it along: its row was in the source already,
      // where only a row still in the destination was looked at.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* moveOf(mutations, PACK, 'list-1', 'list-2');
          yield* mutations.processPendingOps;
          yield* moveOf(mutations, PACK, 'list-2', 'list-1');
          yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
          const [own] = yield* (yield* PendingOpRepo).listAll;
          yield* mutations.discardPendingOp(own!.id);
          expect(yield* placed).toEqual(['list-1/p', 'list-1/s1/p']);
          network.down = false;
          yield* drainAll(mutations);
          expect(google.taskOf('list-1', 'p')?.deleted).toBeUndefined();
          expect(google.taskOf('list-1', 's1')?.deleted).toBeUndefined();
          expect(google.taskOf('list-1', 's2')?.deleted).toBe(true);
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        }),
      );
    },
  );

  it.effect(
    'a move back over a lost move, the task deleted elsewhere, leaves no row behind',
    () => {
      // Sequence 829 at 80 steps: the move landed with its answer lost,
      // another device deleted the task where it had landed (Google takes
      // its subtasks along), and the user moved it back. The first move's
      // retry met a 404 and found the task deleted there.
      const google = newFake();
      const network = losingFirstMove(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
          yield* mutations.processPendingOps;
          for (const id of ['s1', 's2', 'p']) {
            google.deleteTaskServerSide('list-2', id);
          }
          yield* moveOf(mutations, TRIP, 'list-2', 'list-1');
          network.down = false;
          yield* drainAll(mutations);
          expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
          expect(
            yield* (yield* SqlClient)`SELECT id, list_id, sync_status FROM tasks WHERE id IN ('p', 's1', 's2') AND sync_status = 'pending'`,
          ).toEqual([]);
        }),
      );
    },
  );

  it.effect('a pull leaves a deleted task gone where a move with a lost answer took it', () => {
    // Sequence 693: the move landed with its answer lost, the user deleted
    // the task in its new list, and a pull of that list — Google lists the
    // task there, its copy here still in the source — wrote it back.
    const google = newFake();
    const network = losingFirstMove(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        yield* mutations.processPendingOps;
        expect(google.taskOf('list-2', 'p')).toBeDefined();
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-2' });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* placed).toEqual([]);
        network.down = false;
        yield* drainAll(mutations);
        expect(google.tasksIn('list-2').map((task) => task.id)).toEqual(['t2']);
        expect(yield* placed).toEqual([]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* copies).toEqual([]);
      }),
    );
  });

  it.effect('a subtask Google deleted while its parent’s move waits does not stay behind', () => {
    // Sequence 746: the pull reported the subtask deleted in the list
    // Google had it in, while its row sat in the list the queued move
    // shows it in. The row stayed there, pending, with nothing to settle it.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        google.now += MINUTE;
        google.deleteTaskServerSide('list-1', 's2');
        google.now += MINUTE;
        yield* TestClock.adjust('2 minutes');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p']);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* placed).toEqual(['list-2/p', 'list-2/s1/p']);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* copies).toEqual([]);
      }),
    );
  });

  it.effect('a move that landed and whose task was deleted there since takes the task away', () => {
    // Sequence 1800: the move landed with its answer lost and another
    // device deleted the task in its new list. The retry's 404 put the
    // rows back in the source, where Google sends no tombstone for them.
    const google = newFake();
    const network = losingFirstMove(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveOf(mutations, TRIP, 'list-1', 'list-2');
        yield* mutations.processPendingOps;
        // The subtask moved back on its own since, its move still queued.
        yield* moveOf(mutations, PACK, 'list-2', 'list-1');
        google.now += MINUTE;
        for (const id of ['s1', 's2', 'p']) {
          google.deleteTaskServerSide('list-2', id);
        }
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* placed).toEqual([]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* copies).toEqual([]);
      }),
    );
  });
});

/**
 * Gaps the sequences found that are not closed yet: each test shows one,
 * skipped until a change closes it (then it goes in the gate).
 */
describe('pending-op queue: open gaps the sequences found', () => {
  it.effect("a discard after a pull brought Google's newer copy shows Google's copy", () => {
    // Sequences 6, 8, 22 and 23: the pull skipped a row a queued op held
    // and its token moved past Google's copy; the discard put back the op's
    // snapshot, older than that copy, as synced — for good, since no pull
    // sends the copy again. Google's copy of a held event is kept beside
    // its row now, and the pull writes it there.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Standup (moved)' },
          eventId: 'e1',
        });
        google.putEvent('cal-1', {
          ...google.eventOf('cal-1', 'e1')!,
          description: 'Agenda from another device',
        });
        yield* TestClock.adjust('1 minute');
        yield* engine.syncAll;
        const [op] = yield* (yield* PendingOpRepo).listAll;
        yield* mutations.discardPendingOp(op!.id);
        network.down = false;
        for (let round = 0; round < 2; round += 1) {
          yield* TestClock.adjust('2 minutes');
          yield* engine.syncAll;
        }
        const [row] =
          yield* (yield* SqlClient)`SELECT description FROM events WHERE id = 'e1'`.pipe(
            rowsOf(Schema.Struct({ description: Schema.NullOr(Schema.String) })),
          );
        expect(row?.description).toBe('Agenda from another device');
      }),
    );
  });

  it.effect('a task move discarded after it landed leaves the task where Google has it', () => {
    // Sequences 208, 281 and others: the move landed with its answer lost,
    // and the discard put the rows back in the source without asking
    // Google. Google sends the source no tombstone for a task that left
    // it: the task showed where it was for good, and an edit of it met a
    // 404. A sent move's discard asks the destination first now, as an
    // event move's does.
    const google = newFake();
    let loseMove = true;
    let down = false;
    google.fault = (call) => {
      if (call.method === 'GET') {
        return undefined;
      }
      if (loseMove && call.url.includes('/move')) {
        loseMove = false;
        down = true;
        return 'lost';
      }
      return down ? 'refused' : undefined;
    };
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        yield* mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: due(7).slice(0, 10), title: 'Call' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-1' },
          taskId: 't2',
          taskListId: 'list-2',
        });
        yield* mutations.processPendingOps;
        expect(google.taskOf('list-1', 't2')).toBeDefined();
        // A pull while the move waits: the moved row is held, the copy in
        // list-1 skipped, and the watermark moves past it.
        google.now += 2 * MINUTE;
        yield* TestClock.adjust('2 minutes');
        yield* engine.syncAll;
        const [op] = yield* (yield* PendingOpRepo).listAll;
        yield* mutations.discardPendingOp(op!.id);
        down = false;
        for (let round = 0; round < 2; round += 1) {
          google.now += 2 * MINUTE;
          yield* TestClock.adjust('2 minutes');
          yield* engine.syncAll;
        }
        const rows = yield* (yield* SqlClient)`SELECT list_id FROM tasks WHERE id = 't2'`.pipe(
          rowsOf(Schema.Struct({ list_id: Schema.String })),
        );
        expect(rows.map((row) => row.list_id)).toEqual(['list-1']);
      }),
    );
  });

  it.effect('a change to a subtask whose parent’s delete waits is refused', () => {
    // Sequence 864, as it was: the parent was deleted with its subtasks, a
    // pull put their copies back while the deletes waited, and the user
    // edited one subtask. Its own delete went, the parent's stayed ahead,
    // and Google deleted the subtask with its parent: the edit met a 404.
    // Nothing comes back while the deletes wait now, so there is nothing
    // to edit, and a change that names the task anyway is turned down.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const engine = yield* SyncEngine;
        network.down = true;
        yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-1' });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* engine.syncAll;
        const edited = yield* Effect.result(
          mutations.updateTask({
            accountId: ACCOUNT_ID,
            changes: { notes: 'Passport' },
            taskId: 's1',
            taskListId: 'list-1',
          }),
        );
        expect(Result.isFailure(edited) && edited.failure).toMatchObject({
          _tag: 'TaskNotFoundError',
        });
        network.down = false;
        yield* mutations.retryPendingOps;
        yield* mutations.processPendingOps;
        expect(google.taskOf('list-1', 'p')?.deleted).toBe(true);
        expect(google.taskOf('list-1', 's1')?.deleted).toBe(true);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });
});

// ---- the seeded series, for the scripted runs ----

/** `r1` (newFake): cal-1, daily, six times from its first start. */
const R1 = { accountId: ACCOUNT_ID, calendarId: 'cal-1', masterId: 'r1' };
const R1_START = START + 2 * DAY + 5 * HOUR;
/** `r2` (newFake): cal-2, daily, five times; its second occurrence moved, its third cancelled. */
const R2 = { accountId: ACCOUNT_ID, calendarId: 'cal-2', masterId: 'r2' };
const R2_START = START + 4 * DAY + HOUR;
const EVERY_OTHER_DAY = ['RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4'];

/** Where Google draws a series, as starts. */
const drawnOnGoogle = (google: FakeGoogle, calendarId: string, masterId: string): Array<number> =>
  google
    .instancesOf(calendarId, masterId, WINDOW_FROM, WINDOW_TO)
    .map((instance) => Date.parse(instance.start?.dateTime ?? ''));

/** Where the client shows an event: `calendar status`, one entry per row. */
const shownAt = (eventId: string) =>
  Effect.gen(function* () {
    const rows =
      yield* (yield* SqlClient)`SELECT calendar_id, sync_status FROM events WHERE id = ${eventId} ORDER BY calendar_id`.pipe(
        rowsOf(Schema.Struct({ calendar_id: Schema.String, sync_status: Schema.String })),
      );
    return rows.map((row) => `${row.calendar_id} ${row.sync_status}`);
  });

/** Discards whatever is still queued. */
const discardAll = (mutations: EventMutationsShape) =>
  Effect.gen(function* () {
    for (const op of yield* (yield* PendingOpRepo).listAll) {
      yield* mutations.discardPendingOp(op.id);
    }
  });

const moveE1 = (mutations: EventMutationsShape, from: string, to: string) =>
  mutations.moveEvent({
    accountId: ACCOUNT_ID,
    calendarId: from,
    eventId: 'e1',
    target: { accountId: ACCOUNT_ID, calendarId: to },
  });

/** The first write of this kind lands with its answer lost; every later one is refused (503). */
const lostThenRefused = (google: FakeGoogle, matches: (call: FakeCall) => boolean) => {
  let lose = true;
  google.fault = (call) => {
    if (!matches(call)) {
      return undefined;
    }
    const fault = lose ? 'lost' : 'refused';
    lose = false;
    return fault;
  };
};

describe('pending-op queue: what a pull tells of a queued create or move', () => {
  it.effect('a create that landed is settled by the page that brings its event', () => {
    // The gap the first sequences named "a landed create's discard hides
    // an event Google has": the create's answer was lost, a pull brought
    // the event and skipped the pending row, and its token moved on. A
    // discard then took the row away for good.
    const google = newFake();
    lostThenRefused(google, (call) => call.method === 'POST');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Dentist',
        });
        yield* mutations.processPendingOps;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        yield* discardAll(mutations);
        expect(yield* shownAt(created.id)).toEqual(['cal-1 synced']);
        expect(google.eventOf('cal-1', created.id)?.summary).toBe('Dentist');
      }),
    );
  });

  it.effect('a full list that no longer names a held event leaves nothing to put back', () => {
    // Review (Opus, round 7): an event with an edit queued, deleted on
    // another device, and the sync token expired. The full list just left
    // the event out; Google's copy stayed with the edit, and discarding it
    // put the event back as synced, for good: no page reports it again.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Standup (new room)' },
          eventId: 'e1',
        });
        google.deleteEventServerSide('cal-1', 'e1');
        google.expireSyncTokens('cal-1');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        yield* discardAll(mutations);
        expect(yield* shownAt('e1')).toEqual([]);
      }),
    );
  });

  it.effect('a move never sent is not settled by an event of its id the destination has', () => {
    // Review (Codex, round 6): Google's ids repeat across calendars. A
    // move that had not gone out yet was taken as landed when a page of
    // its destination named an event of that id — the destination's own —
    // and left the queue, with the event still in its source on Google.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const ops = yield* PendingOpRepo;
        // As a move waiting behind another change leaves it: queued, unsent.
        yield* ops.enqueue(
          PendingOp.make({
            accountId: ACCOUNT_ID,
            attempts: 0,
            calendarId: 'cal-1',
            createdAt: START,
            eventId: 'e1',
            id: 'unsent-move',
            kind: 'move',
            nextAttemptAt: START + 60 * MINUTE,
            targetCalendarId: 'cal-2',
          }),
        );
        google.putEvent('cal-2', {
          ...google.eventOf('cal-1', 'e1')!,
          summary: 'Standup (theirs)',
        });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map((op) => op.id)).toEqual(['unsent-move']);
      }),
    );
  });

  it.effect('a move that landed is settled by the page of the calendar it went to', () => {
    // A move's answer was lost, both pages told of it (gone here, there
    // now) and were skipped, and a discard that Google did not answer put
    // the event back in its source, where Google has it no more.
    const google = newFake();
    lostThenRefused(
      google,
      (call) => call.url.includes('/move') || /\/events\/e1$/.test(new URL(call.url).pathname),
    );
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        yield* discardAll(mutations);
        expect(yield* shownAt('e1')).toEqual(['cal-2 synced']);
      }),
    );
  });

  it.effect('a move Google never makes puts nothing back where a pull found the event gone', () => {
    // Another device deleted the event while its move waited: the source's
    // page said so and its token moved on. The move then met a 404, the
    // destination had no such event either, and the rows went back to the
    // source as Google's, for good.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        google.deleteEventServerSide('cal-1', 'e1');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(yield* shownAt('e1')).toEqual([]);
      }),
    );
  });

  it.effect('a move back keeps its rows when a page tells of the move out before it', () => {
    // The event went to another calendar and comes back while offline. The
    // page of the calendar it comes back to still reports it gone (the
    // first move); that deleted the rows the move back had put there, and
    // its landing found none to settle.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        network.down = true;
        yield* moveE1(mutations, 'cal-2', 'cal-1');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shownAt('e1')).toEqual(['cal-1 pending']);
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(yield* shownAt('e1')).toEqual(['cal-1 synced']);
        expect(google.eventOf('cal-1', 'e1')?.summary).toBe('Standup');
      }),
    );
  });

  it.effect('news of an event its queued move takes out of the calendar reaches its rows', () => {
    // Sequence 2443: another device renamed the event, then it was moved
    // while offline. The page of the calendar it leaves left it out —
    // written there, it showed in both calendars — and its token moved
    // on: given up, the move put the old title back for good.
    const google = newFake();
    const network = writesDown(google);
    const titles = Effect.gen(function* () {
      const rows =
        yield* (yield* SqlClient)`SELECT calendar_id, sync_status, title FROM events WHERE id = 'e3'`.pipe(
          rowsOf(
            Schema.Struct({
              calendar_id: Schema.String,
              sync_status: Schema.String,
              title: Schema.String,
            }),
          ),
        );
      return rows.map((row) => `${row.calendar_id} ${row.sync_status} ${row.title}`);
    });
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.patchEventServerSide('cal-2', 'e3', { summary: 'Review (moved room)' });
        network.down = true;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          eventId: 'e3',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-1' },
        });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        // Where its rows are: in the calendar the move takes it to.
        expect(yield* titles).toEqual(['cal-1 pending Review (moved room)']);
        // Never sent, the move goes back at once.
        yield* discardAll(mutations);
        expect(yield* titles).toEqual(['cal-2 synced Review (moved room)']);
      }),
    );
  });

  it.effect('news of an occurrence nothing here changed reaches a moving series too', () => {
    // Review (Opus, round 4): a series moved while offline, and another
    // device renamed one occurrence and cancelled another. The page of the
    // calendar it leaves brought both exceptions; with no row at their ids
    // nothing was written, the token moved on, and once the move was given
    // up the series was back without them for good.
    const google = newFake();
    const network = writesDown(google);
    const third = googleInstanceId('r1', R1_START + 2 * DAY, false);
    const fourth = googleInstanceId('r1', R1_START + 3 * DAY, false);
    const exceptions = Effect.gen(function* () {
      const rows =
        yield* (yield* SqlClient)`SELECT id, calendar_id, sync_status, status, title FROM events
        WHERE id IN (${third}, ${fourth}) ORDER BY id`.pipe(
          rowsOf(
            Schema.Struct({
              calendar_id: Schema.String,
              id: Schema.String,
              status: Schema.String,
              sync_status: Schema.String,
              title: Schema.String,
            }),
          ),
        );
      return rows.map(
        (row) =>
          `${row.id === third ? 'third' : 'fourth'} ${row.calendar_id} ${row.sync_status} ${row.status === 'cancelled' ? 'cancelled' : row.title}`,
      );
    });
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'r1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        google.patchEventServerSide('cal-1', third, { summary: 'Yoga (outside)' });
        google.deleteEventServerSide('cal-1', fourth);
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        // With the series' rows, where the move takes them.
        expect(yield* exceptions).toEqual([
          'third cal-2 pending Yoga (outside)',
          'fourth cal-2 pending cancelled',
        ]);
        yield* discardAll(mutations);
        expect(yield* exceptions).toEqual([
          'third cal-1 synced Yoga (outside)',
          'fourth cal-1 synced cancelled',
        ]);
      }),
    );
  });

  it.effect('the occurrences of a series take what the page that settles its move brings', () => {
    // Sequences 1148 and 1777: the series' move landed with its answer
    // lost, and another device renamed it in its new calendar, which
    // Google copies onto every exception. The page brought the master and
    // the exceptions; their rows were still the move's, and were skipped.
    const google = newFake();
    lostThenRefused(google, (call) => call.url.includes('/move'));
    const moved = googleInstanceId('r2', R2_START + DAY, false);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          eventId: 'r2',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-1' },
        });
        yield* mutations.processPendingOps;
        google.patchEventServerSide('cal-1', 'r2', { summary: 'Sprint review' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT calendar_id, sync_status, title FROM events WHERE id IN ('r2', ${moved}) ORDER BY id`.pipe(
            rowsOf(
              Schema.Struct({
                calendar_id: Schema.String,
                sync_status: Schema.String,
                title: Schema.String,
              }),
            ),
          );
        expect(rows).toEqual([
          { calendar_id: 'cal-1', sync_status: 'synced', title: 'Sprint review' },
          { calendar_id: 'cal-1', sync_status: 'synced', title: 'Sprint review' },
        ]);
      }),
    );
  });
});

/** An event row's guest list, as the app stores it. */
const GuestsJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      email: Schema.optional(Schema.String),
      responseStatus: Schema.optional(Schema.String),
    }),
  ),
);

/** The account's own answer on an event's row. */
const selfResponse = (eventId: string) =>
  Effect.gen(function* () {
    const rows = yield* (yield* SqlClient)`SELECT attendees FROM events WHERE id = ${eventId}`.pipe(
      rowsOf(Schema.Struct({ attendees: Schema.NullOr(Schema.String) })),
    );
    const guests = yield* Schema.decodeEffect(GuestsJson)(rows[0]?.attendees ?? '[]').pipe(
      Effect.orDie,
    );
    return guests.find((guest) => guest.email === EMAIL)?.responseStatus;
  });

/** An edit of e1. */
const editE1 = (
  mutations: EventMutationsShape,
  changes: { readonly description?: string; readonly title?: string },
) => mutations.updateEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', changes, eventId: 'e1' });

describe("pending-op queue: Google's copy and the changes laid over it", () => {
  it.effect('a second edit of an event whose edit is parked stays parked', () => {
    // Both renamed the event, and a pull parked the user's rename. The row
    // then carries Google's etag (it is Google's version with the user's
    // title over it): a second edit replaced the parked op with one on
    // that etag, the PATCH went through, and Google's title was gone
    // without anyone having been asked.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* editE1(mutations, { title: 'Standup (mine)' });
        google.patchEventServerSide('cal-1', 'e1', { summary: 'Standup (theirs)' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map((op) => op.conflictAt !== undefined)).toEqual([true]);
        yield* editE1(mutations, { description: 'Bring the numbers' });
        network.down = false;
        yield* drainAll(mutations);
        expect(google.eventOf('cal-1', 'e1')?.summary).toBe('Standup (theirs)');
        const [parked] = yield* ops.listAll;
        expect(parked?.conflictAt).toBeDefined();
        expect(parked?.payload?.title).toBe('Standup (mine)');
        expect(parked?.payload?.description).toBe('Bring the numbers');
        expect(parked?.beforePayload?.title).toBe('Standup (theirs)');
      }),
    );
  });

  it.effect(
    'a full list that brings an unchanged event leaves a queued guest-list edit alone',
    () => {
      // After an expired token the calendar is listed in full: every held
      // event comes again, changed or not. A guest-list edit differs from
      // Google's list by its nature, and parked as "changed on Google".
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* mutations.updateEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            changes: {
              attendees: [
                Attendee.make({ email: 'guest@example.com', responseStatus: 'needsAction' }),
              ],
            },
            eventId: 'e1',
          });
          google.expireSyncTokens('cal-1');
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          const [queued] = yield* (yield* PendingOpRepo).listAll;
          expect(queued?.kind).toBe('update');
          expect(queued?.conflictAt).toBeUndefined();
        }),
      );
    },
  );

  it.effect('an answer queued before an edit stays on the row through a pull', () => {
    // The user accepted, then renamed; the organizer wrote a description.
    // The pull laid the rename over Google's version, guests and all, and
    // the row showed "not answered" again until the rename landed.
    const google = newFake();
    google.putEvent('cal-1', {
      ...timed('invite', 6, 9, 'Planning'),
      attendees: [
        { email: EMAIL, responseStatus: 'needsAction', self: true },
        { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
      ],
      organizer: { email: 'host@example.com' },
    });
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.respondToEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'invite',
          response: 'accepted',
        });
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Planning (mine)' },
          eventId: 'invite',
        });
        expect(yield* selfResponse('invite')).toBe('accepted');
        google.patchEventServerSide('cal-1', 'invite', { description: 'Agenda attached' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* selfResponse('invite')).toBe('accepted');
      }),
    );
  });

  it.effect(
    "an edit behind an answer keeps what the answer's reply brought of another device",
    () => {
      // The organizer wrote a description after the last pull. The user
      // accepted and renamed: the answer met a 412, went again unchecked and
      // came back with that description, which became Google's copy as it
      // stood. The rename behind it was not laid over it: its payload still
      // held the old, empty description, read as the user's own change, and
      // the PATCH wrote it over the organizer's.
      const google = newFake();
      google.putEvent('cal-1', {
        ...timed('invite', 6, 9, 'Planning'),
        attendees: [
          { email: EMAIL, responseStatus: 'needsAction', self: true },
          { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
        ],
        organizer: { email: 'host@example.com' },
      });
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* mutations.respondToEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId: 'invite',
            response: 'accepted',
          });
          yield* mutations.updateEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            changes: { title: 'Planning (mine)' },
            eventId: 'invite',
          });
          google.patchEventServerSide('cal-1', 'invite', { description: 'Agenda attached' });
          network.down = false;
          yield* drainAll(mutations);
          expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
          const theirs = google.eventOf('cal-1', 'invite');
          expect(theirs?.summary).toBe('Planning (mine)');
          expect(theirs?.description).toBe('Agenda attached');
          expect(yield* selfResponse('invite')).toBe('accepted');
        }),
      );
    },
  );

  it.effect("a rename behind a move keeps what the move's answer brought of another device", () => {
    // Moved and renamed while offline; another device rewrote the
    // description before the move landed. The move's answer became
    // Google's copy as it stood, and the rename behind it, never laid over
    // it, read the old description as the user's own and sent it back.
    const google = newFake();
    google.patchEventServerSide('cal-1', 'e1', { description: 'Dial-in 123' });
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          changes: { title: 'Standup (mine)' },
          eventId: 'e1',
        });
        google.patchEventServerSide('cal-1', 'e1', { description: 'Dial-in 456' });
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const theirs = google.eventOf('cal-2', 'e1');
        expect(theirs?.summary).toBe('Standup (mine)');
        expect(theirs?.description).toBe('Dial-in 456');
      }),
    );
  });

  it.effect(
    'a delete made while a landed move rebuilds the row leaves no pending row behind',
    () => {
      // The move's answer held another device's change, and the rename
      // behind it was laid over it: its row read from the queue and written
      // apart. A delete in between took the row; the write put it back,
      // pending, and the delete's landing left it there with no op.
      const google = newFake();
      const network = writesDown(google);
      const pause: Pause = { current: Effect.void };
      return Effect.gen(function* () {
        yield* TestClock.setTime(START);
        yield* (yield* AccountRepo).upsert(
          Account.make({
            contactsEnabled: false,
            createdAt: 1,
            email: EMAIL,
            id: ACCOUNT_ID,
            provider: 'google',
            status: 'ok',
            tasksEnabled: true,
          }),
        );
        yield* (yield* SyncEngine).syncAll;
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          changes: { title: 'Standup (mine)' },
          eventId: 'e1',
        });
        google.patchEventServerSide('cal-1', 'e1', { description: 'Dial-in 456' });
        network.down = false;
        // The delete starts when the landing is about to write the row.
        const sql = yield* SqlClient;
        const reading = yield* Deferred.make<void>();
        pause.events = Effect.suspend(() => {
          pause.events = Effect.void;
          return Effect.andThen(
            Deferred.succeed(reading, undefined),
            Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
              concurrency: 1,
              discard: true,
            }),
          );
        });
        const deleting = yield* Effect.forkChild(
          Effect.andThen(
            Deferred.await(reading),
            mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-2', eventId: 'e1' }),
          ),
        );
        yield* mutations.processPendingOps;
        yield* Fiber.join(deleting);
        yield* drainAll(mutations);
        for (const op of yield* (yield* PendingOpRepo).listAll) {
          if (op.conflictAt !== undefined) {
            yield* mutations.resolveConflict({ choice: 'mine', opId: op.id });
          }
        }
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(
          yield* sql`SELECT calendar_id, sync_status FROM events WHERE id = 'e1' AND status != 'cancelled'`,
        ).toEqual([]);
      }).pipe(Effect.provide(layerFor(google, pause)));
    },
  );

  it.effect('an edit behind a create keeps what the page that settles the create brought', () => {
    // The create's answer was lost, another device rewrote the new event's
    // description, and the user renamed it. The page that brings the event
    // settles the create; the rename behind it is laid over that record,
    // or it sends the description the event was made with back over it.
    const google = newFake();
    lostThenRefused(google, (call) => call.method !== 'GET');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          description: 'Bring the form',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Dentist',
        });
        yield* mutations.processPendingOps;
        google.patchEventServerSide('cal-1', created.id, { description: 'Bring both forms' });
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Dentist (moved)' },
          eventId: created.id,
        });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        google.fault = undefined;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const theirs = google.eventOf('cal-1', created.id);
        expect(theirs?.summary).toBe('Dentist (moved)');
        expect(theirs?.description).toBe('Bring both forms');
      }),
    );
  });

  it.effect('a time both sides changed stays the user’s whole time while it waits', () => {
    // The user shortened the event; another device moved it an hour on.
    // That clashes, and what waits for the choice must be a time someone
    // set: the user's start with the user's end. Only the field the user
    // had changed was kept, over Google's start: it ended before it began.
    const google = newFake();
    const network = writesDown(google);
    const start = START + DAY + 9 * HOUR;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { endUtc: start + HOUR / 2 },
          eventId: 'e1',
        });
        google.patchEventServerSide('cal-1', 'e1', {
          end: { dateTime: iso(start + 2 * HOUR) },
          start: { dateTime: iso(start + HOUR) },
        });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        const [parked] = yield* (yield* PendingOpRepo).listAll;
        expect(parked?.conflictAt).toBeDefined();
        expect([parked?.payload?.startUtc, parked?.payload?.endUtc]).toEqual([
          start,
          start + HOUR / 2,
        ]);
        expect(parked?.beforePayload?.startUtc).toBe(start + HOUR);
      }),
    );
  });

  it.effect('a move that landed unseen lets a delete made in its destination through', () => {
    // The move's answer was lost and the user deleted the event where the
    // move had put it. The page of that calendar brought the event on the
    // etag the move gave it: the delete, on the old one, was parked before
    // the page settled the move — though nobody else had touched the event.
    const google = newFake();
    lostThenRefused(google, (call) => call.url.includes('/move') || call.method === 'DELETE');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-2', eventId: 'e1' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(
          (yield* (yield* PendingOpRepo).listAll).map((op) => [op.kind, op.conflictAt]),
        ).toEqual([['delete', undefined]]);
        google.fault = undefined;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-2', 'e1')?.status).toBe('cancelled');
      }),
    );
  });

  it.effect('a guest-list edit the user kept is not parked again by the version they saw', () => {
    // Keep mine on a guest-list clash, and the retry meets a 503. A pull
    // that brings the very version the user compared against parked the
    // edit again: its guests differ from Google's, as they did.
    const google = newFake();
    google.putEvent('cal-1', {
      ...timed('invite', 6, 9, 'Planning'),
      attendees: [
        { email: EMAIL, organizer: true, responseStatus: 'accepted', self: true },
        { email: 'bob@example.com', responseStatus: 'needsAction' },
      ],
    });
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: {
            attendees: [
              Attendee.make({
                email: EMAIL,
                isOrganizer: true,
                isSelf: true,
                responseStatus: 'accepted',
              }),
              Attendee.make({ email: 'bob@example.com', responseStatus: 'needsAction' }),
              Attendee.make({ email: 'carol@example.com', responseStatus: 'needsAction' }),
            ],
          },
          eventId: 'invite',
        });
        google.patchEventServerSide('cal-1', 'invite', { description: 'Agenda attached' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        const [parked] = yield* ops.listAll;
        expect(parked?.conflictAt).toBeDefined();
        yield* mutations.resolveConflict({ choice: 'mine', opId: parked!.id });
        yield* mutations.processPendingOps;
        expect((yield* ops.listAll).map((op) => op.conflictAt)).toEqual([undefined]);
        // The same version again: a full list after an expired token.
        google.expireSyncTokens('cal-1');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map((op) => op.conflictAt)).toEqual([undefined]);
      }),
    );
  });

  it.effect('a move queued while a full list pages is not told its event is gone', () => {
    // A full list tells a queued move its event is gone from the source
    // by not naming it. One queued after the page that named the event
    // was judged by the same rule: never seen "leaving", so "gone" — and
    // given up later, the event was deleted here though Google has it.
    const google = newFake({ pageSize: 1 });
    const network = writesDown(google);
    let pages = 0;
    let pagesWhenMoved = -1;
    const gate: { release?: () => void } = {};
    const firstPage = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        google.expireSyncTokens('cal-1');
        google.onRequest = (call) => {
          const url = new URL(call.url);
          if (
            url.pathname.endsWith('/calendars/cal-1/events') &&
            !url.searchParams.has('syncToken')
          ) {
            pages += 1;
            // The second page is asked for: the first, which names e1, is in.
            if (pages === 2) {
              gate.release?.();
            }
          }
        };
        const moving = yield* Effect.forkChild(
          Effect.andThen(
            Effect.promise(() => firstPage),
            Effect.andThen(
              moveE1(mutations, 'cal-1', 'cal-2'),
              Effect.sync(() => {
                pagesWhenMoved = pages;
              }),
            ),
          ),
        );
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        yield* Fiber.join(moving);
        // The move came in while the list was still paging.
        expect(pagesWhenMoved).toBeGreaterThanOrEqual(2);
        expect(pagesWhenMoved).toBeLessThan(pages);
        const [move] = yield* (yield* PendingOpRepo).listAll;
        expect(move?.kind).toBe('move');
        expect(move?.sourceGone).toBeUndefined();
      }),
    );
  });

  it.effect('a page with a deleted series and its exception writes neither', () => {
    // The user deleted the series (its delete waits) and another device
    // renamed it, which gives its exceptions the title too: the page
    // brings the master and the exception together. The master is the
    // copy its delete holds and is not written; the exception, let
    // through to go on the table with it, showed alone.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.deleteRecurring({ ...R2, originalStartUtc: R2_START, scope: 'series' });
        google.patchEventServerSide('cal-2', 'r2', { summary: 'Sprint (renamed)' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        const rows =
          yield* (yield* SqlClient)`SELECT id FROM events WHERE id LIKE 'r2%' ORDER BY id`.pipe(
            rowsOf(Schema.Struct({ id: Schema.String })),
          );
        expect(rows).toEqual([]);
        // The delete asks, and what it would put back is Google's version.
        const [remove] = yield* (yield* PendingOpRepo).listAll;
        expect(remove?.conflictAt).toBeDefined();
        expect(remove?.beforePayload?.title).toBe('Sprint (renamed)');
        expect(remove?.beforeOverrides?.map((row) => row.title)).toContain('Sprint (renamed)');
      }),
    );
  });

  it.effect('a series deleted elsewhere takes its other changed occurrences along', () => {
    // The user deleted one changed occurrence (its delete waits) and
    // another device deleted the series. The page names the series alone.
    // What tied the waiting delete to that series was the copy it held,
    // which the same page had just removed: the series' other exception
    // stayed, an event of its own, until a full resync.
    const google = newFake();
    const network = writesDown(google);
    const moved = googleInstanceId('r2', R2_START + DAY, false);
    const fourth = R2_START + 3 * DAY;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* mutations.updateRecurring({
          ...R2,
          changes: { location: 'Room 4' },
          originalStartUtc: fourth,
          scope: 'instance',
        });
        yield* mutations.processPendingOps;
        network.down = true;
        yield* mutations.deleteRecurring({
          ...R2,
          originalStartUtc: R2_START + DAY,
          scope: 'instance',
        });
        google.deleteEventServerSide('cal-2', 'r2');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        const rows =
          yield* (yield* SqlClient)`SELECT id, sync_status FROM events WHERE id LIKE 'r2%' ORDER BY id`.pipe(
            rowsOf(Schema.Struct({ id: Schema.String, sync_status: Schema.String })),
          );
        // The user's own delete keeps its tombstone until it is sent.
        expect(rows).toEqual([{ id: moved, sync_status: 'pending' }]);
      }),
    );
  });

  it.effect(
    'an answer given while a guest-list edit is parked leaves the guests to that choice',
    () => {
      // The user added a guest; another device added another, and the pull
      // parked the edit. The user then answered the invitation: the answer
      // went out with the row's guest list, the user's, and Google had the
      // one guest more and the other less while the banner still asked.
      const google = newFake();
      google.putEvent('cal-1', {
        ...timed('invite', 6, 9, 'Planning'),
        attendees: [
          { email: EMAIL, responseStatus: 'needsAction', self: true },
          { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
        ],
        organizer: { email: 'host@example.com' },
      });
      const network = writesDown(google);
      const guests = () =>
        (google.eventOf('cal-1', 'invite')?.attendees ?? []).map((guest) => guest.email).toSorted();
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* mutations.updateEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            changes: {
              attendees: [
                Attendee.make({ email: EMAIL, isSelf: true, responseStatus: 'needsAction' }),
                Attendee.make({
                  email: 'host@example.com',
                  isOrganizer: true,
                  responseStatus: 'accepted',
                }),
                Attendee.make({ email: 'carol@example.com', responseStatus: 'needsAction' }),
              ],
            },
            eventId: 'invite',
          });
          google.patchEventServerSide('cal-1', 'invite', {
            attendees: [
              { email: EMAIL, responseStatus: 'needsAction', self: true },
              { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
              { email: 'dave@example.com', responseStatus: 'needsAction' },
            ],
          });
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          expect(
            (yield* (yield* PendingOpRepo).listAll).map((op) => op.conflictAt !== undefined),
          ).toEqual([true]);
          yield* mutations.respondToEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId: 'invite',
            response: 'accepted',
          });
          network.down = false;
          yield* drainAll(mutations);
          expect(guests()).toEqual(['dave@example.com', 'host@example.com', EMAIL]);
          expect(
            google.eventOf('cal-1', 'invite')?.attendees?.find((guest) => guest.email === EMAIL)
              ?.responseStatus,
          ).toBe('accepted');
          expect(
            (yield* (yield* PendingOpRepo).listAll).map((op) => [
              op.kind,
              op.conflictAt !== undefined,
            ]),
          ).toEqual([['update', true]]);
        }),
      );
    },
  );

  it.effect('an event deleted while its create was out does not come back with a pull', () => {
    // The create's answer was lost and the user deleted the event: its
    // delete waits behind the create. The page that brings the event wrote
    // it as a row again, there until the delete was sent.
    const google = newFake();
    lostThenRefused(google, (call) => call.method === 'POST' || call.method === 'DELETE');
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Dentist',
        });
        yield* mutations.processPendingOps;
        yield* mutations.deleteEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: created.id,
        });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(yield* shownAt(created.id)).toEqual([]);
        expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.kind)).toEqual(['delete']);
        google.fault = undefined;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(yield* shownAt(created.id)).toEqual([]);
      }),
    );
  });
});

describe('pending-op queue: an occurrence changed under a queued change of its series', () => {
  it.effect("an occurrence's change waits for the retime of its series it was made under", () => {
    // Sequence 931 of the first search: all events an hour later, then the
    // second occurrence renamed at its new time, both while offline. An
    // occurrence's op waited for a create or a new rule of its series
    // ahead of it, not for new times: the series' PATCH waited out one
    // more 503, the occurrence's went first, found no such slot on Google
    // (404), and the rename was dropped. It waits for any change of its
    // series ahead of it now.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { endUtc: R1_START + 2 * HOUR, startUtc: R1_START + HOUR },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        const second = R1_START + DAY + HOUR;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { title: 'Yoga (second)' },
          originalStartUtc: second,
          scope: 'instance',
        });
        // Back online, the series' PATCH meets one more 503.
        let refuse = true;
        google.fault = (call) => {
          if (refuse && call.method === 'PATCH' && call.url.endsWith('/events/r1')) {
            refuse = false;
            return 'refused';
          }
          return undefined;
        };
        yield* drainAll(mutations);
        expect(google.eventOf('cal-1', googleInstanceId('r1', second, false))?.summary).toBe(
          'Yoga (second)',
        );
      }),
    );
  });

  it.effect("an occurrence's own text goes after the text of its series set before it", () => {
    // Sequence 1 of the search on the merged branch: all events got a
    // location, then one occurrence its own, both while offline. The
    // series' PATCH waited out one more 503, the occurrence's went first,
    // and Google copied the series' location over it when that landed
    // (verified live: a changed text goes onto every exception).
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { location: 'Room 1' },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        const second = R1_START + DAY;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { location: 'Room 2' },
          originalStartUtc: second,
          scope: 'instance',
        });
        let refuse = true;
        google.fault = (call) => {
          if (refuse && call.method === 'PATCH' && call.url.endsWith('/events/r1')) {
            refuse = false;
            return 'refused';
          }
          return undefined;
        };
        yield* drainAll(mutations);
        expect(google.eventOf('cal-1', 'r1')?.location).toBe('Room 1');
        expect(google.eventOf('cal-1', googleInstanceId('r1', second, false))?.location).toBe(
          'Room 2',
        );
      }),
    );
  });

  it.effect(
    'an occurrence deleted under a new rule stays deleted when the series is edited again',
    () => {
      // Sequences 77 and 565: every other day draws September 1; that
      // occurrence was deleted, then all events got a location. The edit
      // replaced the queued rule change and went to the back of the queue,
      // behind the occurrence's delete, which waits only for a rule change
      // ahead of it: it went first, found no such slot on Google (404) and
      // counted as done. Then the new rule landed, and Google drew the day
      // the user deleted. The edit goes into the rule change now, where
      // that one stands, ahead of the delete.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* mutations.updateRecurring({
            ...R1,
            changes: { recurrence: EVERY_OTHER_DAY },
            originalStartUtc: R1_START,
            scope: 'series',
          });
          yield* mutations.deleteRecurring({
            ...R1,
            originalStartUtc: R1_START + 6 * DAY,
            scope: 'instance',
          });
          yield* mutations.updateRecurring({
            ...R1,
            changes: { location: 'Studio 2' },
            originalStartUtc: R1_START,
            scope: 'series',
          });
          network.down = false;
          yield* drainAll(mutations);
          expect(drawnOnGoogle(google, 'cal-1', 'r1')).toEqual([
            R1_START,
            R1_START + 2 * DAY,
            R1_START + 4 * DAY,
          ]);
        }),
      );
    },
  );

  it.effect('an occurrence keeps its own text through a later edit of its series', () => {
    // Sequences 485 and 524, and 1080, 2513 and 2801 past the first
    // thousand, each its own way to the same end: all events
    // got a location, then one occurrence its own, then all events a title,
    // all while offline. The second edit of the series replaced the first
    // one's op and sent both fields in one PATCH, after the occurrence's;
    // the location differed from Google's, so Google copied it onto every
    // exception (verified live), over the occurrence's own, which the user
    // set after it. The second edit takes the first one's place in the
    // queue now, ahead of the occurrence's: one PATCH with both fields,
    // then the occurrence's own place.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const series = { ...R2, originalStartUtc: R2_START, scope: 'series' as const };
        const moved = R2_START + DAY;
        network.down = true;
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 1' } });
        yield* mutations.updateRecurring({
          ...R2,
          changes: { location: 'Room 2' },
          originalStartUtc: moved,
          scope: 'instance',
        });
        yield* mutations.updateRecurring({ ...series, changes: { title: 'Sprint review' } });
        // One update of the series, where the first stood; the occurrence
        // shows the series' new title and keeps its own place.
        expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.eventId)).toEqual([
          'r2',
          googleInstanceId('r2', moved, false),
        ]);
        const shown =
          yield* (yield* SqlClient)`SELECT title, location FROM events WHERE id = ${googleInstanceId('r2', moved, false)}`.pipe(
            rowsOf(Schema.Struct({ location: Schema.NullOr(Schema.String), title: Schema.String })),
          );
        expect(shown).toEqual([{ location: 'Room 2', title: 'Sprint review' }]);
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(
          google.requests
            .filter((call) => call.method === 'PATCH')
            .map(
              (call) =>
                `${new URL(call.url).pathname.split('/').at(-1)}: ${Object.keys(call.body ?? {}).join(',')}`,
            ),
        ).toEqual([
          'r2: location,summary',
          // Refused once: the series' text, copied onto it, moved its
          // etag. Laid over that version, it goes again.
          `${googleInstanceId('r2', moved, false)}: location`,
          `${googleInstanceId('r2', moved, false)}: location`,
        ]);
        expect(google.eventOf('cal-2', googleInstanceId('r2', moved, false))).toMatchObject({
          location: 'Room 2',
          summary: 'Sprint review',
        });
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect("a change of the series given up leaves an occurrence's own as it was", () => {
    // Two places for all with an occurrence's own between them are one
    // change of the series, ahead of the occurrence's: given up, it goes
    // whole, and the occurrence's change sends the place it had set itself
    // again, not the series' second one it had taken.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const series = { ...R2, originalStartUtc: R2_START, scope: 'series' as const };
        network.down = true;
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 1' } });
        yield* mutations.updateRecurring({
          ...R2,
          changes: { location: 'Room 2' },
          originalStartUtc: R2_START + DAY,
          scope: 'instance',
        });
        // A place for all once more: Google copies it onto every
        // exception, so the occurrence shows it too.
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 3' } });
        const queued = yield* ops.listAll;
        expect(queued.map((op) => [op.eventId, op.payload?.location])).toEqual([
          ['r2', 'Room 3'],
          [googleInstanceId('r2', R2_START + DAY, false), 'Room 3'],
        ]);
        yield* mutations.discardPendingOp((yield* ops.listAll)[0]!.id);
        // The occurrence's own change is its own, and stays.
        expect((yield* ops.listAll).map((op) => op.eventId)).toEqual([
          googleInstanceId('r2', R2_START + DAY, false),
        ]);
        const rows =
          yield* (yield* SqlClient)`SELECT title, location, sync_status FROM events WHERE id = 'r2'`.pipe(
            rowsOf(
              Schema.Struct({
                location: Schema.NullOr(Schema.String),
                sync_status: Schema.String,
                title: Schema.String,
              }),
            ),
          );
        expect(rows).toEqual([{ location: null, sync_status: 'synced', title: 'Sprint' }]);
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual([
          `PATCH calendars/cal-2/events/${googleInstanceId('r2', R2_START + DAY, false)}`,
        ]);
        expect(google.eventOf('cal-2', 'r2')).toMatchObject({ summary: 'Sprint' });
        expect(
          google.eventOf('cal-2', googleInstanceId('r2', R2_START + DAY, false))?.location,
        ).toBe('Room 2');
      }),
    );
  });

  it.effect("an occurrence changed right after a move goes behind its series' change", () => {
    // Sequence 5378 of a search to 7,000: all events an hour later, the
    // series moved, then one occurrence renamed at its new time, in the
    // move's own millisecond. The move re-queues the series' change a
    // millisecond after itself; the occurrence's sorted ahead of it, went
    // first and found no such slot on Google (404).
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { endUtc: R1_START + 2 * HOUR, startUtc: R1_START + HOUR },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'r1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        const second = R1_START + DAY + HOUR;
        yield* mutations.updateRecurring({
          ...R1,
          calendarId: 'cal-2',
          changes: { title: 'Yoga (second)' },
          originalStartUtc: second,
          scope: 'instance',
        });
        network.down = false;
        yield* drainAll(mutations);
        expect(google.eventOf('cal-2', googleInstanceId('r1', second, false))?.summary).toBe(
          'Yoga (second)',
        );
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect("a series' text set while its create waits wins over an occurrence's own", () => {
    // Sequence 6296 of a search to 7,000: a series made offline, one
    // occurrence's description, then a description for all events. The
    // edit went into the unsent create and left the occurrence's queued
    // change as it was, which then put its older text over the series' on
    // Google, where a series' new text wins once the series is there.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        const start = R2_START + 30 * DAY;
        const series = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          endUtc: start + HOUR,
          isAllDay: false,
          recurrence: ['RRULE:FREQ=DAILY;COUNT=4'],
          startTimeZone: 'UTC',
          startUtc: start,
          title: 'Review',
        });
        const at = { accountId: ACCOUNT_ID, calendarId: 'cal-2', masterId: series.id };
        yield* mutations.updateRecurring({
          ...at,
          changes: { description: 'Second day', location: 'Room 2' },
          originalStartUtc: start + DAY,
          scope: 'instance',
        });
        yield* mutations.updateRecurring({
          ...at,
          changes: { description: 'For all' },
          originalStartUtc: start,
          scope: 'series',
        });
        const occurrenceId = googleInstanceId(series.id, start + DAY, false);
        const shown =
          yield* (yield* SqlClient)`SELECT description, location FROM events WHERE id = ${occurrenceId}`.pipe(
            rowsOf(
              Schema.Struct({
                description: Schema.NullOr(Schema.String),
                location: Schema.NullOr(Schema.String),
              }),
            ),
          );
        expect(shown).toEqual([{ description: 'For all', location: 'Room 2' }]);
        network.down = false;
        yield* drainAll(mutations);
        expect(google.eventOf('cal-2', occurrenceId)).toMatchObject({
          description: 'For all',
          location: 'Room 2',
        });
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect('an edit made right after a move goes behind the change it was made on', () => {
    // Sequence 934 of that search: "does not repeat", the event moved,
    // then new times, all while offline. A move re-queues what waits for
    // its event a millisecond after itself; queued in the move's own
    // millisecond as a change of their own, the new times sorted ahead of
    // the rule's change and went first. They are one change now, behind
    // the move.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R2,
          changes: { recurrence: null },
          originalStartUtc: R2_START,
          scope: 'series',
        });
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          eventId: 'r2',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-1' },
        });
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { endUtc: R2_START + 3 * HOUR, startUtc: R2_START + 2 * HOUR },
          eventId: 'r2',
        });
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(
          google.requests
            .filter((call) => call.method === 'PATCH')
            .map((call) => Object.keys(call.body ?? {}).join(',')),
        ).toEqual(['end,recurrence,start']);
        expect(google.unverified).toEqual([]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect('a later change of a series is not asked about what the one before it set', () => {
    // Sequence 2368 of that search: a rule and a title for all, an
    // occurrence's own place, the event moved, a place for all, then a cut.
    // Queued as two changes of the series, the first went without If-Match
    // (the move had moved the etag), so its answer was laid under the
    // second as Google's newer version, and the rule it had set itself
    // counted as changed on Google: the cut was parked for the user to
    // choose between their own two edits. One change now, one PATCH.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const series = { ...R1, originalStartUtc: R1_START, scope: 'series' as const };
        network.down = true;
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({ ...series, changes: { title: 'title 8' } });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({
          ...series,
          changes: { recurrence: ['RRULE:FREQ=DAILY;COUNT=8'] },
        });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({
          ...R1,
          changes: { location: 'location 21' },
          originalStartUtc: R1_START + DAY,
          scope: 'instance',
        });
        yield* TestClock.adjust('1 second');
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'r1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        const moved = { ...R1, calendarId: 'cal-2' };
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({
          ...moved,
          changes: { location: 'location 37' },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({
          ...moved,
          changes: { title: 'following 40' },
          originalStartUtc: R1_START + 4 * DAY,
          scope: 'following',
        });
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(
          writes(google).filter((write) => write.endsWith('events/r1') || write.includes('/move')),
        ).toEqual([
          'POST calendars/cal-1/events/r1/move → cal-2',
          'PATCH calendars/cal-2/events/r1',
        ]);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-2', 'r1')).toMatchObject({
          location: 'location 37',
          summary: 'title 8',
        });
      }),
    );
  });

  it.effect(
    'a new rule replaces the queued one where it stands, and only it reaches Google',
    () => {
      // Sequence 1702 of that search: every other day, an occurrence
      // deleted, then daily, eight times. Queued behind as a change of its
      // own, the second rule went after the first, which had dropped on
      // Google the exceptions the second draws again. It takes the first
      // one's place in the queue, ahead of the delete made under it.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const series = { ...R1, originalStartUtc: R1_START, scope: 'series' as const };
          const deleted = R1_START + 6 * DAY;
          network.down = true;
          yield* mutations.updateRecurring({ ...series, changes: { recurrence: EVERY_OTHER_DAY } });
          yield* TestClock.adjust('1 second');
          yield* mutations.deleteRecurring({ ...R1, originalStartUtc: deleted, scope: 'instance' });
          yield* TestClock.adjust('1 second');
          yield* mutations.updateRecurring({
            ...series,
            changes: { recurrence: ['RRULE:FREQ=DAILY;COUNT=8'] },
          });
          expect(
            (yield* (yield* PendingOpRepo).listAll).map((op) => `${op.kind} ${op.eventId}`),
          ).toEqual(['update r1', `delete ${googleInstanceId('r1', deleted, false)}`]);
          network.down = false;
          google.requests.length = 0;
          yield* drainAll(mutations);
          expect(writes(google)).toEqual([
            'PATCH calendars/cal-1/events/r1',
            `DELETE calendars/cal-1/events/${googleInstanceId('r1', deleted, false)}`,
          ]);
          expect(google.eventOf('cal-1', 'r1')?.recurrence).toEqual(['RRULE:FREQ=DAILY;COUNT=8']);
          expect(drawnOnGoogle(google, 'cal-1', 'r1')).toEqual(
            [0, 1, 2, 3, 4, 5, 7].map((day) => R1_START + day * DAY),
          );
          expect(google.unverified).toEqual([]);
        }),
      );
    },
  );

  it.effect("a pull of an exception under its series' queued text does not ask", () => {
    // Sequence 1782 of the search with the carried text laid under an
    // exception's change: a place for all landed, which Google copies onto
    // the exception with a new etag; then, offline, another place for all
    // and the exception's own. The pull brought the exception's new etag,
    // the series' carried place no longer lay under the change, and that
    // read as a change of Google's to the place: parked, nobody's doing.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const series = { ...R1, originalStartUtc: R1_START, scope: 'series' as const };
        const second = R1_START + DAY;
        const occurrence = { ...R1, originalStartUtc: second, scope: 'instance' as const };
        yield* mutations.updateRecurring({
          ...occurrence,
          changes: { endUtc: second + 3 * HOUR, startUtc: second + 2 * HOUR },
        });
        yield* drainAll(mutations);
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 1' } });
        yield* drainAll(mutations);
        network.down = true;
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 2' } });
        yield* mutations.updateRecurring({ ...occurrence, changes: { location: 'Room 3' } });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(
          (yield* (yield* PendingOpRepo).listAll).map(
            (op) =>
              `${op.eventId === 'r1' ? 'series' : 'occurrence'} ${op.payload?.location} ${op.conflictAt === undefined ? 'waits' : 'asks'}`,
          ),
        ).toEqual(['series Room 2 waits', 'occurrence Room 3 waits']);
        network.down = false;
        yield* drainAll(mutations);
        expect(google.eventOf('cal-1', 'r1')?.location).toBe('Room 2');
        expect(google.eventOf('cal-1', googleInstanceId('r1', second, false))?.location).toBe(
          'Room 3',
        );
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect(
    'a new rule goes into the update that carries the first, also behind a later one',
    () => {
      // Review (Opus, round 4): every other day; an occurrence's own place; a
      // place for all, then queued behind both as a change of its own; then
      // daily again. The last rule replaced only the last update, and the
      // first one, still ahead, sent "every other day": Google cancelled
      // the occurrence another device had moved, and the daily rule drew
      // its day again, plain. One update holds them all now.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const series = { ...R2, originalStartUtc: R2_START, scope: 'series' as const };
          const before = drawnOnGoogle(google, 'cal-2', 'r2');
          network.down = true;
          yield* mutations.updateRecurring({ ...series, changes: { recurrence: EVERY_OTHER_DAY } });
          yield* TestClock.adjust('1 second');
          yield* mutations.updateRecurring({
            ...R2,
            changes: { location: 'Room 2' },
            originalStartUtc: R2_START + 4 * DAY,
            scope: 'instance',
          });
          yield* TestClock.adjust('1 second');
          yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 3' } });
          yield* TestClock.adjust('1 second');
          yield* mutations.updateRecurring({
            ...series,
            changes: { recurrence: ['RRULE:FREQ=DAILY;COUNT=5'] },
          });
          network.down = false;
          google.requests.length = 0;
          yield* drainAll(mutations);
          // No PATCH of the series names a rule: the one it has is the last.
          expect(
            google.requests
              .filter((call) => call.method === 'PATCH' && call.url.endsWith('/events/r2'))
              .map((call) => Object.keys(call.body ?? {}).join(',')),
          ).toEqual(['location']);
          expect(google.unverified).toEqual([]);
          expect(drawnOnGoogle(google, 'cal-2', 'r2')).toEqual(before);
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        }),
      );
    },
  );

  it.effect('"does not repeat" is sent although an update with a rule stays queued ahead', () => {
    // Review (Codex, round 4): a rule and a title for all, an occurrence's
    // notes, notes for all (which queue behind), then "does not repeat".
    // The cleared rule was written into the update ahead, which sends a
    // cleared rule only when it cleared it itself; the last update found
    // nothing of the rule left to change. Both landed, and the series went
    // on repeating. A cleared rule stays the last update's own.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const series = { ...R1, originalStartUtc: R1_START, scope: 'series' as const };
        network.down = true;
        yield* mutations.updateRecurring({
          ...series,
          changes: { recurrence: EVERY_OTHER_DAY, title: 'Yoga (outside)' },
        });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({
          ...R1,
          changes: { description: 'Bring a mat' },
          originalStartUtc: R1_START + 2 * DAY,
          scope: 'instance',
        });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({ ...series, changes: { description: 'Weekly' } });
        yield* TestClock.adjust('1 second');
        yield* mutations.updateRecurring({ ...series, changes: { recurrence: null } });
        network.down = false;
        yield* drainAll(mutations);
        const theirs = google.eventOf('cal-1', 'r1');
        expect([theirs?.summary, theirs?.description, theirs?.recurrence ?? []]).toEqual([
          'Yoga (outside)',
          'Weekly',
          [],
        ]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });
});

/** The row the client shows for an event of `cal-1`: its title, place and state. */
const rowOf = (eventId: string) =>
  Effect.gen(function* () {
    const rows = yield* (yield* SqlClient)`SELECT title, location, sync_status FROM events
      WHERE calendar_id = 'cal-1' AND id = ${eventId}`.pipe(
      rowsOf(
        Schema.Struct({
          location: Schema.NullOr(Schema.String),
          sync_status: Schema.String,
          title: Schema.String,
        }),
      ),
    );
    return rows.map((row) => `${row.title} @ ${row.location ?? '-'} (${row.sync_status})`);
  });

describe('pending-op queue: a changed occurrence Google has no exception for', () => {
  const second = R1_START + DAY;
  const secondId = googleInstanceId('r1', second, false);
  /** The second day's place set while offline: Google has no exception for it. */
  const placedOffline = (mutations: EventMutationsShape, network: { down: boolean }) =>
    Effect.gen(function* () {
      network.down = true;
      yield* mutations.updateRecurring({
        ...R1,
        changes: { location: 'Room 2' },
        originalStartUtc: second,
        scope: 'instance',
      });
    });

  it.effect('it is its series with the change over it, also after a pull of the series', () => {
    // It kept the version it was queued with: a rename of the series on
    // another device showed on every day but the changed one, and its
    // PATCH then wrote the old title into the new exception.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* placedOffline(mutations, network);
        google.patchEventServerSide('cal-1', 'r1', { summary: 'Pilates' });
        yield* (yield* SyncEngine).syncAll;
        expect(yield* rowOf(secondId)).toEqual(['Pilates @ Room 2 (pending)']);
        const [op] = yield* (yield* PendingOpRepo).listAll;
        expect(op?.payload?.title).toBe('Pilates');
        expect(op?.conflictAt).toBeUndefined();

        network.down = false;
        yield* drainAll(mutations);
        // The PATCH names what was changed: Google fills the rest of the
        // new exception from the series.
        const sent = google.requests.findLast(
          (call) => call.method === 'PATCH' && call.url.includes(`/events/${secondId}`),
        );
        expect(Object.keys(sent?.body ?? {})).toEqual(['location']);
        const theirs = google.eventOf('cal-1', secondId);
        expect([theirs?.summary, theirs?.location]).toEqual(['Pilates', 'Room 2']);
        expect(yield* rowOf(secondId)).toEqual(['Pilates @ Room 2 (synced)']);
      }),
    );
  });

  it.effect('a rename of its series it never pulled is not written over', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* placedOffline(mutations, network);
        google.patchEventServerSide('cal-1', 'r1', { summary: 'Pilates' });
        network.down = false;
        yield* drainAll(mutations);
        const theirs = google.eventOf('cal-1', secondId);
        expect([theirs?.summary, theirs?.location]).toEqual(['Pilates', 'Room 2']);
      }),
    );
  });

  it.effect('an exception another device made of it shows beside the change, unasked', () => {
    // With no copy to compare against, the queued version went as it was:
    // over whatever the other device had changed in the occurrence.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* placedOffline(mutations, network);
        google.patchEventServerSide('cal-1', secondId, { summary: 'Yoga (bring a mat)' });
        yield* (yield* SyncEngine).syncAll;
        expect(yield* rowOf(secondId)).toEqual(['Yoga (bring a mat) @ Room 2 (pending)']);
        const [op] = yield* (yield* PendingOpRepo).listAll;
        expect(op?.conflictAt).toBeUndefined();
        expect(op?.beforePayload?.title).toBe('Yoga (bring a mat)');

        network.down = false;
        yield* drainAll(mutations);
        const theirs = google.eventOf('cal-1', secondId);
        expect([theirs?.summary, theirs?.location]).toEqual(['Yoga (bring a mat)', 'Room 2']);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect('the same thing changed in an exception another device made of it asks', () => {
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* placedOffline(mutations, network);
        google.patchEventServerSide('cal-1', secondId, { location: 'Room 9' });
        yield* (yield* SyncEngine).syncAll;
        const [op] = yield* (yield* PendingOpRepo).listAll;
        expect(op?.conflictAt).toBeDefined();
        expect(op?.beforePayload?.location).toBe('Room 9');
        expect(yield* rowOf(secondId)).toEqual(['Yoga @ Room 2 (pending)']);

        network.down = false;
        yield* drainAll(mutations);
        expect(google.eventOf('cal-1', secondId)?.location).toBe('Room 9');
      }),
    );
  });
});

describe("pending-op queue: a series' create that is discarded", () => {
  it.effect("discarding a series' create takes the queued changes of its occurrences along", () => {
    // Sequences 290, 436, 524, 545, 611, 730 and 738 of the first search:
    // a discarded create took what was queued behind it for the event's
    // own id. An occurrence's op has an id of its own (`<id>_<start>`):
    // it stayed, with its row, and met a 404 once it was sent — the
    // series a this-and-following edit splits off included.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: START + 9 * DAY + 11 * HOUR,
          isAllDay: false,
          recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
          startTimeZone: 'UTC',
          startUtc: START + 9 * DAY + 10 * HOUR,
          title: 'Physio',
        });
        yield* mutations.updateRecurring({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Physio (second)' },
          masterId: created.id,
          originalStartUtc: created.startUtc + DAY,
          scope: 'instance',
        });
        const create = (yield* ops.listAll).find((op) => op.kind === 'create')!;
        yield* mutations.discardPendingOp(create.id);
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT id FROM events WHERE id LIKE ${`${created.id}%`}`.pipe(
            rowsOf(Schema.Struct({ id: Schema.String })),
          );
        expect(rows).toEqual([]);
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual([]);
      }),
    );
  });
});

describe('pending-op queue: a delete of an occurrence that a pull confirmed', () => {
  it.effect(
    "an occurrence's delete a pull confirmed, discarded, leaves its tombstone synced",
    () => {
      // Sequences 20, 172 and 835 of the first search: the delete landed
      // with its answer lost, and a pull reported the occurrence cancelled.
      // That tombstone is Google's copy now, so a discard has it to put
      // back: synced, where the delete's own tombstone used to stay
      // pending with no op, for good.
      const google = newFake();
      let lose = true;
      google.fault = (call) => {
        if (call.method !== 'DELETE') {
          return undefined;
        }
        const fault = lose ? 'lost' : 'refused';
        lose = false;
        return fault;
      };
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const second = R1_START + DAY;
          yield* mutations.deleteRecurring({ ...R1, originalStartUtc: second, scope: 'instance' });
          yield* mutations.processPendingOps;
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          const [op] = yield* (yield* PendingOpRepo).listAll;
          yield* mutations.discardPendingOp(op!.id);
          const rows = yield* (yield* SqlClient)`SELECT status, sync_status FROM events
          WHERE id = ${googleInstanceId('r1', second, false)}`.pipe(
            rowsOf(Schema.Struct({ status: Schema.String, sync_status: Schema.String })),
          );
          expect(rows).toEqual([{ status: 'cancelled', sync_status: 'synced' }]);
        }),
      );
    },
  );
});

/**
 * Gaps the series steps found, each on its own and skipped until a change
 * closes it. Every one is about what the queue does around a series: what
 * Google does is as recorded (docs/google-sync-and-testing.md, Events &
 * recurrence) and as the fake mirrors it.
 */
describe('pending-op queue: what goes with a change of a series', () => {
  it.effect('discarding a new rule takes along the change of an occurrence only it draws', () => {
    // Sequences 215 and 656 (and 1262 and 2650 with new times in place of
    // the rule): every other day draws September 1, which the six days of
    // the series do not. The occurrence there was renamed, then the new
    // rule discarded (656: given up for Google's copy after a conflict).
    // The rename stayed queued, with its row at a slot the series no
    // longer draws, and met a 404 once it was sent. It goes with the rule.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { recurrence: EVERY_OTHER_DAY },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        const added = R1_START + 6 * DAY;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { title: 'Yoga (last)' },
          originalStartUtc: added,
          scope: 'instance',
        });
        const rule = (yield* ops.listAll).find((op) => op.eventId === 'r1')!;
        yield* mutations.discardPendingOp(rule.id);
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT id FROM events WHERE id = ${googleInstanceId('r1', added, false)}`.pipe(
            rowsOf(Schema.Struct({ id: Schema.String })),
          );
        expect(rows).toEqual([]);
      }),
    );
  });

  it.effect('the deletes a rule change queued go with it when a delete replaces it', () => {
    // Sequence 576: "does not repeat" queues, behind its PATCH, a delete
    // of each exception; the PATCH's landing takes them off the queue,
    // since Google cancels them with it. Deleting the event, single by
    // then, replaced the PATCH — and its deletes went out on their own:
    // the one of an occurrence Google held cancelled all along met a 410,
    // the one of the moved occurrence cancelled it. With the event's
    // delete discarded, Google had the series as it was, less that
    // occurrence. They are the event's delete's now, and go with it.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateRecurring({
          ...R2,
          changes: { recurrence: null },
          originalStartUtc: R2_START,
          scope: 'series',
        });
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-2', eventId: 'r2' });
        // Back online, the event's own delete still fails.
        google.fault = (call) =>
          call.method === 'DELETE' && call.url.endsWith('/events/r2') ? 'refused' : undefined;
        yield* drainAll(mutations);
        const remove = (yield* ops.listAll).find((op) => op.eventId === 'r2')!;
        yield* mutations.discardPendingOp(remove.id);
        expect(google.eventOf('cal-2', googleInstanceId('r2', R2_START + DAY, false))?.status).toBe(
          'confirmed',
        );
        expect(drawnOnGoogle(google, 'cal-2', 'r2')).toHaveLength(4);
      }),
    );
  });
});

describe('pending-op queue: a delete whose answer was lost', () => {
  it.effect("an occurrence's delete that had landed is done, not asked about", () => {
    // Sequence 3298 of a search without the excuse for answers the app
    // keeps nothing of: a changed occurrence deleted, the DELETE landed
    // with its answer lost, and the retry met a 412 (its etag is the
    // cancelled one's now). Google's answer to the fetch, "cancelled", was
    // read as another device's change: the delete waited for a choice, and
    // discarded, it drew the occurrence again, for good, since no later
    // pull says it is gone.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const at = { ...R1, originalStartUtc: R1_START + DAY };
        const id = googleInstanceId('r1', R1_START + DAY, false);
        yield* mutations.updateRecurring({
          ...at,
          changes: { location: 'Room 2' },
          scope: 'instance',
        });
        yield* drainAll(mutations);
        lostThenRefused(google, (call) => call.method === 'DELETE');
        yield* mutations.deleteRecurring({ ...at, scope: 'instance' });
        yield* mutations.processPendingOps;
        google.fault = undefined;
        yield* drainAll(mutations);
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT status, sync_status FROM events WHERE id = ${id}`.pipe(
            rowsOf(Schema.Struct({ status: Schema.String, sync_status: Schema.String })),
          );
        expect(rows).toEqual([{ status: 'cancelled', sync_status: 'synced' }]);
        expect(google.eventOf('cal-1', id)?.status).toBe('cancelled');
      }),
    );
  });
});

describe('pending-op queue: keep-mine on an occurrence Google has cancelled', () => {
  it.effect('keeps the edit as an event of its own and the occurrence hidden', () => {
    // Sequence 4342 of that search: an occurrence edited here and deleted
    // on another device. Keep-mine makes the edit an event of its own, as
    // for any event Google deleted, and took the occurrence's row away with
    // it: the series drew that day again, beside the copy, for good, since
    // Google's cancellation had been pulled already.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const slot = R1_START + DAY;
        const id = googleInstanceId('r1', slot, false);
        const edit = (changes: { description?: string; location?: string }) =>
          mutations.updateRecurring({ ...R1, changes, originalStartUtc: slot, scope: 'instance' });
        // An exception Google has, so the next edit carries its etag.
        yield* edit({ location: 'Studio 2' });
        yield* drainAll(mutations);
        network.down = true;
        yield* edit({ description: 'Bring the mat' });
        google.deleteEventServerSide('cal-1', id);
        network.down = false;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        yield* drainAll(mutations);
        const parked = (yield* ops.listAll).find((op) => op.eventId === id);
        expect(parked?.conflictAt).toBeDefined();
        yield* mutations.resolveConflict({ choice: 'mine', opId: parked!.id });
        yield* drainAll(mutations);
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT status, sync_status FROM events WHERE id = ${id}`.pipe(
            rowsOf(Schema.Struct({ status: Schema.String, sync_status: Schema.String })),
          );
        expect(rows).toEqual([{ status: 'cancelled', sync_status: 'synced' }]);
        // The copy is on Google, an event of its own.
        const copies = yield* (yield* SqlClient)`
          SELECT id FROM events WHERE description = 'Bring the mat' AND sync_status = 'synced'`.pipe(
          rowsOf(Schema.Struct({ id: Schema.String })),
        );
        expect(copies).toHaveLength(1);
        expect(google.eventOf('cal-1', copies[0]!.id)?.recurringEventId).toBeUndefined();
      }),
    );
  });
});

describe('pending-op queue: discarding a change that was tried before', () => {
  it.effect('a cut that had landed shows as Google has it, and the next edit holds', () => {
    // Sequences 2901 and 3522 of a search to 7,000: "this and following"
    // landed with its answer lost and was discarded. Put back as never
    // sent, the series showed uncut until the next pull, and a change of
    // an occurrence past the cut met a 404 and was dropped. The discard
    // asks Google now, and shows what it has.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        lostThenRefused(
          google,
          (call) => call.method === 'PATCH' && call.url.endsWith('/events/r1'),
        );
        yield* mutations.deleteRecurring({
          ...R1,
          originalStartUtc: R1_START + 2 * DAY,
          scope: 'following',
        });
        yield* mutations.processPendingOps;
        expect((yield* ops.listAll).map((op) => [op.kind, op.attempts])).toEqual([['update', 1]]);
        google.fault = undefined;
        google.requests.length = 0;
        yield* discardAll(mutations);
        expect(yield* ops.listAll).toEqual([]);
        // Asked, not sent again; the series ends where Google ends it.
        expect(writes(google)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT recurrence, sync_status FROM events WHERE id = 'r1'`.pipe(
            rowsOf(
              Schema.Struct({
                recurrence: Schema.NullOr(Schema.String),
                sync_status: Schema.String,
              }),
            ),
          );
        expect(rows.map((row) => [row.recurrence?.includes('UNTIL'), row.sync_status])).toEqual([
          [true, 'synced'],
        ]);
        expect(drawnOnGoogle(google, 'cal-1', 'r1')).toHaveLength(2);
      }),
    );
  });

  it.effect('a delete that had landed, discarded while Google is out of reach, waits', () => {
    // Put back at once as never sent, the event showed though Google had
    // it no more, and a change made to it then was refused and dropped.
    // It stays as the delete left it until Google says what it has.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        let lost = false;
        google.fault = (call) => {
          if (!call.url.includes('/events/e1')) {
            return undefined;
          }
          if (call.method === 'DELETE' && !lost) {
            lost = true;
            return 'lost';
          }
          return 'refused';
        };
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: 'e1' });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        expect((yield* ops.listAll).map((op) => [op.kind, op.discarded])).toEqual([
          ['delete', true],
        ]);
        expect(yield* shownAt('e1')).toEqual([]);
        // Never sent again, however often the queue drains.
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual([]);
        google.fault = undefined;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual([]);
        expect(yield* ops.listAll).toEqual([]);
        expect(yield* shownAt('e1')).toEqual([]);
      }),
    );
  });

  it.effect(
    'a delete Google never got, discarded while it is out of reach, comes back once it answers',
    () => {
      const google = newFake();
      const network = { down: true };
      google.fault = (call) =>
        network.down && call.url.includes('/events/e1') ? 'refused' : undefined;
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const ops = yield* PendingOpRepo;
          yield* mutations.deleteEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId: 'e1',
          });
          yield* mutations.processPendingOps;
          yield* discardAll(mutations);
          expect((yield* ops.listAll).map((op) => op.discarded)).toEqual([true]);
          expect(yield* shownAt('e1')).toEqual([]);
          network.down = false;
          google.requests.length = 0;
          yield* drainAll(mutations);
          expect(writes(google)).toEqual([]);
          expect(yield* ops.listAll).toEqual([]);
          expect(yield* shownAt('e1')).toEqual(['cal-1 synced']);
          expect(google.eventOf('cal-1', 'e1')?.status).not.toBe('cancelled');
        }),
      );
    },
  );

  it.effect('a delete that had landed stays gone', () => {
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        lostThenRefused(google, (call) => call.method === 'DELETE');
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: 'e1' });
        yield* mutations.processPendingOps;
        google.fault = undefined;
        yield* discardAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* shownAt('e1')).toEqual([]);
      }),
    );
  });

  it.effect('an occurrence Google has no exception for is not stored as one', () => {
    // Sequence 899: asked by the occurrence's id, Google answers with the
    // series drawn at that slot. Stored as the occurrence's row, it kept
    // the old title when the series was renamed. Its discard does not ask.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const id = googleInstanceId('r1', R1_START + DAY, false);
        network.down = true;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { description: 'Bring the mat' },
          originalStartUtc: R1_START + DAY,
          scope: 'instance',
        });
        yield* mutations.processPendingOps;
        network.down = false;
        google.requests.length = 0;
        yield* discardAll(mutations);
        expect(google.requests).toEqual([]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* shownAt(id)).toEqual([]);
      }),
    );
  });

  it.effect('an edit made on what a waiting discard left keeps the change it gave up', () => {
    // Sequences 1047 and 3746: new times for all events, tried, given up
    // with Google out of reach, and so still on screen. An occurrence
    // edited there stands on those times: taken back once Google said it
    // never got them, the edit named a slot the series did not draw, and
    // went with them. The new times are sent after all.
    const google = newFake();
    const network = { down: true };
    google.fault = (call) =>
      network.down && call.url.includes('/events/r1') ? 'refused' : undefined;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        yield* mutations.updateRecurring({
          ...R1,
          changes: { endUtc: R1_START + 2 * HOUR, startUtc: R1_START + HOUR },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        expect((yield* ops.listAll).map((op) => [op.kind, op.discarded])).toEqual([
          ['update', true],
        ]);
        yield* mutations.updateRecurring({
          ...R1,
          changes: { title: 'Only this one' },
          originalStartUtc: R1_START + DAY + HOUR,
          scope: 'instance',
        });
        expect((yield* ops.listAll).map((op) => op.discarded)).toEqual([undefined, undefined]);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* ops.listAll).toEqual([]);
        expect(drawnOnGoogle(google, 'cal-1', 'r1')[0]).toBe(R1_START + HOUR);
        expect(
          google
            .instancesOf('cal-1', 'r1', WINDOW_FROM, WINDOW_TO)
            .map((instance) => instance.summary),
        ).toContain('Only this one');
      }),
    );
  });

  it.effect('an edit behind a create that is still out goes back to what the create sent', () => {
    // Sequence 883 at 80 steps: a new series, its create out, then a
    // place, a title and a rule for all events. A full list, which does
    // not name an event Google has not got yet, took the edit's copy for
    // one of an event deleted on Google. Discarded, the edit had nothing
    // to go back to and stayed in the row, marked synced; the next edit
    // took that row for Google's version, and the pull that brought the
    // series as created asked the user to choose.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const sql = yield* SqlClient;
        network.down = true;
        const startUtc = START + 3 * DAY + 3 * HOUR;
        const created = yield* mutations.createEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          endUtc: startUtc + HOUR,
          isAllDay: false,
          recurrence: ['RRULE:FREQ=DAILY;COUNT=5'],
          startTimeZone: 'UTC',
          startUtc,
          title: 'Standup',
        });
        yield* mutations.processPendingOps;
        const series = {
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          masterId: created.id,
          originalStartUtc: startUtc,
          scope: 'series' as const,
        };
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 1' } });
        yield* mutations.updateRecurring({ ...series, changes: { title: 'Daily' } });
        yield* mutations.processPendingOps;
        yield* mutations.updateRecurring({ ...series, changes: { recurrence: EVERY_OTHER_DAY } });
        google.expireSyncTokens('cal-1');
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        const edit = (yield* ops.listAll).find((op) => op.kind === 'update');
        yield* mutations.discardPendingOp(edit!.id);
        expect(
          yield* sql`SELECT title, location, recurrence FROM events WHERE id = ${created.id}`,
        ).toEqual([
          { location: null, recurrence: '["RRULE:FREQ=DAILY;COUNT=5"]', title: 'Standup' },
        ]);
        yield* mutations.updateRecurring({ ...series, changes: { location: 'Room 2' } });
        network.down = false;
        yield* drainAll(mutations);
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        const theirs = google.eventOf('cal-1', created.id);
        expect([theirs?.summary, theirs?.location]).toEqual(['Standup', 'Room 2']);
      }),
    );
  });

  it.effect(
    'an occurrence made a to-do on what a waiting discard left keeps the change too',
    () => {
      // Review (Opus): the conversion deletes the occurrence by a path of
      // its own, which did not keep the given-up times: once Google said it
      // never got them they were taken back, and the occurrence showed
      // again at its old time beside the new to-do.
      const google = newFake();
      const network = { down: true };
      google.fault = (call) =>
        network.down && call.url.includes('/events/r1') ? 'refused' : undefined;
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const ops = yield* PendingOpRepo;
          yield* mutations.updateRecurring({
            ...R1,
            changes: { endUtc: R1_START + 2 * HOUR, startUtc: R1_START + HOUR },
            originalStartUtc: R1_START,
            scope: 'series',
          });
          yield* mutations.processPendingOps;
          yield* discardAll(mutations);
          expect((yield* ops.listAll).map((op) => op.discarded)).toEqual([true]);
          yield* mutations.convertEventToTask({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            draft: { dueDate: due(3).slice(0, 10), title: 'As a to-do' },
            eventId: 'r1',
            occurrence: { originalStartUtc: R1_START + DAY + HOUR },
            target: { accountId: ACCOUNT_ID, taskListId: 'list-1' },
          });
          expect((yield* ops.listAll).some((op) => op.discarded === true)).toBe(false);
          network.down = false;
          yield* drainAll(mutations);
          expect(yield* ops.listAll).toEqual([]);
          // The series at the new times, less the day that became a to-do.
          const drawn = drawnOnGoogle(google, 'cal-1', 'r1');
          expect(drawn[0]).toBe(R1_START + HOUR);
          expect(drawn).not.toContain(R1_START + DAY + HOUR);
          expect(drawn).not.toContain(R1_START + DAY);
          expect(google.tasksIn('list-1').some((task) => task.title === 'As a to-do')).toBe(true);
        }),
      );
    },
  );

  it.effect('an occurrence Google draws anyway does not keep the change given up', () => {
    // Review (Opus): a shorter series, tried, given up with Google out of
    // reach; then one occurrence both versions draw is moved. That edit
    // stands without the new end, and kept it all the same: the end the
    // user had just given up was sent.
    const google = newFake();
    const network = { down: true };
    google.fault = (call) =>
      network.down && call.url.includes('/events/r1') ? 'refused' : undefined;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const before = drawnOnGoogle(google, 'cal-1', 'r1');
        yield* mutations.updateRecurring({
          ...R1,
          changes: { recurrence: ['RRULE:FREQ=DAILY;COUNT=2'] },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        yield* mutations.updateRecurring({
          ...R1,
          changes: { title: 'Only this one' },
          originalStartUtc: R1_START + DAY,
          scope: 'instance',
        });
        expect((yield* ops.listAll).map((op) => [op.eventId === 'r1', op.discarded])).toEqual([
          [true, true],
          [false, undefined],
        ]);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* ops.listAll).toEqual([]);
        // The series as long as it was, with the one occurrence renamed.
        expect(drawnOnGoogle(google, 'cal-1', 'r1')).toEqual(before);
        expect(
          google
            .instancesOf('cal-1', 'r1', WINDOW_FROM, WINDOW_TO)
            .map((instance) => instance.summary),
        ).toContain('Only this one');
      }),
    );
  });

  it.effect('a pull does not ask about a change the user has given up', () => {
    // Review (Opus): a delete, tried, given up with Google out of reach,
    // and the event renamed on another device. The pull parked the delete
    // as "changed on Google"; "keep mine" then unparked a change that is
    // never sent again, and the event came back all the same.
    const google = newFake();
    const network = { down: true };
    google.fault = (call) =>
      network.down && call.method !== 'GET' && call.url.includes('/events/e1')
        ? 'refused'
        : network.down && /\/events\/e1$/.test(new URL(call.url).pathname)
          ? 'refused'
          : undefined;
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: 'e1' });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        google.patchEventServerSide('cal-1', 'e1', { summary: 'Renamed elsewhere' });
        google.now += MINUTE;
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map((op) => [op.kind, op.discarded, op.conflictAt])).toEqual([
          ['delete', true, undefined],
        ]);
        network.down = false;
        yield* drainAll(mutations);
        expect(yield* ops.listAll).toEqual([]);
        expect(yield* shownAt('e1')).toEqual(['cal-1 synced']);
      }),
    );
  });

  it.effect('with Google out of reach an edit goes back as never sent, as before', () => {
    // Nothing is taken away where it lands: had it landed, the next pull
    // brings it, and whatever was made on top is laid over that.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.fault = (call) => (call.url.includes('/events/e1') ? 'refused' : undefined);
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Renamed' },
          eventId: 'e1',
        });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* shownAt('e1')).toEqual(['cal-1 synced']);
      }),
    );
  });

  it.effect('the drain finishes a discard the app stopped in the middle of', () => {
    // Marked given up, then nothing: the app was closed while the discard
    // waited for the drain. It is never sent, and goes with the next drain.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: { title: 'Renamed' },
          eventId: 'e1',
        });
        yield* mutations.processPendingOps;
        const [op] = yield* ops.listAll;
        yield* ops.markDiscarded(op!.id, 'discarded');
        network.down = false;
        google.requests.length = 0;
        yield* mutations.processPendingOps;
        expect(writes(google)).toEqual([]);
        expect(yield* ops.listAll).toEqual([]);
        expect(yield* shownAt('e1')).toEqual(['cal-1 synced']);
        expect(google.eventOf('cal-1', 'e1')?.summary).not.toBe('Renamed');
      }),
    );
  });
});

describe("pending-op queue: a subtask's move undone under its parent's waiting move", () => {
  it.effect('goes where the parent takes it, and nothing is left without a change', () => {
    // Sequence 6715 of a search to 7,000: a subtask moved out, its parent
    // moved after it, the subtask moved back, then its first move
    // discarded. Google still has the subtask under the parent, so the
    // parent's move takes it along. Its row was put back in the old list
    // all the same: its rename went there and met a 404, and a row was
    // left pending that no change owned.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const move = (taskId: string, title: string, from: string, to: string) =>
          mutations.moveTask({
            accountId: ACCOUNT_ID,
            draft: { dueDate: due(5).slice(0, 10), title },
            target: { accountId: ACCOUNT_ID, taskListId: to },
            taskId,
            taskListId: from,
          });
        network.down = true;
        // Seconds apart: the subtask's rename is older than its parent's
        // move, and must still go out behind it.
        yield* move('s1', 'Pack', 'list-1', 'list-2');
        yield* TestClock.adjust('1 second');
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Pack the bags' },
          taskId: 's1',
          taskListId: 'list-2',
        });
        yield* TestClock.adjust('1 second');
        yield* move('p', 'Trip', 'list-1', 'list-2');
        yield* TestClock.adjust('1 second');
        yield* move('s1', 'Pack the bags', 'list-2', 'list-1');
        yield* TestClock.adjust('1 second');
        yield* mutations.discardPendingOp((yield* ops.listAll)[0]!.id);
        network.down = false;
        yield* drainAll(mutations);
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT list_id, parent_id, sync_status, title FROM tasks WHERE id = 's1'`.pipe(
            rowsOf(
              Schema.Struct({
                list_id: Schema.String,
                parent_id: Schema.NullOr(Schema.String),
                sync_status: Schema.String,
                title: Schema.String,
              }),
            ),
          );
        expect(rows).toEqual([
          { list_id: 'list-2', parent_id: 'p', sync_status: 'synced', title: 'Pack the bags' },
        ]);
        expect(google.taskOf('list-2', 's1')).toMatchObject({
          parent: 'p',
          title: 'Pack the bags',
        });
      }),
    );
  });
});

/** A to-do moved to another list with its own fields (round 11's tests). */
const moveTask = (taskId: string, title: string, from: string, to: string) =>
  Effect.flatMap(EventMutations, (mutations) =>
    mutations.moveTask({
      accountId: ACCOUNT_ID,
      draft: { dueDate: due(5).slice(0, 10), title },
      target: { accountId: ACCOUNT_ID, taskListId: to },
      taskId,
      taskListId: from,
    }),
  );

describe('pending-op queue: what review round 11 found', () => {
  it.effect(
    "a subtask's discarded delete takes its parent's along, also once the parent moved",
    () => {
      // The parent's delete was looked for in the list the subtask's delete
      // names, and waited in the one the parent had moved to since: it
      // stayed queued and took the subtask the user kept along on Google.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const ops = yield* PendingOpRepo;
          network.down = true;
          yield* mutations.deleteTask({
            accountId: ACCOUNT_ID,
            taskId: 's2',
            taskListId: 'list-1',
          });
          yield* moveTask('p', 'Trip', 'list-1', 'list-2');
          yield* mutations.deleteTask({ accountId: ACCOUNT_ID, taskId: 'p', taskListId: 'list-2' });
          const subtaskDelete = (yield* ops.listAll).find(
            (op) => op.kind === 'deleteTask' && op.eventId === 's2',
          );
          yield* mutations.discardPendingOp(subtaskDelete!.id);
          // The parent's delete goes; the other subtask's own, queued with
          // the parent's, stays.
          expect(
            (yield* ops.listAll).filter((op) => op.kind === 'deleteTask').map((op) => op.eventId),
          ).toEqual(['s1']);
          network.down = false;
          yield* drainAll(mutations);
          expect(google.taskOf('list-2', 'p')?.deleted).not.toBe(true);
          expect(google.taskOf('list-2', 's2')).toMatchObject({ parent: 'p' });
        }),
      );
    },
  );

  it.effect("a 404 in a to-do's old list leaves the copy a change in its new list holds", () => {
    // Renamed here, moved to another list on another device, ticked
    // there. The rename's 404 in the old list forgot the task's one copy,
    // which the tick held by then: discarded, the tick stayed on the row.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Renamed' },
          taskId: 't1',
          taskListId: 'list-1',
        });
        google.moveTaskServerSide('list-1', 't1', { destination: 'list-2' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: 't1',
          taskListId: 'list-2',
        });
        // Online for the old list alone: the rename meets its 404 there.
        google.fault = (call) =>
          call.method !== 'GET' && call.url.includes('/lists/list-2/') ? 'refused' : undefined;
        yield* drainAll(mutations);
        const tick = (yield* ops.listAll).find((op) => op.kind === 'completeTask');
        yield* mutations.discardPendingOp(tick!.id);
        const rows =
          yield* (yield* SqlClient)`SELECT list_id, status, sync_status FROM tasks WHERE id = 't1'`.pipe(
            rowsOf(
              Schema.Struct({
                list_id: Schema.String,
                status: Schema.String,
                sync_status: Schema.String,
              }),
            ),
          );
        expect(rows).toEqual([{ list_id: 'list-2', status: 'needsAction', sync_status: 'synced' }]);
      }),
    );
  });

  it.effect(
    'a move whose source is known gone says so to the move queued behind a move back',
    () => {
      // Deleted on another device, moved here, and a pull said it is gone
      // from its calendar. Then back, there and back again, all offline. The
      // first move's release told the next move out only when no move back
      // was queued: that one met its own 404 and left the event's rows as
      // Google's, for good.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          google.deleteEventServerSide('cal-1', 'e1');
          network.down = true;
          yield* moveE1(mutations, 'cal-1', 'cal-2');
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          yield* moveE1(mutations, 'cal-2', 'cal-1');
          yield* moveE1(mutations, 'cal-1', 'cal-2');
          yield* moveE1(mutations, 'cal-2', 'cal-1');
          network.down = false;
          yield* drainAll(mutations);
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
          expect(yield* shownAt('e1')).toEqual([]);
        }),
      );
    },
  );

  it.effect('a sent move is given up before its discard waits for the drain', () => {
    // Marked only once the drain's gate was free, a drain already running
    // read it as still wanted and sent it once more.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        google.fault = (call) =>
          call.url.includes('/move') || /\/events\/e1$/.test(new URL(call.url).pathname)
            ? 'refused'
            : undefined;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        const [move] = yield* ops.listAll;
        expect([move?.dispatchedAt !== undefined, move?.discarded]).toEqual([true, undefined]);
        // While something else holds the gate, as a running drain does.
        const seen = yield* mutations.whileQueueHeld(
          Effect.gen(function* () {
            yield* Effect.forkChild(mutations.discardPendingOp(move!.id));
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;
            return (yield* ops.getById(move!.id))?.discarded;
          }),
        );
        expect(seen).toBe(true);
      }),
    );
  });

  it.effect(
    'news of an exception a queued cut holds goes into the cut while the series moves',
    () => {
      // The series' rows are where its queued move takes it, and a page of
      // the calendar it leaves still names its exceptions. One the user's
      // cut had dropped was written as a row there: it showed past the cut,
      // beside the day of the series split off.
      const google = newFake();
      const network = writesDown(google);
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const ops = yield* PendingOpRepo;
          const slot = R1_START + 2 * DAY;
          const id = googleInstanceId('r1', slot, false);
          google.patchEventServerSide('cal-1', id, { location: 'Studio 2' });
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          network.down = true;
          yield* mutations.deleteRecurring({
            ...R1,
            originalStartUtc: R1_START + DAY,
            scope: 'following',
          });
          yield* mutations.moveEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId: 'r1',
            target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
          });
          google.patchEventServerSide('cal-1', id, { location: 'Studio 3' });
          yield* TestClock.adjust('1 minute');
          yield* (yield* SyncEngine).syncAll;
          expect(yield* shownAt(id)).toEqual([]);
          const cut = (yield* ops.listAll).find(
            (op) => op.kind === 'update' && op.eventId === 'r1',
          );
          expect(cut?.beforeOverrides?.map((copy) => [copy.id, copy.location])).toEqual([
            [id, 'Studio 3'],
          ]);
        }),
      );
    },
  );
});

describe('pending-op queue: deleting an event that repeats no more here', () => {
  it.effect('takes the queued changes of its occurrences along', () => {
    // Sequence 35 at 80 steps: more days for a series, one of the new
    // days deleted, then "does not repeat", then the event deleted, all
    // offline. The single event's delete left the occurrence's own delete
    // queued: it went out on its own, for a day Google never drew.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const series = { ...R1, originalStartUtc: R1_START, scope: 'series' as const };
        network.down = true;
        yield* mutations.updateRecurring({
          ...series,
          changes: { recurrence: ['RRULE:FREQ=DAILY;COUNT=12'] },
        });
        yield* mutations.deleteRecurring({
          ...R1,
          originalStartUtc: R1_START + 10 * DAY,
          scope: 'instance',
        });
        yield* mutations.updateRecurring({ ...series, changes: { recurrence: null } });
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: 'r1' });
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([
          'delete r1 in cal-1',
        ]);
        network.down = false;
        google.requests.length = 0;
        yield* drainAll(mutations);
        expect(writes(google)).toEqual(['DELETE calendars/cal-1/events/r1']);
      }),
    );
  });
});

describe('pending-op queue: a move that landed after the event moved on', () => {
  it.effect('keeps what Google says of the event for the rows the next move holds', () => {
    // Sequence 1502 at 80 steps: a move landed with its answer lost, the
    // event was moved back before that was known, and another device
    // renamed it where it had landed. The retry's 404 asks the destination
    // and learns the new name, but the rows were in the next move's
    // calendar by then, and nothing kept it: given up, that move put the
    // event back with the old name.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        lostThenRefused(google, (call) => call.url.includes('/move'));
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        yield* moveE1(mutations, 'cal-2', 'cal-1');
        google.patchEventServerSide('cal-2', 'e1', { summary: 'Renamed elsewhere' });
        // The first move's retry finds the event in its destination.
        yield* drainAll(mutations);
        google.fault = undefined;
        // The move back never reached Google: given up, the event is in
        // cal-2 again, as Google has it.
        yield* discardAll(mutations);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const rows =
          yield* (yield* SqlClient)`SELECT calendar_id, sync_status, title FROM events WHERE id = 'e1'`.pipe(
            rowsOf(
              Schema.Struct({
                calendar_id: Schema.String,
                sync_status: Schema.String,
                title: Schema.String,
              }),
            ),
          );
        expect(rows).toEqual([
          { calendar_id: 'cal-2', sync_status: 'synced', title: 'Renamed elsewhere' },
        ]);
      }),
    );
  });
});

describe('pending-op queue: a delete made after a move there and back', () => {
  it.effect('goes through once both moves landed, unasked', () => {
    // Sequences 801, 879 and 984 at 80 steps: the first move's answer was
    // handed on to the calendar the second one takes the event to, as
    // Google's newer version. Only its etag was new, by our own move: the
    // delete made there was parked for the user to choose.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* moveE1(mutations, 'cal-2', 'cal-1');
        yield* mutations.deleteEvent({ accountId: ACCOUNT_ID, calendarId: 'cal-1', eventId: 'e1' });
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-1', 'e1')?.status).toBe('cancelled');
      }),
    );
  });
});

describe('pending-op queue: a pull of the calendar a moving series leaves', () => {
  it.effect("does not arm an occurrence's waiting delete with that calendar's etag", () => {
    // Sequence 1088 at 80 steps: a changed occurrence deleted, its series
    // moved, then a full list of the old calendar, all before anything
    // went out. The list handed the delete the exception's etag there;
    // the move gives the event another, and the delete met a 412 nobody
    // caused and asked the user to choose.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        const slot = R1_START + DAY;
        const id = googleInstanceId('r1', slot, false);
        google.patchEventServerSide('cal-1', id, { location: 'Studio 2' });
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        network.down = true;
        yield* mutations.deleteRecurring({ ...R1, originalStartUtc: slot, scope: 'instance' });
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'r1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        google.expireSyncTokens('cal-1');
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* ops.listAll).map((op) => [op.kind, op.baseEtag])).toEqual([
          ['move', undefined],
          ['delete', undefined],
        ]);
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* ops.listAll).map(describeOp)).toEqual([]);
        expect(google.eventOf('cal-2', id)?.status).toBe('cancelled');
      }),
    );
  });
});

describe('pending-op queue: a move given up after it was sent', () => {
  it.effect("a to-do's change made meanwhile follows it to where the move had landed", () => {
    // The move's answer was lost, and Google cannot be asked when it is
    // discarded. Put back at once (as a move that never reached Google
    // would be), the to-do showed in its old list, and the rename made
    // there met a 404. The move waits for Google's word instead.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        lostThenRefused(
          google,
          (call) => call.url.includes('/move') || call.url.includes('/lists/'),
        );
        yield* mutations.moveTask({
          accountId: ACCOUNT_ID,
          draft: { dueDate: due(5).slice(0, 10), title: 'Pack' },
          target: { accountId: ACCOUNT_ID, taskListId: 'list-2' },
          taskId: 's2',
          taskListId: 'list-1',
        });
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        expect((yield* ops.listAll).map((op) => [op.kind, op.discarded])).toEqual([
          ['moveTask', true],
        ]);
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { title: 'Pack the bags' },
          taskId: 's2',
          taskListId: 'list-2',
        });
        google.fault = undefined;
        google.requests.length = 0;
        yield* drainAll(mutations);
        // Never sent again: found in its destination, and the rename after it.
        expect(writes(google)).toEqual(['PATCH lists/list-2/tasks/s2']);
        expect(google.taskOf('list-2', 's2')?.title).toBe('Pack the bags');
        expect(yield* ops.listAll).toEqual([]);
      }),
    );
  });
});

describe('pending-op queue: gaps the sequences found in series, closed since', () => {
  it.effect('a delete of the series that replaces a cut takes what the cut dropped', () => {
    // Sequences 1347 and 2936 (past the first thousand): a
    // this-and-following cut queued, behind its PATCH, a delete of each
    // exception past it; deleting the series replaced the cut, and those
    // deletes went out on their own. With the series' delete discarded,
    // Google had the series as it was, less those occurrences. The cut
    // holds Google's copies of them now and queues nothing, and the
    // series delete takes them over.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.deleteRecurring({
          ...R2,
          originalStartUtc: R2_START + DAY,
          scope: 'following',
        });
        yield* mutations.deleteRecurring({ ...R2, originalStartUtc: R2_START, scope: 'series' });
        // Back online, the series' own delete still fails.
        google.fault = (call) =>
          call.method === 'DELETE' && call.url.endsWith('/events/r2') ? 'refused' : undefined;
        yield* drainAll(mutations);
        const remove = (yield* ops.listAll).find((op) => op.eventId === 'r2')!;
        yield* mutations.discardPendingOp(remove.id);
        expect(google.eventOf('cal-2', googleInstanceId('r2', R2_START + DAY, false))?.status).toBe(
          'confirmed',
        );
        expect(drawnOnGoogle(google, 'cal-2', 'r2')).toHaveLength(4);
      }),
    );
  });

  it.effect("a move of an event whose rule was cleared takes its occurrences' rows along", () => {
    // Sequence 2323 (past the first thousand; 2138 with an exception a pull
    // brought): one occurrence deleted, then "does not repeat", then the
    // event moved, all while offline. The move takes a series' exception
    // rows along; this event repeats no more here, so only the ops of its
    // occurrences went to the destination, and the deleted occurrence's
    // tombstone stayed in the source: pending, with no op there, for good.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.deleteRecurring({
          ...R1,
          originalStartUtc: R1_START + DAY,
          scope: 'instance',
        });
        yield* mutations.updateRecurring({
          ...R1,
          changes: { recurrence: null },
          originalStartUtc: R1_START,
          scope: 'series',
        });
        yield* mutations.moveEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'r1',
          target: { accountId: ACCOUNT_ID, calendarId: 'cal-2' },
        });
        network.down = false;
        yield* drainAll(mutations);
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        const rows = yield* (yield* SqlClient)`SELECT calendar_id, id, sync_status FROM events
          WHERE id LIKE 'r1%' AND (calendar_id = 'cal-1' OR sync_status != 'synced')`.pipe(
          rowsOf(
            Schema.Struct({
              calendar_id: Schema.String,
              id: Schema.String,
              sync_status: Schema.String,
            }),
          ),
        );
        expect(rows).toEqual([]);
      }),
    );
  });

  it.effect('a change made after a discarded move that had landed is kept', () => {
    // Sequences 1876 and 2506 (past the first thousand; 2506 with a cut in
    // place of the move): a move landed with its answer lost and was
    // discarded while Google could not be asked where the event is. It
    // went back to its source, as a move that never reached Google would,
    // and until the next pull the user saw it there: a change made then
    // met a 404 and was dropped. Given up, the move now waits for Google's
    // answer, and the change behind it follows the event.
    const google = newFake();
    lostThenRefused(
      google,
      (call) => call.url.includes('/move') || /\/events\/e1$/.test(new URL(call.url).pathname),
    );
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* moveE1(mutations, 'cal-1', 'cal-2');
        yield* mutations.processPendingOps;
        yield* discardAll(mutations);
        google.fault = undefined;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-2',
          changes: { title: 'Standup (new room)' },
          eventId: 'e1',
        });
        yield* drainAll(mutations);
        yield* TestClock.adjust('1 minute');
        yield* (yield* SyncEngine).syncAll;
        expect(google.eventOf('cal-2', 'e1')?.summary).toBe('Standup (new room)');
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });
});

/** The to-dos of this title Google has in list-1. */
const titles = (google: FakeGoogle, title: string) =>
  google.tasksIn('list-1').filter((task) => task.title === title);

describe('pending-op queue: a create tried before and a to-do just like it', () => {
  it.effect('a second to-do of the same name is made although the first one just landed', () => {
    // Audit: "Milk" made and landed, then "Milk" made again with Google
    // out of reach. The second create's retry took the first one's task
    // for what its own failed attempt had made (same fields, changed since
    // the stamp, nothing waiting for it here), and the second to-do was gone.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const milk = { accountId: ACCOUNT_ID, taskListId: 'list-1', title: 'Milk' };
        yield* mutations.createTask(milk);
        yield* drainAll(mutations);
        expect(titles(google, 'Milk')).toHaveLength(1);
        network.down = true;
        yield* mutations.createTask(milk);
        yield* mutations.processPendingOps;
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(titles(google, 'Milk')).toHaveLength(2);
        expect(yield* (yield* SqlClient)`SELECT id FROM tasks WHERE title = 'Milk'`).toHaveLength(
          2,
        );
      }),
    );
  });

  it.effect('a to-do made again after ticking the old one stays a to-do of its own', () => {
    // Audit: "Rent" ticked, then made again for the same day with Google
    // out of reach. The retry adopted the ticked one: the new to-do showed
    // done, and Google never got it.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: 't1',
          taskListId: 'list-1',
        });
        yield* drainAll(mutations);
        network.down = true;
        yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          dueDate: due(6).slice(0, 10),
          taskListId: 'list-1',
          title: 'Rent',
        });
        yield* mutations.processPendingOps;
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(titles(google, 'Rent').map((task) => task.status ?? 'needsAction')).toEqual(
          expect.arrayContaining(['completed', 'needsAction']),
        );
        expect(
          yield* (yield* SqlClient)`SELECT status FROM tasks WHERE title = 'Rent' ORDER BY status`,
        ).toEqual([{ status: 'completed' }, { status: 'needsAction' }]);
      }),
    );
  });

  it.effect('a note added to the new to-do meanwhile does not go to the old one', () => {
    // Audit: as above, with a note written on the new "Rent" while its
    // create waited. The retry adopted the ticked one, the note took its
    // id with the create, and Google's old to-do got the note.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* mutations.completeTask({
          accountId: ACCOUNT_ID,
          status: 'completed',
          taskId: 't1',
          taskListId: 'list-1',
        });
        yield* drainAll(mutations);
        network.down = true;
        const created = yield* mutations.createTask({
          accountId: ACCOUNT_ID,
          dueDate: due(6).slice(0, 10),
          taskListId: 'list-1',
          title: 'Rent',
        });
        yield* mutations.processPendingOps;
        yield* mutations.updateTask({
          accountId: ACCOUNT_ID,
          changes: { notes: 'January' },
          taskId: created.id,
          taskListId: 'list-1',
        });
        network.down = false;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(google.taskOf('list-1', 't1')).toMatchObject({ status: 'completed' });
        expect(google.taskOf('list-1', 't1')?.notes).toBeUndefined();
        expect(
          titles(google, 'Rent')
            .filter((task) => task.id !== 't1')
            .map((task) => [task.status ?? 'needsAction', task.notes]),
        ).toEqual([['needsAction', 'January']]);
      }),
    );
  });

  it.effect('a create that landed unseen is not sent again for a to-do just like it', () => {
    // Audit: "Milk" made and landed, then made again, landing with its
    // answer lost. Two alike decided nothing, and the retry made a third.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const milk = { accountId: ACCOUNT_ID, taskListId: 'list-1', title: 'Milk' };
        yield* mutations.createTask(milk);
        yield* drainAll(mutations);
        lostThenRefused(google, (call) => call.method !== 'GET');
        yield* mutations.createTask(milk);
        yield* mutations.processPendingOps;
        expect(titles(google, 'Milk')).toHaveLength(2);
        google.fault = undefined;
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(titles(google, 'Milk')).toHaveLength(2);
      }),
    );
  });

  it.effect('a pull settles a create that landed unseen beside a to-do just like it', () => {
    // Audit: the first "Milk" has its row; the second landed with its
    // answer lost. The pull found two alike, settled nothing and wrote the
    // second beside the temporary row; the retry then made a third.
    const google = newFake();
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const milk = { accountId: ACCOUNT_ID, taskListId: 'list-1', title: 'Milk' };
        yield* mutations.createTask(milk);
        yield* drainAll(mutations);
        lostThenRefused(google, (call) => call.method !== 'GET');
        yield* mutations.createTask(milk);
        yield* mutations.processPendingOps;
        google.fault = undefined;
        yield* (yield* SyncEngine).syncAll;
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        yield* drainAll(mutations);
        expect(titles(google, 'Milk')).toHaveLength(2);
        expect(
          yield* (yield* SqlClient)`SELECT sync_status FROM tasks WHERE title = 'Milk'`,
        ).toEqual([{ sync_status: 'synced' }, { sync_status: 'synced' }]);
      }),
    );
  });

  it.effect('two alike made while Google was out of reach stay two', () => {
    // Audit: both creates were tried and refused. Then the first landed
    // with its answer lost and the second landed. The first one's retry
    // found two alike (its own, and the one the second had just made and
    // written a row of) and made a third.
    const google = newFake();
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const milk = { accountId: ACCOUNT_ID, taskListId: 'list-1', title: 'Milk' };
        network.down = true;
        yield* mutations.whileQueueHeld(
          Effect.andThen(mutations.createTask(milk), mutations.createTask(milk)),
        );
        yield* mutations.processPendingOps;
        expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.dispatchedAt)).toEqual([
          START,
          START,
        ]);
        let lose = true;
        google.fault = (call) => {
          if (call.method === 'GET' || !lose) {
            return undefined;
          }
          lose = false;
          return 'lost';
        };
        yield* drainAll(mutations);
        expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
        expect(titles(google, 'Milk')).toHaveLength(2);
        yield* (yield* SyncEngine).syncAll;
        expect(yield* (yield* SqlClient)`SELECT id FROM tasks WHERE title = 'Milk'`).toHaveLength(
          2,
        );
      }),
    );
  });
});

// ---- the app stopped and started again, over the same database ----

/** Where a launch stops for good: the first `remove` of an op of this kind never returns. */
interface Stop {
  readonly kind: PendingOp['kind'];
  readonly reached: Deferred.Deferred<void>;
}

const stoppingAt = (stop: Stop | undefined) =>
  Layer.effect(PendingOpRepo)(
    Effect.gen(function* () {
      const repo = yield* PendingOpRepo;
      if (!stop) {
        return repo;
      }
      return {
        ...repo,
        remove: (opId: string) =>
          Effect.flatMap(repo.getById(opId), (op) =>
            op?.kind === stop.kind
              ? Effect.andThen(Deferred.succeed(stop.reached, undefined), Effect.never)
              : repo.remove(opId),
          ),
      };
    }),
  );

/** One launch of the app over the database at `filename`; `stop` ends it mid-drain. */
const launchOn = (google: FakeGoogle, filename: string, stop?: Stop) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
    Layer.provideMerge(stoppingAt(stop)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(google.layer),
  );

/** A database file of its own for one test, removed after it. */
const withDatabaseFile = <A, E, R>(use: (filename: string) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), 'queue-restart-'))),
    (directory) => use(join(directory, 'calendar.db')),
    (directory) => Effect.sync(() => rmSync(directory, { force: true, recursive: true })),
  );

const signedIn = Effect.gen(function* () {
  yield* (yield* AccountRepo).upsert(
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: EMAIL,
      id: ACCOUNT_ID,
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
  );
});

describe('pending-op queue: the app stops between Google\u2019s answer and the op leaving', () => {
  it.effect('a new to-do whose id was swapped in is not made again after a restart', () => {
    // Audit: Google answered the insert and the swap of the temporary id
    // committed; the app stopped before the create left the queue. Started
    // again, the create — keyed to Google's id by its own swap — counted as
    // a change waiting for that task, so the task was "known here" and not
    // its own lost attempt: it was inserted again.
    const google = newFake();
    return withDatabaseFile((filename) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const reached = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* signedIn;
          yield* (yield* SyncEngine).syncAll;
          yield* (yield* EventMutations).createTask({
            accountId: ACCOUNT_ID,
            taskListId: 'list-1',
            title: 'Groceries',
          });
          // The drain the write asked for: stopped at the create's removal.
          yield* Deferred.await(reached);
        }).pipe(Effect.provide(launchOn(google, filename, { kind: 'createTask', reached })));
        const made = google.tasksIn('list-1').filter((task) => task.title === 'Groceries');
        expect(made).toHaveLength(1);
        yield* Effect.gen(function* () {
          const mutations = yield* EventMutations;
          const sql = yield* SqlClient;
          // What the stop left: Google's row, and the create still queued.
          expect(yield* sql`SELECT id, sync_status FROM tasks WHERE title = 'Groceries'`).toEqual([
            { id: made[0]?.id, sync_status: 'synced' },
          ]);
          expect((yield* (yield* PendingOpRepo).listAll).map((op) => op.kind)).toEqual([
            'createTask',
          ]);
          yield* tick({ google } as World, MINUTE);
          yield* drainAll(mutations);
          yield* (yield* SyncEngine).syncAll;
          expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
          expect(
            google.tasksIn('list-1').filter((task) => task.title === 'Groceries'),
          ).toHaveLength(1);
          expect(yield* sql`SELECT id FROM tasks WHERE title = 'Groceries'`).toEqual([
            { id: made[0]?.id },
          ]);
        }).pipe(Effect.provide(launchOn(google, filename)));
      }).pipe(noYield),
    );
  });

  it.effect(
    'a to-do a pull wrote while its create was out is still that create\u2019s after a restart',
    () => {
      // The create landed with its answer lost. The pull that brought the
      // task could not ask Google again (its second listing failed), so the
      // page wrote the task beside the temporary row. What the create notes
      // of such a row is kept with it: the retry after a restart takes the
      // task, instead of counting it as one that was here before.
      const google = newFake();
      return withDatabaseFile((filename) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(START);
          yield* Effect.gen(function* () {
            yield* signedIn;
            yield* (yield* SyncEngine).syncAll;
            const mutations = yield* EventMutations;
            lostThenRefused(google, (call) => call.method !== 'GET');
            // Stamped five seconds on, so its own listing (from a minute
            // before the stamp) can be told from the pass's.
            yield* tick({ google } as World, 5000);
            yield* mutations.whileQueueHeld(
              mutations.createTask({
                accountId: ACCOUNT_ID,
                taskListId: 'list-1',
                title: 'Groceries',
              }),
            );
            yield* mutations.processPendingOps;
            let listings = 0;
            google.fault = (call) => {
              if (call.method !== 'GET') {
                return 'refused';
              }
              const url = new URL(call.url);
              if (
                url.pathname.endsWith('/lists/list-1/tasks') &&
                url.searchParams.get('updatedMin') ===
                  iso(START + 5000 - MINUTE).replace('Z', '.000Z')
              ) {
                listings += 1;
                return 'refused';
              }
              return undefined;
            };
            yield* tick({ google } as World, MINUTE);
            yield* (yield* SyncEngine).syncAll;
            // Asked twice, in vain: by the create's retry, then by the pull's page.
            expect(listings).toBe(2);
            expect(
              yield* (yield* SqlClient)`SELECT sync_status FROM tasks WHERE title = 'Groceries'
              ORDER BY sync_status`,
            ).toEqual([{ sync_status: 'pending' }, { sync_status: 'synced' }]);
          }).pipe(Effect.provide(launchOn(google, filename)));
          google.fault = undefined;
          yield* Effect.gen(function* () {
            const mutations = yield* EventMutations;
            yield* tick({ google } as World, MINUTE);
            yield* drainAll(mutations);
            expect((yield* (yield* PendingOpRepo).listAll).map(describeOp)).toEqual([]);
            expect(
              google.tasksIn('list-1').filter((task) => task.title === 'Groceries'),
            ).toHaveLength(1);
            expect(
              yield* (yield* SqlClient)`SELECT sync_status FROM tasks WHERE title = 'Groceries'`,
            ).toEqual([{ sync_status: 'synced' }]);
          }).pipe(Effect.provide(launchOn(google, filename)));
        }).pipe(noYield),
      );
    },
  );
});

/** The guests Google has on "party", with their answers. */
const guests = (google: FakeGoogle) =>
  (google.eventOf('cal-1', 'party')?.attendees ?? [])
    .map((guest) => `${guest.email} ${guest.responseStatus}`)
    .toSorted();

type Hold = Parameters<typeof holdingPatch>[0];

/** The calendar client with its next event PATCH held: `reached` once it is out, sent on after `release`. */
const holdingPatch = (hold: {
  armed: boolean;
  readonly reached: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}) =>
  Layer.effect(GoogleCalendarClient)(
    Effect.gen(function* () {
      const client = yield* GoogleCalendarClient;
      return {
        ...client,
        patchEvent: (params: Parameters<typeof client.patchEvent>[0]) =>
          Effect.suspend(() => {
            if (!hold.armed) {
              return client.patchEvent(params);
            }
            hold.armed = false;
            return Effect.andThen(
              Effect.andThen(
                Deferred.succeed(hold.reached, undefined),
                Deferred.await(hold.release),
              ),
              client.patchEvent(params),
            );
          }),
      };
    }),
  );

/** An event of this account's with a guest, made in Google's own UI: the organizer is on the list. */
const hosting = (google: FakeGoogle) =>
  google.putEvent('cal-1', {
    ...timed('party', 6, 9, 'Party'),
    attendees: [
      { email: EMAIL, organizer: true, responseStatus: 'accepted', self: true },
      { email: 'bob@example.com', responseStatus: 'needsAction' },
    ],
  });

/** `body` on a synced device whose event PATCHes `hold` can keep out. */
const holding = <A, E>(
  google: FakeGoogle,
  body: (
    hold: Hold,
  ) => Effect.Effect<A, E, EventMutations | EventRepo | PendingOpRepo | SyncEngine>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const hold = {
      armed: false,
      reached: yield* Deferred.make<void>(),
      release: yield* Deferred.make<void>(),
    };
    return yield* Effect.gen(function* () {
      yield* signedIn;
      yield* (yield* SyncEngine).syncAll;
      return yield* body(hold);
    }).pipe(
      Effect.provide(
        SyncEngine.layer.pipe(
          Layer.provideMerge(EventMutations.layer),
          Layer.provideMerge(appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))),
          Layer.provideMerge(reposLayer),
          Layer.provideMerge(Layer.effectDiscard(runMigrations)),
          Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
          Layer.provideMerge(reactivityLayer),
          Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
          Layer.provideMerge(holdingPatch(hold)),
          Layer.provideMerge(GoogleCalendarClient.layer),
          Layer.provideMerge(GoogleTasksClient.layer),
          Layer.provideMerge(GooglePeopleClient.layer),
          Layer.provideMerge(google.layer),
        ),
      ),
    );
  }).pipe(noYield);

/** The one queued change tried again, its request held, and given up meanwhile. */
const givenUpWhileOut = (hold: Hold) =>
  Effect.gen(function* () {
    const mutations = yield* EventMutations;
    const ops = yield* PendingOpRepo;
    const [change] = yield* ops.listAll;
    expect(change?.attempts).toBe(1);
    hold.armed = true;
    const draining = yield* Effect.forkChild(
      Effect.andThen(mutations.retryPendingOps, mutations.processPendingOps),
    );
    yield* Deferred.await(hold.reached);
    const discarding = yield* Effect.forkChild(mutations.discardPendingOp(change!.id));
    yield* Effect.yieldNow;
    expect((yield* ops.listAll).map((op) => op.discarded)).toEqual([true]);
    return { discarding, draining };
  });

describe('pending-op queue: guests another device changed meanwhile', () => {
  it.effect("the organizer's answer keeps a guest added and an answer given since", () => {
    // Another device invited Carol and Bob accepted; this device had not
    // pulled yet when its user, the organizer, answered "maybe". The answer
    // met a 412 and went again unchecked with the guests this device last
    // saw: Google replaces an organizer's list with what a PATCH names, so
    // Carol was uninvited and Bob's answer was undone.
    const google = newFake();
    hosting(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.patchEventServerSide('cal-1', 'party', {
          attendees: [
            { email: EMAIL, organizer: true, responseStatus: 'accepted', self: true },
            { email: 'bob@example.com', responseStatus: 'accepted' },
            { email: 'carol@example.com', responseStatus: 'needsAction' },
          ],
        });
        yield* mutations.respondToEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'party',
          response: 'tentative',
        });
        yield* drainAll(mutations);
        expect(guests(google)).toEqual([
          'bob@example.com accepted',
          'carol@example.com needsAction',
          `${EMAIL} tentative`,
        ]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        expect(yield* selfResponse('party')).toBe('tentative');
      }),
    );
  });

  it.effect("the organizer's answer does not invite a guest again who was removed since", () => {
    const google = newFake();
    hosting(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.patchEventServerSide('cal-1', 'party', {
          attendees: [{ email: EMAIL, organizer: true, responseStatus: 'accepted', self: true }],
        });
        yield* mutations.respondToEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'party',
          response: 'declined',
        });
        yield* drainAll(mutations);
        expect(guests(google)).toEqual([`${EMAIL} declined`]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
      }),
    );
  });

  it.effect(
    "the organizer's answer goes over a list that changes once more while it is asked",
    () => {
      // Carol is invited before the answer goes, and Bob accepts between the
      // read of Google's list and the answer sent over it.
      const google = newFake();
      hosting(google);
      let patches = 0;
      google.fault = (call) => {
        if (call.method === 'PATCH') {
          patches += 1;
          if (patches === 2) {
            google.patchEventServerSide('cal-1', 'party', {
              attendees: (google.eventOf('cal-1', 'party')?.attendees ?? []).map((guest) =>
                guest.email === 'bob@example.com'
                  ? { ...guest, responseStatus: 'accepted' }
                  : guest,
              ),
            });
          }
        }
        return undefined;
      };
      return scripted(
        google,
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          google.patchEventServerSide('cal-1', 'party', {
            attendees: [
              { email: EMAIL, organizer: true, responseStatus: 'accepted', self: true },
              { email: 'bob@example.com', responseStatus: 'needsAction' },
              { email: 'carol@example.com', responseStatus: 'needsAction' },
            ],
          });
          yield* mutations.respondToEvent({
            accountId: ACCOUNT_ID,
            calendarId: 'cal-1',
            eventId: 'party',
            response: 'tentative',
          });
          yield* mutations.processPendingOps;
          const [waiting] = yield* (yield* PendingOpRepo).listAll;
          expect([waiting?.attempts, waiting?.conflictAt]).toEqual([1, undefined]);
          yield* drainAll(mutations);
          expect(guests(google)).toEqual([
            'bob@example.com accepted',
            'carol@example.com needsAction',
            `${EMAIL} tentative`,
          ]);
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        }),
      );
    },
  );

  it.effect("the organizer's answer does not fill a guest list emptied since", () => {
    const google = newFake();
    hosting(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        google.patchEventServerSide('cal-1', 'party', { attendees: [] });
        yield* mutations.respondToEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'party',
          response: 'tentative',
        });
        yield* drainAll(mutations);
        expect(guests(google)).toEqual([]);
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const row = yield* (yield* EventRepo).getById(ACCOUNT_ID, 'cal-1', 'party');
        expect([row?.attendees ?? [], row?.syncStatus]).toEqual([[], 'synced']);
      }),
    );
  });

  it.effect('a guest list the user kept leaves the answer a guest gave meanwhile', () => {
    // The user invited Carol while offline and Bob accepted meanwhile: the
    // edit parks, the banner compares who is invited, and the user keeps
    // theirs. The list went out with the answers it was made with, and
    // Bob's "yes" was back to no answer on Google.
    const google = newFake();
    hosting(google);
    const network = writesDown(google);
    return scripted(
      google,
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* mutations.updateEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          changes: {
            attendees: [
              Attendee.make({
                email: EMAIL,
                isOrganizer: true,
                isSelf: true,
                responseStatus: 'accepted',
              }),
              Attendee.make({ email: 'bob@example.com', responseStatus: 'needsAction' }),
              Attendee.make({ email: 'carol@example.com', responseStatus: 'needsAction' }),
            ],
          },
          eventId: 'party',
        });
        google.patchEventServerSide('cal-1', 'party', {
          attendees: [
            { email: EMAIL, organizer: true, responseStatus: 'accepted', self: true },
            { email: 'bob@example.com', responseStatus: 'accepted' },
          ],
        });
        network.down = false;
        yield* drainAll(mutations);
        const [parked] = yield* ops.listAll;
        expect(parked?.conflictAt).toBeDefined();
        yield* mutations.resolveConflict({ choice: 'mine', opId: parked!.id });
        yield* drainAll(mutations);
        expect(guests(google)).toEqual([
          'bob@example.com accepted',
          'carol@example.com needsAction',
          `${EMAIL} accepted`,
        ]);
        expect(yield* ops.listAll).toEqual([]);
      }),
    );
  });
});

describe('pending-op queue: a change given up while its request is out', () => {
  for (const theirs of [
    { changes: { summary: 'Standup (theirs)' }, what: 'the same field' },
    { changes: { description: 'Their notes' }, what: 'another field' },
  ]) {
    it.effect(`is not sent again when Google has moved on in ${theirs.what}`, () => {
      // The rename failed once (offline). Another device changed the event.
      // While the retry was out the user gave the rename up: marked given
      // up, its discard waited for the drain. The retry met a 412, the
      // change was laid over Google's version — nothing is asked of a
      // change given up — and sent again at once on Google's etag: the
      // rename the user had just discarded landed, over the other
      // device's title.
      const google = newFake();
      const network = writesDown(google);
      return holding(google, (hold) =>
        Effect.gen(function* () {
          const mutations = yield* EventMutations;
          network.down = true;
          yield* editE1(mutations, { title: 'Standup (mine)' });
          yield* mutations.processPendingOps;
          google.patchEventServerSide('cal-1', 'e1', theirs.changes);
          network.down = false;
          const sentBefore = writes(google).length;
          const { discarding, draining } = yield* givenUpWhileOut(hold);
          yield* Deferred.succeed(hold.release, undefined);
          yield* Fiber.join(draining);
          yield* Fiber.join(discarding);
          yield* drainAll(mutations);
          // The retry that was out, and nothing after it.
          expect(writes(google).slice(sentBefore)).toEqual(['PATCH calendars/cal-1/events/e1']);
          expect(google.eventOf('cal-1', 'e1')?.summary).toBe(theirs.changes.summary ?? 'Standup');
          expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
          const row = yield* (yield* EventRepo).getById(ACCOUNT_ID, 'cal-1', 'e1');
          expect([row?.title, row?.description ?? null, row?.syncStatus]).toEqual([
            theirs.changes.summary ?? 'Standup',
            theirs.changes.description ?? null,
            'synced',
          ]);
        }),
      );
    });
  }

  it.effect('its discard does not wait out a backoff when the app stops before it is done', () => {
    // As above, and the app stops once the request was answered: only the
    // mark is left. The failed try had put the change half an hour off, and
    // its discard, which the next drain finishes, with it.
    const google = newFake();
    const network = writesDown(google);
    return holding(google, (hold) =>
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        const ops = yield* PendingOpRepo;
        network.down = true;
        yield* editE1(mutations, { title: 'Standup (mine)' });
        yield* mutations.processPendingOps;
        google.patchEventServerSide('cal-1', 'e1', { summary: 'Standup (theirs)' });
        network.down = false;
        const { discarding, draining } = yield* givenUpWhileOut(hold);
        yield* Fiber.interrupt(discarding);
        yield* Deferred.succeed(hold.release, undefined);
        yield* Fiber.join(draining);
        expect((yield* ops.listAll).map((op) => op.discarded)).toEqual([true]);
        yield* mutations.processPendingOps;
        expect(yield* ops.listAll).toEqual([]);
        const row = yield* (yield* EventRepo).getById(ACCOUNT_ID, 'cal-1', 'e1');
        expect([row?.title, row?.syncStatus]).toEqual(['Standup (theirs)', 'synced']);
      }),
    );
  });

  it.effect('an answer given up is not sent again either', () => {
    const google = newFake();
    hosting(google);
    const network = writesDown(google);
    return holding(google, (hold) =>
      Effect.gen(function* () {
        const mutations = yield* EventMutations;
        network.down = true;
        yield* mutations.respondToEvent({
          accountId: ACCOUNT_ID,
          calendarId: 'cal-1',
          eventId: 'party',
          response: 'declined',
        });
        yield* mutations.processPendingOps;
        google.patchEventServerSide('cal-1', 'party', { summary: 'Big party' });
        network.down = false;
        const sentBefore = writes(google).length;
        const { discarding, draining } = yield* givenUpWhileOut(hold);
        yield* Deferred.succeed(hold.release, undefined);
        yield* Fiber.join(draining);
        yield* Fiber.join(discarding);
        yield* drainAll(mutations);
        expect(writes(google).slice(sentBefore)).toEqual(['PATCH calendars/cal-1/events/party']);
        expect(google.eventOf('cal-1', 'party')?.attendees?.[0]?.responseStatus).toBe('accepted');
        expect(yield* (yield* PendingOpRepo).listAll).toEqual([]);
        const row = yield* (yield* EventRepo).getById(ACCOUNT_ID, 'cal-1', 'party');
        expect([row?.title, row?.syncStatus]).toEqual(['Big party', 'synced']);
      }),
    );
  });
});
