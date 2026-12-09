import { TUNED_CAPTURE_TEXT_CHARS } from './tunedCapture.ts';

/**
 * A schedule, or any text too long for one prompt, read in pieces: the
 * Assistant's model writes a few events well and a page of them badly
 * (a conference page: 3 of 28 sessions on v6, read whole or by day), so
 * the code cuts the text where a row starts and asks the model once a
 * piece. Every piece after the first starts with the text's first lines
 * (its title, its place, its year) and the day heading its rows fall
 * under, so each can be read on its own. Where to cut is read off the
 * text's shape and its dates and times, closed vocabularies; what a row
 * means is the model's.
 */

/** Rows a piece holds at most: about what one answer lists well. */
export const PIECE_SLOTS = 10;
/** Characters of rows a piece holds at most, beside its head and its day. */
export const PIECE_CHARS = 1500;
/** The text's first lines a later piece starts with. */
const HEAD_CHARS = 200;
/** The line between a later piece's head and its rows: the text was cut there. */
export const PIECE_GAP = '…';
/** A line longer than this is no heading. */
const HEADING_CHARS = 80;
/** A line longer than this is a paragraph, which the head passes over. */
const PARAGRAPH_CHARS = 120;

/**
 * A row's start: a clock time at the start of its line ("09:30", "9.30",
 * "7 pm", "18 Uhr", "18h"), or a range of hours with its unit after the
 * second ("9–10 Uhr", "8–9:30pm", "10-11h"); never a date ("14.06.").
 */
const CLOCK_START =
  /^(?:(?:[01]?\d|2[0-3])(?:[:.][0-5]\d(?![.\d])|\s?(?:[ap]\.?m\.?|uhr|h)(?![a-zäöü]))|(?:[01]?\d|2[0-3])\s?[–-]\s?(?:[01]?\d|2[0-3])(?:[:.][0-5]\d)?\s?(?:[ap]\.?m\.?|uhr|h)(?![a-zäöü]))/iu;

const MONTHS =
  'jan(?:uary|uar)?|jänner|jän|feb(?:ruary|ruar)?|mar(?:ch)?|märz|mär|apr(?:il)?|may|mai|june?|juni|july?|juli|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?';
const WEEKDAYS =
  'monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag';
const SHORT_WEEKDAYS = 'mon|tues?|wed|thu(?:rs?)?|fri|sat|sun|mo|di|mi|do|fr|sa|so';

/** A date with its day of the month, as a schedule may head a day with it. */
const DATED = [
  // 10 Dec, 10. Dezember, 10th of December
  String.raw`(?<![\d.])\d{1,2}(?:st|nd|rd|th)?\.?\s*(?:of\s+)?(?:${MONTHS})(?![a-zäöü])`,
  // Dec 10, December 10th
  String.raw`(?<![a-zäöü])(?:${MONTHS})\.?\s+\d{1,2}(?!\d)`,
  // 10.12., 10.12.2026, 2026-12-10, 12/10
  String.raw`(?<![\d.])\d{1,2}\.\s?\d{1,2}\.`,
  String.raw`(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)`,
  String.raw`(?<![\d/])\d{1,2}/\d{1,2}(?:/\d{2,4})?(?![\d/])`,
  // Wed 9, Do 10.12.
  String.raw`(?<![a-zäöü])(?:${SHORT_WEEKDAYS})\.?,?\s+\d{1,2}(?!\d)`,
];

/** A day named without its date: a weekday, a festival's or a congress's own days. */
const NAMED_DAY = [
  // Thursday, Donnerstag
  String.raw`(?<![a-zäöü])(?:${WEEKDAYS})(?![a-zäöü])`,
  // Day 2, Tag 2, 2. Tag
  String.raw`(?<![a-zäöü])(?:day|tag)\s+\d{1,2}(?!\d)`,
  String.raw`(?<![\d.])\d{1,2}\.\s*tag(?![a-zäöü])`,
];

/** A date in a line, in any of the ways a schedule heads a day. */
const DATE_IN_LINE = new RegExp([...DATED, ...NAMED_DAY].join('|'), 'iu');

/** A date in a line that says which day it is ("14 May"), not only a day's name ("Day 2"). */
const DATED_IN_LINE = new RegExp(DATED.join('|'), 'iu');

/** A clock time anywhere in a line, never a date ("14.06."). */
const CLOCK_IN_LINE =
  /(?<![\d.:])(?:[01]?\d|2[0-3])(?:[:.][0-5]\d(?![.\d])|\s?(?:[ap]\.?m\.?|uhr|h)(?![a-zäöü]))/iu;

/**
 * Whether a line starts a row of a schedule: a clock time at its start,
 * or a short line with a date and a clock time (a fixture's "Sa 14.08.
 * 17:00 SV Lindenau – FC Hollerbach").
 */
export const isSlotLine = (line: string): boolean => {
  const trimmed = line.trim();
  return (
    CLOCK_START.test(trimmed) ||
    (trimmed.length <= PARAGRAPH_CHARS && DATE_IN_LINE.test(trimmed) && CLOCK_IN_LINE.test(trimmed))
  );
};

