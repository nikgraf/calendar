import {
  type EventNotificationTarget,
  failureText,
  parseNotificationTarget,
  type RsvpResponse,
} from '@calendar/core';
import { type Duration, Effect, Option } from 'effect';
import { LocalNotifications } from './localNotifications.ts';
import { EventMutations } from './mutations.ts';
import { SyncEngine } from './engine.ts';

/** An invitation notification's buttons, in the order they show. */
export const INVITATION_BUTTONS: ReadonlyArray<{
  /** The button's identifier, as the notification carries it. */
  readonly id: string;
  readonly label: string;
  readonly response: RsvpResponse;
}> = [
  { id: 'accept', label: 'Accept', response: 'accepted' },
  { id: 'maybe', label: 'Maybe', response: 'tentative' },
  { id: 'decline', label: 'Decline', response: 'declined' },
];

/** An answer given with a notification's button. */
export interface InvitationAnswer {
  readonly response: RsvpResponse;
  readonly target: EventNotificationTarget;
}

/**
 * A button's answer from what the OS hands back: its identifier and the
 * notification's target, read as data. Undefined for anything else — a
 * tap on the notification itself, a notification that is no invitation's.
 */
export const readInvitationAnswer = (
  buttonId: string,
  target: unknown,
): InvitationAnswer | undefined => {
  const button = INVITATION_BUTTONS.find((candidate) => candidate.id === buttonId);
  const parsed = parseNotificationTarget(target);
  return button && parsed?.kind === 'event' && parsed.answerEventId !== undefined
    ? { response: button.response, target: parsed }
    : undefined;
};

/**
 * Answers given with a notification's buttons, outside the app: each is
 * queued as the event sheet queues one (`respondToEvent`, the series' for
 * an occurrence), then sent within `pushBudget` — the OS may soon suspend
 * an app woken for it; what does not go out waits in the queue for the
 * next sync — and the notification pass clears the notifications they
 * answered. Never fails: an answer that cannot be queued (the event is
 * gone) is logged and dropped.
 */
export const answerInvitations = (
  answers: ReadonlyArray<InvitationAnswer>,
  pushBudget: Duration.Input,
): Effect.Effect<void, never, EventMutations | LocalNotifications | SyncEngine> =>
  Effect.gen(function* () {
    if (answers.length === 0) {
      return;
    }
    const mutations = yield* EventMutations;
    for (const { response, target } of answers) {
      yield* mutations
        .respondToEvent({
          accountId: target.accountId,
          calendarId: target.calendarId,
          eventId: target.answerEventId ?? target.eventId,
          response,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('invitation answer from a notification not queued', {
              cause: failureText(cause),
            }),
          ),
        );
    }
    const engine = yield* SyncEngine;
    const pushed = yield* Effect.timeoutOption(engine.syncNow, pushBudget).pipe(
      Effect.catchCause(() => Effect.succeedSome(undefined)),
    );
    if (Option.isNone(pushed)) {
      yield* Effect.logWarning('invitation answers: the sync exceeded its budget');
    }
    yield* (yield* LocalNotifications).run;
  });
