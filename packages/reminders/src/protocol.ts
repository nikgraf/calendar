import { ByDay } from '@calendar/core';
import { Schema } from 'effect';

/**
 * The Reminders JSON contract shared by three implementations: this TS
 * client, the macOS Swift helper (`reminders.*` stdio methods), and the
 * iOS Expo module. Both native sides are generated from one Swift source
 * (packages/reminders/swift/RemindersBridge.swift); the schemas here
 * decode what comes back so a drift on either side fails loudly at the
 * boundary instead of as undefined fields in the UI.
 *
 * Conventions (mirrored in Swift):
 * - dates are 'YYYY-MM-DD', times 'HH:MM', both in the device zone;
 *   a reminder whose EK dueDateComponents carry no hour is all-day and
 *   has no `dueTime`.
 * - `priority` is EventKit's raw 0…9 (0 none, 1–4 high, 5 medium, 6–9 low).
 * - `alarms` are minutes relative to the due date (≤ 0 = before/at);
 *   absolute-date alarms are neither surfaced nor touched.
 * - `locationAlarms` are the alarms at a place (arriving or leaving).
 *   EventKit reads one back at offset 0, so `alarms` leaves them out, and
 *   a write of `alarms` keeps them; a write of `locationAlarms` replaces
 *   them and keeps the rest. Absent when there are none.
 * - `recurrence` is our RecurrenceRuleSpec subset: frequency, interval,
 *   an end, and `byDay` — plain weekdays on a weekly rule, one "Nth
 *   weekday" (ordinal 1…4 or -1) on a monthly rule. Anything else EventKit
 *   can express (yearly positional, several rules, day-of-month lists…)
 *   comes back as `{ unsupported: true }` and is never overwritten.
 */

export const RemindersAuthorization = Schema.Literals([
  'denied',
  'fullAccess',
  'notDetermined',
  'restricted',
  'unavailable',
  'writeOnly',
]);
export type RemindersAuthorization = typeof RemindersAuthorization.Type;

export const ReminderListJson = Schema.Struct({
  allowsModifications: Schema.Boolean,
  colorHex: Schema.optional(Schema.String),
  id: Schema.String,
  title: Schema.String,
});
export type ReminderListJson = typeof ReminderListJson.Type;

export const ReminderRecurrenceJson = Schema.Union([
  Schema.Struct({
    byDay: Schema.optional(Schema.Array(ByDay)),
    count: Schema.optional(Schema.Finite),
    freq: Schema.Literals(['daily', 'monthly', 'weekly', 'yearly']),
    interval: Schema.Finite,
    untilDate: Schema.optional(Schema.String),
  }),
  Schema.Struct({ unsupported: Schema.Literal(true) }),
]);
export type ReminderRecurrenceJson = typeof ReminderRecurrenceJson.Type;

/**
 * An alarm at a place: EventKit's proximity alarm with its structured
 * location. Coordinates are absent for a place saved without them (EventKit
 * reads those back at 0,0); `radius` is metres, absent for EventKit's default.
 */
export const ReminderLocationAlarmJson = Schema.Struct({
  lat: Schema.optional(Schema.Finite),
  lng: Schema.optional(Schema.Finite),
  proximity: Schema.Literals(['enter', 'leave']),
  radius: Schema.optional(Schema.Finite),
  title: Schema.String,
});
export type ReminderLocationAlarmJson = typeof ReminderLocationAlarmJson.Type;

export const ReminderJson = Schema.Struct({
  alarms: Schema.Array(Schema.Finite),
  completed: Schema.Boolean,
  completedAt: Schema.optional(Schema.Finite),
  dueDate: Schema.optional(Schema.String),
  dueTime: Schema.optional(Schema.String),
  /**
   * The due instant (epoch ms) of a timed reminder that carries a time zone
   * of its own. `dueTime` is that instant on this device's wall clock, so it
   * differs between devices in different zones; this does not. Absent for
   * all-day and floating reminders.
   */
  dueUtc: Schema.optional(Schema.Finite),
  /**
   * EKCalendarItem.calendarItemExternalIdentifier: unlike `id`, the same on
   * every device the reminder syncs to.
   */
  externalId: Schema.optional(Schema.String),
  id: Schema.String,
  listId: Schema.String,
  locationAlarms: Schema.optional(Schema.Array(ReminderLocationAlarmJson)),
  notes: Schema.optional(Schema.String),
  priority: Schema.Finite,
  recurrence: Schema.optional(ReminderRecurrenceJson),
  title: Schema.String,
  updatedAt: Schema.Finite,
  url: Schema.optional(Schema.String),
});
export type ReminderJson = typeof ReminderJson.Type;

/**
 * Fields a write may carry. `null` clears a field (JSON has no way to say
 * "absent" once encoded, so the Swift side treats null as clear and a
 * missing key as unchanged).
 */
export interface ReminderWrite {
  readonly alarms?: ReadonlyArray<number> | null | undefined;
  readonly dueDate?: string | null | undefined;
  readonly dueTime?: string | null | undefined;
  /** Replaces the alarms at a place (null = none); the other alarms stay. */
  readonly locationAlarms?: ReadonlyArray<ReminderLocationAlarmJson> | null | undefined;
  readonly notes?: string | null | undefined;
  readonly priority?: number | undefined;
  readonly recurrence?:
    | {
        readonly byDay?: ReadonlyArray<ByDay> | undefined;
        readonly count?: number | undefined;
        readonly freq: string;
        readonly interval: number;
        readonly untilDate?: string | undefined;
      }
    | null
    | undefined;
  readonly title?: string | undefined;
  readonly url?: string | null | undefined;
}

export const StatusResult = Schema.Struct({ authorization: RemindersAuthorization });
export const RequestAccessResult = Schema.Struct({ granted: Schema.Boolean });
export const ListListsResult = Schema.Struct({ lists: Schema.Array(ReminderListJson) });
/**
 * The complete snapshot: every reminder's (listId, id) — the source of
 * truth for removals — plus full rows only for reminders modified since
 * the caller's `changedSince` (all rows when it is absent).
 */
export const SnapshotResult = Schema.Struct({
  changed: Schema.Array(ReminderJson),
  ids: Schema.Array(Schema.Struct({ id: Schema.String, listId: Schema.String })),
});
export type SnapshotResult = typeof SnapshotResult.Type;
export const ReminderResult = Schema.Struct({ reminder: ReminderJson });

/** Method names as the native sides dispatch them. */
export const REMINDERS_METHODS = {
  create: 'reminders.create',
  delete: 'reminders.delete',
  listLists: 'reminders.listLists',
  requestAccess: 'reminders.requestAccess',
  setCompleted: 'reminders.setCompleted',
  snapshot: 'reminders.snapshot',
  status: 'reminders.status',
  update: 'reminders.update',
} as const;
