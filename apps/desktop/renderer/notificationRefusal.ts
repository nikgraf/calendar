import { useSyncExternalStore } from 'react';

/** The line under a notification setting macOS lets nothing through for. */
export const NOTIFICATIONS_BLOCKED =
  'Notifications are off — allow Maytide in System Settings › Notifications.';

/**
 * Whether macOS refused notifications when a switch in this window last
 * asked, for every section on screen here: it allows or refuses them for
 * the app, not for one kind. Forgotten once no section is left, as nothing
 * tells the Mac of a change in System Settings: one that opens later
 * starts without an old answer.
 */
let refused = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      refused = false;
    }
  };
};

export const useNotificationsRefused = (): boolean =>
  useSyncExternalStore(subscribe, () => refused);

/**
 * Takes in a notification setting's answer. The Mac asks macOS only as a
 * switch turns on (`asked`) and answers any other save with "granted"
 * (`applyWithPermission`), which says nothing about macOS. macOS's
 * question can outlast the sections: with none left, nothing is kept.
 */
export const hearPermission = (answer: {
  readonly asked: boolean;
  readonly granted: boolean;
}): void => {
  if (listeners.size === 0 || (!answer.asked && answer.granted)) {
    return;
  }
  refused = !answer.granted;
  for (const listener of listeners) {
    listener();
  }
};
