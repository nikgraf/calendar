import { describe, expect, it } from 'vite-plus/test';
import { placeBeside, placeOver, popoverTop, samePlace } from './popoverPlacement.ts';

describe('popoverTop', () => {
  it('opens under the opener when the panel fits', () => {
    expect(popoverTop({ above: 96, y: 124 }, 142, 560)).toBe(124);
    // Touching the margin still fits.
    expect(popoverTop({ y: 410 }, 142, 560)).toBe(410);
  });

  it('opens above the opener when there is no room under it', () => {
    // A low row in the 560 px settings window: 536 + 142 would end at 678.
    expect(popoverTop({ above: 504, y: 536 }, 142, 560)).toBe(362);
  });

  it('stays inside the window when it fits neither under nor above', () => {
    expect(popoverTop({ above: 100, y: 128 }, 500, 560)).toBe(52);
    // No opener top given: as low as the window allows.
    expect(popoverTop({ y: 536 }, 142, 560)).toBe(410);
  });

  it('keeps the top margin when the panel is taller than the window', () => {
    expect(popoverTop({ above: 300, y: 328 }, 700, 560)).toBe(8);
  });

  it('opens above an opener that asks for it, even with room under it', () => {
    expect(popoverTop({ above: 300, prefer: 'above', y: 348 }, 142, 800)).toBe(158);
    // No room above: under it after all.
    expect(popoverTop({ above: 100, prefer: 'above', y: 148 }, 142, 800)).toBe(148);
  });
});

/** A delete's question: its width, and the most its height can be. */
const PANEL = { height: 304, width: 272 };
const WIDE = { height: 800, width: 1200 };

describe('placeBeside', () => {
  const block = { bottom: 464, left: 436, right: 526, top: 434 };

  it('opens to the right of the block, its arrow on the block’s middle', () => {
    expect(placeBeside(block, PANEL, WIDE)).toEqual({
      align: 'start',
      anchor: { x: 536, y: 422 },
      arrow: { y: 449 },
    });
  });

  it('opens to the left when only that side has room', () => {
    // 526 + 10 + 272 + 8 is past a 800 px window; 436 - 10 - 272 is not.
    expect(placeBeside(block, PANEL, { height: 800, width: 800 })).toEqual({
      align: 'end',
      anchor: { x: 426, y: 422 },
      arrow: { y: 449 },
    });
  });

  it('opens under a block with room on neither side, inside the window', () => {
    // A bar across the week: 40 to 1160 of a 1200 px window.
    expect(placeBeside({ ...block, left: 40, right: 1160 }, PANEL, WIDE)).toEqual({
      align: 'start',
      anchor: { above: 424, x: 40, y: 474 },
      arrow: { x: 600 },
    });
    // One that ends past the panel's last place: the panel keeps the window's margin.
    expect(
      placeBeside({ ...block, left: 200, right: 290 }, PANEL, { height: 800, width: 500 }).anchor.x,
    ).toBe(200);
    expect(
      placeBeside({ ...block, left: 240, right: 330 }, PANEL, { height: 800, width: 500 }).anchor.x,
    ).toBe(220);
  });

  it('opens on the other side of a pointer the block moved away from', () => {
    // On the block, as after a click that moved nothing: to its right.
    expect(placeBeside(block, PANEL, WIDE, { x: 500, y: 450 })).toEqual(
      placeBeside(block, PANEL, WIDE),
    );
    // Right of it, where the panel would be: 536 to 808.
    const left = { align: 'end', anchor: { x: 426, y: 422 }, arrow: { y: 449 } };
    expect(placeBeside(block, PANEL, WIDE, { x: 536, y: 450 })).toEqual(left);
    expect(placeBeside(block, PANEL, WIDE, { x: 808, y: 450 })).toEqual(left);
    expect(placeBeside(block, PANEL, WIDE, { x: 809, y: 450 }).align).toBe('start');
    // Above and below the panel, from 422 to 726 at the most, it is clear.
    expect(placeBeside(block, PANEL, WIDE, { x: 700, y: 421 }).align).toBe('start');
    expect(placeBeside(block, PANEL, WIDE, { x: 700, y: 727 }).align).toBe('start');
  });

  it('opens under or over a block whose only side with room has the pointer', () => {
    const early = { ...block, left: 200, right: 290 };
    const under = {
      align: 'start',
      anchor: { above: 424, x: 200, y: 474 },
      arrow: { x: 245 },
    };
    // Level with the block, or above it: under the block is clear of it.
    expect(placeBeside(early, PANEL, WIDE, { x: 400, y: 450 })).toEqual(under);
    // Lower than the block: over it, when there is room.
    expect(placeBeside(early, PANEL, WIDE, { x: 400, y: 500 }).anchor.prefer).toBe('above');
  });

  it('is clear of a pointer level with the block, wherever the block moved to', () => {
    // A 1024 × 768 window with the sidebar closed or open, and every block
    // from half an hour to a whole day in it. The question about one event
    // is 106 px high, a series' 212, and a title's second line adds 20.
    const viewport = { height: 768, width: 1024 };
    const covered: Array<string> = [];
    for (const height of [106, 212, 232]) {
      for (let left = 66; left <= 612; left += 26) {
        for (let top = 140; top <= 740; top += 40) {
          for (let bottom = top + 24; bottom <= 768; bottom += 40) {
            const rect = { bottom, left, right: left + 50, top };
            for (let y = top; y <= bottom; y += 12) {
              for (let x = 66; x <= 1016; x += 38) {
                const place = placeBeside(rect, PANEL, viewport, { x, y });
                const panelTop = popoverTop(place.anchor, height, viewport.height);
                const panelLeft =
                  place.align === 'end' ? place.anchor.x - PANEL.width : place.anchor.x;
                if (
                  x >= panelLeft &&
                  x <= panelLeft + PANEL.width &&
                  y >= panelTop &&
                  y <= panelTop + height
                ) {
                  covered.push(JSON.stringify({ height, rect, x, y }));
                }
              }
            }
          }
        }
      }
    }
    expect(covered.slice(0, 3)).toEqual([]);
  });

  it('keeps the top margin for a block that starts above the window', () => {
    expect(placeBeside({ ...block, top: -40 }, PANEL, WIDE).anchor.y).toBe(8);
  });
});

