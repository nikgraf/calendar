import { type PlannedNotification, parseNotificationTarget } from '@calendar/core';
import {
  type DeliveredNotification,
  INVITATION_BUTTONS,
  NotificationSinkError,
  type NotificationSinkShape,
} from '@calendar/sync';
import { Clock, DateTime, Effect, Predicate } from 'effect';
import type {
  NotificationAction,
  NotificationHandler,
  NotificationPermissionsStatus,
  NotificationRequestInput,
} from 'expo-notifications';

type ExpoNotifications = typeof import('expo-notifications');

/** A delivered notification as the OS lists it: its request, with the payload the app gave it. */
export interface PresentedNotification {
  readonly request: {
    readonly content: { readonly data?: Record<string, unknown> | undefined };
    readonly identifier: string;
  };
}

/** The slice of expo-notifications the sink uses; faked in tests. */
export interface NotificationsModule {
  readonly cancelAllScheduledNotificationsAsync: () => Promise<void>;
  /** Removes one delivered notification from Notification Center. */
  readonly dismissNotificationAsync: (identifier: string) => Promise<void>;
  readonly getPermissionsAsync: () => Promise<
    Pick<NotificationPermissionsStatus, 'canAskAgain' | 'granted'>
  >;
  /** The delivered notifications still in Notification Center. */
  readonly getPresentedNotificationsAsync: () => Promise<ReadonlyArray<PresentedNotification>>;
  readonly requestPermissionsAsync: () => Promise<Pick<NotificationPermissionsStatus, 'granted'>>;
  readonly SchedulableTriggerInputTypes: Pick<
    ExpoNotifications['SchedulableTriggerInputTypes'],
    'DATE'
  >;
  readonly scheduleNotificationAsync: (request: NotificationRequestInput) => Promise<string>;
  readonly setNotificationCategoryAsync: (
    identifier: string,
    actions: Array<NotificationAction>,
  ) => Promise<unknown>;
  readonly setNotificationHandler: (handler: NotificationHandler | null) => void;
}

/**
 * The category an invitation's notification carries: its buttons answer
 * without opening the app (`modules/maytide-invitation-answers`, which
 * names the same category and buttons, keeps the answer for
 * `invitationAnswers.ts`).
 */
export const INVITATION_CATEGORY = 'maytide.invitation';

/** What the OS shows for a planned notification, and the payload read back later. */
const contentOf = (item: PlannedNotification): NotificationRequestInput['content'] => ({
  body: item.body,
  ...(item.target?.kind === 'event' && item.target.answerEventId !== undefined
    ? { categoryIdentifier: INVITATION_CATEGORY }
    : {}),
  // When a delivered one is done, and what a tap opens (dismissDelivered
  // and subscribeNotificationTaps read them back); `fireAt` tells which
  // delivery of the key this is (replaceSchedule).
  data: {
    ...(item.dismissAt === undefined ? {} : { dismissAt: item.dismissAt }),
    fireAt: item.fireAt,
    ...(item.target ? { target: item.target } : {}),
  },
  title: item.title,
});

/** A rejection of expo-notifications' as the sink's typed failure. */
const refused =
  (what: string) =>
  (cause: unknown): NotificationSinkError =>
    NotificationSinkError.make({ cause, message: `The OS did not ${what}.` });

/**
 * A reminder due this soon is shown now, not scheduled: expo-notifications
 * hands iOS the time left as an interval, which iOS refuses unless it is
 * greater than zero — and the pass that planned the reminder as still
 * ahead read the clock before its plans, its permission and the cancel.
 */
const DUE_NOW_MS = 1000;

const permission = <Value>(run: () => Promise<Value>) =>
  Effect.tryPromise({ catch: refused('ask for permission'), try: run });

/**
 * The iOS sink: the OS delivers pre-scheduled local notifications, so
 * event and birthday reminders arrive with the app closed. The scheduler
 * hands over the next batch whenever it changes and, every pass, has the
 * delivered reminders whose event is over dismissed; this sink only
 * translates. Built from the module's slice, apart from its `require`
 * (`notifications.ts`): expo-notifications registers its native module at
 * import time, so a test feeds this factory a fake instead.
 */
