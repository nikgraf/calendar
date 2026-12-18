import type { AnchorRect } from '../ui/popoverPlacement.ts';

/** The least of a block that must show for a popover to point at it, in px. */
const MIN_SHOWN = 8;

/** Whether enough of a side shows: `MIN_SHOWN` of it, or all of a side shorter than that (a long event drawn as a thin line). */
const enough = (shown: number, whole: number): boolean =>
  whole > 0 && shown >= Math.min(MIN_SHOWN, whole);

/** The part of `rect` inside `clip`, or null when too little of it is (`enough`). */
export const clipRect = (rect: AnchorRect, clip: AnchorRect): AnchorRect | null => {
  const shown = {
    bottom: Math.min(rect.bottom, clip.bottom),
    left: Math.max(rect.left, clip.left),
    right: Math.min(rect.right, clip.right),
    top: Math.max(rect.top, clip.top),
  };
  return enough(shown.bottom - shown.top, rect.bottom - rect.top) &&
    enough(shown.right - shown.left, rect.right - rect.left)
    ? shown
    : null;
};

/** The smallest rect around both. */
export const joinRects = (one: AnchorRect, other: AnchorRect): AnchorRect => ({
  bottom: Math.max(one.bottom, other.bottom),
  left: Math.min(one.left, other.left),
  right: Math.max(one.right, other.right),
  top: Math.min(one.top, other.top),
});

/**
 * An event's box on the grid with the parts of it drawn outside that box
 * (`data-block-part`): a long event drawn as a line has its words beside
 * the line, and they are what was clicked.
 */
const wholeRect = (block: Element): AnchorRect => {
  let whole: AnchorRect = block.getBoundingClientRect();
  for (const part of block.querySelectorAll('[data-block-part]')) {
    whole = joinRects(whole, part.getBoundingClientRect());
  }
  return whole;
};

/** What of an event's block its scrolling ancestors leave on show. */
const shownRect = (block: Element): AnchorRect | null => {
  let shown: AnchorRect | null = wholeRect(block);
  for (let parent = block.parentElement; shown && parent; parent = parent.parentElement) {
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
 * several; null when none is: the event is scrolled away or in another
 * week.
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
