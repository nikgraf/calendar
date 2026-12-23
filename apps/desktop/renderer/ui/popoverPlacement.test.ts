import { describe, expect, it } from 'vite-plus/test';
import {
  placeBeside,
  placeOver,
  POPOVER_MARGIN,
  popoverTop,
  samePlace,
  topOffPointer,
} from './popoverPlacement.ts';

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

describe('topOffPointer', () => {
  it('leaves a panel that is clear of the pointer where it is', () => {
    expect(topOffPointer(200, 106, 768, 199)).toBe(200);
    expect(topOffPointer(200, 106, 768, 307)).toBe(200);
  });

  it('slides the shorter way, until the pointer is past its edge', () => {
    // Near the panel's end: up, its bottom 4 px over the pointer.
    expect(topOffPointer(200, 106, 768, 290)).toBe(180);
    // Near its top: down, 4 px under it.
    expect(topOffPointer(200, 106, 768, 215)).toBe(219);
  });

  it('slides the longer way when the shorter leaves the window', () => {
    expect(topOffPointer(20, 106, 768, 100)).toBe(104);
    expect(topOffPointer(654, 106, 768, 660)).toBe(550);
  });

  it('goes as low as it can in a window too short for either way', () => {
    // 212 px over or under a pointer at 200 do not fit 400: the pointer is 20 px into it.
    expect(topOffPointer(100, 212, 400, 200)).toBe(180);
    expect(topOffPointer(8, 500, 400, 200)).toBe(8);
  });

  it('is never under the pointer in a window of twice its height, nor its answers in a shorter one', () => {
    // The question before a delete, from one line to a series with a long title.
    const heights = [106, 162, 212, 232, 288, 304];
    // Its two buttons, at its end, with the padding around them.
    const answers = 56;
    const wrong: Array<string> = [];
    for (const height of heights) {
      // From the shortest window the app allows.
      for (let window = 400; window <= 1000; window += 40) {
        for (let y = -40; y <= window; y += 10) {
          const opened = popoverTop({ y: Math.max(POPOVER_MARGIN, y) }, height, window);
          for (let pointer = 0; pointer < window; pointer += 7) {
            const top = topOffPointer(opened, height, window, pointer);
            const clear = pointer < top || pointer > top + height;
            const roomy = window >= 2 * height + 24;
            const inside = top >= POPOVER_MARGIN && top + height <= window - POPOVER_MARGIN;
            if (!inside || (!clear && (roomy || pointer > top + height - answers))) {
              wrong.push(`${height} in ${window}, opened at ${opened}, pointer at ${pointer}`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('placeBeside', () => {
  const block = { bottom: 464, left: 436, right: 526, top: 434 };

  it('opens to the right of the block, its arrow on the block’s middle', () => {
    expect(placeBeside(block, 272, 1200)).toEqual({
      align: 'start',
      anchor: { x: 536, y: 422 },
      arrow: { y: 449 },
    });
  });

  it('opens to the left when only that side has room', () => {
    // 526 + 10 + 272 + 8 is past a 800 px window; 436 - 10 - 272 is not.
    expect(placeBeside(block, 272, 800)).toEqual({
      align: 'end',
      anchor: { x: 426, y: 422 },
      arrow: { y: 449 },
    });
  });

  it('opens under a block with room on neither side, inside the window', () => {
    // A bar across the week: 40 to 1160 of a 1200 px window.
    expect(placeBeside({ ...block, left: 40, right: 1160 }, 272, 1200)).toEqual({
      align: 'start',
      anchor: { above: 424, x: 40, y: 474 },
      arrow: { x: 600 },
    });
    // One that ends past the panel's last place: the panel keeps the window's margin.
    expect(placeBeside({ ...block, left: 200, right: 290 }, 272, 500).anchor.x).toBe(200);
    expect(placeBeside({ ...block, left: 240, right: 330 }, 272, 500).anchor.x).toBe(220);
  });

  it('keeps the top margin for a block that starts above the window', () => {
    expect(placeBeside({ ...block, top: -40 }, 272, 1200).anchor.y).toBe(8);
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
    expect(samePlace(placeBeside(block, 272, 1200), placeBeside({ ...block }, 272, 1200))).toBe(
      true,
    );
    expect(samePlace(placeOver(button), placeOver({ ...button }))).toBe(true);
  });

  it('is another place once what it points at moved, grew or changed sides', () => {
    const beside = placeBeside(block, 272, 1200);
    expect(samePlace(beside, placeBeside({ ...block, left: 430, right: 520 }, 272, 1200))).toBe(
      false,
    );
    // Longer: the panel's corner stays, the arrow goes to the new middle.
    expect(samePlace(beside, placeBeside({ ...block, bottom: 494 }, 272, 1200))).toBe(false);
    // The same block in a narrower window: the panel is on its left now.
    expect(samePlace(beside, placeBeside(block, 272, 800))).toBe(false);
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
