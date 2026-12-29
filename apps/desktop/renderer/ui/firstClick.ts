import type { MouseEvent } from 'react';

/**
 * A click handler that ignores the second click of a double click: for a
 * button whose first click can bring another one under the pointer, which
 * the second would press unread. A key press counts as a first click.
 */
export const firstClick =
  (run: () => void) =>
  (click: Pick<MouseEvent, 'detail'>): void => {
    if (click.detail <= 1) {
      run();
    }
  };

/**
 * The same for everything inside an element, as its `onClickCapture`: for
 * a part of a view that moves up as a click takes something above it
 * away, so that the second click would press whatever came up.
 */
export const firstClicksOnly = (click: Pick<MouseEvent, 'detail' | 'stopPropagation'>): void => {
  if (click.detail > 1) {
    click.stopPropagation();
  }
};
