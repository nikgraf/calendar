import type { PositionedBox } from '@calendar/core';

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
