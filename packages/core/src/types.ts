import { Schema } from 'effect';
import { ByDay } from './recurrence/byDay.ts';

export const AccountStatus = Schema.Literals(['ok', 'reauth_required']);
export const AccessRole = Schema.Literals(['freeBusyReader', 'owner', 'reader', 'writer']);
export const EventStatus = Schema.Literals(['cancelled', 'confirmed', 'tentative']);
export const SyncStatus = Schema.Literals(['error', 'pending', 'synced']);
export const ResponseStatus = Schema.Literals(['accepted', 'declined', 'needsAction', 'tentative']);
export const TaskStatus = Schema.Literals(['completed', 'needsAction']);
/** Which system a task list (and its tasks) lives in. */
export const TaskProvider = Schema.Literals(['apple', 'google']);
export type TaskProvider = typeof TaskProvider.Type;
/** Reminders priority buckets (EventKit's 0…9 collapses to these). */
export const TaskPriority = Schema.Literals(['high', 'low', 'medium']);
export type TaskPriority = typeof TaskPriority.Type;
/** The recurrence subset a Reminders rule round-trips through (see RecurrenceRuleSpec). */
export const TaskRecurrence = Schema.Struct({
  /** Weekly: the weekdays ("weekends"); monthly: one "Nth weekday". Absent = on the due day's weekday/day. */
  byDay: Schema.optional(Schema.Array(ByDay)),
  count: Schema.optional(Schema.Finite),
  freq: Schema.Literals(['daily', 'monthly', 'weekly', 'yearly']),
  interval: Schema.Finite,
  untilDate: Schema.optional(Schema.String),
});
export type TaskRecurrence = typeof TaskRecurrence.Type;
/** The one synthetic account that owns Apple Reminders lists on a device. */
export const APPLE_REMINDERS_ACCOUNT_ID = 'apple-reminders';
/** The one synthetic account that owns the device's Calendar app calendars (EventKit events). */
export const APPLE_CALENDAR_ACCOUNT_ID = 'apple-calendar';

export class Account extends Schema.Class<Account, { readonly brand: unique symbol }>('Account')({
  avatarUrl: Schema.optional(Schema.String),
  /**
   * Whether this account's token was granted the People API contacts
   * scopes (saved contacts + "other contacts"). Like tasksEnabled: derived
   * at sign-in, flipped off when a call reports the scope missing, and
   * upgraded in place by re-running "Add Google Account".
   */
  contactsEnabled: Schema.Boolean,
  createdAt: Schema.Finite,
  displayName: Schema.optional(Schema.String),
  email: Schema.String,
  /** Local account id. The two Apple accounts use fixed ids. */
  id: Schema.String,
  /**
   * 'google' accounts sign in via OAuth. Two synthetic 'apple' accounts can
   * exist: the device's Reminders and the device's Calendar app — tell
   * them apart with isAppleRemindersAccount / isAppleCalendarAccount.
   */
  provider: TaskProvider,
  status: AccountStatus,
  /**
   * Whether this account's token was granted the Google Tasks scope.
   * Derived from TokenSet.scopes at sign-in; false when Tasks was left out
   * there — re-running "Add Google Account" upgrades the account in place.
   */
  tasksEnabled: Schema.Boolean,
}) {}

/** The synthetic account that mirrors Apple Reminders lists. */
export const isAppleRemindersAccount = (account: { readonly id: string }): boolean =>
  account.id === APPLE_REMINDERS_ACCOUNT_ID;

/** The synthetic account that owns the device's Calendar app calendars. */
export const isAppleCalendarAccount = (account: { readonly id: string }): boolean =>
  account.id === APPLE_CALENDAR_ACCOUNT_ID;

/**
 * Where a typeahead suggestion came from: an address book, or (`calendar`)
 * a guest on the user's events whom no address book holds (`withPeopleMet`).
 */
export const ContactSource = Schema.Literals(['calendar', 'device', 'google']);
export type ContactSource = typeof ContactSource.Type;

/** One suggestion for the invitee typeahead: a person + one email address. */
export class Contact extends Schema.Class<Contact, { readonly brand: unique symbol }>('Contact')({
  /** Google contacts only: the account whose address book holds it. */
  accountId: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.String),
  email: Schema.String,
  /**
   * Stable across syncs: `google:<accountId>:<resourceName>:<email>` /
   * `device:<contactId>:<email>` / `calendar:<email>`.
   */
  id: Schema.String,
  /** Google "other contacts" (people you've emailed) rank below saved ones. */
  isOtherContact: Schema.optional(Schema.Boolean),
  source: ContactSource,
}) {}

