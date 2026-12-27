import {
  Attendee,
  CalendarInfo,
  canonicalReminders,
  decodeGeoProperties,
  encodeGeoProperties,
  engineRecurrenceLines,
  engineZoneId,
  EventRecord,
  EventReminders,
  googleMirrorMarker,
  isOneOf,
  MIRROR_PROPERTY_KEY,
  plainDateToUtcMs,
  ReminderOverride,
  Temporal,
  UNTITLED_EVENT,
} from '@calendar/core';
import type {
  GcalCalendarListEntry,
  GcalEvent,
  GcalEventInput,
  GcalReminders,
  GcalTime,
  GcalTimePatch,
} from './apiTypes.ts';

type GcalTimeValue = typeof GcalTime.Type;

/**
 * RFC 3339 → epoch ms, or undefined when the string does not parse.
 * `Temporal.Instant.from` throws synchronously; one malformed timestamp
 * used to become a defect that failed the calendar's whole sync pass —
 * every pass, forever.
 */
export const instantMs = (iso: string): number | undefined => {
  try {
    return Temporal.Instant.from(iso).epochMilliseconds;
  } catch {
    return undefined;
  }
};

const toEpochMs = (time: GcalTimeValue | undefined): number | undefined => {
  if (time?.dateTime) {
    return instantMs(time.dateTime);
  }
  if (time?.date) {
    try {
      return plainDateToUtcMs(time.date);
    } catch {
      return undefined;
    }
  }
  return undefined;
};

const RESPONSE_STATUSES: ReadonlyArray<NonNullable<Attendee['responseStatus']>> = [
  'accepted',
  'declined',
  'needsAction',
  'tentative',
];
const REMINDER_METHODS: ReadonlyArray<ReminderOverride['method']> = ['email', 'popup'];

/** Google's overrides as domain records; methods the app does not model (sms) are dropped. */
const toReminderOverrides = (
  overrides: ReadonlyArray<{ readonly method: string; readonly minutes: number }> | undefined,
): Array<ReminderOverride> =>
  (overrides ?? []).flatMap(({ method, minutes }) =>
    isOneOf(REMINDER_METHODS, method) ? [ReminderOverride.make({ method, minutes })] : [],
  );

const toEventReminders = (reminders: GcalReminders | undefined): EventReminders | undefined =>
  reminders === undefined
    ? undefined
    : canonicalReminders(
        EventReminders.make({
          overrides: toReminderOverrides(reminders.overrides),
          useDefault: reminders.useDefault,
        }),
      );
const EVENT_STATUSES: ReadonlyArray<EventRecord['status']> = [
  'cancelled',
  'confirmed',
  'tentative',
];
const VISIBILITIES: ReadonlyArray<NonNullable<EventRecord['visibility']>> = [
  'confidential',
  'private',
  'public',
];
const ACCESS_ROLES: ReadonlyArray<CalendarInfo['accessRole']> = [
  'freeBusyReader',
  'owner',
  'reader',
  'writer',
];

/**
 * Converts a Google event resource into the domain record. Returns null for
 * payloads without usable times (cancelled tombstones — handled separately).
 */
