import { useEffect, useState } from 'react';

/**
 * Who chose the timed grid's scroll position last: the person (a press, a
 * key or a wheel anywhere in the window) or the code (the grid's opening
 * scroll, a search result's reveal). While it was the person, the grid
 * holds still as the all-day lane changes (`usePinnedLane`). After code
 * scrolled it to an offset, every change of the lane scrolls it there
 * again, so the hour it chose stays at the grid's top below the lane: the
 * lane fills in as the new days' data arrives, after the scroll, and an
 * offset past the end of the range is reachable once the lane has grown.
 */
export interface GridAnchor {
  /** Code scrolls the grid to `scrollTop`: keep it there as the lane changes. */
  readonly byCode: (scrollTop: number) => void;
  /** The person did something: hold the grid still. */
  readonly byPerson: () => void;
  /** The offset the code chose, or `null` while the person holds the grid. */
  readonly codeTop: () => number | null;
}

const PERSON_INPUT = ['keydown', 'pointerdown', 'wheel'] as const;

/** The window's grid anchor, for the scroller of the same lifetime. */
export const useGridAnchor = (): GridAnchor => {
  const [anchor] = useState((): GridAnchor => {
    let chosen: number | null = null;
    return {
      byCode: (scrollTop) => {
        chosen = scrollTop;
      },
      byPerson: () => {
        chosen = null;
      },
      codeTop: () => chosen,
    };
  });
  useEffect(() => {
    // Capturing: a press whose handler goes on to scroll by code (a search
    // result) counts before that handler hands the grid to the code.
    for (const type of PERSON_INPUT) {
      window.addEventListener(type, anchor.byPerson, { capture: true, passive: true });
    }
    return () => {
      for (const type of PERSON_INPUT) {
        window.removeEventListener(type, anchor.byPerson, { capture: true });
      }
    };
  }, [anchor]);
  return anchor;
};
