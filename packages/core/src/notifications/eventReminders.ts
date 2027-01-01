import { formatClockTime } from '../format.ts';
import { drawnOccurrenceId } from '../recurrence/window.ts';
import { Temporal } from '../time/temporal.ts';
import { runtimeZoneId, zoneCity } from '../time/zones.ts';
import {
  type CalendarInfo,
  type EventRecord,
  EventReminders,
  isAppleCalendarAccount,
  ReminderOverride,
} from '../types.ts';
import { eventNotificationTarget, type PlannedNotification } from './planned.ts';

/** Google's ceiling: four weeks. */
export const MAX_REMINDER_MINUTES = 40_320;
/** Google refuses more than five overrides per event. */
export const MAX_REMINDER_OVERRIDES = 5;

/** The offsets the editors offer for a timed event. */
export const REMINDER_PRESET_MINUTES = [0, 5, 10, 15, 30, 60, 120, 1440] as const;
/**
 * The offsets the editors offer for an all-day event: minutes before local
 * midnight of the day. 420 = the day before at 17:00, 900 = at 09:00.
 */
export const ALL_DAY_REMINDER_PRESET_MINUTES = [0, 420, 900, 1440, 10_080] as const;

const MINUTE = 60_000;
const DAY_MINUTES = 1440;

const plural = (count: number, unit: string): string =>
  `${String(count)} ${unit}${count === 1 ? '' : 's'}`;

const clockOfDay = (minutesAfterMidnight: number): string =>
  Temporal.PlainTime.from({
    hour: Math.floor(minutesAfterMidnight / 60),
    minute: minutesAfterMidnight % 60,
  }).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' });

/** "10 minutes before" / "1 day before" / all-day: "The day before at 9:00 AM". */
export const reminderLabel = (minutes: number, isAllDay: boolean): string => {
  if (isAllDay) {
    const days = Math.floor(minutes / DAY_MINUTES);
    const remainder = minutes % DAY_MINUTES;
    if (remainder === 0) {
      return days === 0 ? 'At midnight' : plural(days, 'day') + ' before';
    }
    const when = clockOfDay(DAY_MINUTES - remainder);
    return days === 0
      ? `The day before at ${when}`
      : `${plural(days + 1, 'day')} before at ${when}`;
  }
  if (minutes === 0) {
    return 'At time of event';
  }
  if (minutes % (7 * DAY_MINUTES) === 0) {
    return plural(minutes / (7 * DAY_MINUTES), 'week') + ' before';
  }
  if (minutes % DAY_MINUTES === 0) {
    return plural(minutes / DAY_MINUTES, 'day') + ' before';
  }
  if (minutes % 60 === 0) {
    return plural(minutes / 60, 'hour') + ' before';
  }
  return plural(minutes, 'minute') + ' before';
};

/**
 * The stored form: valid whole minutes only, deduped, sorted by method then
 * offset, at most five. Every write (editor, mapping, move) passes through
 * here so equal reminder sets compare equal.
 */
export const canonicalReminders = (reminders: EventReminders): EventReminders => {
  const seen = new Set<string>();
  const overrides: Array<ReminderOverride> = [];
  for (const override of reminders.overrides) {
    // `+ 0` folds the -0 an EventKit offset of 0 arrives as.
    const minutes = Math.round(override.minutes) + 0;
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > MAX_REMINDER_MINUTES) {
      continue;
    }
    const id = `${override.method}:${String(minutes)}`;
    if (!seen.has(id)) {
      seen.add(id);
      overrides.push(ReminderOverride.make({ method: override.method, minutes }));
    }
  }
  overrides.sort((a, b) => a.method.localeCompare(b.method) || a.minutes - b.minutes);
  return EventReminders.make({
    overrides: overrides.slice(0, MAX_REMINDER_OVERRIDES),
    useDefault: reminders.useDefault,
  });
};

const popupMinutes = (overrides: ReadonlyArray<ReminderOverride> | undefined): Array<number> =>
  [...new Set((overrides ?? []).filter((o) => o.method === 'popup').map((o) => o.minutes))].sort(
    (a, b) => a - b,
  );

/**
 * The offsets that notify locally: the event's popup overrides, or the
 * calendar's defaults when the event defers to them. A Google row without
 * the field defers too; an Apple event without alarms has none.
 */
export const effectivePopupMinutes = (
  event: Pick<EventRecord, 'accountId' | 'reminders'>,
  calendar: Pick<CalendarInfo, 'defaultReminders'> | undefined,
): ReadonlyArray<number> => {
  if (event.reminders === undefined) {
    return isAppleCalendarAccount({ id: event.accountId })
      ? []
      : popupMinutes(calendar?.defaultReminders);
  }
  return event.reminders.useDefault
    ? popupMinutes(calendar?.defaultReminders)
    : popupMinutes(event.reminders.overrides);
};

