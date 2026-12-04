import { describe, expect, it } from 'vite-plus/test';
import {
  type FieldTyping,
  fieldTyping,
  noTyping,
  ownsUndo,
  type StepKeyPress,
  stepKeyAction,
  typedText,
} from './stepKeys.ts';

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

  it('leaves the keys to the Edit menu in an editor with no steps: nothing said, a new item made in the Form', () => {
    const none = { at: 0, locked: false, of: 0 };
    expect(stepKeyAction(undo, { ...free, steps: none })).toBe('pass');
    expect(stepKeyAction(redo, { ...free, steps: none })).toBe('pass');
    // The first phrase being read: held, as any phrase is.
    expect(stepKeyAction(undo, { ...free, steps: { ...none, locked: true } })).toBe('hold');
  });

  it('holds the keys where there is no step to go to, or the steps cannot move', () => {
    expect(stepKeyAction(undo, { ...free, steps: { at: 0, locked: false, of: 2 } })).toBe('hold');
    expect(stepKeyAction(redo, { ...free, steps: { at: 2, locked: false, of: 2 } })).toBe('hold');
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

/** A text field the tests type into: its value changes as the events say. */
interface Field {
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly tagName: string;
  readonly type: string;
  value: string;
}
const field = (value = '', type = 'text'): Field => ({
  disabled: false,
  readOnly: false,
  tagName: 'INPUT',
  type,
  value,
});
const target = (of: Field) => of as unknown as EventTarget;
/** Typing as the page tells it: `beforeinput` with the text as it stands, then `input` with the new. */
const typeInto = (state: FieldTyping, into: Field, text: string) => {
  const before = fieldTyping(state, { field: target(into), kind: 'beforeinput', text: into.value });
  into.value = text;
  return fieldTyping(before, { field: target(into), kind: 'input', text, undo: false });
};
const owns = (state: FieldTyping, of: Field, redo = false) => ownsUndo(state, target(of), redo);
const focusOn = (state: FieldTyping, on: Field) =>
  fieldTyping(state, { field: target(on), kind: 'focus' });

describe('fieldTyping and ownsUndo', () => {
  it('gives both keys to a field while it holds what was typed into it since the focus came', () => {
    const title = field('Lunch');
    let state = focusOn(noTyping, title);
    // The title the form focused, holding the phrase's words: nothing typed.
    expect(owns(state, title)).toBe(false);
    expect(owns(state, title, true)).toBe(false);
    state = typeInto(state, title, 'Lunch at');
    state = typeInto(state, title, 'Lunch at noon');
    expect(state.typing).toEqual({ last: 'Lunch at noon', start: 'Lunch', undone: false });
    expect(owns(state, title)).toBe(true);
    expect(owns(state, title, true)).toBe(true);
  });

  it('gives ⌘Z to the steps once the typing is all undone, and keeps ⇧⌘Z to bring it back', () => {
    const phrase = field();
    let state = typeInto(focusOn(noTyping, phrase), phrase, 'at 3');
    // Edit › Undo: an input, and Chromium may send no `beforeinput` ahead of it.
    phrase.value = '';
    state = fieldTyping(state, { field: target(phrase), kind: 'input', text: '', undo: true });
    expect(owns(state, phrase)).toBe(false);
    expect(owns(state, phrase, true)).toBe(true);
  });

  it('keeps ⌘Z for a field deleted back to where its typing began by hand: the deletion is to undo', () => {
    const phrase = field();
    // Typed, selected and deleted: empty again, with Edit › Undo bringing the words back.
    const state = typeInto(typeInto(focusOn(noTyping, phrase), phrase, 'at 3'), phrase, '');
    expect(owns(state, phrase)).toBe(true);
    expect(owns(state, phrase, true)).toBe(true);
  });

  it('counts nothing typed for a key that deleted nothing', () => {
    const phrase = field();
    // Backspace in the empty field: `beforeinput`, and no input after it.
    const state = fieldTyping(focusOn(noTyping, phrase), {
      field: target(phrase),
      kind: 'beforeinput',
      text: '',
    });
    expect(owns(state, phrase)).toBe(false);
    expect(owns(state, phrase, true)).toBe(false);
  });

  it('ends the typing where the app changed the text, and begins it again at the next input', () => {
    const phrase = field();
    let state = typeInto(focusOn(noTyping, phrase), phrase, 'at 3');
    // The phrase sent: the field emptied by the app, with no input.
    phrase.value = '';
    expect(owns(state, phrase)).toBe(false);
    expect(owns(state, phrase, true)).toBe(false);
    state = typeInto(state, phrase, 'a');
    expect(state.typing).toEqual({ last: 'a', start: '', undone: false });
    expect(owns(state, phrase)).toBe(true);
  });

  it('lets the typing go when the app writes the fields, though they hold the same words again', () => {
    const phrase = field();
    // A refused phrase: emptied while read, its words put back.
    const state = fieldTyping(typeInto(focusOn(noTyping, phrase), phrase, 'repeat weekly'), {
      kind: 'reset',
    });
    expect(phrase.value).toBe('repeat weekly');
    expect(owns(state, phrase)).toBe(false);
    expect(owns(state, phrase, true)).toBe(false);
  });

  it('keeps the typing when the focus comes back to the same field, and lets it go for another', () => {
    const title = field('Lunch');
    const notes = field();
    const typed = typeInto(focusOn(noTyping, title), title, 'Lunch at noon');
    // The window brought to the front again: the focus comes back to the title.
    expect(owns(focusOn(typed, title), title)).toBe(true);
    // Another field, and back.
    const away = focusOn(focusOn(typed, notes), title);
    expect(owns(away, title)).toBe(false);
    // A key that went to another field than the record's.
    expect(owns(typed, notes, true)).toBe(false);
  });

  it('begins at the first input in a field focused before its focus was seen', () => {
    const phrase = field();
    const state = typeInto(noTyping, phrase, 'at 3');
    expect(state.typing).toEqual({ last: 'at 3', start: '', undone: false });
    expect(owns(state, phrase)).toBe(true);
  });

  it('never gives a key to a field that takes no typing', () => {
    const date = field('2026-12-04', 'date');
    const state = typeInto(focusOn(noTyping, date), date, '2026-12-05');
    expect(owns(state, date)).toBe(false);
    expect(owns(state, date, true)).toBe(false);
  });
});
