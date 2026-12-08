import type { AppUpdateState } from '@calendar/core';
import { useSyncExternalStore } from 'react';

/**
 * The app's update of itself as this window sees it (electron/updater/):
 * followed over `onUpdate` from the first window that asks.
 */

let state: AppUpdateState | undefined;
const listeners = new Set<() => void>();
let following = false;

const follow = () => {
  if (following) {
    return;
  }
  following = true;
  window.calendarBridge.onUpdate((next) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  });
};

const subscribe = (listener: () => void) => {
  follow();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Where the app's update stands; undefined until main has answered. */
export const useAppUpdateState = (): AppUpdateState | undefined =>
  useSyncExternalStore(subscribe, () => state);