/** Whether a line heads a day: short, a date in it, and no clock time. */
export const isDayLine = (line: string): boolean => {
  const trimmed = line.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= HEADING_CHARS &&
    DATE_IN_LINE.test(trimmed) &&
    !CLOCK_IN_LINE.test(trimmed)
  );
};

/** A row that is only its time ("13:00", "9–10 Uhr"): what it is stands on the lines after it. */
const isTimeOnly = (line: string): boolean =>
  isSlotLine(line) && !/\p{L}{3,}/u.test(line.replaceAll(/uhr/giu, ''));

/** Whether the line before `index`, past blank lines, is a row that is only its time. */
const afterTimeOnly = (lines: ReadonlyArray<string>, index: number): boolean => {
  for (let at = index - 1; at >= 0; at -= 1) {
    const before = lines[at] ?? '';
    if (before.trim() !== '') {
      return isTimeOnly(before);
    }
  }
  return false;
};

/**
 * Whether the line at `index` heads the rows after it: a day heading
 * (`isDayLine`), or a short line with a date that holds a time but does
 * not start with one, right before a row that does ("Saturday 15 May ·
 * doors 8:30", then "09:00 Registration"). A dated row among dated rows
 * stays a row, and the line after a row that is only its time is that
 * row's title ("13:00", then "Saturday Night Fever").
 */
const headsDay = (lines: ReadonlyArray<string>, index: number): boolean => {
  const line = lines[index] ?? '';
  if (afterTimeOnly(lines, index)) {
    return false;
  }
  if (isDayLine(line)) {
    return true;
  }
  const trimmed = line.trim();
  if (trimmed.length > HEADING_CHARS || CLOCK_START.test(trimmed) || !DATE_IN_LINE.test(trimmed)) {
    return false;
  }
  for (let at = index + 1; at < lines.length; at += 1) {
    const next = (lines[at] ?? '').trim();
    if (next !== '') {
      return CLOCK_START.test(next);
    }
  }
  return false;
};

/** Lines that stay together in a piece: a row and the lines after it, a heading, a paragraph. */
interface Block {
  readonly first: number;
  readonly lines: ReadonlyArray<string>;
  readonly rows: number;
}

const charsOf = (lines: ReadonlyArray<string>): number =>
  lines.reduce((sum, line) => sum + line.length + 1, 0);

/**
 * How many of a schedule's rows a line is: a row with its time, or a day
 * heading, which is a row where each event has its own ("Saturday 26
 * September", then the teams and "Kick-off: 15:30" below it).
 */
const rowsOf = (line: string): number => (isSlotLine(line) || isDayLine(line) ? 1 : 0);

