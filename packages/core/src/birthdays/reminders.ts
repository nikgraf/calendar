import { Schema } from 'effect';
import { formatPlainTime } from '../format.ts';
import type { PlannedNotification } from '../notifications/planned.ts';
import { parseTimeOfDay } from '../notifications/timeOfDay.ts';
import { Temporal } from '../time/temporal.ts';
import type { BirthdayRecord } from '../types.ts';
import { birthdayMergeKey, birthdaysInRange } from './model.ts';

/** The lead times offered by name, in days before the birthday. Any other is a custom one. */
export const BIRTHDAY_LEAD_DAYS: ReadonlyArray<number> = [0, 1, 3, 7, 14];
/** The longest lead a reminder can have: eight weeks. */
export const MAX_BIRTHDAY_LEAD_DAYS = 56;
/** Days before the birthday: a named lead or a custom one, a whole number up to the cap. */
export const BirthdayLeadDays = Schema.Finite.pipe(
  Schema.check(Schema.isInt(), Schema.isBetween({ maximum: MAX_BIRTHDAY_LEAD_DAYS, minimum: 0 })),
);
export type BirthdayLeadDays = typeof BirthdayLeadDays.Type;

/** Whether a lead is one a person typed or stepped to rather than one of the named ones. */
export const isCustomBirthdayLead = (leadDays: BirthdayLeadDays): boolean =>
  !BIRTHDAY_LEAD_DAYS.includes(leadDays);

/** A lead as a number field holds it: any number becomes a whole one within the cap. */
export const clampBirthdayLead = (leadDays: number): BirthdayLeadDays =>
  Number.isFinite(leadDays)
    ? Math.min(MAX_BIRTHDAY_LEAD_DAYS, Math.max(0, Math.round(leadDays)))
    : 0;

/** One birthday notification: how many days ahead, at what time of day. */
export const BirthdayReminder = Schema.Struct({
  leadDays: BirthdayLeadDays,
  /** Delivery time of day, 'HH:MM' local. */
  time: Schema.String,
});
export type BirthdayReminder = typeof BirthdayReminder.Type;

/**
 * Device-local birthday reminder preferences. The first setting that
 * never syncs between macOS and iOS: it lives in the device_settings
 * table, and the UI says so. One reminder per lead time, each at its
 * own time of day ("3 days before at 18:00, on the day at 08:00").
 */
export const BirthdayReminderSettings = Schema.Struct({
  enabled: Schema.Boolean,
  reminders: Schema.Array(BirthdayReminder),
});
export type BirthdayReminderSettings = typeof BirthdayReminderSettings.Type;

/** Where a reminder lands when nothing else suggests a time. */
export const DEFAULT_BIRTHDAY_REMINDER_TIME = '09:00';

export const DEFAULT_BIRTHDAY_REMINDER_SETTINGS: BirthdayReminderSettings = {
  enabled: false,
  reminders: [{ leadDays: 0, time: DEFAULT_BIRTHDAY_REMINDER_TIME }],
};

/**
 * One person's own reminders, replacing the general ones: "Mom: 2 weeks
 * before as well", or none at all (an empty list mutes the person). The
 * person is named the way the merge names them — folded name plus month
 * and day (`birthdayMergeKey`) — so an override survives a source coming
 * or going and means the same person on the Mac and the iPhone. A rename
 * in the address book drops it.
 */
export const BirthdayReminderOverride = Schema.Struct({
  day: Schema.Finite,
  displayName: Schema.String,
  month: Schema.Finite,
  reminders: Schema.Array(BirthdayReminder),
});
export type BirthdayReminderOverride = typeof BirthdayReminderOverride.Type;

export const BirthdayReminderOverrides = Schema.Array(BirthdayReminderOverride);
export type BirthdayReminderOverrides = typeof BirthdayReminderOverrides.Type;

type BirthdayPerson = Pick<BirthdayRecord, 'day' | 'displayName' | 'month'>;

