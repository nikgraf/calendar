import { DeviceSettingsRepo, deviceSettingsKey, SETTINGS_DOCUMENT_KEYS } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';
import { describe } from 'vite-plus/test';
import {
  BIRTHDAY_REMINDER_OVERRIDES_KEY,
  BIRTHDAY_REMINDERS_KEY,
  EVENT_NOTIFICATIONS_KEY,
  NEW_EVENTS_KEY,
  TASK_NOTIFICATIONS_KEY,
  TIME_ZONES_KEY,
  VIEW_PREFERENCES_KEY,
  writeBirthdayReminderOverrides,
  writeNewEventSettings,
  writeTimeZoneSettings,
} from './deviceSettings.ts';
import { IMPORTED_VISIBILITY_KEY } from './importedVisibility.ts';
import { MIRRORS_KEY } from './mirrorSettings.ts';
import { buildSettingsDocument } from './settingsExport.ts';
import {
  appleCalendarAccount,
  appleRemindersAccount,
  calendar,
  googleAccount,
  makeSettingsTestLayer,
  seed,
  taskList,
} from './testing/settingsTesting.ts';

describe('SETTINGS_DOCUMENT_KEYS', () => {
  it('holds every device setting the document is built from, so a change rewrites the file', () => {
    expect(SETTINGS_DOCUMENT_KEYS).toEqual(
      expect.arrayContaining(
        [
          BIRTHDAY_REMINDER_OVERRIDES_KEY,
          BIRTHDAY_REMINDERS_KEY,
          EVENT_NOTIFICATIONS_KEY,
          IMPORTED_VISIBILITY_KEY,
          MIRRORS_KEY,
          NEW_EVENTS_KEY,
          TASK_NOTIFICATIONS_KEY,
          TIME_ZONES_KEY,
          VIEW_PREFERENCES_KEY,
        ].map(deviceSettingsKey),
      ),
    );
  });
});

describe('buildSettingsDocument', () => {
  it.effect('exports device settings, the host section and every account kind', () => {
    const { layer } = makeSettingsTestLayer({ screenPrivacy: 'visible' });
    return Effect.gen(function* () {
      yield* seed({
        accounts: [
          googleAccount('acc-1', 'Nik@Example.com'),
          appleCalendarAccount(),
          appleRemindersAccount(),
        ],
        calendars: [
          calendar('acc-1', 'work', 'Work', { isVisible: false }),
          calendar('acc-1', 'nik@example.com', 'Nik'),
          calendar('apple-calendar', 'ek-home', 'Home', { sourceTitle: 'iCloud' }),
          calendar('apple-calendar', 'ek-local', 'Local', { isVisible: false }),
        ],
        taskLists: [
          taskList('acc-1', 'list-1', 'Inbox'),
          taskList('apple-reminders', 'ek-groceries', 'Groceries', false),
        ],
      });
      yield* writeTimeZoneSettings({
        primary: 'Asia/Calcutta',
        zones: ['device', 'Asia/Calcutta', 'UTC'],
      });
      yield* writeBirthdayReminderOverrides([
        { day: 4, displayName: 'Alice', month: 3, reminders: [{ leadDays: 14, time: '09:00' }] },
      ]);
      const document = yield* buildSettingsDocument;
      expect(document.version).toBe(1);
      expect(document.birthdayReminderOverrides).toEqual([
        { day: 4, displayName: 'Alice', month: 3, reminders: [{ leadDays: 14, time: '09:00' }] },
      ]);
      expect(document.desktop).toEqual({ screenPrivacy: 'visible' });
      expect(document.timeZones).toEqual({
        primary: 'Asia/Kolkata',
        zones: ['device', 'Asia/Kolkata', 'UTC'],
      });
      // No "Remove When Over" until someone sets it: a Mac's file carries none.
      expect(document.eventNotifications).toEqual({ enabled: true, includeAppleCalendar: false });
      expect(document.taskNotifications).toEqual({
        enabled: true,
        includeAppleReminders: true,
        time: '09:00',
      });
      expect(document.view).toEqual({
        allDayLaneCollapsed: false,
        weekendDays: ['SA', 'SU'],
        weekendShading: true,
      });
      // No default calendar chosen: new events start in the one used last.
      expect(document.newEvents).toEqual({ calendar: 'lastUsed' });
      expect(document.accounts).toEqual([
        {
          calendars: [
            { id: 'nik@example.com', title: 'Nik', visible: true },
            { id: 'work', title: 'Work', visible: false },
          ],
          email: 'Nik@Example.com',
          kind: 'google',
          taskLists: [{ id: 'list-1', title: 'Inbox', visible: true }],
        },
        {
          calendars: [
            { source: 'iCloud', title: 'Home', visible: true },
            { source: 'On My Mac', title: 'Local', visible: false },
          ],
          kind: 'apple-calendar',
        },
        { kind: 'apple-reminders', taskLists: [{ title: 'Groceries', visible: false }] },
      ]);
      const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(document);
      expect(text).not.toMatch(/token/i);
    }).pipe(Effect.provide(layer));
  });

  it.effect('exports the default calendar the portable way it is stored', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* writeNewEventSettings({
        calendar: { calendarId: 'work', email: 'nik@example.com', kind: 'google', title: 'Work' },
      });
      expect((yield* buildSettingsDocument).newEvents).toEqual({
        calendar: { calendarId: 'work', email: 'nik@example.com', kind: 'google', title: 'Work' },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect('omits the host section on a host without one', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const document = yield* buildSettingsDocument;
      expect(document.desktop).toBeUndefined();
      expect(document.accounts).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('merges parked preferences back in, including accounts that do not exist yet', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* seed({
        accounts: [googleAccount('acc-1', 'nik@example.com')],
        calendars: [calendar('acc-1', 'work', 'Work')],
      });
      yield* (yield* DeviceSettingsRepo).set(IMPORTED_VISIBILITY_KEY, {
        appleCalendar: [{ source: 'iCloud', title: 'Home', visible: false }],
        google: {
          'nik@example.com': {
            calendars: [
              { id: 'work', title: 'Stale title', visible: false },
              { id: 'shared', title: 'Shared', visible: false },
            ],
            taskLists: [],
          },
          'other@example.com': {
            calendars: [{ id: 'x', title: 'X', visible: true }],
            taskLists: [],
          },
        },
      });
      const document = yield* buildSettingsDocument;
      expect(document.accounts).toEqual([
        {
          calendars: [
            { id: 'work', title: 'Work', visible: true },
            { id: 'shared', title: 'Shared', visible: false },
          ],
          email: 'nik@example.com',
          kind: 'google',
          taskLists: [],
        },
        {
          calendars: [{ id: 'x', title: 'X', visible: true }],
          email: 'other@example.com',
          kind: 'google',
          taskLists: [],
        },
        {
          calendars: [{ source: 'iCloud', title: 'Home', visible: false }],
          kind: 'apple-calendar',
        },
      ]);
    }).pipe(Effect.provide(layer));
  });
});
