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
  /** Not the editor's: on to Edit › Undo or Redo (a field's typing), or a dialog's own keys. */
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
 * What was typed into a field since it took the focus: its text when the
 * typing began, and the text the latest input left. Text the app puts in
 * meanwhile ends it — the Assistant's field emptied once its phrase is
 * sent, a title a step changed: the field no longer holds what the
 * typing left.
 */
export interface Typing {
  /** The text the latest input left. */
  readonly last: string;
  /** The text before the first input. */
  readonly start: string;
}

/** Before an input to a field (its `text` as it stands): the typing goes on, or begins. */
export const typingBefore = (typing: Typing | undefined, text: string): Typing =>
  typing?.last === text ? typing : { last: text, start: text };

/**
 * Whether ⌘Z (or ⇧⌘Z, `redo`) belongs to the field the key went to: it
 * holds what its typing left (`Typing`), and for ⌘Z it is not back where
 * that typing began. Nothing typed since the focus came — a title the
 * form focused, the Assistant's field once its phrase is sent — or all
 * of it undone: ⌘Z steps. ⇧⌘Z stays the field's while it holds its
 * typing, since only the menu's Redo brings back what its Undo took; and
 * while a field takes typing no step is ahead to go to.
 */
export const ownsUndo = (
  text: string | undefined,
  typing: Typing | undefined,
  redo: boolean,
): boolean =>
  text !== undefined &&
  typing !== undefined &&
  typing.last === text &&
  (redo || text !== typing.start);

/**
 * ⌘Z steps back, ⇧⌘Z forward — not in a field whose typing they would
 * undo or redo (`typing`, `ownsUndo`), under a dialog or popover, or once
 * something else took the key; and only where there is a step to go to
 * and the steps are free to move (`steps.locked`, as the arrows are).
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
  if (press.shiftKey) {
    return steps.at < steps.of ? 'forward' : 'hold';
  }
  return steps.at > 0 ? 'back' : 'hold';
};
