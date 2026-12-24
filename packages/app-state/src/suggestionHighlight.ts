/**
 * The suggestion row that is tinted, which is the one Enter takes: the
 * row pointed at, or the last one when the list has become shorter since;
 * -1 for none, while the rows belong to an earlier query or there are none.
 */
export const shownHighlight = ({
  count,
  pointed,
  stale,
}: {
  /** Rows on screen. */
  readonly count: number;
  /** The row last pointed at with the arrows or the mouse; -1 for none. */
  readonly pointed: number;
  readonly stale: boolean;
}): number => (stale ? -1 : Math.min(pointed, count - 1));

/** The row an arrow key moves to, around the ends; from none, the first or the last. */
export const movedHighlight = (highlight: number, delta: 1 | -1, count: number): number =>
  highlight === -1 && delta === -1 ? count - 1 : (highlight + delta + count) % count;
