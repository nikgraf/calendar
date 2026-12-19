import { validateEventDraft } from '@calendar/core';
import type { TunedContainers } from './containerNames.ts';
import { generalTurn } from './generalPhrase.ts';
import { type LanguageModel, ModelUnavailableError } from './model.ts';
import type { QuickAddResult, RefineResult } from './normalizeQuickAdd.ts';
import { countsFromEntry, saidDate } from './said.ts';
import { lastUpcomingDay } from './shared.ts';
import { type TunedExchange, tunedTurn } from './tuned.ts';
import { dateOf, type TurnDraft } from './tunedResult.ts';

/**
 * How the Assistant reads what is said: a first phrase that makes an item,
 * or words that change one, read by the app's own model through the tuned
 * path (`tuned.ts`), or by a model server the user chose through the
 * general prompts (`generalPhrase.ts`). The draft thread (app-state) asks
 * a reader and does the rest itself: guests looked up, places found, what
 * an item cannot hold refused, the step written.
 */

/**
 * A reader is one for every editor, so the calendars and lists the open
 * one can choose from come with each phrase: their names, in the pickers'
 * order (`TunedContainers`).
 */
export interface FirstPhrase extends TunedContainers {
  /** `HH:MM`, the time of day the words are said at (`TunedTurn`). */
  readonly clock?: string | undefined;
  /** The day the item lands on when the words give none: the one on show. */
  readonly fallbackDate?: string | undefined;
  /** Told what the model was asked and what it wrote, for the session log. */
  readonly onExchange?: ((exchange: TunedExchange) => void) | undefined;
  readonly phrase: string;
  readonly referenceDate: string;
  readonly timeZone: string;
}

export interface ChangePhrase extends TunedContainers {
  /** `HH:MM`, the time of day the words are said at (`TunedTurn`). */
  readonly clock?: string | undefined;
  readonly draft: TurnDraft;
  /** Told what the model was asked and what it wrote, for the session log. */
  readonly onExchange?: ((exchange: TunedExchange) => void) | undefined;
  readonly referenceDate: string;
  /** The words of the earlier turns that made or changed this draft, oldest first. */
  readonly said: ReadonlyArray<string>;
  readonly timeZone: string;
  readonly utterance: string;
}

export interface PhraseReader {
  readonly change: (input: ChangePhrase) => Promise<RefineResult>;
  readonly first: (input: FirstPhrase) => Promise<QuickAddResult>;
}

/** Earlier turns a later one is shown, newest kept: the model was trained on short threads. */
const SAID_BEFORE = 6;

/**
 * Notes a turn shows the model only when they are short and plain: a
 * saved event's long description is not the model's to rewrite, and any
 * byte it wrote back differently would replace it.
 */
const NOTES_SHOWN = 200;

const shownNotes = (notes: string | undefined): string | undefined =>
  notes !== undefined && notes.length <= NOTES_SHOWN && !notes.includes('\n') ? notes : undefined;

const unavailable = async (model: LanguageModel): Promise<void> => {
  const status = await model.status();
  if (status !== 'ready') {
    throw ModelUnavailableError.make({ message: `The Assistant's model is ${status}.` });
  }
};

/** A refusal for a day and times no calendar can hold (a time that does not exist that day). */
const invalidIn = (result: QuickAddResult, timeZone: string): string | undefined =>
  result.kind === 'parsed'
    ? (validateEventDraft(
        {
          calendarKey: 'placeholder:placeholder',
          date: result.prefill.date,
          ...(result.prefill.endDate === undefined ? {} : { endDate: result.prefill.endDate }),
          endTime: result.prefill.endTime,
          isAllDay: result.prefill.isAllDay,
          startTime: result.prefill.startTime,
          title: result.prefill.title,
        },
        timeZone,
      ) ?? undefined)
    : undefined;

/**
 * Whether an answer wrote a day: the model writes one only where the
 * words gave it. A later turn's result says so (`saidDay`); the bench's
 * tuned arm asks the same.
 */
export const writesDay = (answer: unknown): boolean =>
  typeof answer === 'object' &&
  answer !== null &&
  (answer as { date?: unknown }).date !== undefined;

/**
 * Whether an answer wrote a last day without a first ("until Friday",
 * "for three days"): such words count from today, and the last day was
 * worked out from there, so the draft starts today too.
 */
