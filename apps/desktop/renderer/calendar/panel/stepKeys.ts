/**
 * ⌘Z and ⇧⌘Z in the editor: a step back and a step forward through the
 * draft's steps, as the footer's arrows and the card's Undo take them.
 *
 * The Edit menu's stock Undo and Redo hold the same keys, and on the Mac
 * the page hears a key before the menu does: a key the page stops
 * (`preventDefault`) never reaches the menu, one it leaves goes on to
 * Edit › Undo — Chromium's undo of the newest typing anywhere on the
 * page, whichever field it was in. So the editor leaves the keys to a
 * field only while they would undo or redo what was typed into that
 * field since it took the focus (`ownsUndo`), and to a dialog or popover
 * over the editor; everywhere else it takes them.
 */

/** What ⌘Z or ⇧⌘Z does in the editor. */
export type StepKeyAction =
  /** Not the editor's: on to Edit › Undo or Redo (a field's typing, an editor with no steps), or a dialog's own keys. */
  | 'pass'
  /**
   * The editor's, with nothing to do — at the first step or the last, or
   * while a phrase is read or a write runs: stopped all the same, so
   * Edit › Undo does not reach into typing elsewhere on the page.
   */
  | 'hold'
  | 'back'
  | 'forward';

/** The key, as a `KeyboardEvent` carries it. */
export interface StepKeyPress {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  /** Something before the editor took the key already. */
  readonly defaultPrevented: boolean;
  readonly key: string;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/** The input types that hold typed text, with an undo of their own (a date or time field has none). */
const TEXT_TYPES = new Set(['email', 'number', 'password', 'search', 'tel', 'text', 'url']);

/**
 * The text of a field that takes typing; none for anything else: a field
 * read only or disabled (the form while an older step is on show), a
 * date, a time, a checkbox, a menu, a button.
 */
export const typedText = (target: EventTarget | null): string | undefined => {
  const element = target as {
    readonly disabled?: boolean;
    readonly isContentEditable?: boolean;
    readonly readOnly?: boolean;
    readonly tagName?: string;
    readonly textContent?: string | null;
    readonly type?: string;
    readonly value?: string;
  } | null;
  if (element?.isContentEditable) {
    return element.textContent ?? '';
  }
  const field =
    element?.tagName === 'TEXTAREA' ||
    (element?.tagName === 'INPUT' && TEXT_TYPES.has(element.type ?? ''));
  return field && !element.disabled && !element.readOnly ? (element.value ?? '') : undefined;
};

/**
 * What was typed into a field since the focus came to it: its text when
 * the typing began, and the text the latest input left. Text the app puts
 * in meanwhile ends it — the Assistant's field emptied once its phrase is
 * sent, a title a step changed: the field no longer holds what the
 * typing left.
 */
export interface Typing {
  /** The text the latest input left. */
  readonly last: string;
  /** The text before the first input. */
  readonly start: string;
  /**
   * The latest input was Edit › Undo's (`historyUndo`). Back at the start
   * that way, the typing is all undone; deleted back to it by hand, the
   * deletion is still there to undo.
   */
  readonly undone: boolean;
}

/**
 * The field the focus came to last and what was typed into it, kept from
 * the page's own events (`fieldTyping`). One field at a time: Edit › Undo
 * is the page's, so another field's typing is never one ⌘Z may leave to it.
 */
export interface FieldTyping {
  /**
   * The text the field held as the latest input began (`beforeinput`),
   * until that input lands. A Backspace at the start deletes nothing and
   * no input follows: nothing was typed.
   */
  readonly before: string | undefined;
  readonly field: EventTarget | null;
  /** What was typed into it since the focus came, once an input landed. */
  readonly typing: Typing | undefined;
}

export const noTyping: FieldTyping = { before: undefined, field: null, typing: undefined };

/** What the page tells of a field, as `fieldTyping` takes it. */
export type FieldEvent =
  | { readonly field: EventTarget; readonly kind: 'focus' }
  | { readonly field: EventTarget; readonly kind: 'beforeinput'; readonly text: string }
  | {
      readonly field: EventTarget;
      readonly kind: 'input';
      readonly text: string;
      /** Edit › Undo's input (`historyUndo`). */
      readonly undo: boolean;
    }
  /**
   * The app writes the fields: a phrase being read (refused, its words
   * come back), a step written or put on show. Whatever was typed is no
   * longer what Edit › Undo would take back.
   */
  | { readonly kind: 'reset' };

/** An input landed: the typing goes on while the field held what it left, or begins where the input found it. */
const typedInto = (
  { before, typing }: FieldTyping,
  { text, undo }: { readonly text: string; readonly undo: boolean },
): Typing | undefined => {
  if (before === undefined) {
    // No `beforeinput` ahead of it: it can only go on.
    return typing === undefined ? undefined : { ...typing, last: text, undone: undo };
  }
  return typing?.last === before
    ? { ...typing, last: text, undone: undo }
    : { last: text, start: before, undone: undo };
};

/**
 * The record after one of the page's events. The focus coming back to
 * the same field — the window brought to the front again — keeps its
 * typing; another field begins with none. A field typed into before its
 * focus was seen (one focused as the editor opened) begins at its first
 * input.
 */
export const fieldTyping = (state: FieldTyping, event: FieldEvent): FieldTyping => {
  switch (event.kind) {
    case 'focus':
      return event.field === state.field ? state : { ...noTyping, field: event.field };
    case 'beforeinput':
      return event.field === state.field
        ? { ...state, before: event.text }
        : { ...noTyping, before: event.text, field: event.field };
    case 'input':
      return event.field === state.field
        ? { before: undefined, field: state.field, typing: typedInto(state, event) }
        : state;
    case 'reset':
      return { ...noTyping, field: state.field };
  }
};

/**
 * Whether ⌘Z (or ⇧⌘Z, `redo`) belongs to the field the key went to
 * (`target`): it is the one the record is of, it holds what its typing
 * left, and for ⌘Z the menu's Undo has not brought it back where that
 * typing began. Nothing typed since the focus came — a title the form
 * focused, the Assistant's field once its phrase is sent — or all of it
 * undone: ⌘Z steps. ⇧⌘Z stays the
 * field's while it holds its typing, since only the menu's Redo brings
 * back what its Undo took; and while a field takes typing no step is
 * ahead to go to.
 */
export const ownsUndo = (
  { field, typing }: FieldTyping,
  target: EventTarget | null,
  redo: boolean,
): boolean => {
  const text = typedText(target);
  return (
    target === field &&
    text !== undefined &&
    typing !== undefined &&
    typing.last === text &&
    (redo || text !== typing.start || !typing.undone)
  );
};

/**
 * ⌘Z steps back, ⇧⌘Z forward — not in a field whose typing they would
 * undo or redo (`typing`, `ownsUndo`), under a dialog or popover, once
 * something else took the key, or in an editor with no steps; and only
 * where there is a step to go to and the steps are free to move
 * (`steps.locked`, as the arrows are).
 */
export const stepKeyAction = (
  press: StepKeyPress,
  {
    dialog,
    steps,
    typing,
  }: {
    /** A dialog or popover of the window is open: its keys are its own. */
    readonly dialog: boolean;
    readonly steps: { readonly at: number; readonly locked: boolean; readonly of: number };
    /** The key belongs to the field it went to, for its typing (`ownsUndo`). */
    readonly typing: boolean;
  },
): StepKeyAction => {
  const shortcut =
    press.metaKey && !press.ctrlKey && !press.altKey && press.key.toLowerCase() === 'z';
  if (!shortcut || press.defaultPrevented || dialog || typing) {
    return 'pass';
  }
  if (steps.locked) {
    return 'hold';
  }
  if (steps.of === 0) {
    // No steps in this editor (nothing said, a new item made in the
    // Form): the keys stay the menu's, as they are without the editor.
    return 'pass';
  }
  if (press.shiftKey) {
    return steps.at < steps.of ? 'forward' : 'hold';
  }
  return steps.at > 0 ? 'back' : 'hold';
};
