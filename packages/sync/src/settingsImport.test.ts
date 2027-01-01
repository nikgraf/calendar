import type { MirrorDefinition, SettingsDocument } from '@calendar/core';
import { AccountRepo, CalendarRepo, DeviceSettingsRepo, TaskRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber } from 'effect';
import { describe } from 'vite-plus/test';
import {
  readBirthdayReminderOverrides,
  readEventNotificationSettings,
  readNewEventSettings,
  readTaskNotificationSettings,
  readTimeZoneSettings,
  readViewPreferences,
  writeBirthdayReminderOverrides,
  writeNewEventSettings,
  writeViewPreferences,
} from './deviceSettings.ts';
import {
  applyPendingVisibility,
  clearPendingVisibility,
  IMPORTED_VISIBILITY_KEY,
  readPendingVisibility,
} from './importedVisibility.ts';
import { buildSettingsDocument } from './settingsExport.ts';
import {
  readMirrorLocals,
  readMirrors,
  removeMirror,
  saveMirror,
  writeMirrors,
} from './mirrorSettings.ts';
import {
  applyBirthdayReminderOverride,
  applyEventNotificationSettings,
  applyTaskNotificationSettings,
} from './notificationSettings.ts';
import type { NotificationSinkShape } from './notificationSink.ts';
import { importSettings, previewSettingsImport } from './settingsImport.ts';
import {
  appleCalendarAccount,
  appleRemindersAccount,
  calendar,
  googleAccount,
  makeSettingsTestLayer,
  seed,
  taskList,
} from './testing/settingsTesting.ts';

const visibility = (accountId: string) =>
  Effect.map(
    Effect.flatMap(CalendarRepo, (repo) => repo.list(accountId)),
    (calendars) =>
      Object.fromEntries(calendars.map((calendar) => [calendar.id, calendar.isVisible])),
  );

const listVisibility = (accountId: string) =>
  Effect.map(
    Effect.flatMap(TaskRepo, (repo) => repo.listLists(accountId)),
    (lists) => Object.fromEntries(lists.map((list) => [list.id, list.isVisible])),
  );

const mirror = (id: string, updatedAt: number, destination: string): MirrorDefinition => ({
  busyLabel: 'Busy',
  destination: { calendarId: destination, email: 'me@example.com', kind: 'google' },
  fields: { description: false, location: true, title: true },
  filters: { allDay: 'copy', declined: 'skip', free: 'copy', private: 'busy' },
  id,
  monthsAhead: 3,
  name: id,
  sources: [{ calendarId: 'work', email: 'me@example.com', kind: 'google' }],
  timeZone: 'UTC',
  updatedAt,
});

/** A sink whose permission prompt stays open until the test answers it. */
const heldPrompt = Effect.gen(function* () {
  const asked = yield* Deferred.make<void>();
  const answer = yield* Deferred.make<boolean>();
  const sink: NotificationSinkShape = {
    dismissDelivered: () => Effect.void,
    ensurePermission: Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)),
    kind: 'scheduled',
    post: () => Effect.void,
    replaceSchedule: () => Effect.void,
  };
  return { answer, asked, sink };
});

