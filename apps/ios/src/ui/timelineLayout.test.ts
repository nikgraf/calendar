import { describe, expect, it } from 'vite-plus/test';
import {
  blockHeights,
  headTravel,
  heldHeadWidth,
  heldHeadZ,
  HOUR_HEIGHT,
  layerZ,
  revealOffset,
} from './timelineLayout.ts';

const minutes = (count: number) => count / (24 * 60);

describe('blockHeights', () => {
  it('scales a box to the timeline', () => {
    expect(blockHeights({ clearHeight: minutes(30), height: minutes(90) })).toEqual({
      clearHeight: HOUR_HEIGHT / 2,
      height: 1.5 * HOUR_HEIGHT,
    });
  });

  it('counts a short event nothing covers as clear for all it is drawn', () => {
    // A quarter of an hour is 14 pt of minutes in a block drawn 22 pt tall:
    // were only the height floored, the block would read as covered.
    const heights = blockHeights({ clearHeight: minutes(15), height: minutes(15) });
    expect(heights).toEqual({ clearHeight: 22, height: 22 });
  });
});

describe('headTravel', () => {
  // A rail from 9:00 to 13:00, its head 42 pt tall.
  const rail = { height: 4 * HOUR_HEIGHT, top: 9 * HOUR_HEIGHT };

  it("leaves the head at its rail's start while that is in view", () => {
    expect(headTravel(8 * HOUR_HEIGHT, 0, rail, 42)).toBe(0);
    expect(headTravel(9 * HOUR_HEIGHT, 0, rail, 42)).toBe(0);
  });

  it('takes the head along once the grid has scrolled past the start', () => {
    expect(headTravel(10 * HOUR_HEIGHT, 0, rail, 42)).toBe(HOUR_HEIGHT);
  });

  it('holds a head a row lower where it is pinned under another, so it starts moving a row sooner', () => {
    expect(headTravel(9 * HOUR_HEIGHT - 42, 42, rail, 42)).toBe(0);
    expect(headTravel(9 * HOUR_HEIGHT, 42, rail, 42)).toBe(42);
  });

  it('never takes the head out of its rail', () => {
    expect(headTravel(20 * HOUR_HEIGHT, 0, rail, 42)).toBe(4 * HOUR_HEIGHT - 42);
  });
});

describe('heldHeadZ', () => {
  it('is over every block and under a drag', () => {
    for (const rank of [0, 1, 4, 12]) {
      expect(heldHeadZ(rank)).toBeGreaterThan(9);
      expect(heldHeadZ(rank)).toBeLessThan(20);
    }
  });

  it('keeps nine ranks apart: a chain of long events that each start while the last runs', () => {
    // Every level between the now line (10) and a drag (20).
    const levels = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((rank) => heldHeadZ(rank));
    expect(new Set(levels).size).toBe(9);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
  });
});

describe('layerZ', () => {
  it('follows the layer, and stays under a held head', () => {
    expect(layerZ(3)).toBeGreaterThan(layerZ(2));
    expect(layerZ(40)).toBeLessThan(heldHeadZ(12));
  });

  it("is over a rail's line even on the column itself", () => {
    // A line is drawn at 0: a head in layer 0 that reaches across another
    // rail's lane has to be over the line that starts there.
    expect(layerZ(0)).toBeGreaterThan(0);
  });
});

describe('heldHeadWidth', () => {
  it('is about as wide as the words', () => {
    expect(heldHeadWidth('Prototype session and demos', { most: 300, rest: 60 }, 1)).toBeCloseTo(
      27 * 7 + 12,
    );
  });

  it('keeps room for the time under a short title', () => {
    expect(heldHeadWidth('Lunch', { most: 300, rest: 60 }, 1)).toBeCloseTo(16 * 7 + 12);
  });

  it('is never narrower than at the start or wider than the column leaves', () => {
    expect(heldHeadWidth('Lunch', { most: 300, rest: 200 }, 1)).toBe(200);
    expect(heldHeadWidth('Prototype session and demos', { most: 120, rest: 60 }, 1)).toBe(120);
  });
});

describe('revealOffset', () => {
  it('shows a minute an hour below the top, inside the day', () => {
    expect(revealOffset(9 * 60, 500)).toBe(8 * HOUR_HEIGHT);
    expect(revealOffset(30, 500)).toBe(0);
    expect(revealOffset(23 * 60, 500)).toBe(24 * HOUR_HEIGHT - 500);
  });
});
