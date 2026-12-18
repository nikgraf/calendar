import { Temporal } from '@calendar/core';
import type { QuickAddPrefill } from './normalizeQuickAdd.ts';

/**
 * Capture: a pasted email or the text read off a screenshot in, every event
 * it describes out. What every way of reading it shares: the text tidied
 * and cut for the model (`prepareCaptureText`), the notes kept of it
 * (`captureNotes`), the year a date without one falls in, and the drafts
 * in order. The Assistant's model reads the events (`tunedCapture.ts`).
 */

/**
 * Events one answer lists at most: a piece of a schedule holds no more
 * rows than this (`PIECE_SLOTS`), and a mail fewer.
 */
export const MAX_ANSWER_EVENTS = 16;
/** Events per capture, a schedule's pieces together: a conference's few days. */
export const MAX_CAPTURE_EVENTS = 60;
/** Characters of a text a capture reads, in pieces (`capturePieces`); a page's longest schedule. */
export const MAX_CAPTURE_CHARS = 24_000;
/** Longest token kept whole; tracking URLs and base64 junk are clipped. */
const MAX_TOKEN_CHARS = 60;
/**
 * What a long token has to look like to be clipped: a URL, or a run of
 * ASCII word characters (base64, a tracking id). Prose without spaces —
 * a Japanese or Chinese paragraph is one "token" — is left whole.
 */