describe('importSettings', () => {
  it.effect('applies only the sections present, and only when they differ', () => {
    const { applied, layer } = makeSettingsTestLayer({ screenPrivacy: 'hidden' });
    return Effect.gen(function* () {
      const document: SettingsDocument = {
        desktop: { screenPrivacy: 'visible' },
        eventNotifications: { enabled: true, includeAppleCalendar: false },
        timeZones: { primary: 'UTC', zones: ['device', 'UTC', 'Europe/Vienna'] },
        version: 1,
      };
      const preview = yield* previewSettingsImport(document);
      expect(preview.settingsChanged).toEqual(['timeZones', 'screenPrivacy']);
      const summary = yield* importSettings(document);
      expect(summary).toEqual(preview);
      expect(yield* readTimeZoneSettings).toEqual({
        primary: 'UTC',
        zones: ['device', 'UTC', 'Europe/Vienna'],
      });
      expect(yield* readEventNotificationSettings).toEqual({
        enabled: true,
        includeAppleCalendar: false,
      });
      expect(applied).toEqual([{ screenPrivacy: 'visible' }]);
      // A second import of the same file is quiet.
      expect((yield* importSettings(document)).settingsChanged).toEqual([]);
      expect(applied).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a save or a file without "Remove When Over" leaves it as this device has it', () => {
    const { layer } = makeSettingsTestLayer({});
    return Effect.gen(function* () {
      yield* applyEventNotificationSettings({
        dismissWhenOver: false,
        enabled: true,
        includeAppleCalendar: false,
      });
      // A client that does not know the field saves the other two.
      yield* applyEventNotificationSettings({ enabled: true, includeAppleCalendar: true });
      expect(yield* readEventNotificationSettings).toEqual({
        dismissWhenOver: false,
        enabled: true,
        includeAppleCalendar: true,
      });
      // An iPhone's choice travels in its file; a Mac's file has none.
      expect((yield* buildSettingsDocument).eventNotifications?.dismissWhenOver).toBe(false);
      const fromMac: SettingsDocument = {
        eventNotifications: { enabled: true, includeAppleCalendar: true },
        version: 1,
      };
      expect((yield* importSettings(fromMac)).settingsChanged).toEqual([]);
      expect((yield* readEventNotificationSettings).dismissWhenOver).toBe(false);
      const newer: SettingsDocument = {
        eventNotifications: { dismissWhenOver: true, enabled: true, includeAppleCalendar: true },
        version: 1,
      };
      expect((yield* importSettings(newer)).settingsChanged).toEqual(['eventNotifications']);
      expect((yield* readEventNotificationSettings).dismissWhenOver).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect('a Mac asks again when either kind is switched back on, not when one stays on', () => {
    let asked = 0;
    const { layer } = makeSettingsTestLayer({
      sink: {
        ensurePermission: Effect.sync(() => {
          asked += 1;
          return false;
        }),
        kind: 'immediate',
        show: () => Effect.void,
      },
    });
    return Effect.gen(function* () {
      // Reminders off, invitations on (absent reads as on).
      yield* applyEventNotificationSettings({ enabled: false, includeAppleCalendar: false });
      asked = 0;
      const back = yield* applyEventNotificationSettings({
        enabled: true,
        includeAppleCalendar: false,
      });
      expect(asked).toBe(1);
      expect(back.notificationsGranted).toBe(false);
      // Saving again with both on asks nothing: nothing was switched on.
      yield* applyEventNotificationSettings({ enabled: true, includeAppleCalendar: true });
      expect(asked).toBe(1);
      yield* applyEventNotificationSettings({
        enabled: true,
        includeAppleCalendar: true,
        invitations: false,
      });
      yield* applyEventNotificationSettings({
        enabled: true,
        includeAppleCalendar: true,
        invitations: true,
      });
      expect(asked).toBe(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect('an "on" spelled out is no change where it was left out, and stays left out', () => {
    let asked = 0;
    const { layer } = makeSettingsTestLayer({
      sink: {
        dismissDelivered: () => Effect.void,
        ensurePermission: Effect.sync(() => ++asked > 0),
        kind: 'scheduled',
        post: () => Effect.void,
        replaceSchedule: () => Effect.void,
      },
    });
    return Effect.gen(function* () {
      const document: SettingsDocument = {
        eventNotifications: { dismissWhenOver: true, enabled: true, includeAppleCalendar: false },
        version: 1,
      };
      expect((yield* importSettings(document)).settingsChanged).toEqual([]);
      expect(yield* readEventNotificationSettings).toEqual({
        enabled: true,
        includeAppleCalendar: false,
      });
      // Nothing changed, so iOS was not asked for permission in the middle of it.
      expect(asked).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    'task notifications: a switch travels only once set; a file without one changes nothing',
    () => {
      const { layer } = makeSettingsTestLayer({});
      return Effect.gen(function* () {
        expect(yield* readTaskNotificationSettings).toEqual({
          enabled: true,
          includeAppleReminders: true,
          time: '09:00',
        });
        yield* applyTaskNotificationSettings({
          dismissRemindersWhenDone: false,
          enabled: true,
          includeAppleReminders: true,
          time: '08:00',
        });
        // A client without the switches (the Mac) saves the rest and keeps them.
        yield* applyTaskNotificationSettings({
          enabled: true,
          includeAppleReminders: false,
          time: '08:00',
        });
        const stored = {
          dismissRemindersWhenDone: false,
          enabled: true,
          includeAppleReminders: false,
          time: '08:00',
        };
        expect(yield* readTaskNotificationSettings).toEqual(stored);
        expect((yield* buildSettingsDocument).taskNotifications).toEqual(stored);
        const fromMac: SettingsDocument = {
          taskNotifications: { enabled: true, includeAppleReminders: false, time: '08:00' },
          version: 1,
        };
        expect((yield* previewSettingsImport(fromMac)).settingsChanged).toEqual([]);
        const newer: SettingsDocument = {
          taskNotifications: {
            dismissTasksWhenDone: false,
            enabled: false,
            includeAppleReminders: false,
            time: '07:30',
          },
          version: 1,
        };
        expect((yield* importSettings(newer)).settingsChanged).toEqual(['taskNotifications']);
        expect(yield* readTaskNotificationSettings).toEqual({
          dismissRemindersWhenDone: false,
          dismissTasksWhenDone: false,
          enabled: false,
          includeAppleReminders: false,
          time: '07:30',
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('imports the view fields the file holds and keeps the device-local ones', () => {
    const { layer } = makeSettingsTestLayer({});
    return Effect.gen(function* () {
      yield* writeViewPreferences({ allDayLaneCollapsed: true, lastView: 'month' });
      // The default weekend, spelled out, is no change.
      const same: SettingsDocument = { version: 1, view: { weekendDays: ['SU', 'SA'] } };
      expect((yield* previewSettingsImport(same)).settingsChanged).toEqual([]);
      const document: SettingsDocument = {
        version: 1,
        view: { weekendDays: ['SA', 'FR'], weekendShading: false },
      };
      expect((yield* importSettings(document)).settingsChanged).toEqual(['view']);
      expect(yield* readViewPreferences).toEqual({
        allDayLaneCollapsed: true,
        lastView: 'month',
        weekendDays: ['FR', 'SA'],
        weekendShading: false,
      });
      expect((yield* importSettings(document)).settingsChanged).toEqual([]);
      // A file from before the weekend existed changes the lane cap only.
      const older: SettingsDocument = { version: 1, view: { allDayLaneCollapsed: false } };
      expect((yield* importSettings(older)).settingsChanged).toEqual(['view']);
      expect(yield* readViewPreferences).toEqual({
        allDayLaneCollapsed: false,
        lastView: 'month',
        weekendDays: ['FR', 'SA'],
        weekendShading: false,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect('imports the default calendar by the calendar it names, here or not yet', () => {
    const { layer } = makeSettingsTestLayer({});
    return Effect.gen(function* () {
      const work: SettingsDocument = {
        newEvents: {
          calendar: { calendarId: 'work', email: 'nik@example.com', kind: 'google', title: 'Work' },
        },
        version: 1,
      };
      // An account this device does not have yet: kept as it is, for when it syncs.
      expect((yield* importSettings(work)).settingsChanged).toEqual(['newEvents']);
      expect(yield* readNewEventSettings).toEqual(work.newEvents);
      // The same calendar under another title or the email in other case is no change.
      const renamed: SettingsDocument = {
        newEvents: {
          calendar: { calendarId: 'work', email: 'Nik@Example.com', kind: 'google', title: 'Job' },
        },
        version: 1,
      };
      expect((yield* previewSettingsImport(renamed)).settingsChanged).toEqual([]);
      // A file from before the setting existed leaves it alone; "Last used" spelled out resets it.
      expect((yield* importSettings({ version: 1 })).settingsChanged).toEqual([]);
      expect(yield* readNewEventSettings).toEqual(work.newEvents);
      const lastUsed: SettingsDocument = { newEvents: { calendar: 'lastUsed' }, version: 1 };
      expect((yield* importSettings(lastUsed)).settingsChanged).toEqual(['newEvents']);
      expect(yield* readNewEventSettings).toEqual({ calendar: 'lastUsed' });
    }).pipe(Effect.provide(layer));
  });

  it.effect('round-trips an Apple default calendar from one device to another', () => {
    const family = { kind: 'apple' as const, source: 'iCloud', title: 'Family' };
    return Effect.gen(function* () {
      const exported = yield* Effect.gen(function* () {
        yield* writeNewEventSettings({ calendar: family });
        return yield* buildSettingsDocument;
      }).pipe(Effect.provide(makeSettingsTestLayer({}).layer));
      const [summary, stored] = yield* Effect.gen(function* () {
        const imported = yield* importSettings(exported);
        return [imported, yield* readNewEventSettings] as const;
      }).pipe(Effect.provide(makeSettingsTestLayer({}).layer));
      expect(summary.settingsChanged).toContain('newEvents');
      expect(stored).toEqual({ calendar: family });
    });
  });

  it.effect(
    'imports mirrors switched off, updates newer ones, never removes, and exports them',
    () => {
      const { layer } = makeSettingsTestLayer({});
      return Effect.gen(function* () {
        const document: SettingsDocument = { mirrors: [mirror('a', 10, 'shared')], version: 1 };
        const preview = yield* previewSettingsImport(document);
        expect(preview.settingsChanged).toEqual(['mirrors']);
        yield* importSettings(document);
        expect((yield* readMirrors).map((entry) => entry.id)).toEqual(['a']);
        // Off here until its user turns it on; a repeat import is quiet.
        expect((yield* readMirrorLocals)['a']).toEqual({ enabled: false });
        expect((yield* importSettings(document)).settingsChanged).toEqual([]);

        // A newer revision replaces; an older one is ignored; a collision is named.
        const next: SettingsDocument = {
          mirrors: [mirror('a', 20, 'shared'), mirror('b', 5, 'shared')],
          version: 1,
        };
        const summary = yield* importSettings(next);
        expect(summary.settingsChanged).toEqual(['mirrors']);
        expect(summary.notes.some((note) => note.includes('same calendar'))).toBe(true);
        expect((yield* readMirrors).map((entry) => [entry.id, entry.updatedAt])).toEqual([
          ['a', 20],
        ]);
        expect(
          (yield* importSettings({ mirrors: [mirror('a', 15, 'other')], version: 1 }))
            .settingsChanged,
        ).toEqual([]);
        // A file without the section leaves them alone; the export carries them.
        yield* importSettings({ version: 1 });
        expect((yield* buildSettingsDocument).mirrors?.map((entry) => entry.id)).toEqual(['a']);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('joins per-person birthday lead days by person and never removes one', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* writeBirthdayReminderOverrides([
        { day: 4, displayName: 'Alice', month: 3, reminders: [{ leadDays: 1, time: '09:00' }] },
        { day: 10, displayName: 'Bob', month: 3, reminders: [{ leadDays: 7, time: '09:00' }] },
      ]);
      const document: SettingsDocument = {
        birthdayReminderOverrides: [
          // The same person as "Alice", spelled as the other device has her.
          { day: 4, displayName: 'alice', month: 3, reminders: [{ leadDays: 14, time: '09:00' }] },
          { day: 20, displayName: 'Carol', month: 5, reminders: [] },
        ],
        version: 1,
      };
      expect((yield* previewSettingsImport(document)).settingsChanged).toEqual([
        'birthdayReminderOverrides',
      ]);
      yield* importSettings(document);
      expect(yield* readBirthdayReminderOverrides).toEqual([
        { day: 4, displayName: 'alice', month: 3, reminders: [{ leadDays: 14, time: '09:00' }] },
        { day: 10, displayName: 'Bob', month: 3, reminders: [{ leadDays: 7, time: '09:00' }] },
        { day: 20, displayName: 'Carol', month: 5, reminders: [] },
      ]);
      expect((yield* importSettings(document)).settingsChanged).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a person's change made while the import waits on the permission prompt", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<boolean>();
      const { layer } = makeSettingsTestLayer({
        sink: {
          dismissDelivered: () => Effect.void,
          ensurePermission: Effect.andThen(
            Deferred.succeed(asked, undefined),
            Deferred.await(answer),
          ),
          kind: 'scheduled',
          post: () => Effect.void,
          replaceSchedule: () => Effect.void,
        },
      });
      yield* Effect.gen(function* () {
        yield* writeBirthdayReminderOverrides([
          { day: 4, displayName: 'Alice', month: 3, reminders: [{ leadDays: 1, time: '09:00' }] },
          { day: 10, displayName: 'Bob', month: 3, reminders: [{ leadDays: 7, time: '09:00' }] },
        ]);
        // Turning the reminders on asks (iOS) before the overrides are written.
        const running = yield* Effect.forkChild(
          importSettings({
            birthdayReminderOverrides: [
              {
                day: 4,
                displayName: 'Alice',
                month: 3,
                reminders: [{ leadDays: 14, time: '09:00' }],
              },
            ],
            birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time: '09:00' }] },
            version: 1,
          }),
        );
        yield* Deferred.await(asked);
        // Meanwhile Bob is muted from his birthday.
        yield* applyBirthdayReminderOverride({
          day: 10,
          displayName: 'Bob',
          month: 3,
          reminders: [],
        });
        yield* Deferred.succeed(answer, true);
        yield* Fiber.join(running);
        expect(yield* readBirthdayReminderOverrides).toEqual([
          { day: 4, displayName: 'Alice', month: 3, reminders: [{ leadDays: 14, time: '09:00' }] },
          { day: 10, displayName: 'Bob', month: 3, reminders: [] },
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    'does not list an account twice that signed in while the import waited on the prompt',
    () =>
      Effect.gen(function* () {
        const { answer, asked, sink } = yield* heldPrompt;
        const { layer } = makeSettingsTestLayer({ sink });
        yield* Effect.gen(function* () {
          // The file lists an account unknown here and turns reminders on, which asks first.
          const running = yield* Effect.forkChild(
            importSettings({
              accounts: [{ email: 'Me@example.com', kind: 'google' }],
              birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time: '09:00' }] },
              version: 1,
            }),
          );
          yield* Deferred.await(asked);
          // Meanwhile the person adds that account: what a sign-in writes.
          const accounts = yield* AccountRepo;
          yield* accounts.upsert(googleAccount('signed-in', 'me@example.com'));
          yield* Deferred.succeed(answer, true);
          expect((yield* Fiber.join(running)).googleAccountsToAdd).toEqual([]);
          expect((yield* accounts.list).map((account) => [account.id, account.status])).toEqual([
            ['signed-in', 'ok'],
          ]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect('keeps a mirror edited while the import waits on the permission prompt', () =>
    Effect.gen(function* () {
      const prompt = yield* heldPrompt;
      const { layer } = makeSettingsTestLayer({ sink: prompt.sink });
      yield* Effect.gen(function* () {
        yield* writeMirrors([mirror('a', 100, 'shared')]);
        // Birthday reminders are off by default: turning them on asks.
        const running = yield* Effect.forkChild(
          importSettings({
            birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time: '09:00' }] },
            mirrors: [mirror('b', 100, 'other')],
            version: 1,
          }),
        );
        yield* Deferred.await(prompt.asked);
        // Meanwhile mirror "a" stops publishing locations.
        yield* saveMirror(
          {
            ...mirror('a', 100, 'shared'),
            fields: { description: false, location: false, title: true },
          },
          5000,
        );
        yield* Deferred.succeed(prompt.answer, true);
        yield* Fiber.join(running);
        const stored = yield* readMirrors;
        expect(stored.map((entry) => [entry.id, entry.fields.location, entry.updatedAt])).toEqual([
          ['a', false, 5000],
          ['b', true, 100],
        ]);
        expect(yield* readMirrorLocals).toEqual({ b: { enabled: false } });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect('a mirror deleted while the import waits on the prompt stays deleted', () =>
    Effect.gen(function* () {
      const prompt = yield* heldPrompt;
      const { layer } = makeSettingsTestLayer({ sink: prompt.sink });
      yield* Effect.gen(function* () {
        yield* writeMirrors([mirror('a', 100, 'shared')]);
        const running = yield* Effect.forkChild(
          importSettings({
            birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time: '09:00' }] },
            mirrors: [mirror('b', 100, 'other')],
            version: 1,
          }),
        );
        yield* Deferred.await(prompt.asked);
        yield* removeMirror('a');
        yield* Deferred.succeed(prompt.answer, true);
        yield* Fiber.join(running);
        expect((yield* readMirrors).map((entry) => entry.id)).toEqual(['b']);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect('nor does one deleted meanwhile return because the file names it too', () =>
    Effect.gen(function* () {
      const prompt = yield* heldPrompt;
      const { layer } = makeSettingsTestLayer({ sink: prompt.sink });
      yield* Effect.gen(function* () {
        yield* writeMirrors([mirror('a', 100, 'shared')]);
        // A file holds every mirror; only the newer "a" is a change here.
        const running = yield* Effect.forkChild(
          importSettings({
            birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time: '09:00' }] },
            mirrors: [mirror('a', 200, 'other')],
            version: 1,
          }),
        );
        yield* Deferred.await(prompt.asked);
        yield* removeMirror('a');
        yield* Deferred.succeed(prompt.answer, true);
        const summary = yield* Fiber.join(running);
        expect(yield* readMirrors).toEqual([]);
        // The summary tells what the import did, not what it had planned.
        expect(summary.settingsChanged).toEqual(['birthdayReminders']);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect('notes a desktop-only section on a host without it', () => {
    const { applied, layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const summary = yield* importSettings({ desktop: { screenPrivacy: 'visible' }, version: 1 });
      expect(summary.settingsChanged).toEqual([]);
      expect(summary.notes).toEqual(['Screen sharing is a desktop setting and was ignored here.']);
      expect(applied).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    'creates an unknown Google account as "sign in again" with its preferences parked',
    () => {
      const { layer } = makeSettingsTestLayer();
      return Effect.gen(function* () {
        const document: SettingsDocument = {
          accounts: [
            {
              calendars: [{ id: 'work', title: 'Work', visible: false }],
              email: 'New@Example.com',
              kind: 'google',
              taskLists: [{ id: 'list-1', title: 'Inbox', visible: false }],
            },
          ],
          version: 1,
        };
        const preview = yield* previewSettingsImport(document);
        expect(preview.googleAccountsToAdd).toEqual(['new@example.com']);
        expect(preview.visibilityPending).toBe(2);
        expect(yield* Effect.flatMap(AccountRepo, (repo) => repo.list)).toEqual([]);

        expect(yield* importSettings(document)).toEqual(preview);
        const accounts = yield* Effect.flatMap(AccountRepo, (repo) => repo.list);
        expect(accounts).toHaveLength(1);
        expect(accounts[0]).toMatchObject({
          email: 'new@example.com',
          provider: 'google',
          status: 'reauth_required',
          tasksEnabled: true,
        });
        expect(yield* readPendingVisibility).toEqual({
          google: {
            'new@example.com': {
              calendars: [{ id: 'work', title: 'Work', visible: false }],
              taskLists: [{ id: 'list-1', title: 'Inbox', visible: false }],
            },
          },
        });

        // The account signs in (same id) and its first sync lands the rows.
        const account = accounts[0]!;
        yield* seed({
          calendars: [calendar(account.id, 'work', 'Work'), calendar(account.id, 'other', 'Other')],
          taskLists: [taskList(account.id, 'list-1', 'Inbox')],
        });
        expect(yield* applyPendingVisibility(account)).toBe(2);
        expect(yield* visibility(account.id)).toEqual({ other: true, work: false });
        expect(yield* listVisibility(account.id)).toEqual({ 'list-1': false });
        expect(yield* readPendingVisibility).toEqual({});
        expect(yield* (yield* DeviceSettingsRepo).get(IMPORTED_VISIBILITY_KEY)).toBeNull();
        // Idempotent: nothing left to apply.
        expect(yield* applyPendingVisibility(account)).toBe(0);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect('flips matching rows now and parks the rest; an existing account is left alone', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const account = googleAccount('acc-1', 'nik@example.com');
      yield* seed({
        accounts: [account],
        calendars: [
          calendar('acc-1', 'work', 'Work'),
          calendar('acc-1', 'home', 'Home', { isVisible: false }),
        ],
      });
      const summary = yield* importSettings({
        accounts: [
          {
            calendars: [
              { id: 'work', title: 'Work', visible: false },
              { id: 'home', title: 'Home', visible: false },
              { id: 'shared', title: 'Shared', visible: false },
            ],
            email: 'NIK@example.com',
            kind: 'google',
          },
        ],
        version: 1,
      });
      expect(summary.googleAccountsToAdd).toEqual([]);
      expect(summary.visibilityChanges).toBe(1);
      expect(summary.visibilityPending).toBe(1);
      expect(summary.notes).toEqual([
        '1 entry for nik@example.com not found here yet — applied once they sync.',
      ]);
      expect(yield* visibility('acc-1')).toEqual({ home: false, work: false });
      const accounts = yield* Effect.flatMap(AccountRepo, (repo) => repo.list);
      expect(accounts).toEqual([account]);
      expect(yield* readPendingVisibility).toEqual({
        google: {
          'nik@example.com': {
            calendars: [{ id: 'shared', title: 'Shared', visible: false }],
            taskLists: [],
          },
        },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect('counts several calendars that are not here yet in words', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* seed({ accounts: [googleAccount('acc-1', 'nik@example.com')], calendars: [] });
      const summary = yield* importSettings({
        accounts: [
          {
            calendars: [
              { id: 'work', title: 'Work', visible: false },
              { id: 'home', title: 'Home', visible: false },
            ],
            email: 'nik@example.com',
            kind: 'google',
          },
        ],
        version: 1,
      });
      expect(summary.notes).toEqual([
        '2 entries for nik@example.com not found here yet — applied once they sync.',
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('Apple accounts are never created; their preferences wait for the connect', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      const document: SettingsDocument = {
        accounts: [
          {
            calendars: [{ source: 'iCloud', title: 'Home', visible: false }],
            kind: 'apple-calendar',
          },
          { kind: 'apple-reminders', taskLists: [{ title: 'Groceries', visible: false }] },
        ],
        version: 1,
      };
      const summary = yield* importSettings(document);
      expect(summary.appleAccountsPending).toEqual([
        { kind: 'apple-calendar', pendingCount: 1 },
        { kind: 'apple-reminders', pendingCount: 1 },
      ]);
      expect(summary.visibilityPending).toBe(2);
      expect(yield* Effect.flatMap(AccountRepo, (repo) => repo.list)).toEqual([]);

      // Connected later: the first sync matches by source + title / title.
      yield* seed({
        accounts: [appleCalendarAccount(), appleRemindersAccount()],
        calendars: [
          calendar('apple-calendar', 'ek-1', 'Home', { sourceTitle: 'iCloud' }),
          calendar('apple-calendar', 'ek-2', 'Home', { sourceTitle: 'Exchange' }),
        ],
        taskLists: [taskList('apple-reminders', 'ek-3', 'Groceries')],
      });
      expect(yield* applyPendingVisibility(appleCalendarAccount())).toBe(1);
      expect(yield* visibility('apple-calendar')).toEqual({ 'ek-1': false, 'ek-2': true });
      expect(yield* applyPendingVisibility(appleRemindersAccount())).toBe(1);
      expect(yield* listVisibility('apple-reminders')).toEqual({ 'ek-3': false });
      expect(yield* readPendingVisibility).toEqual({});
    }).pipe(Effect.provide(layer));
  });

  it.effect('a later import replaces what it parked for an account and keeps the rest', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* importSettings({
        accounts: [
          {
            calendars: [{ id: 'a', title: 'A', visible: false }],
            email: 'one@example.com',
            kind: 'google',
          },
          {
            calendars: [{ id: 'b', title: 'B', visible: false }],
            email: 'two@example.com',
            kind: 'google',
          },
        ],
        version: 1,
      });
      const summary = yield* importSettings({
        accounts: [
          {
            calendars: [{ id: 'c', title: 'C', visible: true }],
            email: 'one@example.com',
            kind: 'google',
          },
        ],
        version: 1,
      });
      expect(summary.googleAccountsToAdd).toEqual([]);
      expect(yield* readPendingVisibility).toEqual({
        google: {
          'one@example.com': { calendars: [{ id: 'c', title: 'C', visible: true }], taskLists: [] },
          'two@example.com': {
            calendars: [{ id: 'b', title: 'B', visible: false }],
            taskLists: [],
          },
        },
      });
      expect(yield* Effect.flatMap(AccountRepo, (repo) => repo.list)).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });
});

describe('clearPendingVisibility', () => {
  it.effect('removing an account drops what an import parked for it', () => {
    const { layer } = makeSettingsTestLayer();
    return Effect.gen(function* () {
      yield* importSettings({
        accounts: [
          {
            calendars: [{ id: 'a', title: 'A', visible: false }],
            email: 'gone@example.com',
            kind: 'google',
          },
          {
            calendars: [{ id: 'b', title: 'B', visible: false }],
            email: 'kept@example.com',
            kind: 'google',
          },
          {
            calendars: [{ source: 'iCloud', title: 'Home', visible: false }],
            kind: 'apple-calendar',
          },
        ],
        version: 1,
      });
      const accounts = yield* Effect.flatMap(AccountRepo, (repo) => repo.list);
      const gone = accounts.find((account) => account.email === 'gone@example.com')!;
      yield* Effect.flatMap(AccountRepo, (repo) => repo.remove(gone.id));
      yield* clearPendingVisibility(gone);
      yield* clearPendingVisibility(appleCalendarAccount());
      expect(yield* readPendingVisibility).toEqual({
        google: {
          'kept@example.com': {
            calendars: [{ id: 'b', title: 'B', visible: false }],
            taskLists: [],
          },
        },
      });
      const exported = yield* buildSettingsDocument;
      expect(
        exported.accounts?.map((account) => ('email' in account ? account.email : account.kind)),
      ).toEqual(['kept@example.com']);
    }).pipe(Effect.provide(layer));
  });
});
