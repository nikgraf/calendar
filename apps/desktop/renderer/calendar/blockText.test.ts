import { describe, expect, it } from 'vite-plus/test';
import {
  clearPixels,
  headIsHeld,
  headOffset,
  heldHeadZ,
  isCompact,
  layerZ,
  OVER_BLOCKS_Z,
} from './blockText.ts';

const HOUR = 48;
const minutes = (count: number) => count / (24 * 60);

describe('clearPixels', () => {
  it('is the whole block when nothing lies over it', () => {
    expect(clearPixels({ clearHeight: minutes(105) }, 84, HOUR)).toBe(84);
  });

  it('stops where a later block starts over it', () => {
    // A draft from 8:00 to 9:45 with an event from 8:30: half an hour clear.
    expect(clearPixels({ clearHeight: minutes(30) }, 84, HOUR)).toBe(24);
  });

  it('is the whole block while it is dragged, on top of the rest', () => {
    expect(clearPixels({ clearHeight: minutes(30) }, 84, HOUR, true)).toBe(84);
  });
});

describe('isCompact', () => {
  it('leaves the time out of a clear head too short for two lines', () => {
    // The covered draft above: its time line would sit under the event.
    expect(isCompact(clearPixels({ clearHeight: minutes(30) }, 84, HOUR))).toBe(true);
    expect(isCompact(clearPixels({ clearHeight: minutes(40) }, 84, HOUR))).toBe(false);
  });
});

describe('headIsHeld', () => {
  // A rail from 9:00 to 13:00.
  const rail = { bottom: 13 * HOUR, top: 9 * HOUR };

  it("is not held while the rail's start is in view", () => {
    expect(headIsHeld(8 * HOUR, 0, rail)).toBe(false);
    expect(headIsHeld(9 * HOUR, 0, rail)).toBe(false);
  });

  it('is held once the grid has scrolled past the start, until the rail ends', () => {
    expect(headIsHeld(9 * HOUR + 1, 0, rail)).toBe(true);
    expect(headIsHeld(12.5 * HOUR, 0, rail)).toBe(true);
    expect(headIsHeld(13 * HOUR, 0, rail)).toBe(false);
  });

  it("stays held while a second lane's head is still in view, leaving with its rail", () => {
    // Held a row down, it is pushed up through that row by its rail's end:
    // in view until the rail itself has scrolled out.
    expect(headIsHeld(13 * HOUR - 35, 36, rail)).toBe(true);
    expect(headIsHeld(13 * HOUR - 1, 36, rail)).toBe(true);
    expect(headIsHeld(13 * HOUR, 36, rail)).toBe(false);
  });

  it("holds a second lane's head a row lower, so a row sooner", () => {
    expect(headIsHeld(9 * HOUR - 36, 36, rail)).toBe(false);
    expect(headIsHeld(9 * HOUR - 35, 36, rail)).toBe(true);
  });
});

describe('headOffset', () => {
  // A rail from 9:00 to 13:00, its head 36 px tall.
  const rail = { bottom: 13 * HOUR, top: 9 * HOUR };

  it("is none while the head sits at its rail's start", () => {
    expect(headOffset(8 * HOUR, 0, rail, 36)).toBe(0);
  });

  it('is how far the grid has scrolled past the start, less the row it is held in', () => {
    expect(headOffset(10 * HOUR, 0, rail, 36)).toBe(HOUR);
    expect(headOffset(10 * HOUR, 36, rail, 36)).toBe(HOUR + 36);
  });

  it('never leaves the rail', () => {
    expect(headOffset(20 * HOUR, 0, rail, 36)).toBe(4 * HOUR - 36);
  });
});

describe('OVER_BLOCKS_Z', () => {
  it('is over every block, however deep its layer, and under a selected one', () => {
    for (const layer of [0, 5, 8, 9, 40]) {
      expect(OVER_BLOCKS_Z).toBeGreaterThanOrEqual(layerZ(layer));
    }
    expect(OVER_BLOCKS_Z).toBeLessThan(10);
  });
});

describe('heldHeadZ', () => {
  it('is over a selected block and under a drag', () => {
    for (const lane of [0, 1, 4, 12]) {
      expect(heldHeadZ(lane)).toBeGreaterThan(10);
      expect(heldHeadZ(lane)).toBeLessThan(20);
    }
  });

  it('puts the first lane on top, so a head leaving with its rail goes under it', () => {
    expect(heldHeadZ(0)).toBeGreaterThan(heldHeadZ(1));
    expect(heldHeadZ(1)).toBeGreaterThan(heldHeadZ(2));
  });
});

describe('layerZ', () => {
  it('follows the layer, and stays under a selected block', () => {
    expect(layerZ(3)).toBeGreaterThan(layerZ(2));
    expect(layerZ(40)).toBeLessThan(10);
  });

  it("is over a rail's line even on the column itself", () => {
    // A line has no z-index of its own: a head in layer 0 that reaches
    // across another rail's lane has to be over the line that starts there.
    expect(layerZ(0)).toBeGreaterThan(0);
  });
});