/** The list as stored: one reminder per lead time (the last one given wins), soonest lead first. */
export const canonicalBirthdayReminders = (
  reminders: ReadonlyArray<BirthdayReminder>,
): ReadonlyArray<BirthdayReminder> =>
  [...new Map(reminders.map((reminder) => [reminder.leadDays, reminder] as const)).values()]
    .map(({ leadDays, time }) => ({ leadDays, time }))
    .sort((a, b) => a.leadDays - b.leadDays);

/**
 * The time a newly added lead starts at: that of the reminder whose lead
 * is nearest (the shorter one on a tie), so someone who moved everything
 * to the evening is not pulled back to the morning; 09:00 for the first.
 */
export const newBirthdayReminderTime = (
  reminders: ReadonlyArray<BirthdayReminder>,
  leadDays: BirthdayLeadDays,
): string => {
  let nearest: BirthdayReminder | undefined;
  for (const reminder of canonicalBirthdayReminders(reminders)) {
    if (
      nearest === undefined ||
      Math.abs(reminder.leadDays - leadDays) < Math.abs(nearest.leadDays - leadDays)
    ) {
      nearest = reminder;
    }
  }
  return nearest?.time ?? DEFAULT_BIRTHDAY_REMINDER_TIME;
};

/** The list with a reminder at `leadDays` added (at `newBirthdayReminderTime`); already there, unchanged. */
export const addBirthdayReminder = (
  reminders: ReadonlyArray<BirthdayReminder>,
  leadDays: BirthdayLeadDays,
): ReadonlyArray<BirthdayReminder> =>
  reminders.some((reminder) => reminder.leadDays === leadDays)
    ? canonicalBirthdayReminders(reminders)
    : canonicalBirthdayReminders([
        ...reminders,
        { leadDays, time: newBirthdayReminderTime(reminders, leadDays) },
      ]);

/**
 * The nearest lead no reminder has yet, walking from `leadDays` in
 * `direction` (a stepper's next stop); `undefined` once the walk leaves
 * the range. One reminder per lead, so a stepper skips the taken ones
 * instead of swallowing the reminder already there.
 */
export const nextFreeBirthdayLead = (
  reminders: ReadonlyArray<BirthdayReminder>,
  leadDays: BirthdayLeadDays,
  direction: -1 | 1,
): BirthdayLeadDays | undefined => {
  const taken = new Set(reminders.map((reminder) => reminder.leadDays));
  for (
    let lead = leadDays + direction;
    lead >= 0 && lead <= MAX_BIRTHDAY_LEAD_DAYS;
    lead += direction
  ) {
    if (!taken.has(lead)) {
      return lead;
    }
  }
  return undefined;
};

/**
 * The lead a new reminder starts at: the first named one not taken, else
 * the first free day. `undefined` when every lead up to the cap has one.
 */
export const firstFreeBirthdayLead = (
  reminders: ReadonlyArray<BirthdayReminder>,
): BirthdayLeadDays | undefined => {
  const taken = new Set(reminders.map((reminder) => reminder.leadDays));
  return (
    BIRTHDAY_LEAD_DAYS.find((lead) => !taken.has(lead)) ?? nextFreeBirthdayLead(reminders, -1, 1)
  );
};

/**
 * The list with the reminder at `from` moved to the lead `to`, keeping
 * its time. `undefined` when nothing moves: `from` has no reminder, it is
 * already at `to`, or `to` has one (a lead holds one reminder, and the
 * other one is not this row's to replace). A caller saves nothing then:
 * for a person on the general reminders, saving the list as it is would
 * make it their own.
 */
export const moveBirthdayReminder = (
  reminders: ReadonlyArray<BirthdayReminder>,
  from: BirthdayLeadDays,
  to: BirthdayLeadDays,
): ReadonlyArray<BirthdayReminder> | undefined => {
  const moved = reminders.find((reminder) => reminder.leadDays === from);
  if (!moved || from === to || reminders.some((reminder) => reminder.leadDays === to)) {
    return undefined;
  }
  return canonicalBirthdayReminders([
    ...reminders.filter((reminder) => reminder.leadDays !== from),
    { leadDays: to, time: moved.time },
  ]);
};

