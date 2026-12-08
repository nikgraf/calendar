import { foldSearchText, isValidEmail } from '@calendar/core';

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
 * One calendar's or list's name as the Assistant meets it (the guide's
 * "Your calendars and lists"): listed in its prompt, so saying it puts an
 * entry there (`heard`; `address` when the name is an email address, as a
 * Google account's own calendar is called, listed but hard to say), or
 * not listed, longer than a name can be (`long`) or past the first dozen
 * (`past`).
 */
export interface NameReading {
  readonly kind: 'address' | 'heard' | 'long' | 'past';
  readonly name: string;
}

/**
 * The names a prompt is given, each read as `shownNames` reads it, in the
 * order given and one per spelling. None where fewer than two would be
 * listed: with nothing to choose from, there is nothing to say.
 */
export const nameReadings = (
  names: ReadonlyArray<string> | undefined,
): ReadonlyArray<NameReading> => {
  const shown = new Set(shownNames(names).map((name) => foldSearchText(name)));
  if (shown.size === 0) {
    return [];
  }
  const seen = new Set<string>();
  const readings: Array<NameReading> = [];
  for (const name of names ?? []) {
    const trimmed = name.trim();
    const folded = foldSearchText(trimmed);
    if (trimmed === '' || seen.has(folded)) {
      continue;
    }
    seen.add(folded);
    const kind = shown.has(folded)
      ? isValidEmail(trimmed)
        ? 'address'
        : 'heard'
      : trimmed.length > NAME_LENGTH
        ? 'long'
        : 'past';
    readings.push({ kind, name: trimmed });
  }
  return readings;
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
