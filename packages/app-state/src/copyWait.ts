/**
 * A copy of an entry an answer found (`askActCopy`): the entry's own
 * day, and the day the copy waits on for one of its own (today). While
 * it waits, a stretch said of the entry ("two weeks after that") counts
 * from the entry's day (`turnDraftOf`).
 */
export interface CopyWait {
  readonly day: string;
  readonly waits: string;
}

/**
 * The wait after a turn or an edit by hand: it ends once either gives
 * the copy a day, the day it waits on too where the words said it
 * ("today"), and a later move back to that day does not start it again.
 * The bench's threads (`applyResult`) keep the same rule, with the tuned
 * arm's `saidDay` asked as the app asks it; the plain arm's answers
 * write a day on every turn, so there only a move ends the wait.
 */
export const copyAfterTurn = (
  copyOf: CopyWait | undefined,
  { date, saidDay }: { readonly date: string; readonly saidDay: boolean },
): CopyWait | undefined =>
  copyOf === undefined || saidDay || date !== copyOf.waits ? undefined : copyOf;