describe('placeOver', () => {
  it('opens above the button, left edges level, the arrow on its middle', () => {
    expect(placeOver({ bottom: 738, left: 916, right: 970, top: 710 })).toEqual({
      align: 'start',
      anchor: { above: 700, prefer: 'above', x: 916, y: 748 },
      arrow: { x: 943 },
    });
  });
});

describe('samePlace', () => {
  const block = { bottom: 464, left: 436, right: 526, top: 434 };
  const button = { bottom: 738, left: 916, right: 970, top: 710 };

  it('is the same place for the same block or button, measured again', () => {
    expect(samePlace(placeBeside(block, PANEL, WIDE), placeBeside({ ...block }, PANEL, WIDE))).toBe(
      true,
    );
    expect(samePlace(placeOver(button), placeOver({ ...button }))).toBe(true);
  });

  it('is another place once what it points at moved, grew or changed sides', () => {
    const beside = placeBeside(block, PANEL, WIDE);
    expect(samePlace(beside, placeBeside({ ...block, left: 430, right: 520 }, PANEL, WIDE))).toBe(
      false,
    );
    // Longer: the panel's corner stays, the arrow goes to the new middle.
    expect(samePlace(beside, placeBeside({ ...block, bottom: 494 }, PANEL, WIDE))).toBe(false);
    // The same block in a narrower window: the panel is on its left now.
    expect(samePlace(beside, placeBeside(block, PANEL, { height: 800, width: 800 }))).toBe(false);
    expect(samePlace(beside, placeOver(button))).toBe(false);
    expect(samePlace(placeOver(button), placeOver({ ...button, top: 700 }))).toBe(false);
    // An arrow down the side is not one along the top, at the same number.
    expect(
      samePlace(
        { align: 'start', anchor: { x: 0, y: 0 }, arrow: { x: 40 } },
        { align: 'start', anchor: { x: 0, y: 0 }, arrow: { y: 40 } },
      ),
    ).toBe(false);
    expect(
      samePlace(
        { align: 'start', anchor: { x: 0, y: 0 } },
        { align: 'start', anchor: { x: 0, y: 0 } },
      ),
    ).toBe(true);
  });
});
