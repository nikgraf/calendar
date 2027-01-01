import {
  CarriedText,
  CopySource,
  type EventRecord,
  EventRecord as EventRecordSchema,
  type TaskRecord,
  TaskRecord as TaskRecordSchema,
} from '@calendar/core';
import { Effect, Schema } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';

/**
 * The JSON text columns, encoded by their schemas (`Schema.fromJsonString`):
 * PendingOp payloads and the copies are encoded EventRecord / TaskRecord
 * JSON. A value of its own type always encodes, so a throw here is a
 * defect, as `JSON.stringify` of the encoded value was.
 */
export const eventPayloadColumn: (event: EventRecord) => string = Schema.encodeSync(
  Schema.fromJsonString(EventRecordSchema),
);

export const eventPayloadsColumn: (events: ReadonlyArray<EventRecord>) => string =
  Schema.encodeSync(Schema.fromJsonString(Schema.Array(EventRecordSchema)));

export const taskPayloadColumn: (task: TaskRecord) => string = Schema.encodeSync(
  Schema.fromJsonString(TaskRecordSchema),
);

export const copySourceColumn: (source: CopySource) => string = Schema.encodeSync(
  Schema.fromJsonString(CopySource),
);

export const carriedTextColumn: (carried: CarriedText) => string = Schema.encodeSync(
  Schema.fromJsonString(CarriedText),
);

/** A plain JSON value (stored changes, a task's alarms or repeat rule) as its column text. */
export const jsonColumn: (value: unknown) => string = Schema.encodeSync(
  Schema.fromJsonString(Schema.Unknown),
);

/**
 * The WHERE clause of every mirror INSERT: a row is written only while its
 * account exists. A sync pass can finish after the user removed the
 * account (the fetch was in flight); without this its upserts would
 * recreate lists, rows and sync state that no later pass cleans up. The
 * SELECT form is what lets an INSERT carry a WHERE (and SQLite needs a
 * WHERE there anyway to parse the ON CONFLICT clause that follows).
 */
export const accountGuard = (sql: SqlClient, accountId: string) =>
  sql`WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ${accountId})`;

/**
 * Whether a write that ends in `RETURNING 1` wrote a row. An upsert
 * whose `DO UPDATE … WHERE` finds the row as it was returns none, so
 * `committedReactivity.changes` tells nobody.
 */
export const wroteRows = <E, R>(
  rows: Effect.Effect<ReadonlyArray<unknown>, E, R>,
): Effect.Effect<boolean, E, R> => Effect.map(rows, (written) => written.length > 0);

/** Every write, one after another, and whether any of them changed a row. */
export const anyChanged = <A, E, R>(
  items: Iterable<A>,
  write: (item: A) => Effect.Effect<boolean, E, R>,
): Effect.Effect<boolean, E, R> =>
  Effect.map(Effect.forEach(items, write, { concurrency: 1 }), (changed) => changed.includes(true));
