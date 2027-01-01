import { Effect } from 'effect';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';

// The whole schema in one migration. A database from before a collapse
// holds migration rows this build does not know, so it refuses to open (see
// the runner's identity guard; the desktop says so in its startup failure
// dialog) and is reset with `pnpm reset:local`. Schema changes are new
// migrations appended below.
const baseline = Effect.gen(function* () {
  const sql = yield* SqlClient;

  // provider: 'google' (OAuth accounts) or 'apple' (the one synthetic
  // Reminders account). tasks_enabled / contacts_enabled derive from
  // TokenSet.scopes at sign-in.
  yield* sql`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      display_name TEXT,
      avatar_url TEXT,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT 'google',
      tasks_enabled INTEGER NOT NULL DEFAULT 0,
      contacts_enabled INTEGER NOT NULL DEFAULT 0
    )`;

  // source_title is the EventKit source an Apple calendar lives in
  // ("iCloud", "On My Mac") — NULL for Google calendars; the calendar's
  // provider is never stored, it is the owning account's.
  // default_reminders is the JSON ReminderOverride[] from Google's
  // calendarList.
  yield* sql`
    CREATE TABLE calendars (
      account_id TEXT NOT NULL,
      id TEXT NOT NULL,
      summary TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      access_role TEXT NOT NULL,
      is_primary INTEGER NOT NULL,
      is_visible INTEGER NOT NULL,
      time_zone TEXT NOT NULL,
      source_title TEXT,
      default_reminders TEXT,
      PRIMARY KEY (account_id, id)
    )`;

  // geo mirrors the coordinates stored in the Google event's private
  // extendedProperties (JSON GeoLocation; NULL = none on the server).
  // recurrence_end_utc: when a recurring series ends (UNTIL, the last
  // COUNT occurrence, or the last RDATE); NULL = never. Lets the window
  // query skip series that ended before the range instead of expanding
  // every master stored. reminders is the JSON EventReminders (NULL = none
  // given, read as the calendar default). transparency ('opaque' |
  // 'transparent') and visibility ('default' | 'public' | 'private' |
  // 'confidential') feed a mirror's filters. mirror is the marker of a
  // mirror's copy (NULL for every ordinary event; see core
  // mirror/marker.ts) — copies are hidden from the window query.
  yield* sql`
    CREATE TABLE events (
      account_id TEXT NOT NULL,
      calendar_id TEXT NOT NULL,
      id TEXT NOT NULL,
      etag TEXT,
      status TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT,
      geo TEXT,
      description TEXT,
      is_all_day INTEGER NOT NULL,
      start_utc INTEGER NOT NULL,
      end_utc INTEGER NOT NULL,
      start_date TEXT,
      end_date TEXT,
      start_time_zone TEXT,
      recurrence TEXT,
      recurrence_end_utc INTEGER,
      recurring_event_id TEXT,
      original_start_utc INTEGER,
      attendees TEXT,
      organizer_email TEXT,
      hangout_link TEXT,
      reminders TEXT,
      transparency TEXT,
      visibility TEXT,
      mirror TEXT,
      sync_status TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, calendar_id, id)
    )`;
  yield* sql`CREATE INDEX idx_events_range ON events (calendar_id, start_utc, end_utc)`;
  yield* sql`CREATE INDEX idx_events_recurring ON events (recurring_event_id)`;
  // EventRepo.getWindow never filters on calendar_id, so idx_events_range
  // cannot serve it.
  yield* sql`CREATE INDEX idx_events_window ON events (start_utc, end_utc)`;
  // deleteStale runs over a whole calendar after a full pass.
  yield* sql`CREATE INDEX idx_events_stale
    ON events (account_id, calendar_id, sync_status, synced_at)`;
  // Partial: the masters query would otherwise touch nearly every row
  // through the window index and filter `recurrence IS NOT NULL` afterwards.
  yield* sql`CREATE INDEX idx_events_masters
    ON events (start_utc, recurrence_end_utc) WHERE recurrence IS NOT NULL`;
  // Partial: finds a mirror destination's copies.
  yield* sql`
    CREATE INDEX idx_events_mirror ON events (account_id, calendar_id, start_utc)
    WHERE mirror IS NOT NULL`;

  // Op-specific state lives in scalar columns rather than inside `payload`:
  // - target_calendar_id: the destination of a 'move' (a Google
  //   events.move inside one account; calendar_id stays the source);
  //   target_task_list_id the same for a task's server move.
  // - What an op of an event or a task replaced is not kept here: Google's
  //   copy of the item is, once per item, in event_copies and task_copies
  //   below. before_color_hex is a calendar's previous color, which a
  //   discard of its change puts back.
  // - conflict_at is set when the event changed on Google under the op and
  //   the two clash (the drain skips it until the user chooses keep-mine
  //   or take-theirs); Google's version is the event's copy.
  // - changes (JSON EventChanges): for an update or an answer of an event
  //   Google has a copy of, the fields in which the user's version differs
  //   from that copy. The op's version is the copy with these over it,
  //   computed at every read; `payload` is then only the version it was
  //   queued with (a create's, a delete's and a move's payload is whole).
  // - carried_text (JSON CarriedText): what a series edit mirrored onto the
  //   series' exceptions and their own text before, so abandoning the op
  //   can put that back.
  // - drops_from: on a series update that drops exceptions on Google, the
  //   earliest original start it drops them from (PendingOp.dropsFrom).
  // - split_of, split_in, split_at, split_check: on the create of a series
  //   a this-and-following edit split off, the series it came from and its
  //   calendar, the original start of the occurrence it starts at, and
  //   whether it asks Google for that series before it goes.
  // - source_gone: on a move, that a pull found the event gone from the
  //   calendar it leaves (PendingOp.sourceGone).
  // - discarded: the user gave the change up after it was tried, before
  //   Google could be asked whether it had landed (PendingOp.discarded).
  // - copy_source: on the create a move or a conversion queued toward
  //   Google, what it was copied from (PendingOp.copySource) — the
  //   source's deletes it holds back, or an Apple source as it was.
  // - task_parent: the parent a subtask's create or a same-list move nests
  //   under; task_previous the sibling a same-list move goes after.
  // - The flags say what a queued update must send beyond its payload:
  //   attendees_changed an edited guest list (only then does the patch
  //   include `attendees`), geo_cleared a delete of the server's geo keys,
  //   reminders_changed the reminders object, recurrence_cleared an empty
  //   rule list ("does not repeat"; an absent key would keep the rule),
  //   task_due_cleared `due: null` (a NULL task_due means "leave it
  //   alone").
  // dispatched_at is stamped before a non-idempotent network call
  // (tasks.insert has server-assigned ids) so a re-run verifies against
  // the server before inserting again.
  yield* sql`
    CREATE TABLE pending_ops (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      calendar_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      event_id TEXT NOT NULL,
      target_calendar_id TEXT,
      payload TEXT,
      base_etag TEXT,
      before_color_hex TEXT,
      conflict_at INTEGER,
      carried_text TEXT,
      changes TEXT,
      drops_from INTEGER,
      split_of TEXT,
      split_in TEXT,
      split_at INTEGER,
      split_check INTEGER NOT NULL DEFAULT 0,
      source_gone INTEGER NOT NULL DEFAULT 0,
      discarded INTEGER NOT NULL DEFAULT 0,
      copy_source TEXT,
      color_hex TEXT,
      task_list_id TEXT,
      target_task_list_id TEXT,
      task_status TEXT,
      task_title TEXT,
      task_notes TEXT,
      task_due TEXT,
      task_parent TEXT,
      task_previous TEXT,
      attendees_changed INTEGER NOT NULL DEFAULT 0,
      geo_cleared INTEGER NOT NULL DEFAULT 0,
      reminders_changed INTEGER NOT NULL DEFAULT 0,
      recurrence_cleared INTEGER NOT NULL DEFAULT 0,
      task_due_cleared INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL,
      next_attempt_at INTEGER NOT NULL,
      dispatched_at INTEGER,
      last_error TEXT,
      created_at INTEGER NOT NULL
    )`;
  // listDue: `WHERE next_attempt_at <= ? ORDER BY created_at`.
  yield* sql`CREATE INDEX idx_pending_ops_due ON pending_ops (next_attempt_at, created_at)`;

  yield* sql`
    CREATE TABLE sync_state (
      account_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      sync_token TEXT,
      last_full_sync_at INTEGER,
      last_sync_at INTEGER,
      status TEXT NOT NULL,
      PRIMARY KEY (account_id, scope)
    )`;

  // read_only mirrors EKCalendar.allowsContentModifications — 1 for lists
  // EventKit will not let us write (a read-only CalDAV/Exchange source).
  yield* sql`
    CREATE TABLE task_lists (
      account_id TEXT NOT NULL,
      id TEXT NOT NULL,
      title TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'google',
      color_hex TEXT,
      is_visible INTEGER NOT NULL DEFAULT 1,
      read_only INTEGER NOT NULL DEFAULT 0,
      synced_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, id)
    )`;

  // sync_status 'pending' marks optimistic local creates so a full-pass
  // deleteStale never eats a row whose insert has not pushed yet.
  // external_id and due_utc are a reminder's device-independent identity
  // and due instant; due_time, priority, url, alarms (JSON number[] of
  // minute offsets) and recurrence (JSON TaskRecurrence or
  // {"unsupported":true}) are Reminders capabilities Google Tasks lack —
  // all NULL for Google rows. parent_id and position are the Google task
  // hierarchy: a task's parent and its place among its siblings — NULL for
  // Reminders rows.
  yield* sql`
    CREATE TABLE tasks (
      account_id TEXT NOT NULL,
      list_id TEXT NOT NULL,
      id TEXT NOT NULL,
      external_id TEXT,
      parent_id TEXT,
      position TEXT,
      title TEXT NOT NULL,
      notes TEXT,
      status TEXT NOT NULL,
      due_date TEXT,
      due_time TEXT,
      due_utc INTEGER,
      priority TEXT,
      url TEXT,
      alarms TEXT,
      recurrence TEXT,
      completed_at INTEGER,
      web_view_link TEXT,
      sync_status TEXT NOT NULL DEFAULT 'synced',
      updated_at INTEGER NOT NULL,
      synced_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, list_id, id)
    )`;
  // TaskRepo.getWindow range-scans due_date; the complete Reminders mirror
  // makes tasks the largest table.
  yield* sql`CREATE INDEX idx_tasks_due ON tasks (due_date)`;

  // People API cache, one row per (person, email). is_other splits saved
  // contacts from "other contacts" so each tier syncs (and is replaced)
  // on its own sync token.
  yield* sql`
    CREATE TABLE contacts (
      account_id TEXT NOT NULL,
      resource_name TEXT NOT NULL,
      email_lower TEXT NOT NULL,
      email TEXT NOT NULL,
      display_name TEXT,
      is_other INTEGER NOT NULL DEFAULT 0,
      synced_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, resource_name, email_lower)
    )`;
  yield* sql`CREATE INDEX idx_contacts_email ON contacts (email_lower)`;

  // People API birthdays (connections tier), one row per contact — a
  // person needs no email address to have a birthday, so this is not a
  // column on `contacts` (whose key includes the email).
  yield* sql`
    CREATE TABLE contact_birthdays (
      account_id TEXT NOT NULL,
      resource_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      month INTEGER NOT NULL,
      day INTEGER NOT NULL,
      year INTEGER,
      synced_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, resource_name)
    )`;

  // Device-local preferences that never sync (birthday reminders are the
  // first). SQLite is per device and never uploaded, so "device-local" is
  // a property of the table, not of a separate settings file.
  yield* sql`
    CREATE TABLE device_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`;

  // On-device geocoding per normalized location string, for events without
  // server coordinates (read-only calendars, events made elsewhere); geo
  // NULL records a lookup that found nothing, so it is not repeated on
  // every open.
  yield* sql`
    CREATE TABLE location_geo (
      location_key TEXT PRIMARY KEY NOT NULL,
      geo TEXT,
      resolved_at INTEGER NOT NULL
    )`;

  // Google's copy of a task or an event while something queued holds its
  // row (`TaskRepo.holdTasks`; an event op's `beforePayload`). The row
  // then shows the user's version; pulls and answers write what Google has
  // here, and the row is laid over it again. One per item — every queued
  // change of it reads the same copy — and gone again once nothing queued
  // holds the item. An event's is keyed by its calendar (one id can exist
  // in two calendars of an account); a task keeps its id across lists, so
  // its copy is keyed by the id alone and names the list Google has it
  // in. A queued change of a series that takes exceptions off the table
  // (its delete, a cut, a new rule, new times) holds their copies too.
  yield* sql`
    CREATE TABLE task_copies (
      account_id TEXT NOT NULL,
      list_id TEXT NOT NULL,
      id TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (account_id, id)
    )`;
  yield* sql`
    CREATE TABLE event_copies (
      account_id TEXT NOT NULL,
      calendar_id TEXT NOT NULL,
      id TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (account_id, calendar_id, id)
    )`;
});