/** A People API contact as cached in SQLite, one row per email address. */
export class GoogleContact extends Schema.Class<GoogleContact, { readonly brand: unique symbol }>(
  'GoogleContact',
)({
  accountId: Schema.String,
  displayName: Schema.optional(Schema.String),
  email: Schema.String,
  isOther: Schema.Boolean,
  /** `people/c…` or `otherContacts/c…` — the People API's stable id. */
  resourceName: Schema.String,
}) {}

/** Where a birthday came from; a person in both address books carries both. */
export const BirthdaySource = Schema.Literals(['device', 'google']);
export type BirthdaySource = typeof BirthdaySource.Type;

export class BirthdaySourceRef extends Schema.Class<
  BirthdaySourceRef,
  { readonly brand: unique symbol }
>('BirthdaySourceRef')({
  /** Google only: the account whose address book holds the contact. */
  accountEmail: Schema.optional(Schema.String),
  accountId: Schema.optional(Schema.String),
  /** `google:<accountId>:<resourceName>` / `device:<contactId>`. */
  id: Schema.String,
  source: BirthdaySource,
}) {}

/**
 * One person's birthday, merged across sources. Not an event: it has no
 * calendar, no time and no write path — the all-day lane renders it next
 * to tasks and the detail view names its sources.
 */
export class BirthdayRecord extends Schema.Class<BirthdayRecord, { readonly brand: unique symbol }>(
  'BirthdayRecord',
)({
  day: Schema.Finite,
  displayName: Schema.String,
  /** The first source's id — the Google one when present, so it survives device re-syncs. */
  id: Schema.String,
  month: Schema.Finite,
  sources: Schema.Array(BirthdaySourceRef),
  /** Absent for year-less birthdays (the common case in address books). */
  year: Schema.optional(Schema.Finite),
}) {}

/** A birthday on one calendar day — what the range query returns. */
export class BirthdayOccurrence extends Schema.Class<
  BirthdayOccurrence,
  { readonly brand: unique symbol }
>('BirthdayOccurrence')({
  /** The age turned on `date`, when the birth year is known. */
  age: Schema.optional(Schema.Finite),
  /** 'YYYY-MM-DD'. */
  date: Schema.String,
  record: BirthdayRecord,
}) {}

/** A People API birthday as cached in SQLite, one row per contact. */
export class GoogleBirthday extends Schema.Class<GoogleBirthday, { readonly brand: unique symbol }>(
  'GoogleBirthday',
)({
  accountId: Schema.String,
  day: Schema.Finite,
  displayName: Schema.String,
  month: Schema.Finite,
  /** `people/c…` — the People API's stable id. */
  resourceName: Schema.String,
  year: Schema.optional(Schema.Finite),
}) {}

/** Lives ONLY in the platform TokenStore (Keychain/safeStorage), never in SQLite. */
export class TokenSet extends Schema.Class<TokenSet, { readonly brand: unique symbol }>('TokenSet')(
  {
    accessToken: Schema.String,
    /** Epoch ms after which accessToken is considered expired. */
    expiresAt: Schema.Finite,
    refreshToken: Schema.String,
    scopes: Schema.Array(Schema.String),
  },
) {}

export const ReminderMethod = Schema.Literals(['email', 'popup']);
export type ReminderMethod = typeof ReminderMethod.Type;

/** One reminder as Google models it. Only `popup` ones notify locally; `email` is Google's to send. */
export class ReminderOverride extends Schema.Class<
  ReminderOverride,
  { readonly brand: unique symbol }
>('ReminderOverride')({
  method: ReminderMethod,
  /**
   * Minutes before the start (0..40320). For an all-day event: before
   * local midnight of the start day — Google and EventKit agree on that.
   */
  minutes: Schema.Finite,
}) {}

/**
 * Google's `reminders` object, also the shape Apple alarms map onto
 * (`useDefault: false` + popup overrides). `useDefault: false` with no
 * overrides means "no reminders" and is distinct from the field being
 * absent (Google sent none: the calendar's defaults apply).
 */
export class EventReminders extends Schema.Class<EventReminders, { readonly brand: unique symbol }>(
  'EventReminders',
)({
  overrides: Schema.Array(ReminderOverride),
  /** Google: fall back to the calendar's `defaultReminders`. Never true on Apple events. */
  useDefault: Schema.Boolean,
}) {}

