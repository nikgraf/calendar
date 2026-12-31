import { expect, it, vi } from 'vite-plus/test';
import { makeSyncKicker } from './syncKicker.ts';

it('starts a new interval when the clock goes back and still groups a burst of kicks', () => {
  const run = vi.fn(() => Promise.resolve());
  const kick = makeSyncKicker(run);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
  try {
    kick();
    clock.mockReturnValue(40_000);
    kick();
    expect(run).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(54_999);
    kick();
    expect(run).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(55_000);
    kick();
    expect(run).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
  }
});