const writesLastDay = (answer: unknown, referenceDate: string): boolean => {
  const endDate =
    typeof answer === 'object' && answer !== null
      ? (answer as { endDate?: unknown }).endDate
      : undefined;
  // Worked out by now where it could be read: only a real day after today is a span from
  // today. One no calendar has ("2026-11-31") is dropped by the code after this, like none.
  const day = saidDate(endDate, { from: referenceDate });
  return day !== undefined && day === endDate && day > referenceDate;
};

/**
 * An answer that writes no day, on the day on show (`fallbackDate`), not
 * today: set before the result is made, so a repeat starts and a night
 * ends from that day. Words that gave a last day alone count from today,
 * and keep it.
 */
const onDayShown = (
  answer: unknown,
  fallbackDate: string | undefined,
  referenceDate: string,
): unknown =>
  fallbackDate === undefined ||
  typeof answer !== 'object' ||
  answer === null ||
  writesDay(answer) ||
  writesLastDay(answer, referenceDate)
    ? answer
    : { ...answer, date: fallbackDate };

const WHOLE_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * What a turn is told when the day it wrote is one nobody said: a later
 * turn's that the model worked out, or a first phrase's counted from an
 * entry it has none of.
 */
const DAY_WORKED_OUT = 'Which day? Say a date, like “on the 21st”.';

/**
 * Whether a later turn's answer wrote a day the model worked out by
 * itself: a whole date after the last day the prompt shows, not the
 * draft's own, with a year the words do not hold. A day the words give
 * out there is written as it was said ("14", "03-14", "+2w", "draft+2w")
 * and worked out by code (`said.ts`); a whole date is arithmetic the
 * model did, and it gets that wrong ("another one in two weeks" four
 * weeks out, v5). Such a turn is held rather than taken on a day nobody
 * said. The training export leaves out a label it would hold: a model
 * is never taught what the app turns down.
 */
export const worksOutDay = (
  answer: unknown,
  {
    draftDate,
    referenceDate,
    utterance,
  }: { readonly draftDate: string; readonly referenceDate: string; readonly utterance: string },
): boolean => {
  const written =
    typeof answer === 'object' && answer !== null ? (answer as { date?: unknown }).date : undefined;
  const date = typeof written === 'string' ? written.trim() : '';
  if (!WHOLE_DATE.test(date) || date === draftDate || date <= lastUpcomingDay(referenceDate)) {
    return false;
  }
  // "2027", or "27" as in 14.3.27: the words gave the year, so the date is theirs.
  const year = date.slice(0, 4);
  return !new RegExp(`(?<!\\d)(?:${year}|${year.slice(2)})(?!\\d)`, 'u').test(utterance);
};

/**
 * The tuned path as a reader. What it adds to the bench's turn is what
 * the app's path gives the thread: the model's readiness checked first;
 * the day on show for words that name no day (the model then writes
 * none); whether a later turn's words gave the day; the calendar's own
 * check of the result; and notes shown only when short.
 */
export const tunedReader = (model: LanguageModel): PhraseReader => ({
  change: async ({
    calendars,
    clock,
    draft,
    lists,
    onExchange,
    referenceDate,
    said,
    timeZone,
    utterance,
  }) => {
    await unavailable(model);
    const shown: TurnDraft = { ...draft, notes: shownNotes(draft.notes) };
    let saidDay = false;
    let workedOut = false;
    const result = await tunedTurn(
      model,
      {
        calendars,
        clock,
        draft: shown,
        earlier: said.slice(-SAID_BEFORE),
        lists,
        referenceDate,
        text: utterance,
      },
      {
        adjust: (answer) => {
          saidDay = writesDay(answer);
          return answer;
        },
        // The answer as the model wrote it: after `said.ts` every day is a whole date.
        onExchange: (exchange) => {
          workedOut = worksOutDay(exchange.answer, {
            draftDate: draft.prefill.date,
            referenceDate,
            utterance,
          });
          onExchange?.(exchange);
        },
      },
    );
    if (result.kind !== 'parsed') {
      return result.kind === 'task'
        ? { kind: 'rejected', reason: 'Nothing to change was understood.' }
        : result;
    }
    if (workedOut) {
      return { kind: 'rejected', reason: DAY_WORKED_OUT };
    }
    const invalid = invalidIn(result, timeZone);
    if (invalid !== undefined) {
      return { kind: 'rejected', reason: invalid };
    }
    return saidDay ? { ...result, saidDay: true } : result;
  },
  first: async ({
    calendars,
    clock,
    fallbackDate,
    lists,
    onExchange,
    phrase,
    referenceDate,
    timeZone,
  }) => {
    await unavailable(model);
    // A day counted from an entry ("draft+2w"): a first phrase has none, so nobody said the day.
    let fromEntry = false;
    const onShow = (answer: unknown): unknown => {
      if (typeof answer !== 'object' || answer === null) {
        return answer;
      }
      const { date, endDate } = answer as { readonly date?: unknown; readonly endDate?: unknown };
      fromEntry = countsFromEntry(date) || countsFromEntry(endDate);
      return onDayShown(answer, fallbackDate, referenceDate);
    };
    const result = await tunedTurn(
      model,
      { calendars, clock, draft: undefined, earlier: [], lists, referenceDate, text: phrase },
      { adjust: onShow, onExchange },
    );
    if (result.kind === 'rejected') {
      return result;
    }
    if (fromEntry) {
      return { kind: 'rejected', reason: DAY_WORKED_OUT };
    }
    const invalid = invalidIn(result, timeZone);
    return invalid === undefined ? result : { kind: 'rejected', reason: invalid };
  },
});

