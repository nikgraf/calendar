/**
 * ⌘Z and ⇧⌘Z in the editor: a step back and a step forward through the
 * draft's steps, as the footer's arrows and the card's Undo take them.
 *
 * The Edit menu's stock Undo and Redo hold the same keys, and on the Mac
 * the page hears a key before the menu does: a key the page stops
 * (`preventDefault`) never reaches the menu, one it leaves goes on to
 * Edit › Undo, which undoes typing in the focused field. So the editor
 * takes the keys only where that typing is not what they would undo: a
 * field the person is typing in keeps them (`ownsUndo`), and so do a
 * dialog or popover over the editor.
 */

/** What ⌘Z or ⇧⌘Z does in the editor. */
export type StepKeyAction =
  /** Not the editor's: on to Edit › Undo or Redo (a field's typing), or a dialog's own keys. */
  | 'pass'
  /**
   * The editor's, with nothing to do — at the first step or the last, or
   * while a phrase is read or a write runs: stopped all the same, so
   * Edit › Undo does not reach into a field the person has left.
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
 * Whether the element a key went to keeps ⌘Z for its own text: a field
 * that takes typing and holds some. An empty one has nothing typed to
 * undo — the Assistant's field once a phrase is sent, a guest field once
 * the guest is in — and neither has a field that takes no typing (read
 * only, disabled, a date or a checkbox), so there the keys step.
 */
export const ownsUndo = (target: EventTarget | null): boolean => {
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
    return (element.textContent ?? '') !== '';
  }
  const field =
    element?.tagName === 'TEXTAREA' ||
    (element?.tagName === 'INPUT' && TEXT_TYPES.has(element.type ?? ''));
  return field && !element.disabled && !element.readOnly && (element.value ?? '') !== '';
};

/**
 * ⌘Z steps back, ⇧⌘Z forward — not in a field that keeps them for its
 * text (`typing`, `ownsUndo`), under a dialog or popover, or once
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
    /** The key went to a field that keeps ⌘Z for its own text (`ownsUndo`). */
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
