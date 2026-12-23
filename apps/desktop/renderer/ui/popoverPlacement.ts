/** How far a popover keeps from the window's top and bottom edges, in px. */
export const POPOVER_MARGIN = 8;

/**
 * Where a popover opens, in viewport px: its top at `y`, its left edge at
 * `x` (its right edge with `align: 'end'`). `above` is the opener's top,
 * where the panel's bottom goes when it does not fit under `y`, or first
 * with `prefer: 'above'`.
 */
export interface PopoverAnchor {
  readonly above?: number | undefined;
  readonly prefer?: 'above' | undefined;
  readonly x: number;
  readonly y: number;
}

/**
 * A popover panel's top: under the opener when it fits, else above it
 * (when the caller gave the opener's top and there is room there), else
 * as low as the window allows. The settings window is fixed at 560 px, so
 * a picker under a low row would otherwise open past its bottom, out of
 * reach — its backdrop takes the wheel, so the pane cannot scroll it in.
 */
export const popoverTop = (
  anchor: Pick<PopoverAnchor, 'above' | 'prefer' | 'y'>,
  height: number,
  viewportHeight: number,
): number => {
  const bottom = viewportHeight - POPOVER_MARGIN;
  const above =
    anchor.above !== undefined && anchor.above - height >= POPOVER_MARGIN
      ? anchor.above - height
      : undefined;
  // A question about a button opens over it, clear of the pointer that pressed it.
  if (anchor.prefer === 'above' && above !== undefined) {
    return above;
  }
  if (anchor.y + height <= bottom) {
    return anchor.y;
  }
  return above ?? Math.max(POPOVER_MARGIN, bottom - height);
};

/**
 * The point a popover's arrow points at, in viewport px: `y` for an arrow
 * on the side facing the opener, `x` for one on the panel's top or bottom.
 */
export type PopoverArrow = { readonly x: number } | { readonly y: number };

/** A popover's place beside or over what it is about (`placeBeside`, `placeOver`); no arrow with nothing to point at. */
export interface PopoverPlace {
  readonly align: 'end' | 'start';
  readonly anchor: PopoverAnchor;
  readonly arrow?: PopoverArrow | undefined;
}

/** An arrow's side and point as one value, to compare two by. */
const arrowKey = (arrow: PopoverArrow | undefined): string =>
  arrow === undefined ? '' : 'x' in arrow ? `x${String(arrow.x)}` : `y${String(arrow.y)}`;

/** Whether two places are the same one: a popover that follows what it points at moves only when that did. */
export const samePlace = (one: PopoverPlace, other: PopoverPlace): boolean =>
  one.align === other.align &&
  one.anchor.above === other.anchor.above &&
  one.anchor.prefer === other.anchor.prefer &&
  one.anchor.x === other.anchor.x &&
  one.anchor.y === other.anchor.y &&
  arrowKey(one.arrow) === arrowKey(other.arrow);

/** The edges of what a popover points at, in viewport px (a `DOMRect` fits). */
export interface AnchorRect {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

/** A panel's or the window's size, in px. */
export interface Size {
  readonly height: number;
  readonly width: number;
}

/** A point in the window, in viewport px. */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** The gap between a popover and what it points at, in px: room for its arrow. */
export const POPOVER_GAP = 10;

/** How far a popover beside a block starts above the block's top, so its first line sits level with the block's. */
const BESIDE_LEAD = 12;

/**
 * A popover beside a block (an event on the grid), never over it: the
 * pointer that selected the block is usually still on it. To its right,
 * or to its left when that is the side with room; the arrow points at the
 * block's middle. A block with room on neither side (a bar across the
 * whole week) gets it under itself, or over.
 *
 * `pointer` is where the pointer rests, when that may be off the block:
 * the panel that opens as an event is selected narrows the days, and the
 * event moves from under it. A side where the panel could cover it counts
 * as one without room. `panel.height` is the most the panel can take: it
 * is not drawn yet. Only a panel far taller than usual (a title of four
 * lines) finds no clear place, beside the first days of a small window.
 */
export const placeBeside = (
  rect: AnchorRect,
  panel: Size,
  viewport: Size,
  pointer: ScreenPoint | null = null,
): PopoverPlace => {
  const right = rect.right + POPOVER_GAP;
  const left = rect.left - POPOVER_GAP - panel.width;
  const anchorY = Math.max(POPOVER_MARGIN, rect.top - BESIDE_LEAD);
  // The highest a panel of that height starts (`popoverTop` moves it up to end inside the window).
  const highest = Math.min(
    anchorY,
    Math.max(POPOVER_MARGIN, viewport.height - POPOVER_MARGIN - panel.height),
  );
  const clear = (panelLeft: number): boolean =>
    pointer === null ||
    pointer.x < panelLeft ||
    pointer.x > panelLeft + panel.width ||
    pointer.y < highest ||
    pointer.y > anchorY + panel.height;
  const arrow = { y: (rect.top + rect.bottom) / 2 };
  if (right + panel.width + POPOVER_MARGIN <= viewport.width && clear(right)) {
    return { align: 'start', anchor: { x: right, y: anchorY }, arrow };
  }
  if (left >= POPOVER_MARGIN && clear(left)) {
    return { align: 'end', anchor: { x: rect.left - POPOVER_GAP, y: anchorY }, arrow };
  }
  const lastLeft = Math.max(POPOVER_MARGIN, viewport.width - POPOVER_MARGIN - panel.width);
  return {
    align: 'start',
    anchor: {
      above: rect.top - POPOVER_GAP,
      prefer: pointer !== null && pointer.y > rect.bottom ? 'above' : undefined,
      x: Math.min(Math.max(rect.left, POPOVER_MARGIN), lastLeft),
      y: rect.bottom + POPOVER_GAP,
    },
    arrow: { x: (rect.left + rect.right) / 2 },
  };
};

/**
 * A popover over its opener (a button in a panel's footer): above it,
 * left edges level, the arrow on the button's middle. Under it only when
 * there is no room above.
 */
export const placeOver = (rect: AnchorRect): PopoverPlace => ({
  align: 'start',
  anchor: {
    above: rect.top - POPOVER_GAP,
    prefer: 'above',
    x: rect.left,
    y: rect.bottom + POPOVER_GAP,
  },
  arrow: { x: (rect.left + rect.right) / 2 },
});