const CLIPPABLE_TOKEN = /^(?:https?:\/\/|www\.)|[A-Za-z0-9+/=_%&?.~:#-]{60,}/;
/** The line the source text follows in the prompt; the fixture model keys on it. */
export const CAPTURE_TEXT_MARKER = 'Text:\n';

/**
 * Where a quoted reply starts. Everything from the first such line on is
 * someone else's earlier mail, which usually repeats the same event with
 * the dates it had before they changed.
 */
const QUOTED_REPLY = [
  /^>/,
  /^On .+ wrote:$/,
  /^Am .+ schrieb.*:$/,
  /^-{2,}\s*Original Message\s*-{2,}$/i,
  /^_{10,}$/,
];

/** A token over the model's length, shortened: the model reads no tracking URL to its end. */
const clipToken = (token: string): string =>
  token.length > MAX_TOKEN_CHARS && CLIPPABLE_TOKEN.test(token)
    ? `${token.slice(0, MAX_TOKEN_CHARS)}…`
    : token;

/**
 * Pasted or recognised text, tidied: one kind of newline, invisible
 * spaces made plain, each line trimmed with one space between its words,
 * quoted replies cut, no runs of blank lines. The lines stay the text's
 * own: nothing here can tell a wrapped sentence from a poster's rows, so
 * none are joined. The model's text has its over-long words clipped
 * (`clipped`); the notes keep them whole. Where the quoted reply starts is
 * read off the clipped lines for both, so the notes end at the line the
 * model stops reading at: a rule of underscores over the clip length is
 * no marker for it (an invite's frame), and the notes read on with it.
 */
const tidyCaptureText = (raw: string, words: 'clipped' | 'whole'): string => {
  const tokens = raw
    .replaceAll(/\r\n?/g, '\n')
    .replaceAll(/[ ​⁠﻿]/g, ' ')
    .split('\n')
    .map((line) => line.trim().split(/[ \t]+/));
  const clipped = tokens.map((line) => line.map(clipToken).join(' '));
  const lines = words === 'clipped' ? clipped : tokens.map((line) => line.join(' '));
  // A message that opens with the marker is itself the quoted mail (a
  // forward); only a marker after some unquoted content cuts.
  let sawContent = false;
  let cutAt = -1;
  for (const [index, line] of clipped.entries()) {
    const isMarker = QUOTED_REPLY.some((marker) => marker.test(line));
    if (isMarker && sawContent) {
      cutAt = index;
      break;
    }
    sawContent ||= line.length > 0 && !isMarker;
  }
  const kept = (cutAt === -1 ? lines : lines.slice(0, cutAt)).join('\n');
  return kept.replaceAll(/\n{3,}/g, '\n\n').trim();
};

/**
 * Makes pasted or recognised text fit the model: tidied
 * (`tidyCaptureText`), over-long tokens clipped, and a hard cap at a line
 * boundary. Deterministic on purpose — what the model sees is
 * reproducible from what the user pasted.
 */
export const prepareCaptureText = (
  raw: string,
  maxChars: number,
): { text: string; truncated: boolean } => {
  const text = tidyCaptureText(raw, 'clipped');
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const head = text.slice(0, maxChars);
  const lastBreak = head.lastIndexOf('\n');
  return { text: (lastBreak > 0 ? head.slice(0, lastBreak) : head).trim(), truncated: true };
};

/**
 * The most a draft's notes keep of the text it was read from: more than
 * one prompt holds of it (`TUNED_CAPTURE_TEXT_CHARS`), so a text read
 * whole keeps all it was read from (a longer one, read in pieces, keeps
 * its start), and well under the 8192 characters Google holds as a
 * description (core `mirror/transform.ts`), so what the user writes
 * beside it still fits.
 */
export const MAX_CAPTURE_NOTES_CHARS = 6000;
/** What notes cut short end in, on a line of its own. */
const NOTES_CUT_MARK = '\n…';
/** How far back a cut looks for the end of a word. */
const NOTES_CUT_LOOKBACK = 200;

/** Never half of a character: a cut between the two halves of a surrogate pair drops the first too. */
const wholeCharacters = (text: string): string => {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd8_00 && last <= 0xdb_ff ? text.slice(0, -1) : text;
};

/**
 * A text with no gap near its end, cut where it ends: without the run of
 * ASCII it ends in when `next`, the character after it, goes on with the
 * run — a link or an id, and half a link opens another page. Prose
 * without spaces has no such run and is cut where the room ends, as is a
 * text that is one run.
 */
const withoutBrokenRun = (text: string, next: string): string => {
  const run = /^[!-~]/.test(next) ? (/[!-~]+$/.exec(text)?.[0] ?? '') : '';
  return run.length > 0 && run.length < text.length
    ? text.slice(0, -run.length)
    : wholeCharacters(text);
};

/**
 * The text a capture read, as the notes of the drafts it made: tidied as
 * the model's text is (`tidyCaptureText`), every word whole — a link in
 * a mail is the part most worth keeping. Past `MAX_CAPTURE_NOTES_CHARS`
 * the rest is dropped at the end of a word, or before the link the room
 * ends in (`withoutBrokenRun`), and the notes end in `…`, so a cut is
 * seen in the editor before anything is saved.
 */
export const captureNotes = (raw: string): string => {
  const text = tidyCaptureText(raw, 'whole');
  if (text.length <= MAX_CAPTURE_NOTES_CHARS) {
    return text;
  }
  const room = MAX_CAPTURE_NOTES_CHARS - NOTES_CUT_MARK.length;
  // One character past the room: a gap right there means the last word is whole.
  const head = text.slice(0, room + 1);
  const gap = Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'));
  const kept =
    gap > room - NOTES_CUT_LOOKBACK
      ? head.slice(0, gap)
      : withoutBrokenRun(text.slice(0, room), text.charAt(room));
  return `${kept.trimEnd()}${NOTES_CUT_MARK}`;
};

/** How far in the past a date may lie before an unstated year is read as "next year". */
export const PAST_GRACE_DAYS = 30;

/** How many words from its year the rest of a date may stand: "7 December 2026", "2026. december 7.". */
const DATE_WORDS = 2;
/** A number that may be a day of the month: one or two digits of their own, never a clock's ("09:12", "8 PM", "19 Uhr"). */
const DAY_NUMBER = /(?<![\d:])\d{1,2}(?![\d:])(?!\s*(?:[ap]\.?m|uhr)\b)/giu;
/** A word that is one number of a date written in numbers: the "7." and "12." of "7. 12. 2026". */
const NUMBER_WORD = /^\d{1,2}[./]?$/u;
/**
 * A month written as a word among a date's numbers ("Mar" of
 * "14–16-Mar-2026"): letters after a number, never the "T" of an ISO time,
 * 年 and 月, or a weekday before the numbers ("Mon,07.12.2026").
 */
const MONTH_LETTERS = /\d[^\p{L}\d]*\p{L}{3}/u;
/** A word of no letter or digit ("–", "·", "|"): what stands beyond it is no part of the year's date. */
const MARK_WORD = /^[^\p{L}\p{N}]+$/u;
/** The mark of a copyright notice, whose year dates the text and no event in it. */
const COPYRIGHT = /^(?:©|\(c\)|copyright)$/iu;

const dayNumbers = (words: ReadonlyArray<string>): ReadonlyArray<number> =>
  Array.from(words.join(' ').matchAll(DAY_NUMBER), ([digits]) => Number(digits)).filter(
    (day) => day >= 1 && day <= 31,
  );

interface DayOfYear {
  readonly day: number;
  readonly month: number;
}

interface YearDate extends DayOfYear {
  /** The year as a number of its own. */
  readonly year: RegExp;
}

/**
 * Whether the numbers of one written date are `date`'s: its day is among
 * them, and its month too where there is more than one ("14.03.2026",
 * "2026년 12월 7일").
 */
const namesDate = (numbers: ReadonlyArray<number>, { day, month }: DayOfYear): boolean =>
  numbers.includes(day) && (numbers.length < 2 || numbers.includes(month));

/** The words beside `words[at]` that may be its date's, in the text's order: up to `DATE_WORDS` one way, never past a mark word. */
const dateWordsBeside = (
  words: ReadonlyArray<string>,
  at: number,
  step: -1 | 1,
): ReadonlyArray<string> => {
  const beside: Array<string> = [];
  for (let index = at + step; beside.length < DATE_WORDS; index += step) {
    const word = words[index];
    if (word === undefined || MARK_WORD.test(word)) {
      break;
    }
    beside.push(word);
  }
  return step < 0 ? beside.reverse() : beside;
};

/** Where the run of number words just before `words[at]` starts: `at` itself when there is none. */
const numberRunStart = (words: ReadonlyArray<string>, at: number): number => {
  let start = at;
  while (start > 0 && NUMBER_WORD.test(words[start - 1] ?? '')) {
    start -= 1;
  }
  return start;
};

/**
 * Whether the year in `words[at]` is given to the date (`textGivesYear`).
 * Written in numbers ("14.03.2026", "2026-12-07", "7. 12. 2026"), its
 * date must be that day and month, or that day where the month is a word
 * among them ("14–16-Mar-2026"). Else the line before it may hold the
 * date's day: "14 March 2026", "March 14, 2026", and the first days of a
 * range or a list, "28 February – 2 March 2026", "12, 19 and 26 March
 * 2026" (with a date in numbers too: "14.03. – 16.03.2026"). Else a day in
 * its own word ("14-Mar-2026") or just before it ("7 December 2026") is
 * its date, the date's or another day's. Else its date may follow it,
 * written year first: a day or a range in one word ("2026: 14–16 March",
 * "2026. december 7."), a month and a day in two ("2026년 12월 7일"). With
 * no day beside it the year stands alone and is given ("Pi day 2026",
 * "10th Annual Festival 2026"), but not after a copyright mark: it dates
 * the text, not an event in it.
 */
const yearGiven = (words: ReadonlyArray<string>, at: number, date: YearDate): boolean => {
  const start = numberRunStart(words, at);
  const inNumbers = dayNumbers(words.slice(start, at + 1));
  if (inNumbers.length >= 2) {
    const monthAsWord = words.slice(start, at + 1).some((each) => MONTH_LETTERS.test(each));
    const named = monthAsWord ? inNumbers.includes(date.day) : namesDate(inNumbers, date);
    return named || dayNumbers(words.slice(0, start)).includes(date.day);
  }
  if (dayNumbers(words.slice(0, at)).includes(date.day)) {
    return true;
  }
  const word = words[at] ?? '';
  const inWord = dayNumbers([word.slice(0, word.search(date.year))]);
  if (inWord.length > 0) {
    return inWord.includes(date.day);
  }
  if (dayNumbers(dateWordsBeside(words, at, -1)).length > 0) {
    return false;
  }
  const afterWords = dateWordsBeside(words, at, 1);
  const after = dayNumbers(afterWords);
  if (after.length > 0) {
    const oneWord = afterWords.filter((each) => dayNumbers([each]).length > 0).length < 2;
    return oneWord ? after.includes(date.day) : namesDate(after, date);
  }
  const marked = words.slice(Math.max(0, at - DATE_WORDS), at).some((each) => COPYRIGHT.test(each));
  return !marked && !word.startsWith('©');
};

/** Whether one line gives a date its year (`yearGiven`), at any place the year is written on it. */
const lineGivesYear = (line: string, date: YearDate): boolean => {
  const words = line.split(/\s+/u);
  return words.some((word, at) => date.year.test(word) && yearGiven(words, at, date));
};

/**
 * Whether the text gives `isoDate` its year: the year, as a number of its
 * own, is written somewhere with that date or with no day beside it
 * (`yearGiven`). A year written only with other days dates something
 * else, such as the mail's sent line ("7 December 2026"). A date is read
 * on its line, so a sent line on a line of its own never takes the day of
 * the event above it. Only numbers near the year are read: a month
 * written as a word is not ("December 2026" in a heading stands alone,
 * and a sent line on the same day of another month still counts), nor a
 * day further than `DATE_WORDS` from its year ("7 de diciembre de 2026").
 */
export const textGivesYear = (isoDate: string, text: string): boolean => {
  const { day, month, year } = Temporal.PlainDate.from(isoDate);
  const yearWord = new RegExp(`(?<!\\d)${String(year)}(?!\\d)`, 'u');
  return text.split('\n').some((line) => lineGivesYear(line, { day, month, year: yearWord }));
};

/**
 * "Oct 14" written in September means next month, but a small model given
 * today's year writes it into the year it knows; written in November it
 * means next year. Only a year the text gives that date is trusted
 * (`textGivesYear`) — otherwise a date well in the past moves forward one
 * year.
 */
export const resolveUnstatedYear = (
  isoDate: string,
  { referenceDate, sourceText }: { referenceDate: string; sourceText: string },
): string => {
  const parsed = Temporal.PlainDate.from(isoDate);
  if (textGivesYear(isoDate, sourceText)) {
    return isoDate;
  }
  const daysPast = Temporal.PlainDate.from(referenceDate).since(parsed).total({ unit: 'days' });
  return daysPast > PAST_GRACE_DAYS ? parsed.add({ years: 1 }).toString() : isoDate;
};

/**
 * A capture's drafts as the user is shown them: each event once (the same
 * title, day and start is one event however often the text names it), by
 * day, start and title. The caller keeps no more than a capture makes
 * (`MAX_CAPTURE_EVENTS`) and says when that left some out.
 */
export const orderedCaptureDrafts = (
  drafts: ReadonlyArray<QuickAddPrefill>,
): ReadonlyArray<QuickAddPrefill> => {
  const seen = new Set<string>();
  // A fresh array, sorted in place: Hermes has no toSorted.
  const once = drafts.filter((draft) => {
    const key = `${draft.title.toLowerCase()}|${draft.date}|${draft.startTime}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  once.sort(
    (left, right) =>
      Temporal.PlainDate.compare(left.date, right.date) ||
      left.startTime.localeCompare(right.startTime) ||
      left.title.localeCompare(right.title),
  );
  return once;
};
