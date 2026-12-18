import { foldSearchText } from './match.ts';

/**
 * The words search reads in an item, and how a query's words meet them.
 *
 * An item's text is split into folded words (accents and case dropped,
 * anything not a letter or digit a break), and each distinct word points
 * at the items and fields that hold it. A query word meets a word of the
 * text where they are equal, at its start, or inside it (three letters
 * or more: "arzt" in "Zahnarzt"). A query word of five letters or more
 * that meets no word at all is read as a word one edit away ("lunhc" as
 * "lunch"), and the match says so. Every query word must be met.
 *
 * Only the vocabulary is scanned per query word, never the items, so a
 * search costs the same with ten thousand events as with a hundred.
 */

/** Where in an item a word stands, best first: a title outweighs people and place, which outweigh notes. */
export type SearchField = 'notes' | 'people' | 'place' | 'title';

const FIELDS: ReadonlyArray<SearchField> = ['title', 'people', 'place', 'notes'];

const FIELD_WEIGHT: Readonly<Record<SearchField, number>> = {
  notes: 1,
  people: 3,
  place: 3,
  title: 4,
};

/** How a query word met a word of the text, best first. */
type WordMatch = 'exact' | 'inside' | 'near' | 'start';

const MATCH_SCORE: Readonly<Record<WordMatch, number>> = {
  exact: 4,
  inside: 2,
  near: 1,
  start: 3,
};

/** Shorter query words meet only the start of a word: "ab" inside every "kabel" is noise. */
const INSIDE_FROM = 3;

/** Shorter query words are never read as a near spelling: one edit makes another short word. */
const NEAR_FROM = 5;

/** An item's text as search reads it. */
export interface IndexedText {
  readonly notes?: string | undefined;
  /** Guests' names and addresses, each one entry. */
  readonly people?: ReadonlyArray<string>;
  readonly place?: string | undefined;
  readonly title: string;
}

/** A query word that met nothing as typed, and the word it was read as. */
export interface NearReading {
  readonly read: string;
  readonly typed: string;
}

export interface TextMatches {
  /** Query words read as a near spelling. */
  readonly near: ReadonlyArray<NearReading>;
  /** Each item that holds every query word (by its position), with how well: higher is better. */
  readonly scores: ReadonlyMap<number, number>;
}

export interface TextIndex {
  /**
   * The items holding every word of `words` (folded query words). No words
   * match every item with a score of 0. `exact` turns near spellings off.
   * `strongest` lets each word meet only its strongest kind of match the
   * items hold: whole words if any item holds it whole, else word starts,
   * else insides — Ask's answers count the word asked about, not every
   * word that holds it ("ann" and "planning").
   */
  readonly match: (
    words: ReadonlyArray<string>,
    options?: { readonly exact?: boolean; readonly strongest?: boolean },
  ) => TextMatches;
  readonly size: number;
}

/** The folded words of a text: split on anything that is not a letter or a digit. */
export const searchWords = (text: string): ReadonlyArray<string> =>
  foldSearchText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

const fieldText = (item: IndexedText, field: SearchField): ReadonlyArray<string> => {
  switch (field) {
    case 'notes':
      return item.notes === undefined ? [] : [item.notes];
    case 'people':
      return item.people ?? [];
    case 'place':
      return item.place === undefined ? [] : [item.place];
    case 'title':
      return [item.title];
  }
};

const wordMatch = (typed: string, word: string): WordMatch | undefined =>
  word === typed
    ? 'exact'
    : word.startsWith(typed)
      ? 'start'
      : typed.length >= INSIDE_FROM && word.includes(typed)
        ? 'inside'
        : undefined;

/**
 * At most one edit apart: one letter changed, added or dropped, or two
 * neighbours swapped ("lunhc" and "lunch").
 */
export const withinOneEdit = (a: string, b: string): boolean => {
  if (a === b) {
    return true;
  }
  if (Math.abs(a.length - b.length) > 1) {
    return false;
  }
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) {
    same += 1;
  }
  if (a.length === b.length) {
    return (
      a.slice(same + 1) === b.slice(same + 1) ||
      (a[same] === b[same + 1] &&
        a[same + 1] === b[same] &&
        a.slice(same + 2) === b.slice(same + 2))
    );
  }
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(same + 1) === shorter.slice(same);
};

