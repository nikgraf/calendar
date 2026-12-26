/** Geometry shared by the timeline's columns, chips and the week header. */
export const HOUR_HEIGHT = 56;
/** 15 minutes. */
export const SNAP_PX = HOUR_HEIGHT / 4;
export const GUTTER_WIDTH = 56;
/**
 * The other zones stack under each hour, so the gutter only widens enough
 * for the city names over it.
 */
export const gutterWidth = (secondaryZoneCount: number): number =>
  secondaryZoneCount === 0 ? GUTTER_WIDTH : 64;
export const EDGE_INSET = 8;
/** One all-day chip row: a 20-pt chip plus the 4-pt gap below it. */
export const ALL_DAY_ROW_HEIGHT = 24;

/**
 * The grid's offset that shows `minute` an hour below the top of a grid
 * `viewport` points tall, or as near as the day's ends allow.
 */
export const revealOffset = (minute: number, viewport: number): number => {
  'worklet';
  return Math.max(0, Math.min((minute / 60 - 1) * HOUR_HEIGHT, 24 * HOUR_HEIGHT - viewport));
};

export const pxToMinutes = (px: number): number => (px / HOUR_HEIGHT) * 60;

/** Hold this long on empty space before a drag draws a new event instead of scrolling. */
export const HOLD_TO_CREATE_MS = 300;

/**
 * How far a finger may drift while a hold completes, the recognizer's own
 * allowance: nearer its press than this, it has not asked for anything yet.
 */
export const HOLD_DRIFT_PX = 10;

/** The shortest an event block is drawn, however few minutes it lasts. */
const MIN_BLOCK_HEIGHT = 22;

/**
 * A laid-out box's height in points, and how much of it no later block
 * covers. Both take the minimum: a short event that nothing covers is
 * clear for all of its drawn height, not just for its minutes.
 */
export const blockHeights = (box: {
  readonly clearHeight: number;
  readonly height: number;
}): { readonly clearHeight: number; readonly height: number } => ({
  clearHeight: Math.max(box.clearHeight * 24 * HOUR_HEIGHT, MIN_BLOCK_HEIGHT),
  height: Math.max(box.height * 24 * HOUR_HEIGHT, MIN_BLOCK_HEIGHT),
});

/**
 * How long a rail's head is: two lines of title and one of time are 42
 * points, three quarters of an hour at this hour height.
 */
export const HEAD_MINUTES = 45;

/**
 * How far a rail's head sits below its rail's top to stay in view: none
 * until the grid has scrolled the rail's start past `pin` (where in the
 * view the head is held at that scroll: core's `heldHeadPin`, under the
 * heads of the rails that started before it), then as far as the scroll,
 * and never out of the rail.
 */
export const headTravel = (
  scrollY: number,
  pin: number,
  rail: { readonly height: number; readonly top: number },
  headHeight: number,
): number => {
  'worklet';
  return Math.min(Math.max(scrollY + pin - rail.top, 0), Math.max(rail.height - headHeight, 0));
};

/**
 * A block's or a head's place in the column's stacking: by its layer,
 * under a held head, and from 1 up. A rail's line is drawn at 0, so even
 * a head on the column itself is over the line of a rail that starts
 * while it runs.
 */
export const layerZ = (layer: number): number => {
  'worklet';
  return Math.min(layer, 8) + 1;
};

/**
 * A held head's place in the column's stacking: over every block and
 * under a drag. `rank` is the layout's: a head ranks under every earlier
 * rail whose head it can meet, so the one that started first is on top. A
 * head leaving with its rail slides up through the rows above it, and
 * goes under the heads held there, not over their words. Nine ranks are
 * told apart, every level up to a drag's: a chain of long events that
 * each start while the last one runs, and end within a head of it, takes
 * a rank each.
 */
export const heldHeadZ = (rank: number): number => {
  'worklet';
  return 19 - Math.min(rank, 8);
};

/**
 * How wide a held head is: as wide as its words, about, and never narrower
 * than at its start or wider than the column leaves. Counted from the
 * letters: nothing here measures text before it is drawn.
 */
export const heldHeadWidth = (
  title: string,
  bounds: { readonly most: number; readonly rest: number },
  fontScale: number,
): number =>
  Math.min(
    Math.max(bounds.rest, (Math.max(title.length, 16) * 7 + 12) * fontScale),
    Math.max(bounds.most, bounds.rest),
  );