/**
 * A reminder's alarms at a place get a column of their own (JSON
 * TaskLocationAlarm[], NULL for none and for Google rows). Until now the
 * Reminders bridge read such an alarm as an alert at the due time, and a
 * delta pass reads again only what changed in Reminders since its
 * watermark: the watermark goes, so the next pass reads every reminder.
 * That pass writes a row only when its version is newer, and a reminder
 * nobody changed keeps its version: each stored reminder steps back one
 * millisecond, so the pass rewrites it and the shown dates do not move.
 */
const taskLocationAlarms = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`ALTER TABLE tasks ADD COLUMN location_alarms TEXT`;
  yield* sql`UPDATE sync_state SET last_sync_at = NULL WHERE scope = 'reminders'`;
  yield* sql`UPDATE tasks SET updated_at = updated_at - 1
    WHERE account_id IN (SELECT id FROM accounts WHERE provider = 'apple')`;
});

/**
 * How a calendar can be removed gets a column. Google names a calendar's
 * data owner in its list, and a delta list repeats only what changed: the
 * token goes, so the next pass lists every calendar whole.
 */
const calendarRemoval = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`ALTER TABLE calendars ADD COLUMN removal TEXT`;
  yield* sql`UPDATE sync_state SET sync_token = NULL WHERE scope = 'calendarList'`;
});

