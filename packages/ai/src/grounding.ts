import { foldSearchText } from '@calendar/core';

/**
 * The few words the Assistant's code reads deterministically, none of
 * them to decide what a phrase means: the meals and parts of the day
 * (their times place a proposed slot, `slotProposals.ts`, and name find
 * a time's bounds in its prompt), the weekdays (the search's date
 * reader, `searchDates.ts`), the number words a length or a count is
 * said in (`extras.ts`), and a rename, which keeps a meal word or a
 * weekday in a new title from moving the event. English and German.
 * Find a time is read by a model, without word rules.
 */

/** Lower-case, accent-free text with straight apostrophes and "ss" for ß: what every pattern here is matched against. */
const words = (phrase: string): string =>
  foldSearchText(phrase)
    .replaceAll(/[‘’`]/g, "'")
    .replaceAll('ß', 'ss');

// --- Meals and parts of the day ------------------------------------------

export type Period =
  | 'afternoon'
  | 'breakfast'
  | 'brunch'
  | 'dinner'
  | 'evening'
  | 'lunch'
  | 'morning'
  | 'night';

export interface PeriodTimes {
  /** The finder's daily bounds for the period. */
  readonly earliestTime: string;
  readonly latestTime: string;
  /** Where quick-add puts an event that names the period and no clock time. */
  readonly startTime: string;
}

/**
 * Meals first: "dinner tonight" is dinner. Morning, afternoon and evening
 * share the finder's preset bounds, so a phrase lights the preset up.
 * German "morgen" is left out on purpose — folded, it is also "tomorrow".
 */
const PERIODS: ReadonlyArray<{
  readonly names: string;
  readonly period: Period;
  readonly times: PeriodTimes;
}> = [
  {
    names: 'breakfast|fruhstuck',
    period: 'breakfast',
    times: { earliestTime: '07:00', latestTime: '10:00', startTime: '08:00' },
  },
  {
    names: 'brunch',
    period: 'brunch',
    times: { earliestTime: '10:00', latestTime: '13:00', startTime: '11:00' },
  },
  {
    names: String.raw`lunch(?:time)?|mittag\w*`,
    period: 'lunch',
    times: { earliestTime: '11:30', latestTime: '14:00', startTime: '12:30' },
  },
  {
    names: 'dinner|supper|abendessen',
    period: 'dinner',
    times: { earliestTime: '18:00', latestTime: '21:00', startTime: '19:00' },
  },
  {
    names: 'mornings?|vormittags?',
    period: 'morning',
    times: { earliestTime: '08:00', latestTime: '12:00', startTime: '09:00' },
  },
  {
    names: 'afternoons?|nachmittags?',
    period: 'afternoon',
    times: { earliestTime: '12:00', latestTime: '17:00', startTime: '14:00' },
  },
  {
    names: 'evenings?|tonight|abends?|feierabend|after work|nach der arbeit',
    period: 'evening',
    times: { earliestTime: '17:00', latestTime: '21:00', startTime: '18:00' },
  },
  {
    names: 'nights?|nachts?',
    period: 'night',
    times: { earliestTime: '19:00', latestTime: '23:00', startTime: '20:00' },
  },
];

/** The meal or part of the day the phrase names, if any. */
export const periodOf = (phrase: string): Period | undefined => {
  const text = words(phrase);
  return PERIODS.find((entry) => new RegExp(`\\b(?:${entry.names})\\b`).test(text))?.period;
};

export const periodTimes = (period: Period): PeriodTimes =>
  PERIODS.find((entry) => entry.period === period)!.times;

// --- Number words ---------------------------------------------------------

/**
 * German "ein" is not here — "um ein paar Dinge" names no time — and is
 * read only right before "Uhr".
 */
const NUMBER_WORDS = {
  acht: 8,
  drei: 3,
  eight: 8,
  eins: 1,
  eleven: 11,
  elf: 11,
  five: 5,
  four: 4,
  funf: 5,
  neun: 9,
  nine: 9,
  one: 1,
  sechs: 6,
  seven: 7,
  sieben: 7,
  six: 6,
  ten: 10,
  three: 3,
  twelve: 12,
  two: 2,
  vier: 4,
  zehn: 10,
  zwei: 2,
  zwolf: 12,
} as const;

/** The number words a length or a count may be said in, as a pattern (shared with `extras.ts`). */
export const NUMBER_WORD = Object.keys(NUMBER_WORDS).join('|');

/** Number words a length is written in, beyond the clock's one to twelve. */
const LENGTH_WORDS = {
  dreissig: 30,
  eighteen: 18,
  fifteen: 15,
  fifty: 50,
  forty: 40,
  'forty-five': 45,
  fourteen: 14,
  funfundvierzig: 45,
  funfzig: 50,
  hundert: 100,
  hundred: 100,
  neunzig: 90,
  nineteen: 19,
  ninety: 90,
  sechzig: 60,
  seventeen: 17,
  sixteen: 16,
  sixty: 60,
  thirteen: 13,
  thirty: 30,
  twenty: 20,
  vierzig: 40,
  zwanzig: 20,
} as const;
export const LENGTH_WORD = Object.keys(LENGTH_WORDS)
  .sort((left, right) => right.length - left.length)
  .join('|');
/** "twenty-five", "twenty five", "fünfundzwanzig": tens and ones as one number. */
export const COMPOUND_NUMBER =
  '(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](?:one|two|three|four|five|six|seven|eight|nine)|(?:ein|zwei|drei|vier|funf|sechs|sieben|acht|neun)und(?:zwanzig|dreissig|vierzig|funfzig|sechzig)';
const TENS = {
  dreissig: 30,
  eighty: 80,
  fifty: 50,
  forty: 40,
  funfzig: 50,
  ninety: 90,
  sechzig: 60,
  seventy: 70,
  sixty: 60,
  thirty: 30,
  twenty: 20,
  vierzig: 40,
  zwanzig: 20,
} as const;

/** A quantity as said: digits (a decimal comma allowed), a number word, a compound, or an article for one. */
export const quantityOf = (token: string): number => {
  const compound = /^([a-z]+)[- ]([a-z]+)$/.exec(token) ?? /^([a-z]+)und([a-z]+)$/.exec(token);
  if (compound) {
    const [, first = '', second = ''] = compound;
    // English says the tens first, German the ones ("fünfundzwanzig").
    const tens = first in TENS ? first : second;
    const ones = tens === first ? second : first;
    return (
      (TENS[tens as keyof typeof TENS] ?? 0) +
      (ones === 'ein' ? 1 : (NUMBER_WORDS[ones as keyof typeof NUMBER_WORDS] ?? 0))
    );
  }
  if (token in LENGTH_WORDS) {
    return LENGTH_WORDS[token as keyof typeof LENGTH_WORDS];
  }
  if (token in NUMBER_WORDS) {
    return NUMBER_WORDS[token as keyof typeof NUMBER_WORDS];
  }
  return /^(?:an?|eine?[nrs]?)$/.test(token) ? 1 : Number(token.replace(',', '.'));
};

// --- Days -----------------------------------------------------------------

/**
 * Weekday names and the abbreviations that are nothing else; "sat" and
 * "sun" are words of their own, and German "mi"/"do"/"so" are too.
 */
/** A part of the day a German weekday may carry as one word ("Montagabend", "sonntagmorgens"). */
const GERMAN_DAY_PARTS = 'morgen|vormittag|mittag|nachmittag|abend|nacht';
const german = (day: string): string => `${day}(?:s|(?:${GERMAN_DAY_PARTS})s?)?`;
const WEEKDAYS: ReadonlyArray<{ readonly day: number; readonly names: string }> = [
  { day: 1, names: `mondays?|mon|${german('montag')}` },
  { day: 2, names: `tuesdays?|tues?|${german('dienstag')}` },
  { day: 3, names: `wednesdays?|wed|${german('mittwoch')}` },
  { day: 4, names: `thursdays?|thu|thur|thurs|${german('donnerstag')}` },
  { day: 5, names: `fridays?|fri|${german('freitag')}` },
  { day: 6, names: `saturdays?|${german('samstag')}|sonnabends?` },
  { day: 7, names: `sundays?|${german('sonntag')}` },
];

const weekdaysIn = (text: string): ReadonlyArray<number> =>
  WEEKDAYS.filter((entry) => new RegExp(`\\b(?:${entry.names})\\b`).test(text)).map(
    (entry) => entry.day,
  );

/** The ISO weekdays (1 = Monday … 7 = Sunday) the phrase names, in week order. */
export const namedWeekdays = (phrase: string): ReadonlyArray<number> => weekdaysIn(words(phrase));

/**
 * A rename ("call it team dinner", "nenn es Teamessen"): the new title is
 * all there is — a meal word, a weekday or a finder cue in the name must
 * not move the event or go looking for a slot.
 */
const RENAME =
  /\b(?:call it|name it|rename|retitle|titled?|nenn(?:e|t)?\s+(?:es|ihn|sie)?|umbenennen|heisst)\b/;

export const isRenamePhrase = (phrase: string): boolean => RENAME.test(words(phrase));