export const mapGcalEvent = (
  event: GcalEvent,
  context: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly defaultTimeZone: string;
    readonly syncedAt: number;
  },
): EventRecord | null => {
  const startUtc = toEpochMs(event.start);
  const endUtc = toEpochMs(event.end);
  if (startUtc === undefined || endUtc === undefined) {
    return null;
  }
  const isAllDay = event.start?.date !== undefined;
  const status = isOneOf(EVENT_STATUSES, event.status) ? event.status : 'confirmed';

  // Rooms stay in the record (flagged) so a write-back never drops them;
  // the UI hides them.
  const attendees = event.attendees
    ?.filter((attendee) => attendee.email)
    .map((attendee) =>
      Attendee.make({
        displayName: attendee.displayName,
        email: attendee.email ?? '',
        isOrganizer: attendee.organizer,
        isResource: attendee.resource,
        isSelf: attendee.self,
        responseStatus: isOneOf(RESPONSE_STATUSES, attendee.responseStatus)
          ? attendee.responseStatus
          : 'needsAction',
      }),
    );

  const videoEntry = event.conferenceData?.entryPoints?.find(
    (entry) => entry.entryPointType === 'video' && entry.uri,
  );

  return EventRecord.make({
    accountId: context.accountId,
    attendees: attendees && attendees.length > 0 ? attendees : undefined,
    calendarId: context.calendarId,
    description: event.description,
    endDate: event.end?.date,
    endUtc,
    etag: event.etag ?? null,
    // Coordinates survive only while they were derived from this exact
    // location text; an edit in another client makes them stale.
    geo: decodeGeoProperties(event.extendedProperties?.private, event.location),
    hangoutLink: event.hangoutLink ?? videoEntry?.uri,
    id: event.id,
    isAllDay,
    location: event.location,
    mirror: googleMirrorMarker(event.id, event.extendedProperties?.private?.[MIRROR_PROPERTY_KEY]),
    organizerEmail: event.organizer?.email,
    originalStartUtc: toEpochMs(event.originalStartTime),
    recurrence: event.recurrence && engineRecurrenceLines(event.recurrence),
    recurringEventId: event.recurringEventId,
    reminders: toEventReminders(event.reminders),
    startDate: event.start?.date,
    // In the spelling this engine reads (Hermes rejects Asia/Kolkata).
    startTimeZone: isAllDay
      ? undefined
      : engineZoneId(event.start?.timeZone ?? context.defaultTimeZone),
    startUtc,
    status,
    syncedAt: context.syncedAt,
    syncStatus: 'synced',
    // A cleared title comes back empty or not at all.
    title: event.summary || UNTITLED_EVENT,
    // Google leaves both out at their defaults; the record always says.
    transparency: event.transparency === 'transparent' ? 'transparent' : 'opaque',
    // Through instantMs too: one malformed `updated` used to throw and fail
    // the calendar's whole pass, every pass.
    updatedAt: (event.updated ? instantMs(event.updated) : undefined) ?? context.syncedAt,
    visibility: isOneOf(VISIBILITIES, event.visibility) ? event.visibility : 'default',
  });
};

/**
 * Google's read-only "Birthdays" calendar. It arrives through the normal
 * calendarList, but birthdays render from the People API instead (with
 * their source and year), so the sync skips this calendar entirely.
 */
export const GOOGLE_BIRTHDAYS_CALENDAR_ID = 'addressbook#contacts@group.v.calendar.google.com';

/**
 * Only a secondary calendar's data owner can delete it, whatever the
 * access role says, and the data owner cannot unsubscribe from it. An
 * entry without a data owner is someone's primary calendar by Google's
 * reference; one that is still the account's own secondary calendar by its
 * id and role counts as owned, and Google has the last word on the delete.
 */
const removalOf = (entry: GcalCalendarListEntry, accountEmail: string): CalendarInfo['removal'] => {
  if (entry.primary === true) {
    return undefined;
  }
  const owned =
    entry.dataOwner === undefined
      ? entry.accessRole === 'owner' && entry.id.endsWith('@group.calendar.google.com')
      : entry.dataOwner.toLowerCase() === accountEmail.toLowerCase();
  return owned ? 'delete' : 'unsubscribe';
};

export const mapGcalCalendar = (
  entry: GcalCalendarListEntry,
  context: {
    readonly accountEmail: string;
    readonly accountId: string;
    readonly colorFromId: (colorId: string) => string | undefined;
    readonly previousVisibility?: boolean | undefined;
  },
): CalendarInfo =>
  CalendarInfo.make({
    accessRole: isOneOf(ACCESS_ROLES, entry.accessRole) ? entry.accessRole : 'reader',
    accountId: context.accountId,
    colorHex:
      entry.backgroundColor ??
      (entry.colorId ? context.colorFromId(entry.colorId) : undefined) ??
      '#4285f4',
    defaultReminders:
      entry.defaultReminders === undefined
        ? undefined
        : canonicalReminders(
            EventReminders.make({
              overrides: toReminderOverrides(entry.defaultReminders),
              useDefault: false,
            }),
          ).overrides,
    id: entry.id,
    isPrimary: entry.primary ?? false,
    isVisible: context.previousVisibility ?? entry.selected ?? true,
    provider: 'google',
    removal: removalOf(entry, context.accountEmail),
    summary: entry.summaryOverride ?? entry.summary ?? entry.id,
    timeZone: entry.timeZone ?? 'UTC',
  });

/**
 * The attendee array as Google wants it written. Sent only when an edit
 * touched the guest list (insert, or an update flagged attendeesChanged):
 * Google replaces the whole array, so an unrelated patch must omit it.
 */
