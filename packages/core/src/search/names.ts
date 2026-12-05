import { foldSearchText } from './match.ts';
import { searchWords } from './textIndex.ts';

/**
 * The people and places search offers as filters while a word is typed:
 * looked up in the user's own items, never in a list of words. A name is
 * offered when the last words typed start words of it ("sar" for Sarah
 * Keller, "sarah kel" too), the most used first.
 */

/** A person or place the items hold, with how many hold it. */
export interface NamedEntry {
  readonly count: number;
  readonly label: string;
  /** What a filter on it looks for: a guest's address, a place's text. */
  readonly value: string;
  readonly words: ReadonlyArray<string>;
}

/** Up to how many of the last words typed a name may stand for. */
const RUN_WORDS = 3;

/** A last word shorter than this offers nothing: one letter starts half the names. */
const OFFER_FROM = 2;

/**
 * The distinct entries, one per folded value, counted. Pass one entry per
 * item that holds it; the label seen most often names it.
 */
export const countNames = (
  entries: Iterable<{ readonly label: string; readonly value: string }>,
): ReadonlyArray<NamedEntry> => {
  const byValue = new Map<string, { count: number; labels: Map<string, number>; value: string }>();
  for (const { label, value } of entries) {
    const key = foldSearchText(value.trim());
    if (key === '') {
      continue;
    }
    const entry = byValue.get(key) ?? { count: 0, labels: new Map<string, number>(), value };
    entry.count += 1;
    entry.labels.set(label, (entry.labels.get(label) ?? 0) + 1);
    byValue.set(key, entry);
  }
  return [...byValue.values()].map(({ count, labels, value }) => {
    const label = [...labels].reduce((kept, entry) => (entry[1] > kept[1] ? entry : kept))[0];
    return {
      count,
      label,
      value,
      words: [...new Set([...searchWords(label), ...searchWords(value)])],
    };
  });
};

/**
 * The entries the last words of `terms` (the words typed, as the field
 * splits them on spaces) start, for the longest run of up to three that
 * starts any, most used first: `words` says how many of the last words
 * typed they stand for.
 */
export const namesStartedBy = (
  names: ReadonlyArray<NamedEntry>,
  terms: ReadonlyArray<string>,
  limit: number,
): { readonly names: ReadonlyArray<NamedEntry>; readonly words: number } | undefined => {
  const last = searchWords(terms.at(-1) ?? '').at(-1);
  if (last === undefined || last.length < OFFER_FROM) {
    return undefined;
  }
  for (let size = Math.min(RUN_WORDS, terms.length); size > 0; size -= 1) {
    const run = terms.slice(-size).flatMap((term) => searchWords(term));
    const found = names.filter((name) =>
      run.every((word) => name.words.some((own) => own.startsWith(word))),
    );
    if (found.length > 0) {
      const ordered = [...found].sort(
        (a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
      );
      return { names: ordered.slice(0, limit), words: size };
    }
  }
  return undefined;
};
