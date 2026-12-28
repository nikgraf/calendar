/**
 * Human-readable permission states for the native bridges. Desktop
 * had these as two STATUS_COPY tables; iOS showed the raw enum in its
 * Diagnostics card ("reminders: notDetermined"). `settingsPath` is where
 * the platform keeps the toggle: "System Settings › Privacy & Security"
 * on macOS, "Settings › Privacy & Security" on iOS.
 */
export const remindersStatusCopy = (status: string, settingsPath: string): string => {
  switch (status) {
    case 'denied':
      return `Access denied — allow Maytide under ${settingsPath} › Reminders.`;
    case 'fullAccess':
      return 'Access granted.';
    case 'notDetermined':
      return 'Not asked yet.';
    case 'restricted':
      return 'Restricted by a device policy.';
    case 'unavailable':
      return 'Unavailable in this build.';
    case 'writeOnly':
      return `Write-only access — allow full access under ${settingsPath} › Reminders to show them.`;
    default:
      return status;
  }
};

export const contactsStatusCopy = (status: string, settingsPath: string): string => {
  switch (status) {
    case 'authorized':
      return 'Access granted — people from your address book appear as you type an invitee.';
    case 'denied':
      return `Access denied — allow Maytide under ${settingsPath} › Contacts.`;
    case 'limited':
      return 'Partial access granted.';
    case 'notDetermined':
      return 'Not asked yet.';
    case 'restricted':
      return 'Restricted by a device policy.';
    case 'unavailable':
      return 'Unavailable in this build.';
    default:
      return status;
  }
};

export const appleCalendarStatusCopy = (status: string, settingsPath: string): string => {
  switch (status) {
    case 'denied':
      return `Access denied — allow Maytide under ${settingsPath} › Calendars.`;
    case 'fullAccess':
      return 'Access granted.';
    case 'notDetermined':
      return 'Not asked yet.';
    case 'restricted':
      return 'Restricted by a device policy.';
    case 'unavailable':
      return 'Unavailable in this build.';
    case 'writeOnly':
      return `Add-only access — allow full access under ${settingsPath} › Calendars to show them.`;
    default:
      return status;
  }
};

/**
 * What a Google sign-in asks for, in the setup's words: Calendar always,
 * Tasks and Contacts when their boxes are ticked.
 */
export const googleAsksCopy = ({
  contacts,
  tasks,
}: {
  readonly contacts: boolean;
  readonly tasks: boolean;
}): string => {
  if (contacts && tasks) {
    return 'Calendar, Tasks and Contacts';
  }
  if (tasks) {
    return 'Calendar and Tasks';
  }
  return contacts ? 'Calendar and Contacts' : 'Calendar';
};
