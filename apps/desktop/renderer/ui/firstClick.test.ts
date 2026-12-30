import { expect, it, vi } from 'vite-plus/test';
import { firstClick, firstClicksOnly, watchPresses } from './firstClick.ts';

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

it('counts the second click when the first only brought the window forward', () => {
  const page = new EventTarget();
  const stopPropagation = vi.fn();
  const press = (detail: number) => {
    page.dispatchEvent(new Event('pointerdown'));
    firstClicksOnly({ detail, stopPropagation });
  };
  watchPresses(page);
  press(1);
  press(2);
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  page.dispatchEvent(new Event('blur'));
  press(2);
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  press(3);
  expect(stopPropagation).toHaveBeenCalledTimes(2);
});
