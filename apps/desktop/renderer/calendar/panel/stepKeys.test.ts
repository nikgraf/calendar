import { describe, expect, it } from 'vite-plus/test';
import { ownsUndo, type StepKeyPress, stepKeyAction } from './stepKeys.ts';

const press = (key: string, more: Partial<StepKeyPress> = {}): StepKeyPress => ({
  altKey: false,
  ctrlKey: false,
  defaultPrevented: false,
  key,
  metaKey: true,
  shiftKey: false,
  ...more,
});
const undo = press('z');
const redo = press('z', { shiftKey: true });
/** Step 1 of 2 on show: one to go back to, one ahead. */
const middle = { at: 1, locked: false, of: 2 };
const free = { dialog: false, steps: middle, typing: false };

describe('stepKeyAction', () => {
  it('steps back on ⌘Z and forward on ⇧⌘Z', () => {
    expect(stepKeyAction(undo, free)).toBe('back');
    expect(stepKeyAction(redo, free)).toBe('forward');
    // Shift may report the capital, and Caps Lock does without it.
    expect(stepKeyAction(press('Z', { shiftKey: true }), free)).toBe('forward');
    expect(stepKeyAction(press('Z'), free)).toBe('back');
  });

  it('leaves the keys to a field typed in, a dialog, and a key already taken', () => {
    expect(stepKeyAction(undo, { ...free, typing: true })).toBe('pass');
    expect(stepKeyAction(redo, { ...free, typing: true })).toBe('pass');
    expect(stepKeyAction(undo, { ...free, dialog: true })).toBe('pass');
    expect(stepKeyAction(press('z', { defaultPrevented: true }), free)).toBe('pass');
  });

  it('leaves every other key alone, Z with other modifiers included', () => {
    expect(stepKeyAction(press('z', { metaKey: false }), free)).toBe('pass');
    expect(stepKeyAction(press('z', { ctrlKey: true, metaKey: false }), free)).toBe('pass');
    expect(stepKeyAction(press('z', { ctrlKey: true }), free)).toBe('pass');
    expect(stepKeyAction(press('z', { altKey: true }), free)).toBe('pass');
    expect(stepKeyAction(press('y'), free)).toBe('pass');
    expect(stepKeyAction(press('Meta'), free)).toBe('pass');
  });

  it('holds the keys where there is no step to go to, or the steps cannot move', () => {
    expect(stepKeyAction(undo, { ...free, steps: { at: 0, locked: false, of: 2 } })).toBe('hold');
    expect(stepKeyAction(redo, { ...free, steps: { at: 2, locked: false, of: 2 } })).toBe('hold');
    // Nothing said or edited yet.
    expect(stepKeyAction(undo, { ...free, steps: { at: 0, locked: false, of: 0 } })).toBe('hold');
    expect(stepKeyAction(redo, { ...free, steps: { at: 0, locked: false, of: 0 } })).toBe('hold');
    // A phrase being read, a write running.
    expect(stepKeyAction(undo, { ...free, steps: { ...middle, locked: true } })).toBe('hold');
    expect(stepKeyAction(redo, { ...free, steps: { ...middle, locked: true } })).toBe('hold');
  });
});

const input = (more: Record<string, unknown> = {}) => ({
  disabled: false,
  readOnly: false,
  tagName: 'INPUT',
  type: 'text',
  value: 'Lunch',
  ...more,
});

describe('ownsUndo', () => {
  it('keeps ⌘Z for a text field that holds typed words', () => {
    expect(ownsUndo(input() as unknown as EventTarget)).toBe(true);
    for (const type of ['email', 'number', 'password', 'search', 'tel', 'url']) {
      expect(ownsUndo(input({ type }) as unknown as EventTarget)).toBe(true);
    }
    expect(
      ownsUndo(input({ tagName: 'TEXTAREA', type: 'textarea' }) as unknown as EventTarget),
    ).toBe(true);
    expect(
      ownsUndo({ isContentEditable: true, textContent: 'Notes' } as unknown as EventTarget),
    ).toBe(true);
  });

  it('hands ⌘Z to the steps from an empty field: the Assistant’s once a phrase is sent', () => {
    expect(ownsUndo(input({ value: '' }) as unknown as EventTarget)).toBe(false);
    expect(ownsUndo(input({ tagName: 'TEXTAREA', value: '' }) as unknown as EventTarget)).toBe(
      false,
    );
    expect(ownsUndo({ isContentEditable: true, textContent: '' } as unknown as EventTarget)).toBe(
      false,
    );
  });

  it('hands ⌘Z to the steps from a field that takes no typing', () => {
    expect(ownsUndo(input({ readOnly: true }) as unknown as EventTarget)).toBe(false);
    expect(ownsUndo(input({ disabled: true }) as unknown as EventTarget)).toBe(false);
    for (const type of ['checkbox', 'date', 'radio', 'time']) {
      expect(ownsUndo(input({ type }) as unknown as EventTarget)).toBe(false);
    }
    expect(ownsUndo({ tagName: 'SELECT', value: 'cal-e2e' } as unknown as EventTarget)).toBe(false);
    expect(ownsUndo({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(ownsUndo({ isContentEditable: false, tagName: 'BODY' } as unknown as EventTarget)).toBe(
      false,
    );
    expect(ownsUndo(null)).toBe(false);
  });
});
