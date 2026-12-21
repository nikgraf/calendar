import type { PlacedSpan } from '@calendar/core';

/** One lane row: a 20 px chip and the 4 px gap under it. */
export const LANE_ROW_PX = 24;

/** Where a chip is in the all-day lane, as the strip's percentage geometry. */
export const laneSpanStyle = (
  { endDayIndex, row, startDayIndex }: Pick<PlacedSpan, 'endDayIndex' | 'row' | 'startDayIndex'>,
  stripLength: number,
): { readonly left: string; readonly top: number; readonly width: string } => ({
  left: `calc(${(startDayIndex / stripLength) * 100}% + 2px)`,
  top: row * LANE_ROW_PX + 4,
  width: `calc(${((endDayIndex - startDayIndex) / stripLength) * 100}% - 4px)`,
});
