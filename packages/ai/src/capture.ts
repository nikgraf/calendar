import { Temporal } from '@calendar/core';
import { normalizeQuickAdd, type QuickAddPrefill } from './normalizeQuickAdd.ts';
import { QUICK_ADD_JSON_SCHEMA, type QuickAddParse } from './quickAdd.ts';
import { realDate, upcomingDays } from './shared.ts';

/**
 * Capture: a pasted email or the text read off a screenshot in, every event
 * it describes out. The quick-add item shape is reused minus recurrence —
 * a poster lists dates, it rarely states a repeat rule, and a small model
 * invents one readily.
 */

/** One extracted event; the quick-add fields without a repeat. */
export type CaptureItemParse = Omit<QuickAddParse, 'recurrence'>;

/** What the model is asked to extract from a text. */
export interface CaptureParse {
  readonly events?: ReadonlyArray<CaptureItemParse>;
}

/**
 * Characters of source text the model is given. The OS 26 on-device model
 * has a ~4k-token context that prompt, text and answer share; 6000 chars of
 * prose is roughly 1500 tokens, which leaves room for eight events. A
 * provider with a larger context (`ModelInfo.contextTokens`) gets more
 * (`captureTextBudget`), up to a cap — a poster is never a book.
 */
export const MAX_CAPTURE_TEXT_CHARS = 6000;
/** The most text any model is given: beyond it the paste is a document, not a schedule. */
const MAX_CAPTURE_TEXT_CHARS_LARGE = 60_000;
/** Tokens kept for the prompt's own words and the answer. */
const CAPTURE_RESERVED_TOKENS = 1500;
/** Characters of prose per token, roughly. */
const CHARS_PER_TOKEN = 3;

/** How much source text fits a model's context, chars: the default for a small or unknown one. */
export const captureTextBudget = (contextTokens: number | undefined): number =>
  contextTokens === undefined
    ? MAX_CAPTURE_TEXT_CHARS
    : Math.min(
        Math.max(
          (contextTokens - CAPTURE_RESERVED_TOKENS) * CHARS_PER_TOKEN,
          MAX_CAPTURE_TEXT_CHARS,
        ),
        MAX_CAPTURE_TEXT_CHARS_LARGE,
      );
/** Events per capture; more than this is a schedule, not an email. */
export const MAX_CAPTURE_EVENTS = 8;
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

const { date, endTime, isAllDay, location, startTime, title } = QUICK_ADD_JSON_SCHEMA.properties;

/** Guided-generation schema; kept in sync with CaptureParse by hand. */
export const CAPTURE_JSON_SCHEMA = {
  additionalProperties: false,
  properties: {
    events: {
      items: {
        additionalProperties: false,
        properties: { date, endTime, isAllDay, location, startTime, title },
        required: ['date', 'title'],
        type: 'object',
      },
      maxItems: MAX_CAPTURE_EVENTS,
      type: 'array',
    },
  },
  required: ['events'],
  type: 'object',
} as const;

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
  maxChars: number = MAX_CAPTURE_TEXT_CHARS,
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
 * The most a draft's notes keep of the text it was read from: what a
 * small model is given of it (`MAX_CAPTURE_TEXT_CHARS`; a served one with
 * a large context reads on, the notes do not), and well under the 8192
 * characters Google holds as a description (core `mirror/transform.ts`),
 * so what the user writes beside it still fits.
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

export const buildCapturePrompt = ({
  referenceDate,
  text,
  timeZone,
}: {
  /** `YYYY-MM-DD` — "today" from the user's point of view. */
  referenceDate: string;
  text: string;
  timeZone: string;
}): string =>
  [
    'List every calendar event the text describes — a meeting, a show, a',
    'deadline, a trip. Skip events that already happened and are only being',
    'referred to.',
    `Today is ${referenceDate} in time zone ${timeZone}.`,
    'Each event needs a title and a date as YYYY-MM-DD. Write dates the text',
    'states; a date without a year is the next time it occurs. Resolve',
    'relative words ("tomorrow", "next Tuesday") by picking from this list,',
    `never by computing: ${upcomingDays(referenceDate)}.`,
    'Use 24-hour HH:MM times: 1pm is 13:00, 12pm is 12:00, midnight is 00:00.',
    'Omit fields the text does not state — never invent a location or a time,',
    'and never write placeholders like "unknown". The title is only what the',
    'event is, without its date, time or place, in the original language.',
    `${CAPTURE_TEXT_MARKER}${text}`,
  ].join('\n');

/** How far in the past a date may lie before an unstated year is read as "next year". */
export const PAST_GRACE_DAYS = 30;

/**
 * "Oct 14" written in September means next month, but a small model given
 * today's year writes it into the year it knows; written in November it
 * means next year. Only a year the text spells out is trusted — otherwise a
 * date well in the past moves forward one year.
 */
export const resolveUnstatedYear = (
  isoDate: string,
  { referenceDate, sourceText }: { referenceDate: string; sourceText: string },
): string => {
  const parsed = Temporal.PlainDate.from(isoDate);
  if (sourceText.includes(String(parsed.year))) {
    return isoDate;
  }
  const daysPast = Temporal.PlainDate.from(referenceDate).since(parsed).total({ unit: 'days' });
  return daysPast > PAST_GRACE_DAYS ? parsed.add({ years: 1 }).toString() : isoDate;
};

/**
 * A capture's drafts as the user is shown them: each event once (the same
 * title, day and start is one event however often the text names it), by
 * day, start and title, and no more than a capture makes.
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
  return once.slice(0, MAX_CAPTURE_EVENTS);
};

/**
 * Validates every extracted item the way quick-add validates its one, then
 * drops undated items (a date is what makes a capture an event — nothing
 * is placed on today by default), duplicates and anything past the cap.
 */
export const normalizeCapture = (
  parse: CaptureParse,
  {
    referenceDate,
    sourceText,
    timeZone,
  }: { referenceDate: string; sourceText: string; timeZone: string },
): ReadonlyArray<QuickAddPrefill> => {
  const items = Array.isArray(parse.events) ? parse.events : [];
  const drafts = items.flatMap((item) => {
    if (typeof item !== 'object' || item === null) {
      return [];
    }
    const itemDate = realDate(typeof item.date === 'string' ? item.date.trim() : undefined);
    if (!itemDate) {
      return [];
    }
    const result = normalizeQuickAdd(
      { ...item, date: resolveUnstatedYear(itemDate, { referenceDate, sourceText }) },
      { referenceDate, timeZone },
    );
    return result.kind === 'parsed' ? [result.prefill] : [];
  });
  return orderedCaptureDrafts(drafts);
};
