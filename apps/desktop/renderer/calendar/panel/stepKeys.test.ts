import { describe, expect, it } from 'vite-plus/test';
import { ownsUndo, type StepKeyPress, stepKeyAction, typedText, typingBefore } from './stepKeys.ts';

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

const input = (more: Record<string, unknown> = {}) =>
  ({
    disabled: false,
    readOnly: false,
    tagName: 'INPUT',
    type: 'text',
    value: 'Lunch',
    ...more,
  }) as unknown as EventTarget;

describe('typedText', () => {
  it('reads a field that takes typing', () => {
    expect(typedText(input())).toBe('Lunch');
    for (const type of ['email', 'number', 'password', 'search', 'tel', 'url']) {
      expect(typedText(input({ type }))).toBe('Lunch');
    }
    expect(typedText(input({ tagName: 'TEXTAREA', type: 'textarea', value: '' }))).toBe('');
    expect(
      typedText({ isContentEditable: true, textContent: 'Notes' } as unknown as EventTarget),
    ).toBe('Notes');
  });

  it('reads nothing from a field that takes no typing', () => {
    expect(typedText(input({ readOnly: true }))).toBeUndefined();
    expect(typedText(input({ disabled: true }))).toBeUndefined();
    for (const type of ['checkbox', 'date', 'radio', 'time']) {
      expect(typedText(input({ type }))).toBeUndefined();
    }
    expect(typedText({ tagName: 'SELECT', value: 'cal-e2e' } as unknown as EventTarget)).toBe(
      undefined,
    );
    expect(typedText({ tagName: 'BUTTON' } as unknown as EventTarget)).toBeUndefined();
    expect(typedText({ isContentEditable: false, tagName: 'BODY' } as unknown as EventTarget)).toBe(
      undefined,
    );
    expect(typedText(null)).toBeUndefined();
  });
});

describe('typingBefore', () => {
  it('begins at the text the field holds, and goes on while it holds what the typing left', () => {
    const begun = typingBefore(undefined, 'Lunch');
    expect(begun).toEqual({ last: 'Lunch', start: 'Lunch' });
    const typed = { ...begun, last: 'Lunch at noon' };
    expect(typingBefore(typed, 'Lunch at noon')).toBe(typed);
  });

  it('begins again once the app changed the text: the Assistant’s field emptied after its phrase', () => {
    expect(typingBefore({ last: 'at 3', start: '' }, '')).toEqual({ last: '', start: '' });
  });
});

describe('ownsUndo', () => {
  const typed = { last: 'Lunch at noon', start: 'Lunch' };

  it('gives both keys to a field while it holds what was typed into it', () => {
    expect(ownsUndo('Lunch at noon', typed, false)).toBe(true);
    expect(ownsUndo('Lunch at noon', typed, true)).toBe(true);
    // Its typing undone to nothing: ⇧⌘Z is the menu's Redo, to bring it back.
    expect(ownsUndo('', { last: '', start: 'at 3' }, true)).toBe(true);
  });

  it('gives ⌘Z to the steps once the field is back where its typing began', () => {
    expect(ownsUndo('Lunch', { ...typed, last: 'Lunch' }, false)).toBe(false);
    expect(ownsUndo('Lunch', { ...typed, last: 'Lunch' }, true)).toBe(true);
  });

  it('gives both keys to the steps where nothing was typed since the focus came', () => {
    // The title the form focused, holding the phrase's words.
    expect(ownsUndo('Lunch with Sarah', undefined, false)).toBe(false);
    expect(ownsUndo('Lunch with Sarah', undefined, true)).toBe(false);
  });

  it('gives both keys to the steps once the app changed what the typing left', () => {
    // The Assistant's field, emptied once its phrase was sent.
    expect(ownsUndo('', { last: 'at 3', start: '' }, false)).toBe(false);
    expect(ownsUndo('', { last: 'at 3', start: '' }, true)).toBe(false);
  });

  it('never gives a key to a field that takes no typing', () => {
    expect(ownsUndo(undefined, typed, false)).toBe(false);
    expect(ownsUndo(undefined, typed, true)).toBe(false);
  });
});
