import { foldSearchText } from '@calendar/core';
import type { Heard, TranscriptSegment } from './speech.ts';

/**
 * The other readings of a few words of a phrase, as the recogniser
 * weighed them. A recogniser reads a phrase in segments, and each comes
 * with the readings it weighed for it (`TranscriptSegment.alternatives`,
 * the first one the segment as written): "Lunch tomorrow at" and
 * "Kathamek." with "Kathamic.", "Kafamek.", "Kaffamek.". The words asked
 * about ("Kathamek", the place a model read in the phrase) are found
 * among the segments' words, and each alternative is lined up with its
 * segment word by word, so the words it has where they stood can be
 * taken out. Nothing here reads what a word means: words are compared by
 * their letters alone.
 */

/** One word: where it stands in its text, as written, and as compared. */
interface Word {
  readonly end: number;
  /** Folded (case, accents, ß), letters and digits only: what two words are compared by. */
  readonly key: string;
  readonly start: number;
  /** The word as written, without the punctuation around it. */
  readonly text: string;
}

// A combining mark is part of its letter: "Café" written decomposed keeps its "é".
const EDGE_PUNCTUATION = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;

/** A text's words. A token with no letter or digit in it ("|", "—") is not one. */
export const wordsOf = (text: string): ReadonlyArray<Word> =>
  [...text.matchAll(/\S+/gu)].flatMap((token) => {
    const written = token[0].replaceAll(EDGE_PUNCTUATION, '');
    const key = foldSearchText(written)
      .replaceAll('ß', 'ss')
      .replaceAll(/[^\p{L}\p{N}]/gu, '');
    if (key === '') {
      return [];
    }
    const start = token.index + token[0].indexOf(written);
    return [{ end: start + written.length, key, start, text: written }];
  });

// The tables below are only read in range; a cell off the edge reads as a
// value that can never win: too dear in a cost table, too low in a score table.
const costAt = (row: ReadonlyArray<number> | undefined, j: number): number => row?.[j] ?? Infinity;
const scoreAt = (row: ReadonlyArray<number> | undefined, j: number): number =>
  row?.[j] ?? -Infinity;