export const buildTextIndex = (items: ReadonlyArray<IndexedText>): TextIndex => {
  // A word's postings: item position × field count + field index, one per field holding it.
  const postings = new Map<string, Array<number>>();
  items.forEach((item, position) => {
    FIELDS.forEach((field, fieldIndex) => {
      const seen = new Set<string>();
      for (const text of fieldText(item, field)) {
        for (const word of searchWords(text)) {
          if (seen.has(word)) {
            continue;
          }
          seen.add(word);
          const entry = position * FIELDS.length + fieldIndex;
          const list = postings.get(word);
          if (list) {
            list.push(entry);
          } else {
            postings.set(word, [entry]);
          }
        }
      }
    });
  });
  const vocabulary = [...postings.keys()];

  /** Each item holding one of `met`, with its best score for this query word. */
  const scoresOf = (met: ReadonlyArray<readonly [string, WordMatch]>): Map<number, number> => {
    const best = new Map<number, number>();
    for (const [word, how] of met) {
      for (const entry of postings.get(word) ?? []) {
        const position = Math.floor(entry / FIELDS.length);
        const field = FIELDS[entry % FIELDS.length];
        if (field === undefined) {
          continue;
        }
        const score = MATCH_SCORE[how] * FIELD_WEIGHT[field];
        if ((best.get(position) ?? 0) < score) {
          best.set(position, score);
        }
      }
    }
    return best;
  };

  /** The near word most items hold: the one the notice names. */
  const mostUsed = (words: ReadonlyArray<string>): string =>
    words.reduce((kept, word) =>
      (postings.get(word)?.length ?? 0) > (postings.get(kept)?.length ?? 0) ? word : kept,
    );

  const match: TextIndex['match'] = (words, options) => {
    if (words.length === 0) {
      return { near: [], scores: new Map(items.map((_, position) => [position, 0])) };
    }
    const near: Array<NearReading> = [];
    let total: Map<number, number> | undefined;
    for (const typed of new Set(words)) {
      let met: Array<readonly [string, WordMatch]> = [];
      for (const word of vocabulary) {
        const how = wordMatch(typed, word);
        if (how !== undefined) {
          met.push([word, how]);
        }
      }
      if (options?.strongest === true) {
        const best = Math.max(...met.map(([, how]) => MATCH_SCORE[how]));
        met = met.filter(([, how]) => MATCH_SCORE[how] === best);
      }
      if (met.length === 0 && options?.exact !== true && typed.length >= NEAR_FROM) {
        // One spelling, the one the notice names: "maria" reads as Marta
        // or as Marie, never as both under one name.
        const close = vocabulary.filter((word) => withinOneEdit(typed, word));
        if (close.length > 0) {
          const read = mostUsed(close);
          met = [[read, 'near']];
          near.push({ read, typed });
        }
      }
      const scores = scoresOf(met);
      if (total === undefined) {
        total = scores;
      } else {
        const next = new Map<number, number>();
        for (const [position, score] of total) {
          const more = scores.get(position);
          if (more !== undefined) {
            next.set(position, score + more);
          }
        }
        total = next;
      }
      if (total.size === 0) {
        return { near, scores: total };
      }
    }
    return { near, scores: total ?? new Map() };
  };

  return { match, size: items.length };
};

const isLetter = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** A piece of a text, marked where a query word met it. */
export interface MarkedPiece {
  readonly marked: boolean;
  readonly text: string;
}

/**
 * The text cut where `words` (folded query words, and the words near
 * spellings were read as) meet it, as the index meets them: at a word's
 * start, or inside it for three letters or more. Folding is done letter
 * by letter, so a mark lands on the letters as written ("Café").
 */
export const markMatches = (
  text: string,
  words: ReadonlyArray<string>,
): ReadonlyArray<MarkedPiece> => {
  // The folded text, and for each folded letter the index of the letter it came from.
  let folded = '';
  const origin: Array<number> = [];
  // Code units, as `text[index]` reads them, so the indices line up with the text's.
  const letters = text.split('');
  for (const [index, letter] of letters.entries()) {
    const piece = foldSearchText(letter);
    folded += piece;
    for (let count = 0; count < piece.length; count += 1) {
      origin.push(index);
    }
  }
  const marks = Array.from({ length: text.length }, () => false);
  for (const word of new Set(words.filter((entry) => entry !== ''))) {
    let from = folded.indexOf(word);
    while (from !== -1) {
      const atStart = !isLetter(folded[from - 1]);
      if (atStart || word.length >= INSIDE_FROM) {
        for (const source of origin.slice(from, from + word.length)) {
          marks[source] = true;
        }
      }
      from = folded.indexOf(word, from + 1);
    }
  }
  const pieces: Array<MarkedPiece> = [];
  for (const [index, letter] of letters.entries()) {
    const marked = marks[index] ?? false;
    const last = pieces.at(-1);
    if (last?.marked === marked) {
      pieces[pieces.length - 1] = { marked, text: last.text + letter };
    } else {
      pieces.push({ marked, text: letter });
    }
  }
  return pieces;
};
