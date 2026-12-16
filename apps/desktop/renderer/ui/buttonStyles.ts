/**
 * The face every button but the main one is drawn on, and with it the
 * segmented control's thumb and a chip inside a field: lighter than the
 * ground, with the fine edge (App.css). A field is the opposite, a fill
 * darker than its ground with no edge (ui/fieldStyles.ts), so the two
 * are told apart by tone.
 */
export const CONTROL_FACE_CLASS = 'bg-control shadow-edge';

/** The face as a button: under the pointer its tone shifts and its edge firms up. */
export const CONTROL_CLASS = `${CONTROL_FACE_CLASS} not-disabled:hover:bg-control-hover not-disabled:hover:shadow-edge-hover`;

/**
 * An action word inside a sentence (…add them in Calendar. Open Calendar),
 * the one action that is not a `Button`: underlined all the time in the
 * control-boundary grey, which turns the word's own color on hover.
 */
export const TEXT_LINK_CLASS =
  'text-primary underline decoration-hairline-strong underline-offset-2 not-disabled:hover:decoration-current disabled:opacity-50';