/** A line longer than a piece, cut at spaces into lines that fit one. */
const fitted = (line: string): ReadonlyArray<string> => {
  if (line.length <= PIECE_CHARS) {
    return [line];
  }
  const parts: Array<string> = [];
  let rest = line;
  while (rest.length > PIECE_CHARS) {
    const space = rest.lastIndexOf(' ', PIECE_CHARS);
    const cut = space > PIECE_CHARS / 2 ? space : PIECE_CHARS;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest.length > 0 ? [...parts, rest] : parts;
};

/**
 * The text's lines as blocks: a new one at a row, at a day heading (not
 * the title of a row that is only its time), and after a blank line
 * outside a row. A row keeps its lines across blank lines up to the next
 * row or heading, as a page reader writes them (its time, its title, its
 * room, a blank line between each). A block longer than a piece is one
 * block a line, and a line longer than a piece one block a part of it
 * (`fitted`).
 */
const blocksOf = (lines: ReadonlyArray<string>): ReadonlyArray<Block> => {
  const blocks: Array<{ first: number; lines: Array<string>; rows: number }> = [];
  for (const [index, line] of lines.entries()) {
    const current = blocks.at(-1);
    const opens =
      current === undefined ||
      isSlotLine(line) ||
      (isDayLine(line) && !afterTimeOnly(lines, index)) ||
      (current.rows === 0 && line.trim() !== '' && lines[index - 1]?.trim() === '');
    if (opens) {
      blocks.push({ first: index, lines: [line], rows: rowsOf(line) });
    } else {
      current.lines.push(line);
    }
  }
  // A block too long for a piece becomes a block a line, and a line too long for one a block
  // a part: a group always takes its first block whole, so no block may be longer than a piece.
  return blocks.flatMap((block) =>
    charsOf(block.lines) <= PIECE_CHARS
      ? [block]
      : block.lines.flatMap((line, offset) =>
          fitted(line).map((part, at) => ({
            first: block.first + offset,
            lines: [part],
            rows: at === 0 ? rowsOf(line) : 0,
          })),
        ),
  );
};

/**
 * The text's first lines, before its rows and at most `HEAD_CHARS`
 * of them (at least its first line, cut at a space): its title, its place
 * and its days, not a paragraph about them (a line past `PARAGRAPH_CHARS`
 * is passed over), and not the day heading at their end, which heads the
 * rows. With the index of the last line they hold.
 */
const headOf = (
  lines: ReadonlyArray<string>,
): { readonly end: number; readonly head: ReadonlyArray<string> } => {
  const kept: Array<{ readonly index: number; readonly line: string }> = [];
  // The rows start at the first line with its time, or, where no line has one, at the first day
  // heading: each heads its own event.
  const startsRows = lines.some(isSlotLine) ? isSlotLine : isDayLine;
  for (const [index, line] of lines.entries()) {
    if (startsRows(line)) {
      break;
    }
    if (line.trim() === '' || (kept.length > 0 && line.trim().length > PARAGRAPH_CHARS)) {
      continue;
    }
    if (charsOf([...kept.map((each) => each.line), line]) > HEAD_CHARS) {
      if (kept.length === 0) {
        const space = line.lastIndexOf(' ', HEAD_CHARS);
        kept.push({ index, line: line.slice(0, space > 0 ? space : HEAD_CHARS).trim() });
      }
      break;
    }
    kept.push({ index, line: line.trim() });
  }
  const last = kept.at(-1);
  if (kept.length > 1 && last !== undefined && headsDay(lines, last.index)) {
    kept.pop();
  }
  return { end: kept.at(-1)?.index ?? -1, head: kept.map((each) => each.line) };
};

/**
 * A carried day heading with the short lines under it, up to its first
 * row and at most `HEAD_CHARS`: the room or stage that day is in
 * ("Saturday 15 May 2027", then "Room B").
 */
const headingLines = (
  lines: ReadonlyArray<string>,
  at: number,
  before: number,
): ReadonlyArray<string> => {
  const kept = [lines[at]?.trim() ?? ''];
  for (let next = at + 1; next < before; next += 1) {
    const line = (lines[next] ?? '').trim();
    if (line === '') {
      continue;
    }
    if (
      isSlotLine(line) ||
      isDayLine(line) ||
      line.length > PARAGRAPH_CHARS ||
      charsOf([...kept, line]) > HEAD_CHARS
    ) {
      break;
    }
    kept.push(line);
  }
  return kept;
};

/**
 * The texts the model is asked, one prompt each: the text itself where
 * it fits one prompt and holds at most `PIECE_SLOTS` rows (`rowsOf`: a
 * line with its time, a day heading), as every capture was read before;
 * else pieces of whole blocks, each at most `PIECE_SLOTS` rows and
 * `PIECE_CHARS` characters of them, and every
 * piece after the first starting with the text's head, `PIECE_GAP` and
 * the last day heading before its rows, with the short lines under it
 * and, where it has no date, the last dated heading before it.
 */
export const capturePieces = (text: string): ReadonlyArray<string> => {
  const lines = text.split('\n');
  const blocks = blocksOf(lines);
  const rows = blocks.reduce((sum, block) => sum + block.rows, 0);
  if (text.length <= TUNED_CAPTURE_TEXT_CHARS && rows <= PIECE_SLOTS) {
    return [text];
  }
  const groups: Array<Array<Block>> = [];
  for (const block of blocks) {
    const group = groups.at(-1);
    const fits =
      group !== undefined &&
      charsOf(group.flatMap((each) => each.lines)) + charsOf(block.lines) <= PIECE_CHARS &&
      group.reduce((sum, each) => sum + each.rows, 0) + block.rows <= PIECE_SLOTS;
    if (fits) {
      group.push(block);
    } else {
      groups.push([block]);
    }
  }
  const { end: headEnd, head } = headOf(lines);
  return groups.flatMap((group, index) => {
    const body = group
      .flatMap((block) => block.lines)
      .join('\n')
      .trim();
    if (body === '') {
      return [];
    }
    if (index === 0) {
      return [body];
    }
    const first = group[0]?.first ?? 0;
    // The heading the piece's rows fall under: its first line, or the last before it.
    const headingAt = headsDay(lines, first)
      ? first
      : lines.slice(0, first).findLastIndex((_, at) => headsDay(lines, at));
    // A heading that names its day without a date ("Day 2", "Saturday") comes with the last
    // heading before it that has one, so the piece can still tell which day it is.
    const datedAt =
      headingAt > headEnd && !DATED_IN_LINE.test(lines[headingAt] ?? '')
        ? lines
            .slice(0, headingAt)
            .findLastIndex((line, at) => DATED_IN_LINE.test(line) && headsDay(lines, at))
        : -1;
    const day = [
      ...(datedAt > headEnd ? [lines[datedAt]?.trim() ?? ''] : []),
      ...(headingAt > headEnd && headingAt !== first ? headingLines(lines, headingAt, first) : []),
    ];
    // A text whose first line is already a row has no head to carry, and no gap to mark.
    return [[...(head.length > 0 ? [...head, PIECE_GAP] : []), ...day, body].join('\n')];
  });
};
