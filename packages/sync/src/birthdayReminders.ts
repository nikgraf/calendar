import { planBirthdayReminders, type PlannedNotification, Temporal } from '@calendar/core';
import { type AccountRepo, type BirthdayRepo, DeviceSettingsRepo } from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { loadMergedBirthdays } from './birthdays.ts';
import type { DeviceContacts } from './deviceContacts.ts';
import {
  BIRTHDAY_REMINDER_OVERRIDES_KEY,
  BIRTHDAY_REMINDERS_KEY,
  readBirthdayReminderOverrides,
  readBirthdayReminderSettings,
} from './deviceSettings.ts';

/** How far ahead birthday reminders are planned (iOS schedules from this list). */
const HORIZON_DAYS = 120;

/**
 * The birthday-reminder producer for LocalNotifications: the settings'
 * lead times (or a person's own, where they have an override) for every
 * contact birthday in the next four months, at the
 * chosen time of day. Planned from yesterday so an immediate sink can
 * still catch up on last night's reminder.
 */
export const loadBirthdayPlans = (
  now: number,
  timeZone: string,
): Effect.Effect<
  ReadonlyArray<PlannedNotification>,
  SqlError,
  AccountRepo | BirthdayRepo | DeviceContacts | DeviceSettingsRepo
> =>
  Effect.gen(function* () {
    const settings = yield* readBirthdayReminderSettings;
    if (!settings.enabled) {
      return [];
    }
    const overrides = yield* readBirthdayReminderOverrides;
    const records = yield* loadMergedBirthdays;
    const fromDate = Temporal.Instant.fromEpochMilliseconds(now)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate()
      .subtract({ days: 1 })
      .toString();
    const stamps = yield* DeviceSettingsRepo;
    return planBirthdayReminders(
      records,
      settings,
      {
        fromDate,
        horizonDays: HORIZON_DAYS,
        overridesSince: (yield* stamps.updatedAt(BIRTHDAY_REMINDER_OVERRIDES_KEY)) ?? undefined,
        since: (yield* stamps.updatedAt(BIRTHDAY_REMINDERS_KEY)) ?? undefined,
        timeZone,
      },
      overrides,
    );
  });
