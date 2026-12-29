/**
 * Reactivity invalidation keys. Repo mutations invalidate the specific keys;
 * UI atoms subscribe to them (backend-side invalidations reach the UI runtime
 * through the forwarding bridge — see reactivityForward.ts).
 */
export const ACCOUNTS_KEY = 'accounts';
export const CALENDARS_KEY = 'calendars';
/** Coarse events key: any event change in any calendar. */
export const EVENTS_KEY = 'events';
/** Pending-op queue changes (enqueue/remove/backoff). */
export const OPS_KEY = 'pendingOps';

/** Google Tasks: task rows (status/content) changed. */
export const TASKS_KEY = 'tasks';
/** Google Tasks: the set of task lists (or their visibility) changed. */
export const TASKLISTS_KEY = 'taskLists';
/**
 * The contacts changed: rows of the Google People cache, or who is in
 * the device address book and under which name.
 */
export const CONTACTS_KEY = 'contacts';
/**
 * Birthday rows changed (Google cache or the device snapshot). Separate
 * from CONTACTS_KEY so the invitee typeahead never refetches on a birthday
 * change, and the birthday lane never on a contact's. Settings' list of
 * everyone is made of both and listens to both.
 */
export const BIRTHDAYS_KEY = 'birthdays';
/**
 * One device setting changed. Keyed per setting so bookkeeping writes (a
 * reminder scheduler's fired set) never refetch the settings UI.
 */
export const deviceSettingsKey = (key: string): string => `deviceSettings:${key}`;

/** The device setting that holds the changes Google permanently rejected (`RejectedChangeRepo`). */
export const REJECTED_SETTING = 'rejectedChanges';
/** The kept list of rejected changes: one joined it, or was taken off. */
export const REJECTED_KEY = deviceSettingsKey(REJECTED_SETTING);

/**
 * Every key whose change alters the settings document (`exportSettings`):
 * the desktop's watched file writes itself back after one of these, and
 * the settings code is re-read. Not the events or tasks keys — a sync
 * page must not rebuild the document.
 */
export const SETTINGS_DOCUMENT_KEYS: ReadonlyArray<string> = [
  ACCOUNTS_KEY,
  CALENDARS_KEY,
  TASKLISTS_KEY,
  deviceSettingsKey('birthdayReminderOverrides'),
  deviceSettingsKey('birthdayReminders'),
  deviceSettingsKey('eventNotifications'),
  deviceSettingsKey('importedVisibility'),
  deviceSettingsKey('mirrors'),
  deviceSettingsKey('newEvents'),
  deviceSettingsKey('taskNotifications'),
  deviceSettingsKey('timeZones'),
  deviceSettingsKey('viewPreferences'),
];

/** The on-device location geocode cache changed (a refresh landed, or it was cleared). */
export const LOCATION_GEO_KEY = 'locationGeo';

/** A sync_state row changed (a pass started or finished). */
export const SYNC_STATE_KEY = 'syncState';

export const eventsKey = (calendarId: string): string => `events:${calendarId}`;
