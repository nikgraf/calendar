import type { KeyboardEvent } from 'react';

/** Enter or Space on an element that acts as a button (`role="button"`) presses it. */
export const pressOn = (press: () => void) => (keyEvent: KeyboardEvent) => {
  if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    press();
  }
};
