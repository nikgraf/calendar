import { Schema } from 'effect';
import { toZonedDateTime } from '../time/convert.ts';
import { Temporal } from '../time/temporal.ts';
import { searchDateLabel, searchEventWhen, searchTaskWhen } from './label.ts';
import type { SearchQuery } from './query.ts';
import { SearchBestHit, SearchNearReading } from './results.ts';

/**
 * A question asked of the calendar ("when did I last have lunch with
 * Sarah?") as the Assistant's model plans it (`tunedAsk.ts` in
 * `@calendar/ai`): a search query, and which answer — the latest match
 * before now, the next one, how many, or the list. `askCalendar` (sync)
 * finds the matches over the search index; the sentence is written here,
 * by code, so no number or date in an answer is the model's.
 */

export const AskAnswer = Schema.Literals(['count', 'latest', 'list', 'next']);
export type AskAnswer = typeof AskAnswer.Type;

/** Rows an answer lists at most; its counts say how many matched. */
export const ASK_ROW_LIMIT = 50;

export const AskResult = Schema.Struct({
  /** Words of the question that matched nothing, and the near spelling looked for instead. */
  near: Schema.Array(SearchNearReading),
  /** Matches over by now. */
  past: Schema.Finite,
  /**
   * The rows the answer stands on: the one match for latest and next;
   * otherwise those not over (soonest first), then the past ones (latest
   * first), at most ASK_ROW_LIMIT.
   */
  rows: Schema.Array(SearchBestHit),
  /** Matches not over by now. */
  upcoming: Schema.Finite,
});
export type AskResult = typeof AskResult.Type;

/** The day a row falls on, in `timeZone`: an event's first day, a task's due day. */
const rowDay = (row: SearchBestHit, timeZone: string): string | undefined => {
  if (row.kind === 'task') {
    return row.task.dueDate;
  }
  const { event } = row.hit;
  return event.isAllDay && event.startDate !== undefined
    ? event.startDate
    : toZonedDateTime(event.startUtc, timeZone).toPlainDate().toString();
};

const counted = (amount: number, unit: string): string =>
  `${amount} ${unit}${amount === 1 ? '' : 's'}`;

/** How far `day` is from `today`: "today", "yesterday", "in 3 days", "2 weeks ago", "5 months ago". */
export const howFarOff = (day: string, today: string): string => {
  const from = Temporal.PlainDate.from(today);
  const to = Temporal.PlainDate.from(day);
  const days = from.until(to, { largestUnit: 'days' }).days;
  const ahead = days > 0;
  const size = Math.abs(days);
  if (size <= 1) {
    return days === 0 ? 'today' : ahead ? 'tomorrow' : 'yesterday';
  }
  const months = Math.abs(from.until(to, { largestUnit: 'months' }).months);
  const years = Math.abs(from.until(to, { largestUnit: 'years' }).years);
  const amount =
    size < 14
      ? counted(size, 'day')
      : months < 2
        ? counted(Math.floor(size / 7), 'week')
        : years < 2
          ? counted(months, 'month')
          : counted(years, 'year');
  return ahead ? `in ${amount}` : `${amount} ago`;
};

/** One row in the sentence: its title and when, and how far that is from today. */
const rowSentence = (row: SearchBestHit, timeZone: string, today: string): string => {
  const title = (row.kind === 'event' ? row.hit.event.title : row.task.title).trim() || 'Untitled';
  const when =
    row.kind === 'event'
      ? searchEventWhen(row.hit.event, timeZone, today)
      : searchTaskWhen(row.task, today);
  const day = rowDay(row, timeZone);
  return `${title}, ${when}${day === undefined ? '' : ` (${howFarOff(day, today)})`}`;
};

/** "“a”", "“a” and “b”", "“a”, “b” and “c”" (or "or"). */
const quotedList = (items: ReadonlyArray<string>, and: 'and' | 'or'): string => {
  const quoted = items.map((item) => `“${item}”`);
  const last = quoted.at(-1);
  return quoted.length < 2 || last === undefined
    ? quoted.join('')
    : `${quoted.slice(0, -1).join(', ')} ${and} ${last}`;
};

/** What the answer stands on when a word matched nothing: "No “maria”, so for “marta”: ". */
const nearLead = (near: AskResult['near']): string =>
  near.length === 0
    ? ''
    : `No ${quotedList(
        near.map(({ typed }) => typed),
        'or',
      )}, so for ${quotedList(
        near.map(({ read }) => read),
        'and',
      )}: `;

interface SentenceInput {
  readonly answer: AskAnswer;
  readonly query: SearchQuery;
  readonly result: AskResult;
  readonly timeZone: string;
  readonly today: string;
}

/** The sentence for what was found, near spellings aside. */
const answerSentence = ({ answer, query, result, timeZone, today }: SentenceInput): string => {
  const days = searchDateLabel(query.from, query.to, today);
  const within = days === undefined ? '' : ` (${days})`;
  const first = result.rows[0];
  switch (answer) {
    case 'latest':
      return first === undefined
        ? `Nothing before today${within}.`
        : `Last: ${rowSentence(first, timeZone, today)}.`;
    case 'next':
      return first === undefined
        ? `Nothing coming up${within}.`
        : `Next: ${rowSentence(first, timeZone, today)}.`;
    case 'count':
    case 'list': {
      const total = result.past + result.upcoming;
      if (total === 0) {
        return `No matches${within}.`;
      }
      const split =
        result.past > 0 && result.upcoming > 0
          ? ` — ${result.past} before today, ${result.upcoming} still to come`
          : '';
      return `${total} ${total === 1 ? 'match' : 'matches'}${within}${split}.`;
    }
  }
};

/**
 * The answer in one sentence, written from what was found: "Last: Lunch
 * with Sarah, Tue, Nov 12 · 12:30 – 1:30 PM (3 weeks ago).", "Next: …",
 * "5 matches (Jan 1 – Dec 31) — 3 before today, 2 still to come.", or
 * that nothing matched. A word read as a near spelling says so first,
 * since the answer is about another word than the one asked: "No
 * “maria”, so for “marta”: Last: …".
 */
export const askAnswerSentence = (input: SentenceInput): string =>
  `${nearLead(input.result.near)}${answerSentence(input)}`;
