import { foldSearchText } from '@calendar/core';

/**
 * The calendars and to-do lists a phrase can name, as the Assistant's
 * tuned path handles them (`tuned.ts`): the prompt lists the names there
 * are to choose from, an answer may write one, and the code looks it up
 * among the names it listed. Nothing here reads the words.
 */

/** How many names a prompt lists of each, and how long one may be. */
const NAMES_SHOWN = 12;
const NAME_LENGTH = 40;

/**
 * The names a prompt lists, of the calendars or of the to-do lists there
 * are to choose from, in the order given (the picker's): trimmed, one per
 * spelling (case and accents folded), none longer than a title can
 * reasonably be said, the first dozen. Fewer than two is nothing to
 * choose from, and no line: the prompt is then the one without names.
 */
export const shownNames = (names: ReadonlyArray<string> | undefined): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const kept: Array<string> = [];
  for (const name of names ?? []) {
    const trimmed = name.trim();
    const folded = foldSearchText(trimmed);
    if (trimmed !== '' && trimmed.length <= NAME_LENGTH && !seen.has(folded)) {
      seen.add(folded);
      kept.push(trimmed);
    }
  }
  return kept.length < 2 ? [] : kept.slice(0, NAMES_SHOWN);
};

/**
 * The name an answer wrote, as the prompt listed it: looked up among the
 * names shown, case and accents folded, the whole name. Undefined for a
 * name that was not listed, so a model cannot invent a calendar.
 */
export const namedAmong = (value: unknown, shown: ReadonlyArray<string>): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const folded = foldSearchText(value.trim());
  return shown.find((name) => foldSearchText(name) === folded);
};

/** The calendars and to-do lists a turn can put its draft in, by name. */
export interface TunedContainers {
  /** The writable calendars' names, in the picker's order. */
  readonly calendars?: ReadonlyArray<string> | undefined;
  /** The to-do lists' names, in the picker's order. */
  readonly lists?: ReadonlyArray<string> | undefined;
}
