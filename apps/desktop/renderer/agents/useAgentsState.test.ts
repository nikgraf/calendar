import { describe, expect, it } from 'vite-plus/test';
import { newestAnswers } from './useAgentsState.ts';

describe('the agents state reads', () => {
  it('keep the newest answer when two reads answer out of order', () => {
    const order = newestAnswers();
    const first = order.issue();
    const second = order.issue();
    expect(order.take(second)).toBe(true);
    // The older read answers last: its state is older than the one shown.
    expect(order.take(first)).toBe(false);
    expect(order.take(order.issue())).toBe(true);
  });

  it('apply each read once, in order when they answer in order', () => {
    const order = newestAnswers();
    const first = order.issue();
    const second = order.issue();
    expect(order.take(first)).toBe(true);
    expect(order.take(second)).toBe(true);
    expect(order.take(second)).toBe(false);
  });
});
