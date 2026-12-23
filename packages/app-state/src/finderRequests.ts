import { noRequests, type ThreadRequests, unscopeSearch } from './threadRequests.ts';

/** What free slots are found under, beside the finder's own constraints. */
export interface FinderContext {
  /** Names the rows that are not busy time (`useFindTimeModel`'s `contextKey`). */
  readonly contextKey: string | undefined;
  /** The zone a slot's day and times are in. */
  readonly timeZone: string;
}

/** What "Find a time" asks, by number, and the context it asks in. */
export interface FinderRequests extends ThreadRequests {
  context: FinderContext;
}

export const finderRequests = (context: FinderContext): FinderRequests => ({
  ...noRequests(),
  context,
});

/**
 * The context as it is now, and what goes with the old one: `nothing`
 * while it is the same; the `slots` on show, found under the old one; or
 * the `search` still out as well, whose answer no longer lands. A phrase
 * being read searches for nothing, so it is still to land.
 */
export const moveFinderContext = (
  requests: FinderRequests,
  context: FinderContext,
): 'nothing' | 'search' | 'slots' => {
  const { contextKey, timeZone } = requests.context;
  if (contextKey === context.contextKey && timeZone === context.timeZone) {
    return 'nothing';
  }
  requests.context = context;
  return unscopeSearch(requests) ? 'search' : 'slots';
};
