import { nextRequest, noRequests, type ThreadRequests, unscopeSearch } from './threadRequests.ts';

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
  /** The last phrase sent to be read, until its answer is in. */
  reading: number | undefined;
}

export const finderRequests = (context: FinderContext): FinderRequests => ({
  ...noRequests(),
  context,
  reading: undefined,
});

/** A request that reads a phrase into the constraints. */
export const beginReading = (requests: FinderRequests): number => {
  const mine = nextRequest(requests);
  requests.reading = mine;
  return mine;
};

/** A reading is over, however it ended; a later one is left alone. */
export const endReading = (requests: FinderRequests, mine: number): void => {
  if (requests.reading === mine) {
    requests.reading = undefined;
  }
};

/** What moving to another context lets go of (`moveFinderContext`). */
export type FinderDrop = 'nothing' | 'reading' | 'search' | 'slots';

/**
 * The context as it is now, and what goes with the old one: `nothing`
 * while it is the same; the `slots` on show, found under the old one; or
 * the `search` or the `reading` still out as well, whose answer no longer
 * lands. A phrase being read searches for nothing, so a new scope leaves
 * it to land. A new zone does not: "tomorrow" was read from the day it
 * was in the old one.
 */
export const moveFinderContext = (requests: FinderRequests, context: FinderContext): FinderDrop => {
  const { contextKey, timeZone } = requests.context;
  const sameZone = timeZone === context.timeZone;
  if (contextKey === context.contextKey && sameZone) {
    return 'nothing';
  }
  requests.context = context;
  if (unscopeSearch(requests)) {
    return 'search';
  }
  if (!sameZone && requests.reading === requests.latest) {
    nextRequest(requests);
    return 'reading';
  }
  return 'slots';
};

/** A phrase whose reading was let go of: the days it names are the old zone's. */
export const ZONE_MOVED = 'The time zone changed while reading — read it again.';

/**
 * What the finder says after a move. An error about the old context goes
 * with it; that a phrase is to be read again stays true through another
 * move, until something else is asked.
 */
export const errorAfterMove = (dropped: FinderDrop, error: string | null): string | null =>
  dropped === 'nothing' ? error : dropped === 'reading' || error === ZONE_MOVED ? ZONE_MOVED : null;
