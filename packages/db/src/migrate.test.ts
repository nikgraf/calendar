import { TaskListInfo, TaskRecord } from '@calendar/core';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { SqlClient } from 'effect/sql/SqlClient';
import { describe } from 'vite-plus/test';
import { DatabaseMismatchError, runMigrations, runMigrationsWith } from './migrate.ts';
import { type Migration, migrations } from './migrations.ts';
import { TaskRepo } from './repos.ts';
import { rowsOf } from './sqlRows.ts';

const sqlLayer = () => SqliteClient.layer({ filename: ':memory:' });
const repoLayer = () =>
  TaskRepo.layer.pipe(Layer.provideMerge(sqlLayer()), Layer.provideMerge(reactivityLayer));

const appliedIds = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const rows =
    yield* sql`SELECT migration_id FROM effect_sql_migrations ORDER BY migration_id`.pipe(
      rowsOf(Schema.Struct({ migration_id: Schema.Finite })),
    );
  return rows.map((row) => row.migration_id);
});

const namesOf = (type: 'index' | 'table') =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* sql`
      SELECT name FROM sqlite_master
      WHERE type = ${type} AND name NOT LIKE 'sqlite_%' AND name <> 'effect_sql_migrations'
      ORDER BY name`.pipe(rowsOf(Schema.Struct({ name: Schema.String })));
    return rows.map((row) => row.name);
  });

