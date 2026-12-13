import type { PlannedNotification, NotificationTarget } from '@calendar/core';
import {
  INVITATION_BUTTONS,
  type InvitationAnswer,
  NotificationSink,
  noopNotificationSink,
  type NotificationSinkShape,
} from '@calendar/sync';
import { Notification } from 'electron';
import { Effect, Layer, Stream } from 'effect';
import { makeNotificationTargets } from './notificationTargets.ts';
import { changes, type Handlers } from './host.ts';
import { mainWindowContents, showMainWindow } from './windows.ts';

/**
 * Local notifications on macOS (event reminders, birthdays, invitations): a plain
 * Electron Notification the moment one is due, while the app runs (there
 * is no login item yet). A click brings the window back — or opens one,
 * since the app keeps running after its last window closes — and an event
 * reminder's click opens that event there.
 * CALENDAR_NOTIFICATIONS=off (the e2e harness) swaps in the no-op sink so
 * a seeded event or birthday never posts a banner.
 */

/** A prompt left open this long counts as granted: unknown, so no nagging. */
const PERMISSION_WAIT = '60 seconds';

/**
 * Electron has no query for the notification authorization: macOS asks
 * on the first show(), then emits 'show' or 'failed'. So the first start
 * (and turning notifications back on) posts a confirmation, which
 * doubles as the permission ask.
 */
const ensurePermission = Effect.callback<boolean>((resume) => {
  if (!Notification.isSupported()) {
    resume(Effect.succeed(false));
    return;
  }
  const notification = new Notification({
    body: "You'll get reminders for events, tasks and birthdays while Solunivo is running.",
    title: 'Notifications are on',
  });
  notification.on('click', showMainWindow);
  notification.on('show', () => resume(Effect.succeed(true)));
  notification.on('failed', (_event, error) =>
    resume(
      Effect.as(Effect.logWarning('notifications: permission check failed', { error }), false),
    ),
  );
  notification.show();
}).pipe(Effect.timeoutOrElse({ duration: PERMISSION_WAIT, orElse: () => Effect.succeed(true) }));

let take: (() => void) | undefined;
const targets = makeNotificationTargets({
  push: () => take?.(),
  showWindow: showMainWindow,
});

export const registerNotificationIpc = () =>
  ({
    onNotificationOpen: (_, { client }) =>
      client.id !== mainWindowContents()?.id
        ? Stream.empty
        : changes<NotificationTarget>((emit) => {
            const receive = () => {
              const target = targets.take();
              if (target) {
                emit(target);
              }
            };
            take = receive;
            return () => {
              if (take === receive) {
                take = undefined;
              }
            };
          }, targets.take),
  }) satisfies Handlers;

/** What answers an invitation from its notification's buttons; set once the backend runs. */
let answerInvitation: ((answer: InvitationAnswer) => void) | undefined;

/**
 * Hands the invitation buttons' answers to the backend: queued like an
 * answer given in the inspector, then synced (`answerInvitations`).
 */
export const setInvitationAnswerHandler = (handler: (answer: InvitationAnswer) => void): void => {
  answerInvitation = handler;
};

/**
 * Notifications with buttons, held until they are answered or closed: a
 * notification Electron no longer references may never report its button.
 */
const awaitingAnswer = new Set<Notification>();

/**
 * An invitation's notification: Accept is its button, Maybe and Decline
 * its additional actions (macOS shows them on hover). A button answers
 * without bringing the window forward; a click opens the event as a
 * reminder's does. Only a signed app shows notifications at all.
 */
const invitationNotification = (
  planned: PlannedNotification,
  target: NonNullable<PlannedNotification['target']>,
) => {
  const notification = new Notification({
    actions: INVITATION_BUTTONS.map((button) => ({ text: button.label, type: 'button' })),
    body: planned.body,
    title: planned.title,
  });
  awaitingAnswer.add(notification);
  const release = () => awaitingAnswer.delete(notification);
  notification.on('action', (details) => {
    release();
    const button = INVITATION_BUTTONS[details.actionIndex];
    if (button && target.kind === 'event') {
      answerInvitation?.({ response: button.response, target });
    }
  });
  notification.on('close', release);
  notification.on('click', () => {
    release();
    targets.open(target);
  });
  return notification;
};

/** A reminder's or a birthday's notification: a click opens what it is about. */
const plainNotification = (planned: PlannedNotification) => {
  const notification = new Notification({ body: planned.body, title: planned.title });
  notification.on('click', () => targets.open(planned.target));
  return notification;
};

const desktopSink: NotificationSinkShape = {
  ensurePermission,
  kind: 'immediate',
  show: (planned) =>
    Effect.sync(() => {
      if (!Notification.isSupported()) {
        return;
      }
      const { target } = planned;
      const notification =
        target?.kind === 'event' && target.answerEventId !== undefined
          ? invitationNotification(planned, target)
          : plainNotification(planned);
      // Denied or revoked permission drops the banner; leave a trace.
      notification.on('failed', (_event, error) =>
        console.warn('local notification failed', error),
      );
      notification.show();
    }),
};

export const desktopNotificationSink: Layer.Layer<NotificationSink> = Layer.succeed(
  NotificationSink,
  process.env['CALENDAR_NOTIFICATIONS'] === 'off' ? noopNotificationSink : desktopSink,
);