const selfDeclined = (event: EventRecord): boolean =>
  event.attendees?.some(
    (attendee) => attendee.isSelf === true && attendee.responseStatus === 'declined',
  ) === true;

/**
 * " (3:00 PM Vienna)": the start on the grid's clock, when the primary
 * zone reads another time there than the device does; its weekday too
 * once the date differs. Compared by offset, so a primary that only
 * spells the device's clock another way (Berlin for Vienna) adds nothing.
 */
const primaryClock = (startUtc: number, timeZone: string, primaryZone: string): string => {
  const instant = Temporal.Instant.fromEpochMilliseconds(startUtc);
  const device = instant.toZonedDateTimeISO(timeZone);
  const primary = instant.toZonedDateTimeISO(primaryZone);
  if (primary.offsetNanoseconds === device.offsetNanoseconds) {
    return '';
  }
  const day = primary.toPlainDate().equals(device.toPlainDate())
    ? ''
    : `${primary.toPlainDate().toLocaleString('en-US', { weekday: 'short' })} `;
  return ` (${day}${formatClockTime(startUtc, primaryZone)} ${zoneCity(primaryZone)})`;
};

/** "In 10 minutes · 3:00 PM · Room 4B", "Starting now · …", "All day tomorrow · …". */
const eventReminderBody = (
  event: EventRecord,
  minutes: number,
  fireAt: number,
  timeZone: string,
  primaryZone: string | undefined,
): string => {
  const parts: Array<string> = [];
  if (event.isAllDay) {
    const days = Math.ceil(minutes / DAY_MINUTES);
    parts.push(
      days === 0
        ? 'All day today'
        : days === 1
          ? 'All day tomorrow'
          : `All day ${Temporal.PlainDate.from(event.startDate ?? '1970-01-01').toLocaleString('en-US', { day: 'numeric', month: 'short', weekday: 'short' })}`,
    );
  } else {
    const lead =
      minutes === 0
        ? 'Starting now'
        : minutes % DAY_MINUTES === 0
          ? `In ${plural(minutes / DAY_MINUTES, 'day')}`
          : minutes % 60 === 0
            ? `In ${plural(minutes / 60, 'hour')}`
            : `In ${plural(minutes, 'minute')}`;
    const startDay = Temporal.Instant.fromEpochMilliseconds(event.startUtc)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate();
    const fireDay = Temporal.Instant.fromEpochMilliseconds(fireAt)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate();
    const daysAhead = fireDay.until(startDay, { largestUnit: 'day' }).days;
    const dayPrefix =
      daysAhead <= 0
        ? ''
        : daysAhead === 1
          ? 'Tomorrow '
          : `${startDay.toLocaleString('en-US', { day: 'numeric', month: 'short', weekday: 'short' })} `;
    parts.push(
      lead,
      `${dayPrefix}${formatClockTime(event.startUtc, timeZone)}${
        primaryZone === undefined ? '' : primaryClock(event.startUtc, timeZone, primaryZone)
      }`,
    );
  }
  if (event.location) {
    parts.push(event.location);
  }
  return parts.join(' · ');
};

/**
 * The exclusive end day of an all-day event: `endDate`, or the day after
 * the start when there is none or it is not after the start — single-day
 * events can arrive with the end equal to the start (see `dayGrouping`).
 */
const allDayEndDay = (startDate: string, endDate: string | undefined): Temporal.PlainDate => {
  const start = Temporal.PlainDate.from(startDate);
  const end = endDate === undefined ? undefined : Temporal.PlainDate.from(endDate);
  return end !== undefined && Temporal.PlainDate.compare(end, start) > 0
    ? end
    : start.add({ days: 1 });
};

/**
 * The id a reminder's key names. An occurrence of a series goes by its
 * slot, which is also the drawn occurrence's id: edited on its own, a
 * Google occurrence is stored under an instance id, and a key naming that
 * would be a new one — a reminder an immediate sink had shown before the
 * pull brought the edit would be shown again.
 */
const keyId = (event: Pick<EventRecord, 'id' | 'originalStartUtc' | 'recurringEventId'>): string =>
  event.recurringEventId === undefined || event.originalStartUtc === undefined
    ? event.id
    : drawnOccurrenceId(event.recurringEventId, event.originalStartUtc);

/** A timed reminder stops being worth showing five minutes into the event. */
const TIMED_GRACE_MS = 5 * MINUTE;
/** An all-day one stays useful through the morning. */
const ALL_DAY_GRACE_MS = 12 * 60 * MINUTE;

