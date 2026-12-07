import { describe, expect, it } from 'vite-plus/test';
import { closeEnded, closeWaits, type PendingClose } from './editorClose.ts';

const close = (opening: number): PendingClose => ({ done: () => undefined, opening });

describe("An editor's close after its write", () => {
  it('waits for the grid only while its editor is on the panel', () => {
    expect(closeWaits(5, 5)).toBe(true);
    // A late reply: another editor was opened while the write ran.
    expect(closeWaits(6, 5)).toBe(false);
    // Or the panel went back to the rail.
    expect(closeWaits(undefined, 5)).toBe(false);
  });

  it('ends only itself: a close asked meanwhile waits on', () => {
    const older = close(5);
    const newer = close(6);
    expect(closeEnded(older, older)).toBeNull();
    // The older close's timer fires after the newer editor asked to close.
    expect(closeEnded(newer, older)).toBe(newer);
    expect(closeEnded(null, older)).toBeNull();
  });
});
