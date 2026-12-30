import { heldHeadPin } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  blockLeft,
  blockWidth,
  clearPixels,
  headHold,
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

  it('stays held while a head pinned a row down is still in view, leaving with its rail', () => {
    // Held a row down, it is pushed up through that row by its rail's end:
    // in view until the rail itself has scrolled out.
    expect(headIsHeld(13 * HOUR - 35, 36, rail)).toBe(true);
    expect(headIsHeld(13 * HOUR - 1, 36, rail)).toBe(true);
    expect(headIsHeld(13 * HOUR, 36, rail)).toBe(false);
  });

  it('holds a head pinned under another a row lower, so a row sooner', () => {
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

describe('headHold', () => {
  // A rail from 10:00 to 18:00, its head 36 px tall.
  const HEAD = 36;
  const rail = { bottom: 18 * HOUR, top: 10 * HOUR };
  /** Where sticky puts the head in the view, given a hold: what the browser does with it. */
  const stuck = (scrollTop: number, hold: ReturnType<typeof headHold>): number => {
    const limit = hold.room === null ? rail.bottom : Math.min(rail.top + hold.room, rail.bottom);
    return Math.min(Math.max(rail.top, scrollTop + hold.top), limit - HEAD) - scrollTop;
  };
  /** Where the head belongs: at its start, or held at its pin, and never out of its rail. */
  const wanted = (scrollTop: number, earlierEnds: ReadonlyArray<number>): number =>
    Math.min(
      Math.max(rail.top - scrollTop, heldHeadPin(scrollTop, HEAD, earlierEnds)),
      rail.bottom - HEAD - scrollTop,
    );

  it('sticks the head at the top with no earlier rail, in the whole of its rail', () => {
    expect(headHold(12 * HOUR, HEAD, [], rail.top)).toEqual({ room: null, top: 0 });
  });

  it('sticks it a row lower for each earlier rail that still runs', () => {
    expect(headHold(12 * HOUR, HEAD, [17 * HOUR], rail.top)).toEqual({ room: null, top: HEAD });
    expect(headHold(12 * HOUR, HEAD, [17 * HOUR, 16 * HOUR], rail.top)).toEqual({
      room: null,
      top: 2 * HEAD,
    });
  });

  it('ends its room under the head above while that one leaves, the same at every scroll of the move', () => {
    // The earlier rail ends at 14:00: its head leaves over the 36 px before.
    const ends = [14 * HOUR];
    const during = headHold(14 * HOUR - 20, HEAD, ends, rail.top);
    expect(during).toEqual({ room: 4 * HOUR + HEAD, top: HEAD });
    expect(headHold(14 * HOUR - 5.5, HEAD, ends, rail.top)).toEqual(during);
    expect(headHold(14 * HOUR - 35.25, HEAD, ends, rail.top)).toEqual(during);
    // Before and after: a plain sticky, a row lower and at the top.
    expect(headHold(14 * HOUR - HEAD, HEAD, ends, rail.top)).toEqual({ room: null, top: HEAD });
    expect(headHold(14 * HOUR, HEAD, ends, rail.top)).toEqual({ room: null, top: 0 });
  });

  it('lets sticky put the head where it belongs at every scroll, also a little past where it was read', () => {
    // Rows that close one by one, two at once, and one while a row above stays held.
    for (const ends of [
      [14 * HOUR],
      [13 * HOUR, 15 * HOUR],
      [14 * HOUR, 14 * HOUR],
      [17 * HOUR, 12 * HOUR],
      [9 * HOUR, 10.5 * HOUR, 11 * HOUR],
    ]) {
      for (let scrollTop = 8 * HOUR; scrollTop <= 18.5 * HOUR; scrollTop += 0.5) {
        const hold = headHold(scrollTop, HEAD, ends, rail.top);
        expect(stuck(scrollTop, hold)).toBeCloseTo(wanted(scrollTop, ends), 1);
        // The browser scrolls on before the next read: inside one move
        // the hold already says where the head goes.
        const next = scrollTop + 0.5;
        const moving = hold.room !== null && headHold(next, HEAD, ends, rail.top).room !== null;
        if (moving) {
          expect(stuck(next, hold)).toBeCloseTo(wanted(next, ends), 1);
        }
      }
    }
  });

  it('changes only where a row is reached, not with every scroll', () => {
    const ends = [13 * HOUR, 15 * HOUR];
    const holds = new Set<string>();
    for (let scrollTop = 8 * HOUR; scrollTop <= 18.5 * HOUR; scrollTop += 0.25) {
      holds.add(JSON.stringify(headHold(scrollTop, HEAD, ends, rail.top)));
    }
    // Two rows, one row, the top, and a move between each: five, with a
    // sixth for the head still at its start while the first row closes.
    expect(holds.size).toBeLessThanOrEqual(6);
  });

  it('leaves a head at its start no room to move while a row closes above it', () => {
    // Scrolled to 8:00: a rail that ends at 8:20 has its head leaving,
    // this one's start is two hours down.
    const hold = headHold(8 * HOUR, HEAD, [8 * HOUR + 20], rail.top);
    expect(hold.room).toBe(HEAD);
    expect(stuck(8 * HOUR, hold)).toBe(2 * HOUR);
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
    for (const rank of [0, 1, 4, 12]) {
      expect(heldHeadZ(rank)).toBeGreaterThan(10);
      expect(heldHeadZ(rank)).toBeLessThan(20);
    }
  });

  it('keeps nine ranks apart: a chain of long events that each start while the last runs', () => {
    // Every level between a selected block (10) and a drag (20).
    const levels = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((rank) => heldHeadZ(rank));
    expect(new Set(levels).size).toBe(9);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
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

describe('blockWidth', () => {
  it('leaves a gap to the neighbor, a narrower one beside a line', () => {
    expect(blockWidth(0.5, false)).toBe('calc(50% - 3px)');
    expect(blockWidth(0.25, true)).toBe('max(1px, calc(25% - 2px))');
  });
});

describe('blockLeft', () => {
  it('adds the border of every column it is dragged over', () => {
    expect(blockLeft(0.5)).toBe('calc(50% + 1px)');
    expect(blockLeft(0.5, 2)).toBe('calc(250% + 3px)');
    expect(blockLeft(0, -1)).toBe('calc(-100% + 0px)');
  });
});
