import { describe, expect, it } from 'vite-plus/test';
import { clipRect } from './selectedBlock.ts';

const GRID = { bottom: 800, left: 200, right: 900, top: 100 };

describe('clipRect', () => {
  it('keeps a block that is all on show', () => {
    const block = { bottom: 460, left: 300, right: 380, top: 400 };
    expect(clipRect(block, GRID)).toEqual(block);
  });

  it('keeps the part the scroller shows', () => {
    // Half under the grid's top edge: the popover points at what is left.
    expect(clipRect({ bottom: 130, left: 300, right: 380, top: 70 }, GRID)).toEqual({
      bottom: 130,
      left: 300,
      right: 380,
      top: 100,
    });
  });

  it('has nothing to point at when the block is scrolled away', () => {
    expect(clipRect({ bottom: 60, left: 300, right: 380, top: 0 }, GRID)).toBeNull();
    expect(clipRect({ bottom: 900, left: 300, right: 380, top: 840 }, GRID)).toBeNull();
  });

  it('has nothing to point at when only a sliver shows', () => {
    expect(clipRect({ bottom: 105, left: 300, right: 380, top: 45 }, GRID)).toBeNull();
    expect(clipRect({ bottom: 460, left: 895, right: 975, top: 400 }, GRID)).toBeNull();
  });
});
