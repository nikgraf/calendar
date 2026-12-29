import { describe, expect, it } from 'vite-plus/test';
import { makeDialogStack } from './dialogStack.ts';

const key = (name: string) => Object.assign(new Event('keydown'), { key: name });

describe('makeDialogStack', () => {
  it('one Escape closes only the top dialog, even when it closes before the next listener', () => {
    const window = new EventTarget();
    const dialogs = makeDialogStack(window);
    const closed: Array<string> = [];
    // The agent request (z 50) opened first, the editor (z 30) after it —
    // a quick-add that finished while the request was up. Its close runs
    // at once, as React's commit does between a native key's listeners.
    const closeApproval = dialogs.open(50, () => {
      closed.push('approval');
      closeApproval();
    });
    const closeEditor = dialogs.open(30, () => {
      closed.push('editor');
      closeEditor();
    });

    expect(dialogs.count()).toBe(2);
    window.dispatchEvent(key('Escape'));
    expect(closed).toEqual(['approval']);
    expect(dialogs.isOpen()).toBe(true);
    expect(dialogs.count()).toBe(1);
    window.dispatchEvent(key('Escape'));
    expect(closed).toEqual(['approval', 'editor']);
    expect(dialogs.isOpen()).toBe(false);
    expect(dialogs.count()).toBe(0);
  });

  it('Escape held down closes one dialog, and never reaches what is under the next', () => {
    const window = new EventTarget();
    const dialogs = makeDialogStack(window);
    const closed: Array<string> = [];
    dialogs.open(30, () => closed.push('next'));
    const closeFirst = dialogs.open(30, () => {
      closed.push('first');
      closeFirst();
    });
    window.dispatchEvent(key('Escape'));
    window.dispatchEvent(Object.assign(key('Escape'), { repeat: true }));
    expect(closed).toEqual(['first']);
    window.dispatchEvent(key('Escape'));
    expect(closed).toEqual(['first', 'next']);
  });

  it('the highest zIndex is on top whatever the order, then the last opened', () => {
    const window = new EventTarget();
    const dialogs = makeDialogStack(window);
    const seen: Array<string> = [];
    const listen = (name: string) => () => {
      seen.push(name);
    };
    dialogs.open(30, listen('editor'));
    const closeApproval = dialogs.open(50, listen('approval'));
    dialogs.open(30, listen('bar'));

    window.dispatchEvent(key('Escape'));
    closeApproval();
    window.dispatchEvent(key('Escape'));
    expect(seen).toEqual(['approval', 'bar']);
  });
});
