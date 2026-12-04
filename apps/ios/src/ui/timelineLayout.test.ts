import { describe, expect, it } from 'vite-plus/test';
import { blockHeights, HOUR_HEIGHT } from './timelineLayout.ts';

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
