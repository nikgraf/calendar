/**
 * The face every button but the main one is drawn on, and with it the
 * segmented control's thumb and a chip inside a field: `control`, the
 * lightest tone of the appearance, always with the fine edge (App.css).
 * On a white ground the face is the ground's own white and the edge
 * alone marks it. A field is `fill`, a tone off its ground, and never
 * has an edge (ui/fieldStyles.ts): the edge and the tone tell the two
 * apart.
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