/** A result the calendar can hold, or the refusal for one it cannot. */
const held = <Result extends QuickAddResult>(
  result: Result,
  timeZone: string,
): Result | { readonly kind: 'rejected'; readonly reason: string } => {
  const invalid = invalidIn(result, timeZone);
  return invalid === undefined ? result : { kind: 'rejected', reason: invalid };
};

/**
 * The general path as a reader, for a model server: the same readiness
 * check, earlier turns, notes and check of the result as the tuned
 * reader. The day on show goes into the first prompt, since a general
 * model writes a day for every phrase, and stands in where its answer
 * still writes none. A later turn's answer is the whole
 * draft, so its day is always written: a copy stops waiting once the
 * answer moves it (`copyWait.ts`), and no turn is held for a day the
 * model worked out, which is the tuned model's slip, not a general
 * model's. A to-do without a due day is the exception: it is shown
 * without its placeholder, so a date the answer writes is one the words
 * gave (`saidDay`, "due today" too), and an answer without one (or with
 * a date it cannot be read with) keeps the placeholder.
 */
export const generalReader = (model: LanguageModel): PhraseReader => ({
  change: async ({
    calendars,
    clock,
    draft,
    lists,
    onExchange,
    referenceDate,
    said,
    timeZone,
    utterance,
  }) => {
    await unavailable(model);
    let saidDay = false;
    const result = await generalTurn(
      model,
      {
        calendars,
        clock,
        draft: { ...draft, notes: shownNotes(draft.notes) },
        earlier: said.slice(-SAID_BEFORE),
        lists,
        referenceDate,
        text: utterance,
        timeZone,
      },
      {
        adjust:
          draft.undated === true
            ? (answer) => {
                if (typeof answer !== 'object' || answer === null) {
                  return answer;
                }
                // Only a date the answer is read with dates it: "", "none" or a day no
                // calendar has would leave the placeholder in and date the to-do on it.
                saidDay = 'date' in answer && dateOf(answer.date) !== undefined;
                return saidDay ? answer : { ...answer, date: draft.prefill.date };
              }
            : undefined,
        onExchange,
      },
    );
    if (result.kind !== 'parsed') {
      return result.kind === 'task'
        ? { kind: 'rejected', reason: 'Nothing to change was understood.' }
        : result;
    }
    const checked = held(result, timeZone);
    return saidDay && checked.kind === 'parsed' ? { ...checked, saidDay: true } : checked;
  },
  first: async ({
    calendars,
    clock,
    fallbackDate,
    lists,
    onExchange,
    phrase,
    referenceDate,
    timeZone,
  }) => {
    await unavailable(model);
    const result = await generalTurn(
      model,
      {
        calendars,
        clock,
        draft: undefined,
        earlier: [],
        fallbackDate,
        lists,
        referenceDate,
        text: phrase,
        timeZone,
      },
      {
        // The prompt says the day on show, and the strict schema still lets a model write none.
        adjust: (answer) => onDayShown(answer, fallbackDate, referenceDate),
        onExchange,
      },
    );
    return result.kind === 'rejected' ? result : held(result, timeZone);
  },
});
