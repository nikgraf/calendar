import { type NotificationTarget, parseNotificationTarget } from '@calendar/core';
import { NotificationSink, noopNotificationSink } from '@calendar/sync';
import { Layer } from 'effect';
import { makeIosNotificationSink } from './notificationSink.ts';

/**
 * Event and birthday reminders on iOS: the OS delivers pre-scheduled
 * local notifications, so they arrive with the app closed, and a
 * delivered event reminder is dismissed once the event is over
 * (`notificationSink.ts`).
 *
 * Loaded with `require` in a try/catch, like the speech and contacts
 * modules: expo-notifications registers its native module at import
 * time and a dev client built before the dependency existed would crash
 * at launch — the OTA preview path ships exactly such binaries. Without
 * the module the app simply has no notification path.
 */
const load = () => {
  try {
    // eslint-disable-next-line typescript/no-require-imports -- deliberate: see above
    return require('expo-notifications');
  } catch {
    return undefined;
  }
};

/**
 * `EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off` (inlined at bundle time; CI's
 * e2e bundle sets it) leaves expo-notifications out, like the desktop's
 * `CALENDAR_NOTIFICATIONS=off`: the noop sink answers every permission
 * ask itself, so no flow meets the iOS alert — a fixture task due today
 * would otherwise schedule one on any run before its time.
 */
const native = process.env['EXPO_PUBLIC_CALENDAR_NOTIFICATIONS'] === 'off' ? undefined : load();

export const iosNotificationSink: Layer.Layer<NotificationSink> = Layer.succeed(
  NotificationSink,
  native ? makeIosNotificationSink(native) : noopNotificationSink,
);

/** Responses already acted on: the launch response can arrive twice (listener and last response). */
const handled = new Set<string>();

/**
 * Calls `listener` with the target of every notification the user taps —
 * the one that launched the app too — once each.
 */
export const subscribeNotificationTaps = (
  listener: (target: NotificationTarget) => void,
): (() => void) => {
  const notifications = native;
  if (!notifications) {
    return () => {};
  }
  const take = (response: import('expo-notifications').NotificationResponse | null) => {
    if (!response || response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) {
      return;
    }
    const { date, request } = response.notification;
    const id = `${request.identifier}@${String(date)}`;
    if (handled.has(id)) {
      return;
    }
    handled.add(id);
    const target = parseNotificationTarget(request.content.data?.['target']);
    if (target) {
      listener(target);
    }
  };
  const subscription = notifications.addNotificationResponseReceivedListener(take);
  take(notifications.getLastNotificationResponse());
  notifications.clearLastNotificationResponse();
  return () => subscription.remove();
};

/**
 * Calls `listener` whenever a notification's button (not the
 * notification itself) is pressed while the JavaScript runs: the answer
 * the native side kept for it can be sent at once (`invitationAnswers.ts`).
 */
export const subscribeNotificationButtons = (listener: () => void): (() => void) => {
  const notifications = native;
  if (!notifications) {
    return () => {};
  }
  const subscription = notifications.addNotificationResponseReceivedListener((response) => {
    if (response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) {
      listener();
    }
  });
  return () => subscription.remove();
};

export type NotificationPermission = 'denied' | 'granted' | 'undetermined' | 'unavailable';

/** What iOS allows now, without asking: a denial only the Settings app can undo. */
export const notificationPermission = async (): Promise<NotificationPermission> => {
  if (!native) {
    return 'unavailable';
  }
  try {
    const current = await native.getPermissionsAsync();
    return current.granted ? 'granted' : current.status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'unavailable';
  }
};