export const makeIosNotificationSink = (
  notifications: NotificationsModule,
): NotificationSinkShape => {
  // Registered with every start, before anything is shown: a category
  // the OS does not know shows no buttons. Decline is red, as iOS draws a
  // destructive choice. Failing leaves the notification without buttons.
  notifications
    .setNotificationCategoryAsync(
      INVITATION_CATEGORY,
      INVITATION_BUTTONS.map((button) => ({
        buttonTitle: button.label,
        identifier: button.id,
        options: { isDestructive: button.id === 'decline', opensAppToForeground: false },
      })),
    )
    .catch(() => undefined);
  // Banners in the foreground too: a reminder set for 09:00 should show
  // even while the calendar is open.
  notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
  });
  const schedule = (item: PlannedNotification, trigger: NotificationRequestInput['trigger']) =>
    Effect.tryPromise({
      catch: refused(trigger === null ? 'show the notification' : 'schedule the notifications'),
      try: () =>
        notifications.scheduleNotificationAsync({
          content: contentOf(item),
          identifier: item.key,
          trigger,
        }),
    }).pipe(Effect.asVoid);
  return {
    // The OS keeps the delivered list; each payload's deadline and target
    // are read back as OS data, never trusted, and the scheduler decides.
    dismissDelivered: <E>(
      shouldDismiss: (delivered: DeliveredNotification) => Effect.Effect<boolean, E>,
    ) =>
      Effect.gen(function* () {
        const presented = yield* Effect.tryPromise({
          catch: refused('read the delivered notifications'),
          try: () => notifications.getPresentedNotificationsAsync(),
        });
        for (const { request } of presented) {
          const dismissAt = request.content.data?.['dismissAt'];
          const delivered: DeliveredNotification = {
            dismissAt: Predicate.isNumber(dismissAt) ? dismissAt : undefined,
            key: request.identifier,
            target: parseNotificationTarget(request.content.data?.['target']),
          };
          if (yield* shouldDismiss(delivered)) {
            yield* Effect.tryPromise({
              catch: refused('dismiss a delivered notification'),
              try: () => notifications.dismissNotificationAsync(request.identifier),
            });
          }
        }
      }),
    ensurePermission: Effect.gen(function* () {
      const current = yield* permission(() => notifications.getPermissionsAsync());
      if (current.granted || !current.canAskAgain) {
        return current.granted;
      }
      return (yield* permission(() => notifications.requestPermissionsAsync())).granted;
    }).pipe(Effect.orElseSucceed(() => false)),
    kind: 'scheduled',
    // Now, outside the schedule (an invitation's): `cancelAll…` in a later
    // replaceSchedule leaves a delivered one alone.
    post: (item) => schedule(item, null),
    // A failure propagates: the scheduler must not remember a schedule
    // the OS never accepted. Identifiers are stable, so a retry after a
    // partial failure replaces rather than duplicates. One refusal does
    // not end the hand-over: the old set is cancelled by then, and the app
    // may be gone before another pass (a background refresh has only this
    // one), so every reminder the OS takes is handed over first.
    replaceSchedule: (planned) =>
      Effect.gen(function* () {
        const cancelledAt = yield* Clock.currentTimeMillis;
        yield* Effect.tryPromise({
          catch: refused('schedule the notifications'),
          try: () => notifications.cancelAllScheduledNotificationsAsync(),
        });
        let failure: NotificationSinkError | undefined;
        for (const item of planned) {
          const handOver = Effect.gen(function* () {
            if (item.fireAt - (yield* Clock.currentTimeMillis) >= DUE_NOW_MS) {
              return yield* schedule(item, {
                date: DateTime.toDateUtc(DateTime.makeUnsafe(item.fireAt)),
                type: notifications.SchedulableTriggerInputTypes.DATE,
              });
            }
            // iOS can suspend the app at any await here and let it go on
            // hours later. What came due before the cancel was the old
            // schedule's to deliver, and may have been cleared since.
            if (item.fireAt <= cancelledAt) {
              return;
            }
            // Its moment came during the hand-over. The cancelled request
            // either fired just before the cancel or never will: shown now
            // unless the OS already shows this delivery. When iOS will not
            // say, twice is better than never.
            const presented = yield* Effect.tryPromise({
              catch: refused('read the delivered notifications'),
              try: () => notifications.getPresentedNotificationsAsync(),
            }).pipe(Effect.orElseSucceed((): ReadonlyArray<PresentedNotification> => []));
            const delivered = presented.some(
              ({ request }) =>
                request.identifier === item.key && request.content.data?.['fireAt'] === item.fireAt,
            );
            // Over by now (read after the wait for iOS): not worth showing.
            const over = (yield* Clock.currentTimeMillis) >= item.expiresAt;
            if (!delivered && !over) {
              yield* schedule(item, null);
            }
          });
          const error = yield* Effect.match(handOver, {
            onFailure: (cause) => cause,
            onSuccess: () => undefined,
          });
          failure ??= error;
        }
        if (failure !== undefined) {
          return yield* failure;
        }
      }),
  };
};