export const CalendarRemoval = Schema.Literals(['delete', 'unsubscribe']);
export type CalendarRemoval = typeof CalendarRemoval.Type;

export class CalendarInfo extends Schema.Class<CalendarInfo, { readonly brand: unique symbol }>(
  'CalendarInfo',
)({
  /** Apple calendars: 'owner' when EventKit allows writes, 'reader' otherwise. */
  accessRole: AccessRole,
  accountId: Schema.String,
  colorHex: Schema.String,
  /** Google only: what `useDefault` resolves to (calendarList `defaultReminders`). */
  defaultReminders: Schema.optional(Schema.Array(ReminderOverride)),
  /** Google calendar id / EK calendarIdentifier, unique within an account (not across accounts). */
  id: Schema.String,
  /** Google: the account's primary calendar; Apple: EventKit's default for new events. */
  isPrimary: Schema.Boolean,
  /** Local show/hide toggle — not synced. */
  isVisible: Schema.Boolean,
  /** The owning account's provider (joined, never stored on the calendar row). */
  provider: TaskProvider,
  /**
   * How the person can get rid of the calendar. 'delete': it is theirs, so
   * it can be renamed too, and deleting takes it from everyone. 'unsubscribe':
   * someone else's, which only leaves this account. Absent: neither (Google's
   * primary calendar, one EventKit does not let anyone change).
   */
  removal: Schema.optional(CalendarRemoval),
  /** Apple only: the EventKit source the calendar lives in ("iCloud", "On My Mac", …). */
  sourceTitle: Schema.optional(Schema.String),
  summary: Schema.String,
  timeZone: Schema.String,
}) {}

export class TaskListInfo extends Schema.Class<TaskListInfo, { readonly brand: unique symbol }>(
  'TaskListInfo',
)({
  accountId: Schema.String,
  /** Reminders lists carry a color; Google lists do not. */
  colorHex: Schema.optional(Schema.String),
  /** Task-list id, unique within an account (Google id / EK calendar identifier). */
  id: Schema.String,
  /** Local show/hide toggle — not synced. */
  isVisible: Schema.Boolean,
  provider: TaskProvider,
  /** Reminders only: EventKit refuses writes to this list (subscribed/shared read-only source). */
  readOnly: Schema.optional(Schema.Boolean),
  title: Schema.String,
}) {}

/**
 * Reminders only: an alarm that rings on arriving at or leaving a place,
 * not at a time. The app shows it and carries it through every write but
 * does not edit it; Google Tasks and events cannot hold one. `radius` is
 * metres, absent for EventKit's default; coordinates are absent for a
 * place saved without them.
 */
export const TaskLocationAlarm = Schema.Struct({
  lat: Schema.optional(Schema.Finite),
  lng: Schema.optional(Schema.Finite),
  proximity: Schema.Literals(['enter', 'leave']),
  radius: Schema.optional(Schema.Finite),
  title: Schema.String,
});
export type TaskLocationAlarm = typeof TaskLocationAlarm.Type;

