import { searchWords } from '@calendar/core';

/** A word said shorter than this ("in", "my") starts too many names to count as saying one. */
const SHORTEST_SAID = 3;

/** How many letters a name's word and a word said share at least to be one stem ("Schul", "Koch"). */
const SHORTEST_STEM = 4;

/** How long a stretch of letters two words share from where each starts. */
const sharedStart = (one: string, other: string): number => {
  let length = 0;
  while (length < one.length && length < other.length && one[length] === other[length]) {
    length += 1;
  }
  return length;
};

/**
 * Whether a word said names a word of a calendar's or a list's name:
 * the word itself; the start of it ("kid" for "Kids"); one stem, as a
 * German compound or another ending says it ("Schulkalender" for
 * "Schule", "Kochliste" for "Kochen", "Packliste" for "Packing"); the
 * name's last part said first ("Chorkalender" for "Kirchenchor",
 * "Vereinskalender" for "Fußballverein"); or the name inside a longer
 * word ("Reisepackliste" for "Packliste").
 */
const wordNames = (word: string, mine: string): boolean =>
  word === mine ||
  (word.length >= SHORTEST_SAID && mine.startsWith(word)) ||
  sharedStart(word, mine) >= SHORTEST_STEM ||
  Array.from({ length: Math.max(0, mine.length - SHORTEST_STEM + 1) }, (_, at) =>
    mine.slice(at),
  ).some((tail) => word.startsWith(tail)) ||
  (mine.length > SHORTEST_STEM && word.includes(mine));

/** Whether `own` stands in `said` as a run of words, in its order ("to do" in "my to do list"). */
const saidInARow = (own: ReadonlyArray<string>, said: ReadonlyArray<string>): boolean =>
  said.some((_, at) => own.every((mine, offset) => said[at + offset] === mine));

/**
 * Whether the words said name `name`: its words in a row ("to-do" for
 * "To Do"), its words run together ("todo" for "To-Dos"), or one of its
 * words of `SHORTEST_SAID` letters or more by `wordNames`. A shorter word
 * of a name ("to" of "To Do") names nothing alone: "add it to the task
 * list" does not say To Do.
 */
const nameSaid = (name: string, said: ReadonlyArray<string>): boolean => {
  const own = searchWords(name);
  const joined = own.join('');
  return (
    (own.length > 0 && saidInARow(own, said)) ||
    (joined.length >= SHORTEST_STEM && said.some((word) => wordNames(word, joined))) ||
    own
      .filter((mine) => mine.length >= SHORTEST_SAID)
      .some((mine) => said.some((word) => wordNames(word, mine)))
  );
};

/**
 * Whether a teacher's answer puts its draft in a calendar or a list that
 * no word said so far names: one the person has, taken for one they do
 * not ("the shopping list" filed in Groceries, "my travel calendar" in
 * Trips). The app files a draft in whatever listed name the model writes,
 * so such a row would teach it to guess; the export leaves it out. A
 * check whether a value occurs in the words, never a reading of them.
 */
export const namesUnsaid = (answer: unknown, phrases: ReadonlyArray<string>): boolean => {
  if (typeof answer !== 'object' || answer === null) {
    return false;
  }
  const said = searchWords(phrases.join(' '));
  return [
    (answer as Record<string, unknown>)['calendar'],
    (answer as Record<string, unknown>)['list'],
  ]
    .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    .some((name) => !nameSaid(name, said));
};

/**
 * Whether the export leaves a turn out for the name it files the draft
 * under (`namesUnsaid`): only in a thread about a calendar or list the
 * person does not have (`unlisted`), where no listed name is the one said.
 * The other briefs ask for a name said now and then in the person's other
 * language ("my work calendar" for Arbeit), which no word match tells from
 * a guess.
 */
export const leftOutForItsName = (
  focus: string,
  answer: unknown,
  phrases: ReadonlyArray<string>,
): boolean => focus === 'unlisted' && namesUnsaid(answer, phrases);