/**
 * Every notification due for the (already expanded) events whose delivery
 * falls in `[from, until)`. Cancelled events, ones the user declined and —
 * unless `includeApple` — Apple Calendar events (Calendar.app fires those
 * itself) are skipped. All-day offsets count from local midnight of the
 * start day in the calendar's zone (Google) or the device's (Apple). The
 * text — "Tomorrow 9:00 AM" — is in the device's zone: the reader's clock,
 * not the organizer's. A timed event's start follows in the primary zone
 * when that reads another clock — "9:00 AM (3:00 PM Vienna)" — since the
 * grid it was seen on draws there. A zone this engine cannot load is read
 * under its other spelling (`runtimeZoneId`), else as the device's (a
 * primary as none); an event that cannot be planned is skipped, never the
 * whole pass. Each plan's `dismissAt` is the event's end (an all-day one's
 * at midnight after its last day on the device's clock), never before the
 * grace a missed reminder keeps (five minutes timed, twelve hours all-day):
 * a delivered one leaves Notification Center then.
 */
export const planEventReminders = (
  events: ReadonlyArray<EventRecord>,
  options: {
    readonly calendars: ReadonlyArray<CalendarInfo>;
    readonly deviceTimeZone: string;
    readonly from: number;
    readonly includeApple: boolean;
    /** The zone the grid draws in (`resolveTimeZones`); absent, the text names the device's only. */
    readonly primaryTimeZone?: string | undefined;
    readonly until: number;
  },
): ReadonlyArray<PlannedNotification> => {
  const calendars = new Map(
    options.calendars.map((calendar) => [`${calendar.accountId}:${calendar.id}`, calendar]),
  );
  const primaryZone =
    options.primaryTimeZone === undefined ? undefined : runtimeZoneId(options.primaryTimeZone);
  // Hermes rejects some ids V8 takes (Asia/Kolkata, not Asia/Calcutta):
  // one such event used to throw the whole pass away, birthdays included.
  const loadable = new Map<string, string>();
  const loadableZone = (id: string): string => {
    let zone = loadable.get(id);
    if (zone === undefined) {
      zone = runtimeZoneId(id) ?? options.deviceTimeZone;
      loadable.set(id, zone);
    }
    return zone;
  };
  const out: Array<PlannedNotification> = [];
  for (const event of events) {
    const isApple = isAppleCalendarAccount({ id: event.accountId });
    if (event.status === 'cancelled' || selfDeclined(event) || (isApple && !options.includeApple)) {
      continue;
    }
    const calendar = calendars.get(`${event.accountId}:${event.calendarId}`);
    try {
      const allDayZone = isApple
        ? options.deviceTimeZone
        : loadableZone(event.startTimeZone ?? calendar?.timeZone ?? options.deviceTimeZone);
      // Never startUtc for an all-day event: that is UTC midnight, not local.
      const startRef =
        event.isAllDay && event.startDate
          ? Temporal.PlainDate.from(event.startDate).toZonedDateTime({ timeZone: allDayZone })
              .epochMilliseconds
          : event.startUtc;
      // An all-day event is over at midnight after its last day on the
      // device's clock — the lock screen's, beside the notification, like
      // every notification time here — while its reminder keeps Google's
      // rule (the calendar's midnight). Not the primary zone the grid
      // draws in: a notification follows the device.
      const endRef =
        event.isAllDay && event.startDate
          ? allDayEndDay(event.startDate, event.endDate).toZonedDateTime({
              timeZone: options.deviceTimeZone,
            }).epochMilliseconds
          : event.endUtc;
      const expiresAt = startRef + (event.isAllDay ? ALL_DAY_GRACE_MS : TIMED_GRACE_MS);
      // A delivered reminder goes once the event is over — but a two-minute
      // event keeps its "Starting now" as long as a missed one would show.
      const dismissAt = Math.max(endRef, expiresAt);
      for (const minutes of effectivePopupMinutes(event, calendar)) {
        const fireAt = startRef - minutes * MINUTE;
        if (fireAt < options.from || fireAt >= options.until) {
          continue;
        }
        const keyOf = (id: string) =>
          `event:${event.accountId}/${event.calendarId}/${id}:${String(event.startUtc)}:${String(minutes)}`;
        const key = keyOf(keyId(event));
        const formerKey = keyOf(event.id);
        out.push({
          body: eventReminderBody(event, minutes, fireAt, options.deviceTimeZone, primaryZone),
          dismissAt,
          expiresAt,
          fireAt,
          ...(key === formerKey ? {} : { formerKey }),
          key,
          since: event.updatedAt,
          target: eventNotificationTarget(event),
          title: event.title,
        });
      }
    } catch {
      // A date this engine cannot read: this event goes without a reminder.
      continue;
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt || a.key.localeCompare(b.key));
};