export class TaskRecord extends Schema.Class<TaskRecord, { readonly brand: unique symbol }>(
  'TaskRecord',
)({
  accountId: Schema.String,
  /** Reminders only: alarm offsets in minutes relative to the due time (≤ 0 = before/at). */
  alarms: Schema.optional(Schema.Array(Schema.Finite)),
  /** Epoch ms of completion; absent while the task is open. */
  completedAt: Schema.optional(Schema.Finite),
  /**
   * Due day as 'YYYY-MM-DD'. Google Tasks are date-only by construction;
   * Reminders may add `dueTime`. Absent for undated tasks.
   */
  dueDate: Schema.optional(Schema.String),
  /** Reminders only: 'HH:MM' in the device zone when the reminder is timed. */
  dueTime: Schema.optional(Schema.String),
  /**
   * Reminders only: the due instant, when the reminder carries a time zone
   * of its own. `dueTime` is how this device reads it; this is the same on
   * every device (a calendar mirror places a timed reminder by it).
   */
  dueUtc: Schema.optional(Schema.Finite),
  /**
   * Reminders only: EventKit's external identifier — unlike `id`, the same
   * on every device the reminder syncs to. A calendar mirror keys by it.
   */
  externalId: Schema.optional(Schema.String),
  /** Task id, unique within its list. */
  id: Schema.String,
  listId: Schema.String,
  /** Reminders only: the alarms at a place, which `alarms` (the offsets) leaves out. */
  locationAlarms: Schema.optional(Schema.Array(TaskLocationAlarm)),
  notes: Schema.optional(Schema.String),
  /**
   * Google only: the task this one is a subtask of, in the same list.
   * Deleting a parent on Google deletes its subtasks with it.
   */
  parentId: Schema.optional(Schema.String),
  /** Google only: the order among its siblings, as Google sorts it (a zero-padded string). */
  position: Schema.optional(Schema.String),
  /** Reminders only; absent = no priority. */
  priority: Schema.optional(TaskPriority),
  provider: TaskProvider,
  /** Reminders only: the editable repeat rule, when expressible. */
  recurrence: Schema.optional(TaskRecurrence),
  /** Reminders only: a repeat rule the app cannot express (yearly positional, several rules, month-day lists…) — never overwritten. */
  recurrenceUnsupported: Schema.optional(Schema.Literal(true)),
  status: TaskStatus,
  title: Schema.String,
  updatedAt: Schema.Finite,
  /** Reminders only. */
  url: Schema.optional(Schema.String),
  webViewLink: Schema.optional(Schema.String),
}) {}

export class Attendee extends Schema.Class<Attendee, { readonly brand: unique symbol }>('Attendee')(
  {
    displayName: Schema.optional(Schema.String),
    email: Schema.String,
    isOrganizer: Schema.optional(Schema.Boolean),
    /** A room/equipment booking. Never shown as a guest, always written back. */
    isResource: Schema.optional(Schema.Boolean),
    isSelf: Schema.optional(Schema.Boolean),
    responseStatus: ResponseStatus,
  },
) {}

/**
 * Coordinates for an event's free-form `location`. Google stores only the
 * string, so these are derived on-device (MapKit) and mirrored into the
 * event's private extendedProperties. `source` is the exact location text
 * they were derived from: once the text changes (here or in any other
 * client) the coordinates are stale and discarded.
 */
export class GeoLocation extends Schema.Class<GeoLocation, { readonly brand: unique symbol }>(
  'GeoLocation',
)({
  lat: Schema.Finite,
  lng: Schema.Finite,
  /** Place name MapKit returned (e.g. "Blue Bottle Coffee"), for the map pin. */
  name: Schema.optional(Schema.String),
  source: Schema.String,
}) {}

export const EventTransparency = Schema.Literals(['opaque', 'transparent']);
export type EventTransparency = typeof EventTransparency.Type;

export const EventVisibility = Schema.Literals(['confidential', 'default', 'private', 'public']);
export type EventVisibility = typeof EventVisibility.Type;

export class EventRecord extends Schema.Class<EventRecord, { readonly brand: unique symbol }>(
  'EventRecord',
)({
  accountId: Schema.String,
  attendees: Schema.optional(Schema.Array(Attendee)),
  calendarId: Schema.String,
  description: Schema.optional(Schema.String),
  /** All-day end, exclusive, 'YYYY-MM-DD' — never derived via UTC conversion. */
  endDate: Schema.optional(Schema.String),
  endUtc: Schema.Finite,
  etag: Schema.NullOr(Schema.String),
  /** Coordinates for `location`, only while they still match it (see GeoLocation). */
  geo: Schema.optional(GeoLocation),
  /** Meeting link from Google's conferenceData or hangoutLink, or from an EventKit URL. */
  hangoutLink: Schema.optional(Schema.String),
  /**
   * Occurrences drawn from a Google rule and all Apple occurrences,
   * including those edited separately, use `<series id>__<originalStartUtc>`.
   * Other records use the Google event id or EventKit identifier.
   */
  id: Schema.String,
  isAllDay: Schema.Boolean,
  location: Schema.optional(Schema.String),
  /**
   * Set only on a calendar mirror's copy: the marker the mirror wrote
   * (see core `mirror/marker.ts`). Copies are hidden from every read the
   * UI, find-a-time, notifications and agents share.
   */
  mirror: Schema.optional(Schema.String),
  organizerEmail: Schema.optional(Schema.String),
  /** The occurrence's slot in its series, even after a move. */
  originalStartUtc: Schema.optional(Schema.Finite),
  /** Raw RFC 5545 lines (RRULE/EXRULE/RDATE/EXDATE) — set only on masters. */
  recurrence: Schema.optional(Schema.Array(Schema.String)),
  /** Series id for any occurrence, including one edited separately. */
  recurringEventId: Schema.optional(Schema.String),
  /** Absent where Google sends none (read as calendar default). */
  reminders: Schema.optional(EventReminders),
  startDate: Schema.optional(Schema.String),
  /** IANA zone; drives recurrence expansion and cross-DST rendering. */
  startTimeZone: Schema.optional(Schema.String),
  startUtc: Schema.Finite,
  status: EventStatus,
  syncedAt: Schema.Finite,
  syncStatus: SyncStatus,
  title: Schema.String,
  /** 'transparent' = marked free. An Apple event that blocks time has none. */
  transparency: Schema.optional(EventTransparency),
  updatedAt: Schema.Finite,
  /**
   * Google only. A mirror treats a row without it as private.
   */
  visibility: Schema.optional(EventVisibility),
}) {}

