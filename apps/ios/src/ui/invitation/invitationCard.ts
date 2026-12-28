import { type Invitation, invitationKey, type Temporal } from '@calendar/core';

/**
 * What the calendar's invitation card shows: one invitation (the one
 * named, else the soonest), all of them, or one whose day the calendar
 * went to (`shown`), drawn short there and with the way back. `hour`
 * counts the times that one's hour was asked for, for the grid to scroll
 * there on each; 0 once the calendar has gone on to something else.
 */
export type CardMode =
  | { readonly kind: 'all' }
  | { readonly key: string | undefined; readonly kind: 'one' }
  | {
      readonly from: Temporal.PlainDate;
      readonly hour: number;
      readonly key: string;
      readonly kind: 'shown';
    };

export type CardEvent =
  /** An answer went out: the next invitation, in full. */
  | { readonly kind: 'answered' }
  /** Back from the shown day: that invitation again, in full. */
  | { readonly kind: 'back' }
  /** "See all" closed. */
  | { readonly kind: 'done' }
  /** The calendar went on, to another day or a draft: the shown one's hour is no longer asked for. */
  | { readonly kind: 'left' }
  /** The count tapped: the invitation after the current one, round to the first. */
  | { readonly keys: ReadonlyArray<string>; readonly kind: 'next' }
  | { readonly kind: 'seeAll' }
  /** "Show day", or a tapped notification: its day, from the day on screen. */
  | { readonly from: Temporal.PlainDate; readonly key: string; readonly kind: 'show' };

export const INITIAL_CARD: CardMode = { key: undefined, kind: 'one' };

const keyOf = (mode: CardMode): string | undefined => (mode.kind === 'all' ? undefined : mode.key);

export const cardReducer = (mode: CardMode, event: CardEvent): CardMode => {
  switch (event.kind) {
    case 'answered':
    case 'done':
      return INITIAL_CARD;
    case 'back':
      return { key: keyOf(mode), kind: 'one' };
    case 'left':
      return mode.kind === 'shown' && mode.hour > 0 ? { ...mode, hour: 0 } : mode;
    case 'next': {
      const at = event.keys.indexOf(keyOf(mode) ?? event.keys[0] ?? '');
      return { key: event.keys[(at + 1) % Math.max(event.keys.length, 1)], kind: 'one' };
    }
    case 'seeAll':
      return { kind: 'all' };
    case 'show':
      // Shown from a day already shown for another: the way back stays the first day.
      return {
        from: mode.kind === 'shown' ? mode.from : event.from,
        hour: mode.kind === 'shown' ? mode.hour + 1 : 1,
        key: event.key,
        kind: 'shown',
      };
  }
};

/** The invitation the card is about: the one named while it still awaits a reply, else the soonest. */
export const currentInvitation = (
  mode: CardMode,
  invitations: ReadonlyArray<Invitation>,
): Invitation | undefined => {
  const key = keyOf(mode);
  return invitations.find((invitation) => invitationKey(invitation) === key) ?? invitations[0];
};

/** The invitation whose hour the grid goes to, while it is asked for (`hour`). */
export const askedInvitation = (
  mode: CardMode,
  invitations: ReadonlyArray<Invitation>,
): Invitation | undefined =>
  mode.kind === 'shown' && mode.hour > 0
    ? invitations.find((invitation) => invitationKey(invitation) === mode.key)
    : undefined;
