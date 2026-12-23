/**
 * What a draft thread asks of the Assistant, by number: which turn is the
 * latest, whether it searches for free time, and which search a change of
 * scope let go of. An older turn may still be out after a later one began
 * (dictation takes a phrase back and sends it grown), so everything here
 * is told from the numbers, not from what has ended. The form's "Find a
 * time" counts its searches and readings the same way (`finderRequests.ts`).
 */
export interface ThreadRequests {
  /** The newest request; whatever lets an answer go moves it on. */
  latest: number;
  /** The last search for free slots, until it ends. A later request may have overtaken it. */
  searching: number | undefined;
  /** The search a change of scope let go of last. */
  unscoped: number | undefined;
}

export const noRequests = (): ThreadRequests => ({
  latest: 0,
  searching: undefined,
  unscoped: undefined,
});

/** Overtakes whatever is out: its answer no longer lands. Answers the new request's number. */
export const nextRequest = (requests: ThreadRequests): number => {
  requests.latest += 1;
  return requests.latest;
};

/** A request that searches for free slots. */
export const beginSearch = (requests: ThreadRequests): number => {
  const mine = nextRequest(requests);
  requests.searching = mine;
  return mine;
};

/** A search is over, however it ended; a later one is left alone. */
export const endSearch = (requests: ThreadRequests, mine: number): void => {
  if (requests.searching === mine) {
    requests.searching = undefined;
  }
};

/**
 * What is searched for changed: the search is let go of, if it is what the
 * thread waits for, and the answer says whether it was. An older search
 * still out does not count: the phrase that overtook it searches for
 * nothing, and is still to land.
 */
export const unscopeSearch = (requests: ThreadRequests): boolean => {
  if (requests.searching !== requests.latest) {
    return false;
  }
  requests.unscoped = requests.searching;
  nextRequest(requests);
  return true;
};