/**
 * What a series edit mirrored onto the series' exceptions, kept so the
 * queued op can undo it. Google copies a changed title, description or
 * location onto every exception and leaves a field whose value did not
 * change; the edit shows that at once and records what it replaced.
 */
export class CarriedText extends Schema.Class<CarriedText, { readonly brand: unique symbol }>(
  'CarriedText',
)({
  /**
   * The master's text as Google had it when the op was queued. What
   * "changed" is measured against Google's copy the op holds
   * (`beforePayload`, `carryBase` in sync); this stands in for an op that
   * holds none.
   */
  base: Schema.Struct({
    description: Schema.NullOr(Schema.String),
    location: Schema.NullOr(Schema.String),
    title: Schema.String,
  }),
  /**
   * Each exception's own value of every field the edit carried onto it
   * (a missing key: not carried; null: the exception had none), with its
   * coordinates when the location was carried, and its etag then: a row
   * whose etag moved on holds Google's version, which an undo must keep.
   */
  overrides: Schema.Array(
    Schema.Struct({
      description: Schema.optionalKey(Schema.NullOr(Schema.String)),
      etag: Schema.NullOr(Schema.String),
      eventId: Schema.String,
      geo: Schema.optionalKey(Schema.NullOr(GeoLocation)),
      location: Schema.optionalKey(Schema.NullOr(Schema.String)),
      title: Schema.optionalKey(Schema.String),
    }),
  ),
}) {}

/**
 * What a copy queued toward Google by a move or a conversion was copied
 * from (`PendingOp.copySource`), so the source outlasts a copy Google
 * turns down. A Google source's deletes are queued with it and `held`
 * until the copy lands; a copy that will not land takes them back. An
 * Apple source left EventKit when the copy was queued: it is kept as it
 * was (`appleEvent`, with the URL EventKit does not put on the record;
 * `reminder`) and made again.
 */
export const CopySource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('held'), opIds: Schema.Array(Schema.String) }),
  Schema.Struct({
    event: EventRecord,
    kind: Schema.Literal('appleEvent'),
    url: Schema.optional(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal('reminder'), task: TaskRecord }),
]);
export type CopySource = typeof CopySource.Type;

