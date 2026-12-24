import { describe, expect, it } from 'vite-plus/test';
import { movedHighlight, shownHighlight } from './suggestionHighlight.ts';

describe('shownHighlight', () => {
  it('is the row pointed at, or the last one once the list is shorter', () => {
    expect(shownHighlight({ count: 3, pointed: 1, stale: false })).toBe(1);
    expect(shownHighlight({ count: 1, pointed: 2, stale: false })).toBe(0);
  });

  it('is none for an earlier query, an empty list and nothing pointed at', () => {
    expect(shownHighlight({ count: 3, pointed: 1, stale: true })).toBe(-1);
    expect(shownHighlight({ count: 0, pointed: 0, stale: false })).toBe(-1);
    expect(shownHighlight({ count: 3, pointed: -1, stale: false })).toBe(-1);
  });
});

describe('movedHighlight', () => {
  it('goes around the ends, and from none to the first or the last row', () => {
    expect(movedHighlight(0, 1, 3)).toBe(1);
    expect(movedHighlight(2, 1, 3)).toBe(0);
    expect(movedHighlight(0, -1, 3)).toBe(2);
    expect(movedHighlight(-1, 1, 3)).toBe(0);
    expect(movedHighlight(-1, -1, 3)).toBe(2);
  });
});
