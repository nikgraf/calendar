/** The line under a notification setting macOS lets nothing through for. */
export const NOTIFICATIONS_BLOCKED =
  'Notifications are off — allow Maytide in System Settings › Notifications.';

/**
 * What a notification section says once a save is back. The Mac asks macOS
 * only as a switch turns on and answers any other save with "granted"
 * (`applyWithPermission`), so such a save takes back an older failure but
 * leaves a refusal standing while anything is still switched on.
 */
export const noticeAfterSave = (
  notice: string | null,
  save: {
    /** The save turned a switch on, so its answer is macOS's own. */
    readonly asked: boolean;
    readonly granted: boolean;
    /** Something in the section still notifies after the save. */
    readonly on: boolean;
  },
): string | null => {
  if (!save.granted) {
    return NOTIFICATIONS_BLOCKED;
  }
  return notice === NOTIFICATIONS_BLOCKED && save.on && !save.asked ? notice : null;
};