export const toGcalAttendees = (event: EventRecord): GcalEventInput['attendees'] =>
  event.attendees?.map((attendee) => ({
    displayName: attendee.displayName,
    email: attendee.email,
    resource: attendee.isResource,
    responseStatus: attendee.responseStatus,
  }));

/** Guests (not rooms) on the record — whether Google should email anyone. */
export const hasGuests = (event: EventRecord): boolean =>
  (event.attendees ?? []).some((attendee) => !attendee.isResource);

/** Builds the insert/patch payload from a local event record (no attendees). */
export const toGcalEventInput = (event: EventRecord): GcalEventInput => ({
  description: event.description,
  end: event.isAllDay
    ? { date: event.endDate }
    : {
        dateTime: Temporal.Instant.fromEpochMilliseconds(event.endUtc).toString(),
        timeZone: event.startTimeZone,
      },
  id: event.id,
  location: event.location,
  recurrence: event.recurrence,
  start: event.isAllDay
    ? { date: event.startDate }
    : {
        dateTime: Temporal.Instant.fromEpochMilliseconds(event.startUtc).toString(),
        timeZone: event.startTimeZone,
      },
  // The placeholder is never sent: it goes as an empty title — no change
  // for an event that is untitled already, untitled on an insert, and
  // cleared on Google when "keep mine" restores an untitled version over
  // a remote rename (left out, Google kept its title).
  summary: event.title === UNTITLED_EVENT ? '' : event.title,
});

/**
 * start/end for a PATCH. Google merges nested fields into the stored time,
 * so a timed → all-day edit that sends only `date` keeps the old
 * `dateTime` and is refused (400 "Invalid start time"); the form the event
 * no longer uses goes out as null. An insert needs none of this.
 */
export const toGcalTimesPatch = (
  event: EventRecord,
): { readonly end: GcalTimePatch; readonly start: GcalTimePatch } => {
  const { end, start } = toGcalEventInput(event);
  return event.isAllDay
    ? {
        end: { ...end, dateTime: null, timeZone: null },
        start: { ...start, dateTime: null, timeZone: null },
      }
    : { end: { ...end, date: null }, start: { ...start, date: null } };
};

const toGcalReminders = (reminders: EventReminders): GcalEventInput['reminders'] => ({
  overrides: reminders.overrides.map((override) => ({
    method: override.method,
    minutes: override.minutes,
  })),
  useDefault: reminders.useDefault,
});

/** The reminders for events.insert: the record's when it has any, else Google's default. */
export const toGcalRemindersInsert = (event: EventRecord): Pick<GcalEventInput, 'reminders'> =>
  event.reminders === undefined ? {} : { reminders: toGcalReminders(event.reminders) };

/**
 * The visibility for events.insert: the record's when it is not the
 * calendar's default. No edit here changes it, so a patch never sends it.
 */
export const toGcalVisibilityInsert = (event: EventRecord): Pick<GcalEventInput, 'visibility'> =>
  event.visibility === undefined || event.visibility === 'default'
    ? {}
    : { visibility: event.visibility };

/**
 * The reminders for events.patch: the whole object when this edit touched
 * them (Google replaces it, so email overrides ride along), nothing
 * otherwise — an unrelated edit must not rewrite reminders from a copy
 * another client may have changed since.
 */
export const toGcalRemindersPatch = (
  event: EventRecord,
  remindersChanged: boolean,
): Pick<GcalEventInput, 'reminders'> =>
  remindersChanged && event.reminders !== undefined
    ? { reminders: toGcalReminders(event.reminders) }
    : {};

/**
 * The location coordinates for events.insert: the keys when the record
 * has matching geo, nothing otherwise.
 */
export const toGcalGeoInsert = (event: EventRecord): Pick<GcalEventInput, 'extendedProperties'> => {
  const properties = encodeGeoProperties(event.geo, { forPatch: false });
  return Object.keys(properties).length > 0 ? { extendedProperties: { private: properties } } : {};
};

/**
 * The location coordinates for events.patch: the keys when the record has
 * matching geo, explicit nulls (deleting the server's keys) when this edit
 * dropped them, and nothing otherwise — an unrelated edit to an event that
 * never had coordinates must not touch extendedProperties at all.
 */
export const toGcalGeoPatch = (
  event: EventRecord,
  geoCleared: boolean,
): Pick<GcalEventInput, 'extendedProperties'> =>
  event.geo !== undefined || geoCleared
    ? { extendedProperties: { private: encodeGeoProperties(event.geo, { forPatch: true }) } }
    : {};
