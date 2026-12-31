import {
  Account,
  type AppleCalendarPref,
  type AppleTaskListPref,
  type BirthdayReminderOverrides,
  type BirthdayReminderSettings,
  canonicalBirthdayOverrides,
  type EventNotificationSettings,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  mergeEventNotificationSettings,
  mergeTaskNotificationSettings,
  type MirrorDefinition,
  type NewEventSettings,
  portableViewPreferences,
  sameEventNotificationSettings,
  sameNewEventSettings,
  sameTaskNotificationSettings,
  type ScreenPrivacy,
  type SettingsDocument,
  type SettingsImportSummary,
  type SettingsSection,
  type TaskNotificationSettings,
  type TimeZoneSettings,
  type ViewPreferences,
  withPortableViewPreferences,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, DeviceSettingsRepo, TaskRepo } from '@calendar/db';
import { Clock, Effect } from 'effect';
import { make as makeSecureRandom, randomBytesUnsafe } from 'effect/crypto/SecureRandom';
import type { SqlError } from 'effect/sql/SqlError';
import {
  readBirthdayReminderOverrides,
  readBirthdayReminderSettings,
  readEventNotificationSettings,
  readNewEventSettings,
  readTaskNotificationSettings,
  readTimeZoneSettings,
  readViewPreferences,
  updateBirthdayReminderOverrides,
  writeNewEventSettings,
  writeViewPreferences,
} from './deviceSettings.ts';
import {
  flipCalendars,
  flipTaskLists,
  type GooglePendingVisibility,
  matchAppleCalendars,
  matchAppleTaskLists,
  matchGoogleCalendars,
  matchGoogleTaskLists,
  type PendingVisibility,
  readPendingVisibility,
  type VisibilityFlip,
  withPendingVisibilityLock,
  writePendingVisibility,
} from './importedVisibility.ts';
import { LocalNotifications } from './localNotifications.ts';
import {
  importMirrors,
  type MirrorImport,
  planMirrorImport,
  readMirrors,
} from './mirrorSettings.ts';
import {
  applyBirthdayReminderSettings,
  applyEventNotificationSettings,
  applyTaskNotificationSettings,
  applyTimeZoneSettings,
} from './notificationSettings.ts';
import type { NotificationSink } from './notificationSink.ts';
import { PlatformSettings } from './platformSettings.ts';

type PlanServices = AccountRepo | CalendarRepo | DeviceSettingsRepo | PlatformSettings | TaskRepo;
type ImportServices = LocalNotifications | NotificationSink | PlanServices;

interface AccountFlips {
  readonly accountId: string;
  readonly calendars: ReadonlyArray<VisibilityFlip>;
  readonly taskLists: ReadonlyArray<VisibilityFlip>;
}

/** The file's mirrors, the ones stored when the plan was made, and what they change. */
interface PlannedMirrors {
  readonly before: ReadonlyArray<MirrorDefinition>;
  readonly incoming: ReadonlyArray<MirrorDefinition>;
  readonly outcome: MirrorImport;
}

