import { expect, it, vi } from 'vite-plus/test';
import { firstClick } from './firstClick.ts';

it('runs for a click and a key press, not for the rest of a double click', () => {
  const run = vi.fn();
  const onClick = firstClick(run);
  onClick({ detail: 1 });
  onClick({ detail: 2 });
  onClick({ detail: 3 });
  expect(run).toHaveBeenCalledTimes(1);
  onClick({ detail: 0 });
  expect(run).toHaveBeenCalledTimes(2);
});
