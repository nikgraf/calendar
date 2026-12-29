import { expect, it, vi } from 'vite-plus/test';
import { firstClick, firstClicksOnly } from './firstClick.ts';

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

it('stops the second click of a double click before what is inside sees it', () => {
  const stopPropagation = vi.fn();
  // A key press, then a click.
  firstClicksOnly({ detail: 0, stopPropagation });
  firstClicksOnly({ detail: 1, stopPropagation });
  expect(stopPropagation).not.toHaveBeenCalled();
  firstClicksOnly({ detail: 2, stopPropagation });
  expect(stopPropagation).toHaveBeenCalledTimes(1);
});
