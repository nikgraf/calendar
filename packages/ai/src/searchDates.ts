import { foldSearchText, isNonEmpty, lastOf, Temporal } from '@calendar/core';
import { namedWeekdays } from './grounding.ts';

/**
 * The days a search's typed words name, read by the code from a closed
 * vocabulary (dates), and which of the words name them: the search
 * field offers them as a date token, which takes those words out of the
 * field. A search looks back as often as ahead — "last week", "in
 * October", "the past 3 days" — which the finder never needed, so these
 * readers are the search's own. Where the words name a span with an end
 * ("between Monday and Friday", "since March", "before Christmas"), or
 * more than one day or period, nothing is offered.
 */

/** Lower-case, accent-free text with straight apostrophes and "ss" for ß. */
const words = (phrase: string): string =>
  foldSearchText(phrase).replaceAll(/[‘’`]/g, "'").replaceAll('ß', 'ss');

export interface SearchWindow {
  readonly from: string;
  readonly to: string;
}

/** The days, and the typed words that name them: `count` words from the `first`. */
export interface SearchDates extends SearchWindow {
  readonly count: number;
  readonly first: number;
}

const day = (date: Temporal.PlainDate): SearchWindow => {
  const iso = date.toString();
  return { from: iso, to: iso };
};

const span = (first: Temporal.PlainDate, last: Temporal.PlainDate): SearchWindow => ({
  from: first.toString(),
  to: last.toString(),
});

const monday = (date: Temporal.PlainDate): Temporal.PlainDate =>
  date.subtract({ days: date.dayOfWeek - 1 });

const month = (year: number, monthNumber: number): SearchWindow => {
  const first = new Temporal.PlainDate(year, monthNumber, 1);
  return span(first, first.add({ months: 1 }).subtract({ days: 1 }));
};

const MONTH_NAMES: ReadonlyArray<{ readonly month: number; readonly names: string }> = [
  // "jan" is left out: Jan is a name as often as a month.
  { month: 1, names: 'january|januar|janner' },
  { month: 2, names: 'february|februar|feb' },
  { month: 3, names: 'march|marz|mar' },
  { month: 4, names: 'april|apr' },
  // "may" is a verb as often as a month: only with "in", "last", "next" … before it.
  { month: 5, names: 'mai|may' },
  { month: 6, names: 'june|juni|jun' },
  { month: 7, names: 'july|juli|jul' },
  { month: 8, names: 'august|aug' },
  { month: 9, names: 'september|sept|sep' },
  { month: 10, names: 'october|oktober|oct|okt' },
  { month: 11, names: 'november|nov' },
  { month: 12, names: 'december|dezember|dec|dez' },
];

const ALL_MONTHS = MONTH_NAMES.map((entry) => entry.names).join('|');

const SMALL_NUMBERS: Readonly<Record<string, number>> = {
  acht: 8,
  drei: 3,
  eight: 8,
  five: 5,
  four: 4,
  funf: 5,
  sechs: 6,
  seven: 7,
  sieben: 7,
  six: 6,
  ten: 10,
  three: 3,
  two: 2,
  vier: 4,
  zehn: 10,
  zwei: 2,
};
const SMALL_NUMBER = Object.keys(SMALL_NUMBERS).join('|');

const amountOf = (token: string): number => SMALL_NUMBERS[token] ?? Number(token);

/** A span the code does not read: two ends, a start without an end, an end without a start. */
const SPAN =
  /\b(?:between|zwischen|from|von|since|seit|until|till|bis|(?<!day )before|(?<!day )after|vor|nach|ab|ago)\b/;

/** A month with a day beside it ("Oct 20", "20 October", "20. Oktober"): one day the code does not read. */
const MONTH_DAY = new RegExp(
  `\\b\\d{1,2}\\.?\\s*(?:${ALL_MONTHS})\\b|\\b(?:${ALL_MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\d)`,
);

/** Where in the folded words a reader found its days. */
interface Found {
  readonly index: number;
  readonly length: number;
  readonly window: SearchWindow;
}

/** Which way a bare month leans: the one still to come, or the one already begun. */
type MonthLean = 'ahead' | 'back';

/** How a caller that knows more than the words reads them (Ask's plan fields). */
interface DateReading {
  /** The words are a date's, as a plan's `when`, `from` or `to` are: a bare "May" is the month. */
  readonly dated?: boolean | undefined;
  /** Which way a month named bare leans (`bareMonthYear`). */
  readonly lean?: MonthLean | undefined;
}

type Reader = (text: string, today: Temporal.PlainDate, reading: DateReading) => Found | undefined;

/** The year of a month named bare: this year's, or leaning ahead or back from this month. */
const bareMonthYear = (
  monthNumber: number,
  today: Temporal.PlainDate,
  lean: MonthLean | undefined,
): number =>
  lean === 'ahead' && monthNumber < today.month
    ? today.year + 1
    : lean === 'back' && monthNumber > today.month
      ? today.year - 1
      : today.year;

/**
 * The words that lead into a date belong to it: "in the last month", "im
 * nächsten Monat", "aus dem letzten Jahr", "the day after tomorrow". Read
 * with it, a phrase reads whole, and taking the date takes them too.
 */
const LEAD = String.raw`(?:(?:in|im|during|for|fur|aus|over|within)\s+)?(?:(?:the|die|den|dem|der)\s+)?`;

/** The days `window` names where `pattern`, led as a date may be, matches the words. */
const at = (pattern: RegExp, text: string, window: () => SearchWindow): Found | undefined => {
  const match = new RegExp(String.raw`\b${LEAD}(?:${pattern.source})`).exec(text);
  return match ? { index: match.index, length: match[0].length, window: window() } : undefined;
};

const READERS: ReadonlyArray<Reader> = [
  (text, today) =>
    at(/\b(?:day after tomorrow|ubermorgen)\b/, text, () => day(today.add({ days: 2 }))),
  (text, today) =>
    at(/\b(?:day before yesterday|vorgestern)\b/, text, () => day(today.subtract({ days: 2 }))),
  // German "morgen" is tomorrow; "am Morgen" is a time of day.
  (text, today) =>
    at(/\b(?<!day after )tomorrow\b|(?<!\bam )\bmorgen\b/, text, () => day(today.add({ days: 1 }))),
  (text, today) =>
    at(/\b(?<!day before )yesterday\b|\bgestern\b/, text, () => day(today.subtract({ days: 1 }))),
  (text, today) => at(/\b(?:today|heute|tonight)\b/, text, () => day(today)),
  (text, today) =>
    at(/\b(?:this week|diese woche|dieser woche)\b/, text, () =>
      span(monday(today), monday(today).add({ days: 6 })),
    ),
  (text, today) =>
    at(/\b(?:next week|nachste woche|nachsten woche|kommende woche|kommenden woche)\b/, text, () =>
      span(monday(today).add({ days: 7 }), monday(today).add({ days: 13 })),
    ),
  (text, today) =>
    at(
      /\b(?:last week|past week|previous week|letzte woche|letzten woche|vergangene woche|vergangenen woche|vorige woche|vorigen woche)\b/,
      text,
      () => span(monday(today).subtract({ days: 7 }), monday(today).subtract({ days: 1 })),
    ),
  (text, today) =>
    at(/\b(?:this month|diesen monat|diesem monat)\b/, text, () => month(today.year, today.month)),
  (text, today) =>
    at(/\b(?:next month|nachsten monat|kommenden monat)\b/, text, () => {
      const next = today.with({ day: 1 }).add({ months: 1 });
      return month(next.year, next.month);
    }),
  (text, today) =>
    at(
      /\b(?:last month|past month|previous month|letzten monat|vergangenen monat|vorigen monat)\b/,
      text,
      () => {
        const last = today.with({ day: 1 }).subtract({ months: 1 });
        return month(last.year, last.month);
      },
    ),
  (text, today) =>
    at(/\b(?:this year|dieses jahr|diesem jahr|heuer)\b/, text, () =>
      span(new Temporal.PlainDate(today.year, 1, 1), new Temporal.PlainDate(today.year, 12, 31)),
    ),
  (text, today) =>
    at(
      /\b(?:last year|previous year|letztes jahr|letzten jahr|vergangenes jahr|voriges jahr)\b/,
      text,
      () =>
        span(
          new Temporal.PlainDate(today.year - 1, 1, 1),
          new Temporal.PlainDate(today.year - 1, 12, 31),
        ),
    ),
  (text, today) =>
    at(/\b(?:next year|nachstes jahr|nachsten jahr|kommendes jahr)\b/, text, () =>
      span(
        new Temporal.PlainDate(today.year + 1, 1, 1),
        new Temporal.PlainDate(today.year + 1, 12, 31),
      ),
    ),
  // "the past 3 days", "the last two weeks", "die letzten 3 Monate": up to today.
  (text, today) => {
    const match = new RegExp(
      `\\b${LEAD}(?:last|past|previous|letzten|vergangenen)\\s+(\\d{1,2}|${SMALL_NUMBER})\\s+(days?|weeks?|months?|tagen?|wochen|monaten?)\\b`,
    ).exec(text);
    const [, said, unit] = match ?? [];
    if (!match || said === undefined || unit === undefined) {
      return undefined;
    }
    const amount = amountOf(said);
    const first = /^(?:days?|tagen?)$/.test(unit)
      ? today.subtract({ days: amount - 1 })
      : /^(?:weeks?|wochen)$/.test(unit)
        ? today.subtract({ days: amount * 7 - 1 })
        : today.subtract({ months: amount }).add({ days: 1 });
    return { index: match.index, length: match[0].length, window: span(first, today) };
  },
  // "last Friday", "letzten Freitag": the latest one before today.
  (text, today) => {
    const match = new RegExp(
      String.raw`\b${LEAD}(?:last|past|previous|letzten|vergangenen|vorigen)\s+(\S+)`,
    ).exec(text);
    const [weekday, ...more] = namedWeekdays(match?.[1] ?? '');
    if (!match || weekday === undefined || more.length > 0) {
      return undefined;
    }
    const back = (today.dayOfWeek - weekday + 7) % 7 || 7;
    return {
      index: match.index,
      length: match[0].length,
      window: day(today.subtract({ days: back })),
    };
  },
  // A month: this year's, unless the reading leans (`bareMonthYear`);
  // "last October" the latest before this month, "next October" the first
  // after it, "October 2025" that year's. A leading "in" belongs to it.
  (text, today, { dated = false, lean }) => {
    for (const entry of MONTH_NAMES) {
      // After "with" a month is a person: April, June, August.
      const match = new RegExp(
        `\\b(?:(in|im|during)\\s+)?(?:(last|previous|letzten|next|nachsten|kommenden|this)\\s+)?(?<!(?:with|mit|and|und) )(${entry.names})\\b(?:\\s+(\\d{4}))?`,
      ).exec(text);
      // "may" is a month only where words say so: a word before it, a
      // year after it, or words that are a date's.
      if (
        !match ||
        (match[3] === 'may' &&
          match[1] === undefined &&
          match[2] === undefined &&
          match[4] === undefined &&
          !dated)
      ) {
        continue;
      }
      const found = (window: SearchWindow): Found => ({
        index: match.index,
        length: match[0].length,
        window,
      });
      if (match[4]) {
        return found(month(Number(match[4]), entry.month));
      }
      const qualifier = match[2];
      if (qualifier !== undefined && /^(?:last|previous|letzten)$/.test(qualifier)) {
        return found(month(entry.month < today.month ? today.year : today.year - 1, entry.month));
      }
      if (qualifier !== undefined && qualifier !== 'this') {
        return found(month(entry.month > today.month ? today.year : today.year + 1, entry.month));
      }
      return found(
        month(
          qualifier === undefined ? bareMonthYear(entry.month, today, lean) : today.year,
          entry.month,
        ),
      );
    }
    return undefined;
  },
];

/** Day words, each counted once ("today" and "tonight" are one). */
const DAY_WORDS: ReadonlyArray<RegExp> = [
  /\b(?:today|heute|tonight)\b/,
  /\b(?<!day after )tomorrow\b|(?<!\bam )\bmorgen\b/,
  /\b(?<!day before )yesterday\b|\bgestern\b/,
  /\b(?:day after tomorrow|ubermorgen)\b/,
  /\b(?:day before yesterday|vorgestern)\b/,
];

const PERIOD =
  /\b(?:this|next|last|past|previous|coming|diese[nmrs]?|nachste[nmrs]?|kommende[nmrs]?|letzte[nmrs]?|vergangene[nmrs]?|vorige[nmrs]?)\s+(?:week|month|year|woche|monat|jahr)\b/g;

/**
 * How many things the words name days by: day words, weeks, months and
 * years, weekdays, month names, written dates. A reader reads one; words
 * naming two ("Friday next week", "today through Friday") are left alone.
 */
const dateMentions = (text: string, phrase: string): number =>
  DAY_WORDS.filter((pattern) => pattern.test(text)).length +
  (text.match(PERIOD) ?? []).length +
  namedWeekdays(phrase).length +
  MONTH_NAMES.filter((entry) =>
    new RegExp(
      `\\b(?<!(?:with|mit|and|und) )(?:${entry.month === 5 ? 'mai' : entry.names})\\b`,
    ).test(text),
  ).length +
  (text.match(/\b\d{1,2}[./]\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/g) ?? []).length;

/**
 * The days `terms` (the words typed, split on spaces) name, and which of
 * them name them: a day (yesterday, today, tomorrow and the days either
 * side), this / last / next week, month or year, the past N days, weeks
 * or months, last <weekday>, a month by name. Undefined when they name
 * none, more than one, a span with an end ("between", "since", "until",
 * "before"), or a month with a day beside it. A month named bare is this
 * year's; leaning (Ask's next or latest) the one still to come or the
 * one already begun.
 */
export const searchDatesIn = (
  terms: ReadonlyArray<string>,
  referenceDate: string,
  reading: DateReading = {},
): SearchDates | undefined => {
  const folded = terms.map(words);
  const text = folded.join(' ');
  const phrase = terms.join(' ');
  if (SPAN.test(text) || MONTH_DAY.test(text) || dateMentions(text, phrase) > 1) {
    return undefined;
  }
  const today = Temporal.PlainDate.from(referenceDate);
  const found = READERS.map((read) => read(text, today, reading)).filter(
    (entry): entry is Found => entry !== undefined,
  );
  // Two readers naming the same days ("today" and "tonight") count once.
  const windows = new Set(found.map(({ window }) => `${window.from}..${window.to}`));
  const first = found[0];
  if (first === undefined || windows.size !== 1) {
    return undefined;
  }
  // The typed words the match covers, by where each starts in the joined text.
  const covered: Array<number> = [];
  let start = 0;
  folded.forEach((word, index) => {
    const end = start + word.length;
    if (start < first.index + first.length && end > first.index) {
      covered.push(index);
    }
    start = end + 1;
  });
  if (!isNonEmpty(covered)) {
    return undefined;
  }
  return {
    count: lastOf(covered) - covered[0] + 1,
    first: covered[0],
    from: first.window.from,
    to: first.window.to,
  };
};
