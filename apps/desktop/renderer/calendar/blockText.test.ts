import { describe, expect, it } from 'vite-plus/test';
import { clearPixels, isCompact } from './blockText.ts';

const HOUR = 48;
const minutes = (count: number) => count / (24 * 60);

describe('clearPixels', () => {
  it('is the whole block when nothing lies over it', () => {
    expect(clearPixels({ clearHeight: minutes(105) }, 84, HOUR)).toBe(84);
  });

  it('stops where a later block starts over it', () => {
    // A draft from 8:00 to 9:45 with an event from 8:30: half an hour clear.
    expect(clearPixels({ clearHeight: minutes(30) }, 84, HOUR)).toBe(24);
  });

  it('is the whole block while it is dragged, on top of the rest', () => {
    expect(clearPixels({ clearHeight: minutes(30) }, 84, HOUR, true)).toBe(84);
  });
});

describe('isCompact', () => {
  it('leaves the time out of a clear head too short for two lines', () => {
    // The covered draft above: its time line would sit under the event.
    expect(isCompact(clearPixels({ clearHeight: minutes(30) }, 84, HOUR))).toBe(true);
    expect(isCompact(clearPixels({ clearHeight: minutes(40) }, 84, HOUR))).toBe(false);
  });
});
