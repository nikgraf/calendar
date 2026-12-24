import { describe, expect, it } from 'vite-plus/test';
import { easeOutCubic, settleProgress } from './settle.ts';

describe('settleProgress', () => {
  it('stays at the start for a frame whose timestamp predates it', () => {
    expect(settleProgress(992, 1000, 200)).toBe(0);
    expect(easeOutCubic(settleProgress(992, 1000, 200))).toBe(0);
  });

  it('runs from 0 to 1 and stops there', () => {
    expect(settleProgress(1000, 1000, 200)).toBe(0);
    expect(settleProgress(1100, 1000, 200)).toBe(0.5);
    expect(settleProgress(1500, 1000, 200)).toBe(1);
  });
});
