import type { Invitation, RsvpResponse } from '@calendar/core';
import { type ActionHandle, useAction } from './action.ts';
import { useBackendMutations } from './hooks.ts';

/**
 * How long the answers stay off once one is stored. The next invitation
 * comes up where the answered one was, and the second tap of a double tap
 * would answer it unread. The Mac also asks the click itself
 * (`firstClick`), as a double click there can be set slower than this.
 */
export const NEXT_ANSWER_MS = 500;

/** Over once a second tap can no longer belong to an answer given now. */
export const secondTapOver = (): Promise<void> =>
  new Promise((over) => {
    setTimeout(over, NEXT_ANSWER_MS);
  });

/**
 * Sends one answer through `run` (a `useAction`'s) and says whether it was
 * stored, as soon as it is; the run itself goes on for `NEXT_ANSWER_MS`.
 * An answer turned away because one is under way was not stored.
 */
export const runAnswer = (
  run: ActionHandle['run'],
  send: () => Promise<unknown>,
): Promise<boolean> =>
  new Promise((resolve) => {
    void run(async () => {
      await send();
      resolve(true);
      await secondTapOver();
    }).then(() => resolve(false));
  });

/**
 * Answering an invitation from a list of them (the iPhone's card, the
 * Mac's rail): the answer goes to the series for an occurrence, queued
 * like the event sheet's, and the invitation leaves the list once the
 * answer is stored. One answer at a time, and none for a moment after
 * (`NEXT_ANSWER_MS`); a failure stays until the next.
 * `answer` says whether the answer was stored, so a list moves on only then.
 */
export const useAnswerInvitation = (): {
  readonly answer: (invitation: Invitation, response: RsvpResponse) => Promise<boolean>;
} & Pick<ActionHandle, 'busy' | 'error'> => {
  const { respondToEvent } = useBackendMutations();
  const action = useAction();
  return {
    answer: (invitation, response) =>
      runAnswer(action.run, () =>
        respondToEvent({
          accountId: invitation.event.accountId,
          calendarId: invitation.event.calendarId,
          eventId: invitation.answerEventId,
          response,
        }),
      ),
    busy: action.busy,
    error: action.error,
  };
};