describe('runMigrations', () => {
  it.effect('builds the whole schema on a fresh database', () =>
    Effect.gen(function* () {
      yield* runMigrations;
      expect(yield* appliedIds).toEqual(migrations.map(([id]) => id));
      expect(yield* namesOf('table')).toEqual([
        'accounts',
        'calendars',
        'contact_birthdays',
        'contacts',
        'device_settings',
        'event_copies',
        'events',
        'google_request_counts',
        'location_geo',
        'pending_ops',
        'sync_state',
        'task_copies',
        'task_lists',
        'tasks',
      ]);
      expect(yield* namesOf('index')).toEqual([
        'idx_contacts_email',
        'idx_events_masters',
        'idx_events_mirror',
        'idx_events_range',
        'idx_events_recurring',
        'idx_events_stale',
        'idx_events_window',
        'idx_pending_ops_due',
        'idx_tasks_due',
      ]);
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('reads every reminder again once their alarms at a place get a column', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      // A database the baseline built, synced: a Reminders watermark and a Google one.
      yield* runMigrationsWith(migrations.slice(0, 1));
      yield* sql`INSERT INTO sync_state (account_id, scope, last_full_sync_at, last_sync_at, status)
        VALUES ('apple-reminders', 'reminders', 100, 200, 'idle'),
               ('acc-1', 'tasks:list-1', 100, 200, 'idle')`;
      yield* runMigrations;
      const states = yield* sql`SELECT scope, last_full_sync_at, last_sync_at FROM sync_state
        ORDER BY scope`.pipe(
        rowsOf(
          Schema.Struct({
            last_full_sync_at: Schema.NullOr(Schema.Finite),
            last_sync_at: Schema.NullOr(Schema.Finite),
            scope: Schema.String,
          }),
        ),
      );
      expect(states).toEqual([
        { last_full_sync_at: 100, last_sync_at: null, scope: 'reminders' },
        { last_full_sync_at: 100, last_sync_at: 200, scope: 'tasks:list-1' },
      ]);
      yield* sql`SELECT location_alarms FROM tasks`;
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('lists every Google calendar again once the way to remove one gets a column', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      yield* runMigrationsWith(migrations.slice(0, 2));
      yield* sql`INSERT INTO sync_state (account_id, scope, sync_token, status)
        VALUES ('acc-1', 'calendarList', 'list-token', 'idle'),
               ('acc-1', 'events:cal-1', 'events-token', 'idle')`;
      yield* runMigrations;
      const states = yield* sql`SELECT scope, sync_token FROM sync_state ORDER BY scope`.pipe(
        rowsOf(Schema.Struct({ scope: Schema.String, sync_token: Schema.NullOr(Schema.String) })),
      );
      expect(states).toEqual([
        { scope: 'calendarList', sync_token: null },
        { scope: 'events:cal-1', sync_token: 'events-token' },
      ]);
      yield* sql`SELECT removal FROM calendars`;
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('lets that full pass rewrite a reminder Reminders has not changed since', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      // The old bridge read an alarm at a place as an alert at the due time.
      yield* runMigrationsWith(migrations.slice(0, 1));
      yield* sql`INSERT INTO accounts (id, email, status, created_at, provider, tasks_enabled)
        VALUES ('apple-reminders', '', 'ok', 1, 'apple', 1),
               ('acc-1', 'acc-1@example.com', 'ok', 1, 'google', 1)`;
      yield* sql`INSERT INTO task_lists (account_id, id, title, provider, synced_at)
        VALUES ('apple-reminders', 'list-a', 'Reminders', 'apple', 10),
               ('acc-1', 'list-g', 'Errands', 'google', 10)`;
      yield* sql`INSERT INTO tasks (account_id, list_id, id, title, status, alarms,
                                    updated_at, synced_at)
        VALUES ('apple-reminders', 'list-a', 'r1', 'Water the balcony', 'needsAction',
                '[-15,0]', 100, 10),
               ('acc-1', 'list-g', 'g1', 'Pay rent', 'needsAction', NULL, 100, 10)`;
      yield* runMigrations;
      const home = {
        lat: 48.2,
        lng: 16.37,
        proximity: 'enter',
        radius: 150,
        title: 'Home',
      } as const;
      const repo = yield* TaskRepo;
      // The full pass: the same reminder, unchanged in Reminders, read anew.
      yield* repo.replaceMirror({
        accountId: 'apple-reminders',
        changed: [
          TaskRecord.make({
            accountId: 'apple-reminders',
            alarms: [-15],
            id: 'r1',
            listId: 'list-a',
            locationAlarms: [home],
            provider: 'apple',
            status: 'needsAction',
            title: 'Water the balcony',
            updatedAt: 100,
          }),
        ],
        ids: [{ id: 'r1', listId: 'list-a' }],
        lists: [
          TaskListInfo.make({
            accountId: 'apple-reminders',
            id: 'list-a',
            isVisible: true,
            provider: 'apple',
            title: 'Reminders',
          }),
        ],
        syncedAt: 20,
      });
      const reminder = yield* repo.get('apple-reminders', 'list-a', 'r1');
      expect(reminder?.alarms).toEqual([-15]);
      expect(reminder?.locationAlarms).toEqual([home]);
      expect(reminder?.updatedAt).toBe(100);
      // Google's rows are not Reminders': their versions stay.
      expect((yield* repo.get('acc-1', 'list-g', 'g1'))?.updatedAt).toBe(100);
    }).pipe(Effect.provide(repoLayer())),
  );

  it.effect('rolls back a failing migration atomically and retries it next run', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      // One past the last real migration, whatever that is today.
      const nextId = (migrations.at(-1)?.[0] ?? 0) + 1;
      const broken: Migration = [
        nextId,
        'partial-failure',
        Effect.succeed(
          Effect.gen(function* () {
            yield* sql`CREATE TABLE half_done (id TEXT PRIMARY KEY)`;
            yield* sql`THIS IS NOT SQL`;
          }),
        ),
      ];
      const result = yield* Effect.result(runMigrationsWith([...migrations, broken]));
      expect(result._tag).toBe('Failure');

      // The failed migration left nothing behind: neither its first
      // statement nor a bookkeeping row survived the rollback.
      const tables = yield* sql`SELECT name FROM sqlite_master WHERE name = 'half_done'`.pipe(
        rowsOf(Schema.Struct({ name: Schema.String })),
      );
      expect(tables.length).toBe(0);
      expect(yield* appliedIds).toEqual(migrations.map(([id]) => id));

      // A later run with the migration fixed applies it cleanly.
      const fixed: Migration = [
        nextId,
        'partial-failure',
        Effect.succeed(Effect.asVoid(sql`CREATE TABLE half_done (id TEXT PRIMARY KEY)`)),
      ];
      yield* runMigrationsWith([...migrations, fixed]);
      expect(yield* appliedIds).toEqual([...migrations.map(([id]) => id), nextId]);
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('dies on duplicate migration ids', () =>
    Effect.gen(function* () {
      const dup: Migration = [1, 'dup-of-baseline', Effect.succeed(Effect.void)];
      const defect: unknown = yield* runMigrationsWith([...migrations, dup]).pipe(
        Effect.catchDefect((d) => Effect.succeed<unknown>(d)),
      );
      expect(String(defect)).toContain('Duplicate migration id 1');
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('dies when migration ids do not climb', () =>
    Effect.gen(function* () {
      const nextId = (migrations.at(-1)?.[0] ?? 0) + 1;
      const later: Migration = [nextId + 1, 'later', Effect.succeed(Effect.void)];
      const earlier: Migration = [nextId, 'earlier', Effect.succeed(Effect.void)];
      const defect: unknown = yield* runMigrationsWith([...migrations, later, earlier]).pipe(
        Effect.catchDefect((d) => Effect.succeed<unknown>(d)),
      );
      expect(String(defect)).toContain('strictly increasing');
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('dies on a migration this build does not know (a newer build)', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      yield* runMigrations;
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (99, 'from-the-future')`;
      const defect: unknown = yield* runMigrations.pipe(
        Effect.catchDefect((d) => Effect.succeed<unknown>(d)),
      );
      expect(String(defect)).toContain('Database does not match this build');
      expect(String(defect)).toContain('99 "from-the-future"');
      expect(String(defect)).toContain('pnpm reset:local');
    }).pipe(Effect.provide(sqlLayer())),
  );

  it.effect('dies on a known id under another name (another branch, or a renamed migration)', () =>
    Effect.gen(function* () {
      const nextId = (migrations.at(-1)?.[0] ?? 0) + 1;
      const mine: Migration = [nextId, 'mine', Effect.succeed(Effect.void)];
      const theirs: Migration = [nextId, 'theirs', Effect.succeed(Effect.void)];
      yield* runMigrationsWith([...migrations, theirs]);
      const defect: unknown = yield* runMigrationsWith([...migrations, mine]).pipe(
        Effect.catchDefect((d) => Effect.succeed<unknown>(d)),
      );
      expect(String(defect)).toContain(`${String(nextId)} "theirs", which this build names "mine"`);
    }).pipe(Effect.provide(sqlLayer())),
  );

  // A database from another migration history (a re-collapsed baseline):
  // refused before any table is made.
  it.effect('dies on a database with another history, before it makes a table', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      yield* sql`CREATE TABLE effect_sql_migrations (
        migration_id integer PRIMARY KEY NOT NULL,
        created_at datetime NOT NULL DEFAULT current_timestamp,
        name VARCHAR(255) NOT NULL
      )`;
      const before = ['baseline-2027-02-01', 'pending-ops-drops-from'];
      for (const [index, name] of before.entries()) {
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${index + 1}, ${name})`;
      }
      const defect: unknown = yield* runMigrations.pipe(
        Effect.catchDefect((d) => Effect.succeed<unknown>(d)),
      );
      expect(String(defect)).toContain('1 "baseline-2027-02-01", which this build names');
      expect(String(defect)).toContain('on an iPhone delete the app');
      expect(defect).toBeInstanceOf(DatabaseMismatchError);
      expect(String(defect)).toContain('pnpm reset:local');
      expect(yield* namesOf('table')).toEqual([]);
    }).pipe(Effect.provide(sqlLayer())),
  );
});