/** Letters to change, add or drop to turn one word into the other. */
const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(
        costAt(row, j) + 1,
        costAt(next, j - 1) + 1,
        costAt(row, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return costAt(row, b.length);
};

/** How alike two words are: 1 the same, 0 not a letter in place. */
export const likeness = (a: Word, b: Word): number =>
  a.key === b.key ? 1 : 1 - editDistance(a.key, b.key) / Math.max(a.key.length, b.key.length);

/**
 * One step from a segment's words to an alternative's: a word kept as
 * it is (`same`), read as another (`changed`), not in the alternative
 * (`dropped`), or only in it (`added`).
 */
export type Step =
  | { readonly from: number; readonly kind: 'changed' | 'same'; readonly to: number }
  | { readonly from: number; readonly kind: 'dropped' }
  | { readonly kind: 'added'; readonly to: number };

/**
 * The cheapest way from one list of words to another (edit distance over
 * words): a word read as another costs as much as the two differ, one
 * dropped or added a whole word.
 */
export const alignWords = (
  from: ReadonlyArray<Word>,
  to: ReadonlyArray<Word>,
): ReadonlyArray<Step> => {
  // Row i, column j: the cost of the first i words of `from` to the first j of `to`.
  const cost: Array<ReadonlyArray<number>> = [Array.from({ length: to.length + 1 }, (_, j) => j)];
  for (const [i, word] of from.entries()) {
    const above = cost[i];
    const row = [i + 1];
    for (const [j, other] of to.entries()) {
      row.push(
        Math.min(
          costAt(above, j) + 1 - likeness(word, other),
          costAt(above, j + 1) + 1,
          costAt(row, j) + 1,
        ),
      );
    }
    cost.push(row);
  }
  const steps: Array<Step> = [];
  let i = from.length;
  let j = to.length;
  while (i > 0 || j > 0) {
    const here = costAt(cost[i], j);
    const word = from[i - 1];
    const other = to[j - 1];
    if (word !== undefined && other !== undefined) {
      const like = likeness(word, other);
      if (Math.abs(here - (costAt(cost[i - 1], j - 1) + 1 - like)) < 1e-9) {
        steps.push({ from: i - 1, kind: like === 1 ? 'same' : 'changed', to: j - 1 });
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && Math.abs(here - (costAt(cost[i - 1], j) + 1)) < 1e-9) {
      steps.push({ from: i - 1, kind: 'dropped' });
      i -= 1;
    } else {
      steps.push({ kind: 'added', to: j - 1 });
      j -= 1;
    }
  }
  return steps.reverse();
};

/** Two runs of words found to be the same words: `[start, end)` in each. */
interface Found {
  readonly heard: readonly [number, number];
  readonly words: readonly [number, number];
}

/** A pair of words scores by how alike they are: +1 the same, -1 nothing alike, 0 half. */
const pairScore = (a: Word, b: Word): number => 2 * likeness(a, b) - 1;
/** A word on one side only. */
const GAP_SCORE = -1;
/** Less than this, the words are not among what was heard: one word three-quarters alike. */
const FOUND_SCORE = 0.5;
/** Fewer letters than this in the words found, and a short word ("at", "6") stands for them. */
const FOUND_LETTERS = 4;

/** The run that ends at the pair `end`: back to the first pair after a zero. */
const runTo = (
  score: ReadonlyArray<ReadonlyArray<number>>,
  words: ReadonlyArray<Word>,
  heard: ReadonlyArray<Word>,
  end: { readonly i: number; readonly j: number },
): Found => {
  let { i, j } = end;
  let start = { i, j };
  while (i > 0 && j > 0 && scoreAt(score[i], j) > 0) {
    const here = scoreAt(score[i], j);
    const word = words[i - 1];
    const said = heard[j - 1];
    start = { i, j };
    if (
      word !== undefined &&
      said !== undefined &&
      Math.abs(here - (scoreAt(score[i - 1], j - 1) + pairScore(word, said))) < 1e-9
    ) {
      i -= 1;
      j -= 1;
    } else if (Math.abs(here - (scoreAt(score[i - 1], j) + GAP_SCORE)) < 1e-9) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return { heard: [start.j - 1, end.j], words: [start.i - 1, end.i] };
};

/** The letters and digits of a run's heard words. */
const lettersOf = (run: Found, heard: ReadonlyArray<Word>): number =>
  heard.slice(run.heard[0], run.heard[1]).reduce((sum, word) => sum + word.key.length, 0);

/**
 * Where some words stand among the words heard: the runs most alike
 * (local alignment), so words the model took from an earlier turn ("Cafe
 * Meek, Vienna" when only "Vienna" was said now) or spelled its own way
 * word by word ("Café Prückel" for "Cafe Pruckle") still find the ones
 * that were said; a name split or joined another way ("Figel Miller" for
 * "Figelmiller") does not. A run whose heard words hold too few letters
 * ("at", "6") stands for nothing, however alike. Every run as alike as
 * the best one, in the order they were said: words said twice stand in
 * both places; of two that overlap, the one holding more letters.
 */
export const findWords = (
  words: ReadonlyArray<Word>,
  heard: ReadonlyArray<Word>,
): ReadonlyArray<Found> => {
  // Row i, column j: the best run ending at the i-th of `words` and the j-th heard.
  const score: Array<ReadonlyArray<number>> = [Array.from({ length: heard.length + 1 }, () => 0)];
  for (const [i, word] of words.entries()) {
    const above = score[i];
    const row = [0];
    for (const [j, said] of heard.entries()) {
      row.push(
        Math.max(
          0,
          scoreAt(above, j) + pairScore(word, said),
          scoreAt(above, j + 1) + GAP_SCORE,
          scoreAt(row, j) + GAP_SCORE,
        ),
      );
    }
    score.push(row);
  }
  const runs: Array<{ readonly letters: number; readonly run: Found; readonly score: number }> = [];
  // The first row and column are zeros: no run ends there.
  for (const [i, row] of score.entries()) {
    for (const [j, here] of row.entries()) {
      if (here >= FOUND_SCORE) {
        const run = runTo(score, words, heard, { i, j });
        const letters = lettersOf(run, heard);
        if (letters >= FOUND_LETTERS) {
          runs.push({ letters, run, score: here });
        }
      }
    }
  }
  const best = Math.max(0, ...runs.map((each) => each.score));
  const once: Array<Found> = [];
  for (const { run } of runs
    .filter((each) => Math.abs(each.score - best) < 1e-9)
    .sort((a, b) => b.letters - a.letters || a.run.heard[0] - b.run.heard[0])) {
    if (!once.some((kept) => run.heard[0] < kept.heard[1] && kept.heard[0] < run.heard[1])) {
      once.push(run);
    }
  }
  return once.sort((a, b) => a.heard[0] - b.heard[0]);
};

/** Whether a step belongs to the words `[from, to)` of its segment. */
const inside = (step: Step | undefined, [from, to]: readonly [number, number]): boolean =>
  step !== undefined && step.kind !== 'added' && step.from >= from && step.from < to;

/**
 * The words of an alternative that read the segment's words `[from, to)`:
 * the ones lined up with them, and the ones only the alternative has
 * between them. A word only the alternative has at the edge of the run
 * ("Kaffe" in "at Kaffe Mik" for "at Meek") joins it when the word on its
 * other side is read the same in both (or there is none); beside a word
 * that changed too it could as well be that word's, and the alternative
 * is no reading of the run at all (undefined) — a part of it ("Miller"
 * of "a Figel Miller" for "at Figelmiller") would be searched as a name.
 * Empty when the alternative has no words there.
 */
export const wordsAt = (
  steps: ReadonlyArray<Step>,
  run: readonly [number, number],
  /**
   * The words lined up are a whole phrase, not one segment of it: a word
   * only the alternative has before the first or after the last one is
   * as uncertain as one beside a changed word.
   */
  whole = false,
): ReadonlyArray<number> | undefined => {
  const taken: Array<number> = [];
  const same = (other: Step | undefined) => (other === undefined ? !whole : other.kind === 'same');
  for (const [at, step] of steps.entries()) {
    if (step.kind === 'added') {
      const before = steps.slice(0, at).findLast((each) => each.kind !== 'added');
      const after = steps.slice(at + 1).find((each) => each.kind !== 'added');
      const enters = inside(after, run) && !inside(before, run);
      const leaves = inside(before, run) && !inside(after, run);
      if (inside(before, run) && inside(after, run)) {
        taken.push(step.to);
      } else if (enters || leaves) {
        if (!same(enters ? before : after)) {
          return undefined;
        }
        taken.push(step.to);
      }
    } else if (step.kind !== 'dropped' && inside(step, run)) {
      taken.push(step.to);
    }
  }
  return taken;
};

/** One reading of a segment's part: its words as written, and how far down the recogniser's list. */
interface PartReading {
  readonly keys: string;
  readonly rank: number;
  readonly words: ReadonlyArray<string>;
}

/** Readings of one segment's part at most: the recogniser lists about five. */
const READINGS_PER_PART = 6;
/** Combinations kept while joining the parts: the best by rank. */
const BEAM = 32;

/**
 * Each reading of the words `[from, to)` of a segment: the segment's own
 * first, then each alternative's words there, once each, in the
 * recogniser's order.
 */
const partReadings = (
  segment: TranscriptSegment,
  run: readonly [number, number],
): ReadonlyArray<PartReading> => {
  const own = wordsOf(segment.text);
  const heard = own.slice(run[0], run[1]);
  const readings: Array<PartReading> = [
    { keys: heard.map((word) => word.key).join(' '), rank: 0, words: heard.map((w) => w.text) },
  ];
  for (const alternative of segment.alternatives ?? []) {
    const words = wordsOf(alternative);
    const taken = (wordsAt(alignWords(own, words), run) ?? []).flatMap((at) => words[at] ?? []);
    const keys = taken.map((word) => word.key).join(' ');
    if (taken.length > 0 && !readings.some((reading) => reading.keys === keys)) {
      readings.push({ keys, rank: readings.length, words: taken.map((word) => word.text) });
    }
    if (readings.length >= READINGS_PER_PART) {
      break;
    }
  }
  return readings;
};

/** The parts joined: every combination of the parts' readings, the likeliest first (lowest ranks). */
const combine = (
  parts: ReadonlyArray<ReadonlyArray<PartReading>>,
): ReadonlyArray<{ readonly rank: number; readonly words: ReadonlyArray<string> }> => {
  let joined: ReadonlyArray<{ readonly rank: number; readonly words: ReadonlyArray<string> }> = [
    { rank: 0, words: [] },
  ];
  for (const readings of parts) {
    joined = joined
      .flatMap((sofar) =>
        readings.map((reading) => ({
          rank: sofar.rank + reading.rank,
          words: [...sofar.words, ...reading.words],
        })),
      )
      // Stable: among equals, the last part's reading changes first.
      .sort((a, b) => a.rank - b.rank)
      .slice(0, BEAM);
  }
  return joined;
};

/** Other readings offered at most: each is a search. */
export const ALTERNATIVES_LIMIT = 4;

/** The phrase's words, each with its segment (and that segment's index) and its index within it. */
const segmentWords = (
  segments: ReadonlyArray<TranscriptSegment>,
): ReadonlyArray<{
  readonly segment: number;
  readonly source: TranscriptSegment;
  readonly within: number;
  readonly word: Word;
}> =>
  segments.flatMap((source, segment) =>
    wordsOf(source.text).map((word, within) => ({ segment, source, within, word })),
  );

/**
 * The other readings of `text` among what was heard, the likeliest first:
 * `text` with the words it shares with the phrase read as the segments'
 * alternatives read them, the rest of it as it is ("Café Kathamek,
 * Vienna" → "Café Kaffamek, Vienna"). None when its words are not among
 * what was heard, or the recogniser weighed nothing else for them; never
 * `text` itself, nor two readings of the same words.
 */
export const alternativesFor = (
  heard: Heard,
  text: string,
  limit: number = ALTERNATIVES_LIMIT,
): ReadonlyArray<string> => {
  const own = wordsOf(text);
  const phrase = segmentWords(heard.segments);
  const found = findWords(
    own,
    phrase.map((entry) => entry.word),
  );
  // Every place the words stand, each read as its segments' alternatives
  // have it: the likeliest of all first, the earlier place first among equals.
  const read = found.flatMap((run) => {
    const said = phrase.slice(run.heard[0], run.heard[1]);
    // Each segment the words stand in, with the run of its words they take.
    const runs = new Map<
      number,
      { readonly run: [number, number]; readonly source: TranscriptSegment }
    >();
    for (const entry of said) {
      const from = runs.get(entry.segment)?.run[0] ?? entry.within;
      runs.set(entry.segment, { run: [from, entry.within + 1], source: entry.source });
    }
    const parts = [...runs.values()].map(({ run: part, source }) => partReadings(source, part));
    const first = own[run.words[0]];
    const last = own[run.words[1] - 1];
    if (first === undefined || last === undefined) {
      return [];
    }
    const before = text.slice(0, first.start);
    const after = text.slice(last.end);
    return combine(parts).map(({ rank, words }) => ({
      rank,
      reading: `${before}${words.join(' ')}${after}`,
    }));
  });
  const seen = new Set([own.map((word) => word.key).join(' ')]);
  const readings: Array<string> = [];
  for (const { rank, reading } of read.sort((a, b) => a.rank - b.rank)) {
    const keys = wordsOf(reading)
      .map((word) => word.key)
      .join(' ');
    if (rank > 0 && !seen.has(keys)) {
      seen.add(keys);
      readings.push(reading);
    }
    if (readings.length >= limit) {
      break;
    }
  }
  return readings;
};

/** More letters than this many times the words said, and the other reading is not of them. */
const OTHER_LETTERS = 3;

/** The letters and digits of some words. */
const letters = (list: ReadonlyArray<Word>): number =>
  list.reduce((sum, word) => sum + word.key.length, 0);

/** A reading as compared: its words' keys. */
const keysOf = (reading: string): string =>
  wordsOf(reading)
    .map((word) => word.key)
    .join(' ');

/**
 * `text` as the recogniser of the user's other language wrote its words
 * (`Heard.other`): "Nashmacht" → "Naschmarkt", from "Meet Tom at the
 * Nashmacht on Saturday" and "Miet Tomat Naschmarkt on Saturday". The
 * words are found among what was heard, as for the alternatives, and the
 * other reading is lined up with the whole phrase word by word; the
 * words it has where they stood take their place, the rest of `text`
 * stays. Undefined without another reading, when the words are not among
 * what was heard or stand in it more than once, when the other reading
 * has nothing certain there (`wordsAt`), far more letters than were
 * said or fewer than half the phrase's words (a language written without
 * spaces is one long word), or when it
 * reads them the same, or as `text` already has them.
 */
export const otherLanguageReading = (heard: Heard, text: string): string | undefined =>
  heard.other === undefined ? undefined : readingWithin(heard, text, heard.other);

/**
 * `text` as Apple's recogniser wrote its words, when Parakeet's reading is
 * the phrase (`Heard.apple`): lined up the same way as the other
 * language's reading (`otherLanguageReading`), so a German place Apple
 * spelled right is searched too.
 */
export const appleReading = (heard: Heard, text: string): string | undefined =>
  heard.apple === undefined ? undefined : readingWithin(heard, text, heard.apple);

/** `text` with the words another reading of the whole phrase has where they stood. */
const readingWithin = (heard: Heard, text: string, whole: string): string | undefined => {
  const own = wordsOf(text);
  // The phrase as sent: Apple's segments, or Parakeet's reading when it is the phrase.
  const phrase = wordsOf(heard.text);
  const found = findWords(own, phrase);
  const [run] = found;
  if (run === undefined || found.length > 1) {
    return undefined;
  }
  const other = wordsOf(whole);
  // Fewer than half the words: not a reading word for word (no spaces between them).
  if (other.length * 2 < phrase.length) {
    return undefined;
  }
  const taken = wordsAt(alignWords(phrase, other), run.heard, true);
  if (taken === undefined || taken.length === 0) {
    return undefined;
  }
  const words = taken.flatMap((at) => other[at] ?? []);
  const said = phrase.slice(run.heard[0], run.heard[1]);
  if (
    letters(words) > OTHER_LETTERS * letters(said) ||
    words.map((word) => word.key).join(' ') === said.map((word) => word.key).join(' ')
  ) {
    return undefined;
  }
  const first = own[run.words[0]];
  const last = own[run.words[1] - 1];
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const before = text.slice(0, first.start);
  const after = text.slice(last.end);
  const reading = `${before}${words.map((word) => word.text).join(' ')}${after}`;
  return keysOf(reading) === keysOf(text) ? undefined : reading;
};

/**
 * Every other reading of `text` worth a search: the recogniser's own
 * (`alternativesFor`), with Apple's when Parakeet read the phrase
 * (`appleReading`) and the other language's (`otherLanguageReading`: a
 * name said that language's way is a word of it) right after the
 * likeliest of them. Second, not first: read by the wrong language's
 * recogniser a phrase is mostly noise (a German phrase's English
 * reading), and the recogniser's own best guess must not wait behind
 * that; second is still among the few the lookup has time to search.
 * Apple's goes before the other language's: it listened in the
 * language the user dictates in.
 */
export const readingsFor = (
  heard: Heard,
  text: string,
  limit: number = ALTERNATIVES_LIMIT,
): ReadonlyArray<string> => {
  const own = alternativesFor(heard, text, limit);
  const more: Array<string> = [];
  for (const reading of [appleReading(heard, text), otherLanguageReading(heard, text)]) {
    // One the recogniser weighed too stays where it ranked it.
    if (
      reading !== undefined &&
      ![...own, ...more].some((each) => keysOf(each) === keysOf(reading))
    ) {
      more.push(reading);
    }
  }
  return [...own.slice(0, 1), ...more, ...own.slice(1)].slice(0, limit);
};
