/**
 * Single source for the OAuth scopes both platforms request — they drifted
 * as two hardcoded copies before. Changing this list forces re-consent for
 * existing accounts on their next sign-in (both platforms already send
 * prompt=consent, and addAccount's email-keyed upsert upgrades an account
 * in place).
 */
export const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
/** People API: saved contacts (people.connections.list). */
export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
/** People API: "other contacts" — people you've emailed (otherContacts.list). */
export const OTHER_CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.other.readonly';
export const CONTACTS_SCOPES: ReadonlyArray<string> = [CONTACTS_SCOPE, OTHER_CONTACTS_SCOPE];
/** Both contacts scopes granted — the typeahead needs the pair to be useful. */
export const grantsContacts = (scopes: ReadonlyArray<string>): boolean =>
  CONTACTS_SCOPES.every((scope) => scopes.includes(scope));

/**
 * Everything the app does with calendars: read them, write their events,
 * create, rename, recolor, delete and unsubscribe from them. One scope for
 * all of it (docs/decisions.md): the narrower ones stop at the calendars
 * the app made itself. It would also allow sharing changes; the app makes
 * none.
 */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
/**
 * Whether the account may create, rename, recolor and delete calendars. An
 * account signed in before the app asked for `CALENDAR_SCOPE` may not until
 * it signs in again.
 */
export const grantsCalendarManagement = (scopes: ReadonlyArray<string>): boolean =>
  scopes.includes(CALENDAR_SCOPE);

export const GOOGLE_SCOPES: ReadonlyArray<string> = [
  'openid',
  'email',
  'profile',
  CALENDAR_SCOPE,
  TASKS_SCOPE,
  ...CONTACTS_SCOPES,
];

/**
 * The scopes a sign-in asks for. Google Calendar, Tasks and Contacts share
 * one sign-in: the setup's Tasks and Contacts checkboxes only decide what
 * is on the consent screen (`tasks: false` leaves the tasks scope out,
 * `contacts: false` both contacts scopes), and the app derives
 * `tasksEnabled` and `contactsEnabled` from what was granted either way.
 * Signing in again asks for all of it and upgrades the account in place.
 */
export const googleScopes = ({
  contacts,
  tasks,
}: {
  readonly contacts: boolean;
  readonly tasks: boolean;
}): ReadonlyArray<string> =>
  GOOGLE_SCOPES.filter(
    (scope) => (tasks || scope !== TASKS_SCOPE) && (contacts || !CONTACTS_SCOPES.includes(scope)),
  );
