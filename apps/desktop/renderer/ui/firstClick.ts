import type { MouseEvent } from 'react';

// macOS spends the first click on a window behind another app on bringing it
// forward: the page hears only the second, which still says it is one.
let cameForward = true;
let pressCameForward = false;

/** Notes which press is the first since the window came forward. Once per window, as it loads. */
export const watchPresses = (page: Pick<EventTarget, 'addEventListener'>): void => {
  page.addEventListener('blur', () => {
    cameForward = true;
  });
  page.addEventListener(
    'pointerdown',
    () => {
      pressCameForward = cameForward;
      cameForward = false;
    },
    true,
  );
};

/** Whether a press or a click is the second (or a later one) of a double click whose first the page heard. */
export const isRepeatedClick = ({ detail }: Pick<MouseEvent, 'detail'>): boolean =>
  detail > 1 && !pressCameForward;

/**
 * A click handler that ignores the second click of a double click: for a
 * button whose first click can bring another one under the pointer, which
 * the second would press unread. A key press counts as a first click. The
 * second click on a window behind another app does not: some of these
 * buttons approve or discard, and take a click of their own.
 */
export const firstClick =
  (run: () => void) =>
  (click: Pick<MouseEvent, 'detail'>): void => {
    if (click.detail <= 1) {
      run();
    }
  };

/**
 * The same for everything inside an element, as its `onClickCapture`, bar
 * that second click on a window behind, which counts as a first: for
 * a part of a view that moves up as a click takes something above it
 * away, so that the second click would press whatever came up.
 */
export const firstClicksOnly = (click: Pick<MouseEvent, 'detail' | 'stopPropagation'>): void => {
  if (isRepeatedClick(click)) {
    click.stopPropagation();
  }
};