/** Everything an import would do, computed once; preview reports it, import executes it. */
interface ImportPlan {
  /** The file's per-person entries, joined into what is stored when the import runs. */
  readonly birthdayReminderOverrides?: BirthdayReminderOverrides | undefined;
  readonly birthdayReminders?: BirthdayReminderSettings | undefined;
  readonly eventNotifications?: EventNotificationSettings | undefined;
  readonly flips: ReadonlyArray<AccountFlips>;
  readonly googleAccountsToAdd: ReadonlyArray<string>;
  readonly mirrors?: PlannedMirrors | undefined;
  readonly newEvents?: NewEventSettings | undefined;
  readonly pending: PendingVisibility;
  readonly screenPrivacy?: ScreenPrivacy | undefined;
  readonly summary: SettingsImportSummary;
  readonly taskNotifications?: TaskNotificationSettings | undefined;
  readonly timeZones?: TimeZoneSettings | undefined;
  readonly view?: ViewPreferences | undefined;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Ids of the account rows an import adds: UUIDv4 from the platform's
 * secure random bytes (Web Crypto: native in Node and Electron,
 * polyfilled from expo-crypto on Hermes, apps/ios/src/polyfills.ts).
 */
const secureRandom = makeSecureRandom(randomBytesUnsafe);

/**
 * A file's section when it differs from what `current` reads here; none
 * when the file leaves it out (and then nothing is read) or it is the same.
 */
const changedFrom = <A, E, R>(
  incoming: A | undefined,
  current: Effect.Effect<A, E, R>,
  isSame: (incoming: A, current: A) => boolean,
): Effect.Effect<A | undefined, E, R> =>
  incoming === undefined
    ? Effect.undefined
    : Effect.map(current, (stored) => (isSame(incoming, stored) ? undefined : incoming));

/** Stored entries plus a file's; the file's wins for the same person. */
const joinOverrides = (
  current: BirthdayReminderOverrides,
  incoming: BirthdayReminderOverrides,
): BirthdayReminderOverrides => canonicalBirthdayOverrides([...current, ...incoming]);

const mirrorNote = (issue: string): string => `A mirror was not imported: ${issue}`;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The notification sections a file changes here, each merged over what is stored. */
const changedNotificationSettings = (document: SettingsDocument) =>
  Effect.gen(function* () {
    // A file that leaves a field out leaves that field as it is here,
    // and an "on" spelled out is no change from one left out: compared by
    // what they do, so an import never asks for permission over nothing.
    const currentEventNotifications = yield* readEventNotificationSettings;
    const incomingEventNotifications =
      document.eventNotifications &&
      mergeEventNotificationSettings(currentEventNotifications, document.eventNotifications);
    const eventNotifications =
      incomingEventNotifications &&
      !sameEventNotificationSettings(incomingEventNotifications, currentEventNotifications)
        ? incomingEventNotifications
        : undefined;
    const currentTaskNotifications = yield* readTaskNotificationSettings;
    const incomingTaskNotifications =
      document.taskNotifications &&
      mergeTaskNotificationSettings(currentTaskNotifications, document.taskNotifications);
    const taskNotifications =
      incomingTaskNotifications &&
      !sameTaskNotificationSettings(incomingTaskNotifications, currentTaskNotifications)
        ? incomingTaskNotifications
        : undefined;
    return { eventNotifications, taskNotifications };
  });

/**
 * The settings sections a file changes here, in the order the summary
 * lists them, and a note for each part of them this device cannot take.
 */
const planSettingsSections = (document: SettingsDocument) =>
  Effect.gen(function* () {
    const platform = yield* PlatformSettings;

    const settingsChanged: Array<SettingsSection> = [];
    const notes: Array<string> = [];

    // Settings sections: written only when present and different, so a
    // re-apply of an unchanged file touches nothing.
    const timeZones = yield* changedFrom(document.timeZones, readTimeZoneSettings, same);
    if (timeZones) {
      settingsChanged.push('timeZones');
    }
    const { eventNotifications, taskNotifications } = yield* changedNotificationSettings(document);
    if (eventNotifications) {
      settingsChanged.push('eventNotifications');
    }
    if (taskNotifications) {
      settingsChanged.push('taskNotifications');
    }
    const birthdayReminders = yield* changedFrom(
      document.birthdayReminders,
      readBirthdayReminderSettings,
      same,
    );
    if (birthdayReminders) {
      settingsChanged.push('birthdayReminders');
    }
    // Per-person lead days: the file's entries join (and for the same
    // person replace) the ones here; none is removed. The plan keeps the
    // file's entries, not the joined list: the join is redone against
    // what is stored when the import runs (see updateBirthdayReminderOverrides).
    const incomingOverrides = document.birthdayReminderOverrides;
    let birthdayReminderOverrides: BirthdayReminderOverrides | undefined;
    if (incomingOverrides !== undefined) {
      const current = yield* readBirthdayReminderOverrides;
      if (!same(joinOverrides(current, incomingOverrides), current)) {
        birthdayReminderOverrides = incomingOverrides;
        settingsChanged.push('birthdayReminderOverrides');
      }
    }
    // The lane cap and the weekend are imported, each only when the file
    // holds it; the device-local fields (opening view, sidebar) keep
    // whatever this device chose.
    const currentView = yield* readViewPreferences;
    const nextView = document.view
      ? withPortableViewPreferences(currentView, document.view)
      : undefined;
    const view =
      nextView && !same(portableViewPreferences(nextView), portableViewPreferences(currentView))
        ? nextView
        : undefined;
    if (view) {
      settingsChanged.push('view');
    }
    // The default calendar, compared by the calendar it names (a ref's
    // title is for reading only). One this device does not have is kept
    // as it is: new events start there once its account or calendar is here.
    const newEvents = yield* changedFrom(
      document.newEvents,
      readNewEventSettings,
      sameNewEventSettings,
    );
    if (newEvents) {
      settingsChanged.push('newEvents');
    }
    // Mirrors: added or updated, never removed; an imported one is off here.
    let mirrors: PlannedMirrors | undefined;
    if (document.mirrors !== undefined && document.mirrors.length > 0) {
      const stored = yield* readMirrors;
      const now = yield* Clock.currentTimeMillis;
      const outcome = planMirrorImport(stored, document.mirrors, now);
      if (outcome.added.length + outcome.updated.length > 0) {
        mirrors = { before: stored, incoming: document.mirrors, outcome };
        settingsChanged.push('mirrors');
      }
      notes.push(...outcome.skipped.map(mirrorNote));
    }
    let screenPrivacy: ScreenPrivacy | undefined;
    if (document.desktop?.screenPrivacy !== undefined) {
      const current = yield* platform.read;
      if (current.screenPrivacy === undefined) {
        notes.push('Screen sharing is a desktop setting and was ignored here.');
      } else if (current.screenPrivacy !== document.desktop.screenPrivacy) {
        screenPrivacy = document.desktop.screenPrivacy;
        settingsChanged.push('screenPrivacy');
      }
    }
    return {
      birthdayReminderOverrides,
      birthdayReminders,
      eventNotifications,
      mirrors,
      newEvents,
      notes,
      screenPrivacy,
      settingsChanged,
      taskNotifications,
      timeZones,
      view,
    };
  });

/**
 * What a file's accounts ask for: the visibility flips of the calendars
 * and lists found here, the rest parked until they sync, the Google
 * accounts to add, and a note for each account with entries left waiting.
 */
const planAccountVisibility = (document: SettingsDocument) =>
  Effect.gen(function* () {
    const accountRepo = yield* AccountRepo;
    const calendarRepo = yield* CalendarRepo;
    const taskRepo = yield* TaskRepo;

    const notes: Array<string> = [];

    // Accounts: the file's per-account section replaces what an earlier
    // import parked for that account; accounts the file does not mention
    // keep theirs.
    const accounts = yield* accountRepo.list;
    const existingPending = yield* readPendingVisibility;
    const google: Record<string, GooglePendingVisibility> = { ...existingPending.google };
    let appleCalendar: ReadonlyArray<AppleCalendarPref> | undefined = existingPending.appleCalendar;
    let appleReminders: ReadonlyArray<AppleTaskListPref> | undefined =
      existingPending.appleReminders;
    const flips: Array<AccountFlips> = [];
    const googleAccountsToAdd: Array<string> = [];
    const appleAccountsPending: Array<SettingsImportSummary['appleAccountsPending'][number]> = [];
    let visibilityChanges = 0;
    let visibilityPending = 0;

    for (const entry of document.accounts ?? []) {
      switch (entry.kind) {
        case 'google': {
          const email = entry.email.toLowerCase();
          const account = accounts.find(
            (candidate) =>
              candidate.provider === 'google' && candidate.email.toLowerCase() === email,
          );
          const prefs = { calendars: entry.calendars ?? [], taskLists: entry.taskLists ?? [] };
          if (!account) {
            if (!googleAccountsToAdd.includes(email)) {
              googleAccountsToAdd.push(email);
            }
            google[email] = prefs;
            visibilityPending += prefs.calendars.length + prefs.taskLists.length;
            break;
          }
          const calendarRows = yield* calendarRepo.list(account.id);
          const listRows = yield* taskRepo.listLists(account.id);
          const calendars = matchGoogleCalendars(calendarRows, prefs.calendars);
          const taskLists = matchGoogleTaskLists(listRows, prefs.taskLists);
          flips.push({
            accountId: account.id,
            calendars: calendars.flips,
            taskLists: taskLists.flips,
          });
          visibilityChanges += calendars.flips.length + taskLists.flips.length;
          google[email] = { calendars: calendars.unmatched, taskLists: taskLists.unmatched };
          const unmatched = calendars.unmatched.length + taskLists.unmatched.length;
          visibilityPending += unmatched;
          if (unmatched > 0) {
            notes.push(
              `${plural(unmatched, 'entry')} for ${account.email} not found here yet — applied once they sync.`,
            );
          }
          break;
        }
        case 'apple-calendar': {
          const prefs = entry.calendars ?? [];
          const account = accounts.find((candidate) => isAppleCalendarAccount(candidate));
          if (!account) {
            appleCalendar = prefs;
            visibilityPending += prefs.length;
            appleAccountsPending.push({ kind: 'apple-calendar', pendingCount: prefs.length });
            break;
          }
          const calendarRows = yield* calendarRepo.list(account.id);
          const result = matchAppleCalendars(calendarRows, prefs);
          flips.push({ accountId: account.id, calendars: result.flips, taskLists: [] });
          visibilityChanges += result.flips.length;
          appleCalendar = result.unmatched;
          visibilityPending += result.unmatched.length;
          if (result.unmatched.length > 0) {
            notes.push(
              `${plural(result.unmatched.length, 'Apple calendar')} not found here yet — applied once they sync.`,
            );
          }
          break;
        }
        case 'apple-reminders': {
          const prefs = entry.taskLists ?? [];
          const account = accounts.find((candidate) => isAppleRemindersAccount(candidate));
          if (!account) {
            appleReminders = prefs;
            visibilityPending += prefs.length;
            appleAccountsPending.push({ kind: 'apple-reminders', pendingCount: prefs.length });
            break;
          }
          const listRows = yield* taskRepo.listLists(account.id);
          const result = matchAppleTaskLists(listRows, prefs);
          flips.push({ accountId: account.id, calendars: [], taskLists: result.flips });
          visibilityChanges += result.flips.length;
          appleReminders = result.unmatched;
          visibilityPending += result.unmatched.length;
          if (result.unmatched.length > 0) {
            notes.push(
              `${plural(result.unmatched.length, 'Reminders list')} not found here yet — applied once they sync.`,
            );
          }
          break;
        }
      }
    }

    const pending: PendingVisibility = { appleCalendar, appleReminders, google };
    return {
      appleAccountsPending,
      flips,
      googleAccountsToAdd,
      notes,
      pending,
      visibilityChanges,
      visibilityPending,
    };
  });

const planSettingsImport = (
  document: SettingsDocument,
): Effect.Effect<ImportPlan, SqlError, PlanServices> =>
  Effect.gen(function* () {
    const {
      notes: sectionNotes,
      settingsChanged,
      ...sections
    } = yield* planSettingsSections(document);
    const visibility = yield* planAccountVisibility(document);
    return {
      ...sections,
      flips: visibility.flips,
      googleAccountsToAdd: visibility.googleAccountsToAdd,
      pending: visibility.pending,
      summary: {
        appleAccountsPending: visibility.appleAccountsPending,
        googleAccountsToAdd: visibility.googleAccountsToAdd,
        notes: [...sectionNotes, ...visibility.notes],
        settingsChanged,
        visibilityChanges: visibility.visibilityChanges,
        visibilityPending: visibility.visibilityPending,
      },
    };
  });

/** What `importSettings` would do with this document, without doing it. */
export const previewSettingsImport = (
  document: SettingsDocument,
): Effect.Effect<SettingsImportSummary, SqlError, PlanServices> =>
  withPendingVisibilityLock(Effect.map(planSettingsImport(document), (plan) => plan.summary));

/** The summary's words on mirrors, from what the import did instead of what it planned. */
const mirrorSummary = (
  summary: SettingsImportSummary,
  planned: MirrorImport,
  done: MirrorImport,
): Pick<SettingsImportSummary, 'notes' | 'settingsChanged'> => {
  const plannedNotes = new Set(planned.skipped.map(mirrorNote));
  return {
    notes: [
      ...summary.notes.filter((note) => !plannedNotes.has(note)),
      ...done.skipped.map(mirrorNote),
    ],
    settingsChanged:
      done.added.length + done.updated.length > 0
        ? summary.settingsChanged
        : summary.settingsChanged.filter((section) => section !== 'mirrors'),
  };
};

/**
 * Applies a document. Settings go through the same paths as the settings
 * rpcs (notification toggles prompt and reschedule). A Google account the
 * file lists that is unknown here is created as `reauth_required` with no
 * token — the existing "Sign in again" UI is the checklist, and a sign-in
 * keeps the id so parked preferences apply on the first sync. Apple
 * accounts are never created or connected by an import. Nothing is ever
 * removed. The plan is computed under the pending-visibility lock so a
 * concurrent sync pass cannot drop what it parks.
 */
export const importSettings = (
  document: SettingsDocument,
): Effect.Effect<SettingsImportSummary, SqlError, ImportServices> =>
  withPendingVisibilityLock(
    Effect.gen(function* () {
      const plan = yield* planSettingsImport(document);
      const accountRepo = yield* AccountRepo;
      const platform = yield* PlatformSettings;

      if (plan.timeZones) {
        yield* applyTimeZoneSettings(plan.timeZones);
      }
      if (plan.view) {
        yield* writeViewPreferences(plan.view);
      }
      if (plan.newEvents) {
        yield* writeNewEventSettings(plan.newEvents);
      }
      if (plan.eventNotifications) {
        yield* applyEventNotificationSettings(plan.eventNotifications);
      }
      if (plan.taskNotifications) {
        yield* applyTaskNotificationSettings(plan.taskNotifications);
      }
      if (plan.birthdayReminders) {
        yield* applyBirthdayReminderSettings(plan.birthdayReminders);
      }
      const incomingOverrides = plan.birthdayReminderOverrides;
      if (incomingOverrides) {
        yield* updateBirthdayReminderOverrides((current) =>
          joinOverrides(current, incomingOverrides),
        );
        yield* (yield* LocalNotifications).requestRun;
      }
      if (plan.screenPrivacy) {
        yield* platform.apply({ screenPrivacy: plan.screenPrivacy });
      }
      // The plan is as old as the permission prompts above took. Mirrors
      // and accounts go by what is stored now, and the summary says what
      // came of them.
      const now = yield* Clock.currentTimeMillis;
      const mirrors =
        plan.mirrors && (yield* importMirrors(plan.mirrors.incoming, plan.mirrors.before, now));
      // An account signed in meanwhile is here already, and would be listed twice.
      const here = new Set(
        (yield* accountRepo.list)
          .filter((account) => account.provider === 'google')
          .map((account) => account.email.toLowerCase()),
      );
      const googleAccountsToAdd = plan.googleAccountsToAdd.filter((email) => !here.has(email));
      for (const email of googleAccountsToAdd) {
        const prefs = plan.pending.google?.[email];
        const id = yield* secureRandom.uuidV4();
        yield* accountRepo.upsert(
          Account.make({
            contactsEnabled: false,
            createdAt: now,
            email,
            id,
            provider: 'google',
            status: 'reauth_required',
            tasksEnabled: (prefs?.taskLists.length ?? 0) > 0,
          }),
        );
      }

      for (const entry of plan.flips) {
        yield* flipCalendars(entry.accountId, entry.calendars);
        yield* flipTaskLists(entry.accountId, entry.taskLists);
      }
      yield* writePendingVisibility(plan.pending);
      return {
        ...plan.summary,
        ...(plan.mirrors && mirrors
          ? mirrorSummary(plan.summary, plan.mirrors.outcome, mirrors)
          : {}),
        googleAccountsToAdd,
      };
    }),
  );
