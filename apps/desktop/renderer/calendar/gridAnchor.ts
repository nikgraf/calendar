import { useEffect, useState } from 'react';

/**
 * Who chose the timed grid's scroll position last: the person (a press, a
 * key or a wheel anywhere in the window) or the code (the grid's opening
 * scroll, a search result's reveal). While it was the person, the grid
 * holds still as the all-day lane changes (`usePinnedLane`). After code
 * scrolled it to an hour, a lane that changes moves the grid with it
 * instead, so that hour stays where the code put it below the lane: the
 * lane fills in as the new days' data arrives, after the scroll.
 */
export interface GridAnchor {
  /** Code scrolled the grid to an hour: keep it there under the lane. */
  readonly byCode: () => void;
  /** The person did something: hold the grid still. */
  readonly byPerson: () => void;
  /** Whether the grid holds still as the lane changes. */
  readonly held: () => boolean;
}

const PERSON_INPUT = ['keydown', 'pointerdown', 'wheel'] as const;

/** The window's grid anchor, for the scroller of the same lifetime. */
export const useGridAnchor = (): GridAnchor => {
  const [anchor] = useState((): GridAnchor => {
    let person = false;
    return {
      byCode: () => {
        person = false;
      },
      byPerson: () => {
        person = true;
      },
      held: () => person,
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
