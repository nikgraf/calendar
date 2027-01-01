import { type EventRecord } from '@calendar/core';
import { Context, Effect, Layer, Schema } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { committedReactivity } from './committedReactivity.ts';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { EVENTS_KEY, eventsKey } from './keys.ts';
import { eventFromRow, eventToRow, EventRow, CountRow } from './rows.ts';
import { rowsOf } from './sqlRows.ts';
import { accountGuard, wroteRows } from './repoShared.ts';

export interface EventWindow {
  /** Recurring masters possibly intersecting the range. */
  readonly masters: ReadonlyArray<EventRecord>;
  /** Override instances of those masters (any range) keyed later by master. */
  readonly overrides: ReadonlyArray<EventRecord>;
  /** Concrete events overlapping the range (includes in-range overrides). */
  readonly singles: ReadonlyArray<EventRecord>;
}

/** One sync page: rows to write and ids Google reported as gone, applied atomically. */
export interface EventPage {
  readonly deletions: ReadonlyArray<string>;
  readonly mode: 'ack' | 'pull';
  readonly upserts: ReadonlyArray<EventRecord>;
}

export interface EventRepoShape {
  /**
   * Moves a row still built on etag `from` to `to`, leaving its (pending)
   * content alone: the server's copy moved on through our own write while
   * a later edit kept the row. An edit queued from the row next sends `to`.
   */
  readonly advanceEtag: (
    event: { readonly accountId: string; readonly calendarId: string; readonly eventId: string },
    from: string,
    to: string,
  ) => Effect.Effect<void, SqlError>;
  /**
   * One transaction per page: a 2,500-row page as single autocommit
   * INSERTs was the dominant cost of a full pass on both hosts, and one
   * invalidation per page replaces one per deletion.
   */
  readonly applyPage: (
    accountId: string,
    calendarId: string,
    page: EventPage,
  ) => Effect.Effect<void, SqlError>;
  /** Rows per account, for the Settings history line. */
  readonly countByAccount: Effect.Effect<
    ReadonlyArray<{ readonly accountId: string; readonly eventCount: number }>,
    SqlError
  >;
  /**
   * How many ordinary events (not a mirror's copies) a calendar holds in
   * the range — what a mirror would be sharing its destination with.
   */
  readonly countOrdinary: (
    accountId: string,
    calendarId: string,
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<number, SqlError>;
  /** Everything of a calendar that no longer exists upstream. */
  readonly deleteByCalendar: (
    accountId: string,
    calendarId: string,
  ) => Effect.Effect<void, SqlError>;
  readonly deleteEvent: (
    accountId: string,
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<void, SqlError>;
  /**
   * Deletes synced rows of a calendar not touched from `syncedAt` to `now`;
   * tells only when one went. A row stamped later than `now` is of a
   * device clock that has since been set back: no pass since touched it,
   * and spared, it outlived every full list until the clock caught up.
   */
  readonly deleteStale: (
    accountId: string,
    calendarId: string,
    syncedAt: number,
    now: number,
  ) => Effect.Effect<void, SqlError>;
  readonly getById: (
    accountId: string,
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<EventRecord | null, SqlError>;
  /**
   * The window of the given calendars as a calendar mirror reads its
   * sources: whether a calendar is shown on this device does not matter
   * (visibility is a local toggle; two devices must read the same
   * sources), and another mirror's copies are never a source.
   */
  readonly getSourceWindow: (
    accountId: string,
    calendarIds: ReadonlyArray<string>,
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<EventWindow, SqlError>;
  /**
   * Window of visible-calendar events for range rendering. A calendar
   * mirror's copies are left out: the originals are already there.
   */
  readonly getWindow: (
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<EventWindow, SqlError>;
  /**
   * Rows that may hold an invitation still to be answered: a guest list
   * with a `needsAction` reply, not cancelled, not a mirror's copy, and
   * ending after `sinceUtc` (a series: not ended by then). Every calendar,
   * shown or not; which reply is the user's own is core's `awaitsReply`,
   * and whether it is over (an all-day end is UTC midnight) core's `isOver`.
   */
  readonly listAwaitingReply: (
    nowUtc: number,
  ) => Effect.Effect<ReadonlyArray<EventRecord>, SqlError>;
  /** The mirror copies a calendar holds that start inside [rangeStartUtc, rangeEndUtc). */
  readonly listMirrorCopies: (
    accountId: string,
    calendarId: string,
    rangeStartUtc: number,
    rangeEndUtc: number,
  ) => Effect.Effect<ReadonlyArray<EventRecord>, SqlError>;
  /** Exception rows belonging to a recurring master. */
  readonly listOverrides: (
    accountId: string,
    calendarId: string,
    masterId: string,
  ) => Effect.Effect<ReadonlyArray<EventRecord>, SqlError>;
  /** Hands a row back to sync after its queued edit was abandoned. */
  readonly markSynced: (
    accountId: string,
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<void, SqlError>;
  /**
   * `mode: 'pull'` (sync pages) leaves rows with a queued local edit
   * (`sync_status = 'pending'`) untouched; the default ('ack', push
   * responses and local writes) overwrites.
   */
  readonly upsertMany: (
    events: ReadonlyArray<EventRecord>,
    options?: { readonly mode?: 'ack' | 'pull' },
  ) => Effect.Effect<void, SqlError>;
}

const makeEventRepo: Effect.Effect<EventRepoShape, never, Reactivity | SqlClient> = Effect.gen(
  function* () {
    const sql = yield* SqlClient;
    const reactivity = yield* committedReactivity;

    const upsertOne = (event: EventRecord, mode: 'ack' | 'pull') => {
      const row = eventToRow(event);
      const guard = mode === 'pull' ? sql`WHERE events.sync_status != 'pending'` : sql``;
      return sql`
      INSERT INTO events (account_id, calendar_id, id, etag, status, title, location,
                          description, is_all_day, start_utc, end_utc, start_date,
                          end_date, start_time_zone, recurrence, recurrence_end_utc,
                          recurring_event_id, original_start_utc, attendees,
                          hangout_link, organizer_email, sync_status, updated_at,
                          synced_at, geo, reminders, mirror, transparency, visibility)
      SELECT ${row.account_id}, ${row.calendar_id}, ${row.id}, ${row.etag},
             ${row.status}, ${row.title}, ${row.location}, ${row.description},
             ${row.is_all_day}, ${row.start_utc}, ${row.end_utc}, ${row.start_date},
             ${row.end_date}, ${row.start_time_zone}, ${row.recurrence},
             ${row.recurrence_end_utc}, ${row.recurring_event_id},
             ${row.original_start_utc}, ${row.attendees}, ${row.hangout_link},
             ${row.organizer_email}, ${row.sync_status}, ${row.updated_at},
             ${row.synced_at}, ${row.geo}, ${row.reminders}, ${row.mirror},
             ${row.transparency}, ${row.visibility}
      ${accountGuard(sql, row.account_id)}
      ON CONFLICT (account_id, calendar_id, id) DO UPDATE SET
        etag = excluded.etag,
        status = excluded.status,
        title = excluded.title,
        location = excluded.location,
        description = excluded.description,
        is_all_day = excluded.is_all_day,
        start_utc = excluded.start_utc,
        end_utc = excluded.end_utc,
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        start_time_zone = excluded.start_time_zone,
        recurrence = excluded.recurrence,
        recurrence_end_utc = excluded.recurrence_end_utc,
        recurring_event_id = excluded.recurring_event_id,
        original_start_utc = excluded.original_start_utc,
        attendees = excluded.attendees,
        hangout_link = excluded.hangout_link,
        organizer_email = excluded.organizer_email,
        sync_status = excluded.sync_status,
        updated_at = excluded.updated_at,
        synced_at = excluded.synced_at,
        geo = excluded.geo,
        reminders = excluded.reminders,
        mirror = excluded.mirror,
        transparency = excluded.transparency,
        visibility = excluded.visibility
      ${guard}
    `;
    };

    const deleteOne = (accountId: string, calendarId: string, eventId: string) =>
      sql`DELETE FROM events WHERE account_id = ${accountId}
        AND calendar_id = ${calendarId} AND id = ${eventId}`;

    return {
      advanceEtag: ({ accountId, calendarId, eventId }, from, to) =>
        Effect.asVoid(
          sql`UPDATE events SET etag = ${to} WHERE account_id = ${accountId}
            AND calendar_id = ${calendarId} AND id = ${eventId} AND etag = ${from}`,
        ),
      applyPage: (accountId, calendarId, page) =>
        reactivity.mutation(
          [EVENTS_KEY, eventsKey(calendarId)],
          sql.withTransaction(
            Effect.gen(function* () {
              yield* Effect.forEach(page.upserts, (event) => upsertOne(event, page.mode), {
                concurrency: 1,
                discard: true,
              });
              yield* Effect.forEach(
                page.deletions,
                (eventId) => deleteOne(accountId, calendarId, eventId),
                { concurrency: 1, discard: true },
              );
            }),
          ),
        ),
      countByAccount: Effect.map(
        sql`
            SELECT account_id, COUNT(*) AS event_count FROM events
            WHERE status != 'cancelled'
            GROUP BY account_id ORDER BY account_id`.pipe(
          rowsOf(Schema.Struct({ account_id: Schema.String, event_count: Schema.Finite })),
        ),
        (rows) => rows.map((row) => ({ accountId: row.account_id, eventCount: row.event_count })),
      ),
      countOrdinary: (accountId, calendarId, rangeStartUtc, rangeEndUtc) =>
        Effect.map(
          sql`
            SELECT COUNT(*) AS count FROM events
            WHERE account_id = ${accountId} AND calendar_id = ${calendarId}
            AND mirror IS NULL AND status != 'cancelled'
            AND start_utc < ${rangeEndUtc}
            AND (CASE WHEN recurrence IS NULL THEN end_utc > ${rangeStartUtc}
                 ELSE recurrence_end_utc IS NULL OR recurrence_end_utc >= ${rangeStartUtc} END)`.pipe(
            rowsOf(CountRow),
          ),
          (rows) => rows[0]?.count ?? 0,
        ),
      deleteByCalendar: (accountId, calendarId) =>
        reactivity.mutation(
          [EVENTS_KEY, eventsKey(calendarId)],
          Effect.gen(function* () {
            yield* sql`DELETE FROM events
              WHERE account_id = ${accountId} AND calendar_id = ${calendarId}`;
            yield* sql`DELETE FROM event_copies
              WHERE account_id = ${accountId} AND calendar_id = ${calendarId}`;
          }),
        ),
      deleteEvent: (accountId, calendarId, eventId) =>
        reactivity.mutation(
          [EVENTS_KEY, eventsKey(calendarId)],
          Effect.asVoid(
            sql`DELETE FROM events WHERE account_id = ${accountId}
              AND calendar_id = ${calendarId} AND id = ${eventId}`,
          ),
        ),
      deleteStale: (accountId, calendarId, syncedAt, now) =>
        reactivity.changes(
          [EVENTS_KEY, eventsKey(calendarId)],
          wroteRows(
            sql`DELETE FROM events WHERE account_id = ${accountId}
              AND calendar_id = ${calendarId} AND sync_status = 'synced'
              AND (synced_at < ${syncedAt} OR synced_at > ${now}) RETURNING 1`,
          ),
        ),
      getById: (accountId, calendarId, eventId) =>
        Effect.map(
          sql`SELECT * FROM events WHERE account_id = ${accountId}
            AND calendar_id = ${calendarId} AND id = ${eventId}`.pipe(rowsOf(EventRow)),
          (rows) => (rows[0] ? eventFromRow(rows[0]) : null),
        ),
      getSourceWindow: (accountId, calendarIds, rangeStartUtc, rangeEndUtc) =>
        Effect.gen(function* () {
          if (calendarIds.length === 0) {
            return { masters: [], overrides: [], singles: [] };
          }
          const singles = yield* sql`
          SELECT e.* FROM events e
          WHERE e.account_id = ${accountId} AND e.calendar_id IN ${sql.in(calendarIds)}
          AND e.recurrence IS NULL
          AND e.start_utc < ${rangeEndUtc} AND e.end_utc > ${rangeStartUtc}
          AND e.status != 'cancelled' AND e.mirror IS NULL`.pipe(rowsOf(EventRow));
          const masters = yield* sql`
          SELECT e.* FROM events e
          WHERE e.account_id = ${accountId} AND e.calendar_id IN ${sql.in(calendarIds)}
          AND e.recurrence IS NOT NULL
          AND e.start_utc < ${rangeEndUtc}
          AND (e.recurrence_end_utc IS NULL OR e.recurrence_end_utc >= ${rangeStartUtc})
          AND e.status != 'cancelled'`.pipe(rowsOf(EventRow));
          const masterIds = masters.map((row) => row.id);
          const overrides =
            masterIds.length === 0
              ? []
              : yield* sql`
                SELECT e.* FROM events e
                JOIN events m ON m.account_id = e.account_id
                  AND m.calendar_id = e.calendar_id AND m.id = e.recurring_event_id
                WHERE e.account_id = ${accountId} AND e.calendar_id IN ${sql.in(calendarIds)}
                AND m.recurrence IS NOT NULL
                AND e.recurring_event_id IN ${sql.in(masterIds)}`.pipe(rowsOf(EventRow));
          return {
            masters: masters.map(eventFromRow),
            overrides: overrides.map(eventFromRow),
            singles: singles.map(eventFromRow),
          };
        }),
      getWindow: (rangeStartUtc, rangeEndUtc) =>
        Effect.gen(function* () {
          const singles = yield* sql`
          SELECT e.* FROM events e
          JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id
          WHERE c.is_visible = 1 AND e.recurrence IS NULL
          AND e.start_utc < ${rangeEndUtc} AND e.end_utc > ${rangeStartUtc}
          AND e.status != 'cancelled' AND e.mirror IS NULL`.pipe(rowsOf(EventRow));

          // Series that ended before the range are left out; an override
          // of such a series that falls in range still arrives as a single.
          const masters = yield* sql`
          SELECT e.* FROM events e
          JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id
          WHERE c.is_visible = 1 AND e.recurrence IS NOT NULL
          AND e.start_utc < ${rangeEndUtc}
          AND (e.recurrence_end_utc IS NULL OR e.recurrence_end_utc >= ${rangeStartUtc})
          AND e.status != 'cancelled' AND e.mirror IS NULL`.pipe(rowsOf(EventRow));

          const masterIds = masters.map((row) => row.id);
          // Two accounts on a shared calendar see the same master id.
          // An unscoped `IN` gave account A's exceptions to account B's
          // master and hid B's occurrences. Join on account and calendar
          // too, and keep hidden calendars out as in the other queries.
          const overrides =
            masterIds.length === 0
              ? []
              : yield* sql`
                SELECT e.* FROM events e
                JOIN events m ON m.account_id = e.account_id
                  AND m.calendar_id = e.calendar_id AND m.id = e.recurring_event_id
                JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id
                WHERE c.is_visible = 1 AND m.recurrence IS NOT NULL
                AND e.recurring_event_id IN ${sql.in(masterIds)}`.pipe(rowsOf(EventRow));

          return {
            masters: masters.map(eventFromRow),
            overrides: overrides.map(eventFromRow),
            singles: singles.map(eventFromRow),
          };
        }),
      listAwaitingReply: (sinceUtc) =>
        Effect.map(
          sql`SELECT * FROM events
            WHERE attendees LIKE '%"needsAction"%'
            AND status != 'cancelled' AND mirror IS NULL
            AND (CASE WHEN recurrence IS NULL THEN end_utc > ${sinceUtc}
                 ELSE recurrence_end_utc IS NULL OR recurrence_end_utc > ${sinceUtc} END)`.pipe(
            rowsOf(EventRow),
          ),
          (rows) => rows.map(eventFromRow),
        ),
      listMirrorCopies: (accountId, calendarId, rangeStartUtc, rangeEndUtc) =>
        Effect.map(
          sql`SELECT * FROM events WHERE account_id = ${accountId}
            AND calendar_id = ${calendarId} AND mirror IS NOT NULL
            AND status != 'cancelled'
            AND start_utc >= ${rangeStartUtc} AND start_utc < ${rangeEndUtc}
            ORDER BY start_utc`.pipe(rowsOf(EventRow)),
          (rows) => rows.map(eventFromRow),
        ),
      listOverrides: (accountId, calendarId, masterId) =>
        Effect.map(
          sql`SELECT * FROM events WHERE account_id = ${accountId}
            AND calendar_id = ${calendarId} AND recurring_event_id = ${masterId}`.pipe(
            rowsOf(EventRow),
          ),
          (rows) => rows.map(eventFromRow),
        ),
      markSynced: (accountId, calendarId, eventId) =>
        reactivity.mutation(
          [EVENTS_KEY, eventsKey(calendarId)],
          Effect.asVoid(
            sql`UPDATE events SET sync_status = 'synced' WHERE account_id = ${accountId}
              AND calendar_id = ${calendarId} AND id = ${eventId}`,
          ),
        ),
      upsertMany: (events, options) => {
        const keys = [EVENTS_KEY, ...new Set(events.map((event) => eventsKey(event.calendarId)))];
        const mode = options?.mode ?? 'ack';
        return reactivity.mutation(
          keys,
          Effect.forEach(events, (event) => upsertOne(event, mode), {
            concurrency: 1,
            discard: true,
          }),
        );
      },
    };
  },
);

export class EventRepo extends Context.Service<EventRepo, EventRepoShape>()(
  '@calendar/db/eventRepo',
) {
  static readonly layer: Layer.Layer<EventRepo, never, Reactivity | SqlClient> =
    Layer.effect(EventRepo)(makeEventRepo);
}
