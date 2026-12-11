import type { Invitation, RsvpResponse } from '@calendar/core';
import { type ActionHandle, useAction } from './action.ts';
import { useBackendMutations } from './hooks.ts';

/**
 * Answering an invitation from a list of them (the iPhone's card, the
 * Mac's rail): the answer goes to the series for an occurrence, queued
 * like the event sheet's, and the invitation leaves the list once the
 * answer is stored. One answer at a time; a failure stays until the next.
 */
export const useAnswerInvitation = (): {
  readonly answer: (invitation: Invitation, response: RsvpResponse) => Promise<void>;
} & Pick<ActionHandle, 'busy' | 'error'> => {
  const { respondToEvent } = useBackendMutations();
  const action = useAction();
  return {
    answer: (invitation, response) =>
      action.run(() =>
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