/** The list without the reminder at `leadDays`. */
export const removeBirthdayReminder = (
  reminders: ReadonlyArray<BirthdayReminder>,
  leadDays: BirthdayLeadDays,
): ReadonlyArray<BirthdayReminder> =>
  canonicalBirthdayReminders(reminders.filter((reminder) => reminder.leadDays !== leadDays));

/** The list with the reminder at `leadDays` moved to `time` (added if missing). */
export const setBirthdayReminderTime = (
  reminders: ReadonlyArray<BirthdayReminder>,
  leadDays: BirthdayLeadDays,
  time: string,
): ReadonlyArray<BirthdayReminder> =>
  canonicalBirthdayReminders([...reminders, { leadDays, time }]);

/** The override stored for this person, if any. */
export const findBirthdayOverride = (
  overrides: BirthdayReminderOverrides,
  person: BirthdayPerson,
): BirthdayReminderOverride | undefined => {
  const key = birthdayMergeKey(person);
  return overrides.find((override) => birthdayMergeKey(override) === key);
};

/** The overrides as stored: one per person, reminders canonical, people in key order. */
export const canonicalBirthdayOverrides = (
  overrides: BirthdayReminderOverrides,
): BirthdayReminderOverrides => {
  const byKey = new Map<string, BirthdayReminderOverride>();
  for (const override of overrides) {
    byKey.set(birthdayMergeKey(override), {
      day: override.day,
      displayName: override.displayName,
      month: override.month,
      reminders: canonicalBirthdayReminders(override.reminders),
    });
  }
  return [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
};

/** The overrides with this person's reminders replaced; `null` returns them to the general ones. */
export const withBirthdayOverride = (
  overrides: BirthdayReminderOverrides,
  person: BirthdayPerson,
  reminders: ReadonlyArray<BirthdayReminder> | null,
): BirthdayReminderOverrides => {
  const key = birthdayMergeKey(person);
  const others = overrides.filter((override) => birthdayMergeKey(override) !== key);
  return canonicalBirthdayOverrides(
    reminders === null
      ? others
      : [
          ...others,
          { day: person.day, displayName: person.displayName, month: person.month, reminders },
        ],
  );
};

/** "On the day at 9:00 AM, 1 week before at 6:00 PM" / "No reminder" — a person's list in Settings. */
export const birthdayRemindersSummary = (reminders: ReadonlyArray<BirthdayReminder>): string =>
  reminders.length === 0
    ? 'No reminder'
    : canonicalBirthdayReminders(reminders)
        .map((reminder, index) => {
          const lead = leadDaysLabel(reminder.leadDays);
          return `${index === 0 ? lead : lead.toLowerCase()} at ${birthdayReminderTimeLabel(reminder.time)}`;
        })
        .join(', ');

/** "9:00 AM" for a stored 'HH:MM' (a malformed one reads as the 09:00 it fires at). */
export const birthdayReminderTimeLabel = (time: string): string => {
  const { hour, minute } = parseTimeOfDay(time);
  return formatPlainTime(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
};

/** A lead as a count and its unit: whole weeks read as weeks ("3 weeks"), the rest as days. */
export const birthdayLeadParts = (
  leadDays: BirthdayLeadDays,
): { readonly count: number; readonly unit: 'days' | 'weeks' } =>
  leadDays > 0 && leadDays % 7 === 0
    ? { count: leadDays / 7, unit: 'weeks' }
    : { count: leadDays, unit: 'days' };

/** The lead a count and a unit make ("3 weeks" is 21 days), held within the cap. */
export const birthdayLeadOf = (count: number, unit: 'days' | 'weeks'): BirthdayLeadDays =>
  clampBirthdayLead(count * (unit === 'weeks' ? 7 : 1));

/** "4 days" / "1 week" — a lead without "before", for a chip or a pop-up. */
export const leadDaysShortLabel = (leadDays: BirthdayLeadDays): string => {
  const { count, unit } = birthdayLeadParts(leadDays);
  return `${String(count)} ${count === 1 ? unit.slice(0, -1) : unit}`;
};

/** "On the day" / "4 days before" / "1 week before" — the same words on both platforms. */
export const leadDaysLabel = (leadDays: BirthdayLeadDays): string =>
  leadDays === 0 ? 'On the day' : `${leadDaysShortLabel(leadDays)} before`;

/** A missed birthday reminder is still worth showing for the rest of the day. */
const BIRTHDAY_CATCH_UP_MS = 24 * 60 * 60 * 1000;

const leadPhrase = (leadDays: number): string => {
  switch (leadDays) {
    case 0:
      return 'today';
    case 1:
      return 'tomorrow';
    case 7:
      return 'in a week';
    case 14:
      return 'in two weeks';
    default: {
      const { count, unit } = birthdayLeadParts(leadDays);
      return `in ${String(count)} ${unit}`;
    }
  }
};

/**
 * Every notification due for the birthdays in `[fromDate, fromDate +
 * horizonDays]`, one per reminder, each at its own time of day in
 * `timeZone`. A person with an override gets their own reminders instead
 * of the general ones; the general switch still gates everything.
 * Occurrences are read past the horizon by the longest lead in use, so a
 * January birthday's two-week lead still fires in December. Fire dates
 * before `fromDate` are dropped; sinks decide what "already fired" means.
 */
export const planBirthdayReminders = (
  records: ReadonlyArray<BirthdayRecord>,
  settings: BirthdayReminderSettings,
  options: {
    readonly fromDate: string;
    readonly horizonDays: number;
    /**
     * When the people's own reminders were last changed on this device
     * (the overrides row's stamp). A person with their own dates from the
     * later of the two: a reminder just added for them, its moment already
     * past, stays as silent as one added for everyone.
     */
    readonly overridesSince?: number | undefined;
    /** When birthday reminders were last configured on this device (the settings row's stamp). */
    readonly since?: number | undefined;
    readonly timeZone: string;
  },
  overrides: BirthdayReminderOverrides = [],
): ReadonlyArray<PlannedNotification> => {
  if (!settings.enabled) {
    return [];
  }
  const general = canonicalBirthdayReminders(settings.reminders);
  const overrideByKey = new Map(
    overrides.map(
      (override) =>
        [birthdayMergeKey(override), canonicalBirthdayReminders(override.reminders)] as const,
    ),
  );
  const allLeads = [...general, ...[...overrideByKey.values()].flat()].map(
    (reminder) => reminder.leadDays,
  );
  if (allLeads.length === 0) {
    return [];
  }
  const from = Temporal.PlainDate.from(options.fromDate);
  const maxLead = Math.max(...allLeads);
  const until = from.add({ days: options.horizonDays + maxLead });
  const out: Array<PlannedNotification> = [];
  for (const occurrence of birthdaysInRange(records, options.fromDate, until.toString())) {
    const date = Temporal.PlainDate.from(occurrence.date);
    const own = overrideByKey.get(birthdayMergeKey(occurrence.record));
    const reminders = own ?? general;
    const since =
      own === undefined || options.overridesSince === undefined
        ? options.since
        : Math.max(options.since ?? options.overridesSince, options.overridesSince);
    for (const { leadDays, time } of reminders) {
      const fireDate = date.subtract({ days: leadDays });
      if (Temporal.PlainDate.compare(fireDate, from) < 0) {
        continue;
      }
      const turns = occurrence.age === undefined ? '' : ` — turns ${String(occurrence.age)}`;
      const when =
        leadDays === 0
          ? ''
          : ` (${date.toLocaleString('en-US', { day: 'numeric', month: 'short', weekday: 'short' })})`;
      const { hour, minute } = parseTimeOfDay(time);
      const fireAt = fireDate.toZonedDateTime({
        plainTime: new Temporal.PlainTime(hour, minute),
        timeZone: options.timeZone,
      }).epochMilliseconds;
      out.push({
        body: `Birthday ${leadPhrase(leadDays)}${turns}${when}`,
        expiresAt: fireAt + BIRTHDAY_CATCH_UP_MS,
        fireAt,
        // Prefixed so the merged notification schedule keeps producers apart.
        // One reminder per lead, so the lead names it; a new time keeps the key.
        key: `birthday:${occurrence.record.id}:${occurrence.date}:${String(leadDays)}`,
        since,
        title: `🎂 ${occurrence.record.displayName}`,
      });
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt || a.key.localeCompare(b.key));
};
