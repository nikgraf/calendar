import type { AnchorRect } from '../ui/popoverPlacement.ts';

/** The least of a block that must show for a popover to point at it, in px. */
const MIN_SHOWN = 8;

/** The part of `rect` inside `clip`, or null when less than `MIN_SHOWN` of it is. */
export const clipRect = (rect: AnchorRect, clip: AnchorRect): AnchorRect | null => {
  const shown = {
    bottom: Math.min(rect.bottom, clip.bottom),
    left: Math.max(rect.left, clip.left),
    right: Math.min(rect.right, clip.right),
    top: Math.max(rect.top, clip.top),
  };
  return shown.bottom - shown.top >= MIN_SHOWN && shown.right - shown.left >= MIN_SHOWN
    ? shown
    : null;
};

/** What of an element its scrolling ancestors leave on show. */
const shownRect = (element: Element): AnchorRect | null => {
  let shown: AnchorRect | null = element.getBoundingClientRect();
  for (let parent = element.parentElement; shown && parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (overflowX !== 'visible' || overflowY !== 'visible') {
      shown = clipRect(shown, parent.getBoundingClientRect());
    }
  }
  return shown;
};

/**
 * The selected event's block as the grid shows it now (`data-selected`:
 * the week's blocks, the all-day lane's bars, the month's chips), for a
 * popover to open beside. The first piece on show, of an event drawn in
 * several; null when none is: the event is scrolled away, in another
 * week, or was opened from search.
 */
export const selectedBlockRect = (): AnchorRect | null => {
  for (const block of document.querySelectorAll('[data-selected]')) {
    const shown = shownRect(block);
    if (shown) {
      return shown;
    }
  }
  return null;
};
