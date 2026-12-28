import type { Temporal } from '@calendar/core';

/**
 * The hour the day grid goes to for an invitation whose day was asked for
 * ("Show day", or its tapped notification), as it was asked for: the list
 * may hold another occurrence of it by then. The hour counts until the
 * calendar leaves that day, the invitation's card goes on (Back, an
 * answer) or an editor's draft takes the grid along.
 * Kept longer, a grid that opens on another day would go to it, one that a
 * draft moved would go back to it, and a second "Show day" would not.
 */
export interface GridReveal {
  readonly asked: { readonly day: Temporal.PlainDate; readonly minute: number } | undefined;
  /** How many hours were asked for: each is gone to, the same one again too. */
  readonly count: number;
  /** The focused draft the last render had. */
  readonly draft: string | undefined;
}

export type GridRevealEvent =
  /** What a render is about to draw: the days on screen, and the focused draft if any. */
  | {
      readonly days: ReadonlyArray<Temporal.PlainDate>;
      readonly draft: string | undefined;
      readonly kind: 'drawn';
    }
  /** The card went on from the invitation shown. */
  | { readonly kind: 'dropped' }
  /** A day asked for with its hour; none for an all-day invitation. */
  | {
      readonly day: Temporal.PlainDate;
      readonly kind: 'show';
      readonly minute: number | undefined;
    };

export const NO_REVEAL: GridReveal = { asked: undefined, count: 0, draft: undefined };

export const gridRevealReducer = (state: GridReveal, event: GridRevealEvent): GridReveal => {
  if (event.kind === 'show') {
    return {
      asked: event.minute === undefined ? undefined : { day: event.day, minute: event.minute },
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
  const left = asked !== undefined && !event.days.some((day) => day.equals(asked.day));
  const kept = drafted || left ? undefined : asked;
  // The same state when nothing changed: this runs in every render.
  return kept === asked && event.draft === state.draft
    ? state
    : { asked: kept, count: state.count, draft: event.draft };
};