export class PendingOp extends Schema.Class<PendingOp, { readonly brand: unique symbol }>(
  'PendingOp',
)({
  accountId: Schema.String,
  attempts: Schema.Finite,
  /**
   * Set on an update whose edit touched the guest list. Only then does the
   * patch carry `attendees` — Google replaces the whole array, and a
   * title-only patch must not rewrite guests from a possibly stale copy.
   */
  attendeesChanged: Schema.optional(Schema.Boolean),
  /** If-Match etag captured when the op was enqueued (update/delete). */
  baseEtag: Schema.optional(Schema.String),
  /**
   * What an update or an answer is laid over, read by the repo: Google's
   * copy of the event (for an occurrence Google has no exception for, its
   * series drawn at that slot) with the changes queued for the event ahead
   * of this op over it. `payload` is this with the op's own changes over
   * it, and the PATCH names only what differs from it. Absent where Google
   * has neither (the series is not there yet).
   */
  basePayload: Schema.optional(EventRecord),
  /** Kind 'calendarColor': the color the calendar had, so a discard puts it back. */
  beforeColorHex: Schema.optional(Schema.String),
  /**
   * What an update or an answer names as its own, read by the repo: an
   * update's fields (the guest list aside), the emails of the guests an
   * answer answers for. On an op being queued: the ones it takes over from
   * the queued update it replaces, or answers for, which are its own
   * whatever their value is by now.
   */
  changed: Schema.optional(Schema.Array(Schema.String)),
  /**
   * A change of a series that takes exceptions off the table: Google's
   * copies of them. A series delete takes them all with the master; an
   * update that redraws the series (`dropsFrom`: a cut, a new rule, new
   * times) takes the ones it no longer draws. Google cancels them with
   * that one write, so they queue no op of their own. Kept per exception
   * like any copy and read here; giving the change up puts them back.
   * One whose own delete waits is that delete's.
   */
  beforeOverrides: Schema.optional(Schema.Array(EventRecord)),
  /**
   * Google's copy of the event this op holds, for an update, a delete and
   * an RSVP: kept once per event beside its row (`event_copies`), so every
   * queued op of the event reads the same one, and written by pulls,
   * conflict fetches and answers as well as when the change was made.
   * What the unsynced-changes list diffs against, what a discard (or a
   * permanent rejection) puts back, and Google's version of a parked
   * conflict. `null`: Google has none — an occurrence edit or delete
   * materialized its override, or Google deleted the event — so a discard
   * removes the row. Absent on the other op kinds.
   */
  beforePayload: Schema.optional(Schema.NullOr(EventRecord)),
  calendarId: Schema.String,
  /**
   * Set on a series update that mirrored changed text onto the local
   * exceptions: abandoning the op (discard, take theirs, a permanent
   * rejection) puts their own text back.
   */
  carriedText: Schema.optional(CarriedText),
  /** New calendar color for kind 'calendarColor' (lowercase #rrggbb). */
  colorHex: Schema.optional(Schema.String),
  /**
   * Set when a 412 parked the op (update/delete): the drain skips it until
   * the user keeps their version or takes Google's.
   */
  conflictAt: Schema.optional(Schema.Finite),
  /** Kind 'create'/'createTask', the copy of a move or a conversion: what it was copied from. */
  copySource: Schema.optional(CopySource),
  createdAt: Schema.Finite,
  /**
   * The user gave the change up after it was tried, and Google has still
   * to say whether it had landed: it is never sent again. A move (an
   * event's or a task's) stays queued so, and the item where the move
   * put it, until Google says where the item is: there, the move landed
   * and stays; not there, everything goes back; what is changed
   * meanwhile waits behind it and follows the item either way. An
   * event's update, delete or answer carries it until its discard has
   * asked Google: right after when Google answers (the drain finishes
   * that if the app stopped in between), and for as long as Google is
   * out of reach where the change takes something away (a delete; a cut,
   * a new rule or new times). A change made meanwhile to what it left on
   * screen clears it: the given-up change is sent after all
   * (`PendingOpRepo.keepGivenUp`).
   */
  discarded: Schema.optional(Schema.Boolean),
  /**
   * Set just before a non-idempotent network call (createTask). A re-run
   * that finds it set must verify with the server before inserting again
   * — the first request may have landed even though we never saw the
   * response.
   */
  dispatchedAt: Schema.optional(Schema.Finite),
  /**
   * Set on a series update that drops exceptions on Google: the earliest
   * original start it drops them from — a this-and-following cut's
   * occurrence, 0 for a new rule or new times (Google drops the ones the
   * series no longer draws).
   * An update that replaces it keeps the earlier of the two. Once it
   * lands, the copies of those exceptions are Google's no more; until
   * then they are.
   */
  dropsFrom: Schema.optional(Schema.Finite),
  eventId: Schema.String,
  /**
   * Set on an update whose edit dropped the event's coordinates (its
   * location changed). Only then does the patch delete the private geo
   * keys on the server — sending deletes for keys that were never there
   * would ride on every unrelated edit.
   */
  geoCleared: Schema.optional(Schema.Boolean),
  id: Schema.String,
  kind: Schema.Literals([
    'calendarColor',
    'completeTask',
    'create',
    'createTask',
    'delete',
    'deleteTask',
    'move',
    'moveTask',
    'reorderTask',
    'rsvp',
    'update',
    'updateTask',
  ]),
  lastError: Schema.optional(Schema.String),
  nextAttemptAt: Schema.Finite,
  /**
   * The user's version of the event. For an update or an answer of an
   * event Google has a copy of it is not stored: the repo keeps only what
   * the op changed and reads this as that copy with the changes over it,
   * so it follows the copy. For a create it is what to send; for a delete
   * the row as it was when deleted (so a parked delete can be named).
   */
  payload: Schema.optional(EventRecord),
  /**
   * Set on a series update whose edit made the series a single event: the
   * patch then sends an empty rule list (an absent key keeps Google's).
   */
  recurrenceCleared: Schema.optional(Schema.Boolean),
  /**
   * Set on an update whose edit touched the reminders. Only then does the
   * patch carry `reminders` — Google replaces the whole object, and an
   * unrelated edit must not rewrite it from a possibly stale copy.
   */
  remindersChanged: Schema.optional(Schema.Boolean),
  /**
   * A move only: a pull reported the event deleted in the calendar the
   * move takes it from (or a full list no longer named it). Google has it
   * there no more — the move landed, or another device deleted it — so a
   * move Google turns out never to have made puts nothing back there.
   */
  sourceGone: Schema.optional(Schema.Boolean),
  /**
   * The create of a series a this-and-following edit split off: the
   * original start of the occurrence it starts at (`splitAt`) in the series
   * it came from (`splitOf`, in calendar `splitIn`, which follows a move of
   * that series). It waits for that series' cut, and once Google has that
   * the three go: a create like any other. Once the cut left the
   * queue other than by keep-theirs, `splitCheck` has it ask Google for
   * that series before it goes: if it still draws from `splitAt` on, the
   * cut was undone and the create goes with it. `splitSent` holds that
   * series as each change that carried the cut sent it, noted before the
   * request, with the etag Google had then: one of them may have landed
   * unseen, and what it draws from `splitAt` on is no cut undone. Empty:
   * none was sent. Absent: queued before this was kept.
   */
  splitAt: Schema.optional(Schema.Finite),
  splitCheck: Schema.optional(Schema.Boolean),
  splitIn: Schema.optional(Schema.String),
  splitOf: Schema.optional(Schema.String),
  splitSent: Schema.optional(Schema.Array(EventRecord)),
  /**
   * Due day (YYYY-MM-DD) for kind 'createTask'/'updateTask'; null on an
   * update that takes the day away (the patch sends `due: null`).
   */
  taskDue: Schema.optional(Schema.NullOr(Schema.String)),
  /** Task-list id for the task op kinds (eventId carries the task id). */
  taskListId: Schema.optional(Schema.String),
  /** Notes for kind 'createTask'/'updateTask'. */
  taskNotes: Schema.optional(Schema.String),
  /**
   * Kind 'createTask': the task the new one nests under (a subtask carried
   * along by a move) — a temp id until that task's own create lands. Kind
   * 'reorderTask': the parent it moves under; absent, a task of its own.
   */
  taskParent: Schema.optional(Schema.String),
  /** Kind 'reorderTask': the sibling it goes right after; absent, first among them. */
  taskPrevious: Schema.optional(Schema.String),
  /**
   * Kind 'createTask', once sent: the tasks a pull brought while the
   * create was out that hold what it sent and had no row here yet. Only
   * one of these, or a task with no row at all, can be what the create
   * made: every other row was here before, or is another change's.
   */
  taskPulled: Schema.optional(Schema.Array(Schema.String)),
  /** Desired task status for kind 'completeTask'. */
  taskStatus: Schema.optional(TaskStatus),
  /** Title for kind 'createTask'/'updateTask'. */
  taskTitle: Schema.optional(Schema.String),
  /** Kind 'move': destination calendar in the same Google account (calendarId is the source). */
  targetCalendarId: Schema.optional(Schema.String),
  /** Kind 'moveTask': destination list in the same Google account (taskListId is the source). */
  targetTaskListId: Schema.optional(Schema.String),
}) {}

export class SyncState extends Schema.Class<SyncState, { readonly brand: unique symbol }>(
  'SyncState',
)({
  accountId: Schema.String,
  lastFullSyncAt: Schema.NullOr(Schema.Finite),
  lastSyncAt: Schema.NullOr(Schema.Finite),
  /** 'calendarList' or 'events:<calendarId>'. */
  scope: Schema.String,
  status: Schema.Literals(['error', 'full_resync_needed', 'idle', 'syncing']),
  syncToken: Schema.NullOr(Schema.String),
}) {}

export const eventsScope = (calendarId: string): string => `events:${calendarId}`;
/** The sync_state scope of a Google task list. */
export const tasksScope = (taskListId: string): string => `tasks:${taskListId}`;
