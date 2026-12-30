import type { EventRecord } from '@calendar/core';
import { useEffect, useEffectEvent } from 'react';

/** An invitation's notification was tapped: the calendar shows that occurrence's day, with the card on it. */
export interface InvitationRequest {
  /** The stored event its answer goes to (the series' for an occurrence). */
  readonly answerEventId: string;
  /** The occurrence the notification is about, as stored now. */
  readonly event: EventRecord;
}

let pending: InvitationRequest | undefined;
const listeners = new Set<(request: InvitationRequest) => void>();

/**
 * Hands a tapped invitation to the calendar: at once when it is on
 * screen, else when it mounts (a launch from the notification reaches the
 * editor host before the calendar has read its settings). One at a time:
 * a later tap replaces one not yet taken.
 */
export const requestInvitation = (request: InvitationRequest): void => {
  if (listeners.size === 0) {
    pending = request;
    return;
  }
  for (const listener of listeners) {
    listener(request);
  }
};

/**
 * The request waiting, taken. A function of its own, not lines in the hook's
 * effect: there the React Compiler reads `pending` only after it is cleared.
 */
const takePending = (): InvitationRequest | undefined => {
  const waiting = pending;
  pending = undefined;
  return waiting;
};

/** The calendar's side: `onRequest` for the request waiting at mount, then for each tap. */
export const useInvitationRequests = (onRequest: (request: InvitationRequest) => void): void => {
  const handle = useEffectEvent(onRequest);
  useEffect(() => {
    const listener = (request: InvitationRequest) => handle(request);
    listeners.add(listener);
    const waiting = takePending();
    if (waiting) {
      listener(waiting);
    }
    return () => {
      listeners.delete(listener);
    };
  }, []);
};
