import { heldHeadPin, type PositionedBox } from '@calendar/core';

/** Below this many pixels of clear head a block writes its title alone. */
const COMPACT_BELOW = 28;

/**
 * How much of a block, from its top, shows in pixels: all of it while it
 * is dragged (it is on top then), otherwise what no later block lies over
 * (`clearHeight`). What the block writes has to fit in here, or a block
 * drawn over it cuts a line in half.
 */
export const clearPixels = (
  box: Pick<PositionedBox, 'clearHeight'>,
  pixelHeight: number,
  hourHeight: number,
  dragging = false,
): number => (dragging ? pixelHeight : Math.min(pixelHeight, box.clearHeight * 24 * hourHeight));

/** Too little clear head for a second line under the title. */
export const isCompact = (clearPx: number): boolean => clearPx < COMPACT_BELOW;

/**
 * How long a rail's head is: two lines of title and one of time are 36
 * pixels, three quarters of an hour at the grid's hour height.
 */
export const HEAD_MINUTES = 45;

/**
 * Whether a rail's head is held at the top of the view: the grid has
 * scrolled the rail's start past where the head is held, and the rail
 * itself is not yet out of view. `pin` is how far below the view's top
 * edge the head is held at that scroll (core's `heldHeadPin`: under the
 * heads of the rails that started before it); the rail's end pushes it up
 * and out, still held, until the rail has gone.
 */
export const headIsHeld = (
  scrollTop: number,
  pin: number,
  rail: { readonly bottom: number; readonly top: number },
): boolean => scrollTop + pin > rail.top + 0.5 && scrollTop < rail.bottom;

/**
 * How far below its rail's top a head sits to stay in view: none until
 * the grid has scrolled the rail's start past where the head is held,
 * then as far as the scroll, and never out of the rail. What `position:
 * sticky` does by itself; a dragged head is given it as a fixed offset.
 */
export const headOffset = (
  scrollTop: number,
  pin: number,
  rail: { readonly bottom: number; readonly top: number },
  height: number,
): number =>
  Math.min(Math.max(scrollTop + pin - rail.top, 0), Math.max(rail.bottom - rail.top - height, 0));

/**
 * How `position: sticky` holds a head at one scroll position. The place a
 * head is held at moves: it is under the heads of the rails that started
 * earlier, and goes up a row when one of them leaves with its rail. Sticky
 * knows one `top`, so the move is given to it as a limit instead: while
 * the head above leaves, this one stays right under it, which is a fixed
 * place in the grid, so the head is sticky a row lower (`top`) inside a
 * box that ends there (`room`, from the rail's top; null is the whole
 * rail). The browser then scrolls it with the grid, and the answer only
 * changes where a row is reached, not with every scroll.
 */
export const headHold = (
  scrollTop: number,
  height: number,
  earlierEnds: ReadonlyArray<number>,
  railTop: number,
): { readonly room: number | null; readonly top: number } => {
  const pin = heldHeadPin(scrollTop, height, earlierEnds);
  const row = Math.round(pin / height);
  if (Math.abs(pin - row * height) < 0.01) {
    return { room: null, top: row * height };
  }
  // Between two rows. To the hundredth: the sum is the same place at
  // every scroll of the move, give or take the arithmetic.
  const bottom = Math.round((scrollTop + pin + height - railTop) * 100) / 100;
  // A head still at its rail's start has nowhere to go.
  return { room: Math.max(bottom, height), top: Math.ceil(pin / height) * height };
};

/**
 * A held head's place in the column's stacking: over every block, a
 * selected one included, and under a drag. `rank` is the layout's: a head
 * ranks under every earlier rail whose head it can meet, so the one that
 * started first is on top. A head leaving with its rail slides up through
 * the rows above it, and goes under the heads held there, not over their
 * words. Nine ranks are told apart, every level between a selected block
 * and a drag: a chain of long events that each start while the last one
 * runs, and end within a head of it, takes a rank each.
 */
export const heldHeadZ = (rank: number): number => 19 - Math.min(rank, 8);

/**
 * A block's or a head's place in the column's stacking: by its layer,
 * under whatever is selected or dragged, and from 1 up. A rail's line has
 * no z-index of its own, so even a head on the column itself is over the
 * line of a rail that starts while it runs.
 */
export const layerZ = (layer: number): number => Math.min(layer, 8) + 1;

/**
 * A block's left edge in its day column, `days` columns over while it is
 * dragged there. The percentage is of the column inside its 1 px border, so
 * each day over adds that pixel: without it the block sits short of the
 * column, and jumps when it is let go.
 */
export const blockLeft = (left: number, days = 0): string =>
  `calc(${(left + days) * 100}% + ${1 + days}px)`;

/**
 * A box's width less the gap to its neighbor. A line (a rail, a stripe, a
 * sliver) keeps a narrower gap than a block, and a pixel however many
 * share the room: ten slivers in a narrow column have less than the gap each.
 */
export const blockWidth = (width: number, line: boolean): string =>
  line ? `max(1px, calc(${width * 100}% - 2px))` : `calc(${width * 100}% - 3px)`;

/**
 * Over every block, however deep its layer, and under a selected one:
 * where a draft's trace is drawn, which no stored block may hide.
 */
export const OVER_BLOCKS_Z = layerZ(Number.POSITIVE_INFINITY);