/**
 * How many answers each Google API gave on each of Google's days
 * (`GoogleRequestCountRepo`): `day` is 'YYYY-MM-DD', `api` the client that
 * asked. Device-local, never synced.
 */
const googleRequestCounts = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`
    CREATE TABLE google_request_counts (
      day TEXT NOT NULL,
      api TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (day, api)
    )`;
});

/**
 * A sent task create remembers the look-alikes a pull brought while it
 * was out (`PendingOp.taskPulled`, a JSON array of task ids): a task with
 * a row here that is not among them is not what the create made.
 */
const taskCreatePulled = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`ALTER TABLE pending_ops ADD COLUMN task_pulled TEXT`;
});

/**
 * The create of a split-off series remembers the old series as each change
 * that carried the cut sent it (`PendingOp.splitSent`, a JSON array of
 * events): one given up during its request may have landed.
 */
const splitSeriesSent = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`ALTER TABLE pending_ops ADD COLUMN split_sent TEXT`;
});

/**
 * A migration as the runner takes it: id, name and a *loader* whose result
 * is the migration's effect. Effect's `ResolvedMigration` types the loader
 * `Effect<any, any, SqlClient>`; here a migration fails only with SqlError.
 */
export type Migration = readonly [
  id: number,
  name: string,
  load: Effect.Effect<Effect.Effect<unknown, SqlError, SqlClient>>,
];

// A migration is never renamed: the runner matches applied rows by id and name.
export const migrations: ReadonlyArray<Migration> = [
  [1, 'baseline-2026-11-22', Effect.succeed(baseline)],
  [2, 'task-location-alarms', Effect.succeed(taskLocationAlarms)],
  [3, 'calendar-removal', Effect.succeed(calendarRemoval)],
  [4, 'google-request-counts', Effect.succeed(googleRequestCounts)],
  [5, 'task-create-pulled', Effect.succeed(taskCreatePulled)],
  [6, 'split-series-sent', Effect.succeed(splitSeriesSent)],
];
