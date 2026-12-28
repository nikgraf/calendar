import type { Temporal } from '@calendar/core';

/**
 * The hour the day grid goes to for an invitation whose day was asked for
 * ("Show day", or its tapped notification), as it was asked for: the list
 * may hold another occurrence of it by then. The hour counts until the
 * calendar leaves that day, the card goes on (Back, an answer), the
 * invitation leaves the list, the time zone changes or an editor's draft
 * takes the grid along.
 * Kept longer, a grid that opens on another day would go to it, one that a
 * draft moved would go back to it, and a second "Show day" would not.
 */
export interface GridReveal {
  readonly asked:
    | {
        readonly day: Temporal.PlainDate;
        readonly invitation: string;
        /** Whether the list has had it: a notification can be tapped before. */
        readonly listed: boolean;
        readonly minute: number;
        readonly zone: string;
      }
    | undefined;
  /** How many hours were asked for: each is gone to, the same one again too. */
  readonly count: number;
  /** The focused draft the last render had. */
  readonly draft: string | undefined;
}

export type GridRevealEvent =
  /** What a render is about to draw: the days on screen, the focused draft if any, the invitations' keys. */
  | {
      readonly days: ReadonlyArray<Temporal.PlainDate>;
      readonly draft: string | undefined;
      readonly invitations: ReadonlyArray<string>;
      readonly kind: 'drawn';
      readonly zone: string;
    }
  /** The card went on from the invitation shown. */
  | { readonly kind: 'dropped' }
  /** A day asked for with its hour; none for an all-day invitation. */
  | {
      readonly day: Temporal.PlainDate;
      readonly invitation: string;
      readonly kind: 'show';
      readonly minute: number | undefined;
      readonly zone: string;
    };

export const NO_REVEAL: GridReveal = { asked: undefined, count: 0, draft: undefined };

type Asked = NonNullable<GridReveal['asked']>;
type Drawn = Extract<GridRevealEvent, { kind: 'drawn' }>;

/** What a render leaves of the hour asked for: the same object when nothing changed. */
const stillAsked = (asked: Asked, drawn: Drawn): Asked | undefined => {
  const listed = drawn.invitations.includes(asked.invitation);
  const left = !drawn.days.some((day) => day.equals(asked.day));
  if (left || drawn.zone !== asked.zone || (asked.listed && !listed)) {
    return undefined;
  }
  return listed === asked.listed ? asked : { ...asked, listed };
};

export const gridRevealReducer = (state: GridReveal, event: GridRevealEvent): GridReveal => {
  if (event.kind === 'show') {
    const { day, invitation, minute, zone } = event;
    return {
      asked: minute === undefined ? undefined : { day, invitation, listed: false, minute, zone },
      count: state.count + 1,
      draft: state.draft,
    };
  }
  const { asked } = state;
  if (event.kind === 'dropped') {
    return asked === undefined ? state : { ...state, asked: undefined };
  }
  // Only a draft that comes or changes: a day asked for over an editor on
  // its way out is gone to once that one's draft has left.
  const drafted = event.draft !== undefined && event.draft !== state.draft;
  const kept = drafted || asked === undefined ? undefined : stillAsked(asked, event);
  // The same state when nothing changed: this runs in every render.
  return kept === asked && event.draft === state.draft
    ? state
    : { asked: kept, count: state.count, draft: event.draft };
};
