import {
  type AskAnswer,
  type CalendarInfo,
  calendarKey,
  cleanSearchQuery,
  type SearchQuery,
  searchWords,
  type TaskListInfo,
  Temporal,
} from '@calendar/core';
import { type LanguageModel, ModelUnavailableError } from './model.ts';
import { searchDatesIn } from './searchDates.ts';

/**
 * Ask the calendar on the Assistant's own model: the same model as the
 * Assistant (`tuned.ts`) and find a time (`tunedFinder.ts`), told the job
 * by the prompt's first line. The prompt is that line and the question; a
 * follow-up shows the question asked before and its plan, then the new
 * one. The answer is a plan written short, each value copied from the
 * words: what to look for (`words`), a calendar or list by its name
 * (`calendar`), events or to-dos (`kind`), the days as said (`when`, or
 * `from` and `to` for a span's ends), and which answer (`latest`, `next`,
 * `count`, `list`) — or `{"nothingToFind":true}` for words that ask the
 * calendar nothing. Words after an answer that ask to do something with
 * what was found are no question: the answer is the act alone,
 * `{"act":"new"}` for another one like it ("plan the one after") or
 * `{"act":"change"}` for a change to it ("move it to Friday"), and the
 * editor's Assistant reads the same words for what to do.
 *
 * The code holds the plan to the words: a calendar is looked up among
 * the user's own, and the days are read from the words said by the closed
 * vocabulary of dates (`searchDates.ts`), so no date is the model's
 * arithmetic. Days it cannot read, a word not said or a calendar none is
 * called make the question one it could not read, rather than one about
 * more than was asked. The prompt's bytes are the ones the model was
 * trained on: a change here needs a model trained again.
 */

export const TUNED_ASK_LINE = 'Calendar question as JSON.';

const QUESTION = 'Question: ';
const ASKED_BEFORE = 'Asked before: ';
const PLAN = 'Plan: ';
const NOW = 'Now: ';

/** A question asked before in the same thread, and the plan it was answered by. */
export interface AskTurn {
  readonly plan: Readonly<Record<string, unknown>>;
  readonly question: string;
}

/** The order a plan is written in. */
const ASK_ORDER = ['words', 'calendar', 'kind', 'when', 'from', 'to', 'answer'] as const;

const ANSWERS: ReadonlyArray<AskAnswer> = ['count', 'latest', 'list', 'next'];

/**
 * What words after an answer ask to do with what was found: plan another
 * one like it, or change it.
 */
export type AskAct = 'change' | 'new';

const ACTS: ReadonlyArray<AskAct> = ['change', 'new'];

const actOf = (value: unknown): AskAct | undefined => ACTS.find((act) => act === value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A value as one line of text; a list of words is joined, as a model now and then writes one. */
const text = (value: unknown): string =>
  typeof value === 'string'
    ? value.trim()
    : Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? value.join(' ').trim()
      : '';

/**
 * A plan as the tuned model is trained to write it: its fields in one
 * order, empty ones left out; `{"nothingToFind":true}` as it is, and an
 * act alone (`{"act":"new"}`). Undefined for an answer that is no object.
 */
export const tunedAskAnswer = (answer: unknown): Record<string, unknown> | undefined => {
  if (!isRecord(answer)) {
    return undefined;
  }
  if (answer['nothingToFind'] === true) {
    return { nothingToFind: true };
  }
  const act = actOf(answer['act']);
  if (act !== undefined) {
    return { act };
  }
  return Object.fromEntries(
    ASK_ORDER.flatMap((key) => (text(answer[key]) === '' ? [] : [[key, text(answer[key])]])),
  );
};

/** The prompt for a question; a follow-up shows the turn before, its plan in the trained order. */
export const buildTunedAskPrompt = ({
  before,
  question,
}: {
  readonly before?: AskTurn | undefined;
  readonly question: string;
}): string =>
  [
    TUNED_ASK_LINE,
    ...(before === undefined
      ? [`${QUESTION}${question}`]
      : [
          `${ASKED_BEFORE}${before.question}`,
          `${PLAN}${JSON.stringify(tunedAskAnswer(before.plan) ?? before.plan)}`,
          `${NOW}${question}`,
        ]),
  ].join('\n');

/** What a question asks of the calendar, as the code takes the model's plan. */
export type AskReading =
  | {
      readonly answer: AskAnswer;
      readonly kind: 'plan';
      /** The plan as kept: what a follow-up's prompt shows. */
      readonly plan: Readonly<Record<string, unknown>>;
      readonly query: SearchQuery;
    }
  /** Words that ask the calendar nothing. */
  | { readonly kind: 'nothing' }
  /**
   * Words that ask to do something with what the turn before found: the
   * thread picks the entry (`askActTarget` in app-state) and the editor's
   * Assistant reads the words.
   */
  | { readonly act: AskAct; readonly kind: 'act' }
  | {
      readonly kind: 'failed';
      /**
       * What the code could hold of a plan it cannot answer: the next
       * question's turn before, so "this year?" after a refused "since
       * March" still asks about the gym.
       */
      readonly plan?: Readonly<Record<string, unknown>> | undefined;
      readonly reason: string;
    };

/** The calendars and lists a plan's `calendar` may name, and the day dates are read from. */
export interface AskContext {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly today: string;
}

/** The words of `value` that start a word said, in order; the rest are dropped. */
const saidWords = (value: unknown, said: ReadonlyArray<string>): ReadonlyArray<string> =>
  searchWords(text(value)).filter((word) => said.some((own) => own.startsWith(word)));

/** `value` when every word of it was said, as said. */
const allSaid = (value: unknown, said: ReadonlyArray<string>): string | undefined => {
  const words = searchWords(text(value));
  return words.length > 0 && words.every((word) => said.includes(word)) ? text(value) : undefined;
};

/** The visible calendars and lists whose names hold every word of `name`. */
const containersNamed = (
  name: ReadonlyArray<string>,
  { calendars, taskLists }: AskContext,
): Pick<SearchQuery, 'calendars' | 'lists'> => {
  // A word said starts a word of the name ("work" for "Work"), or a word
  // of the name of four letters or more starts the word said: a German
  // compound says the name and what it is ("Arbeitskalender", "Einkaufsliste").
  const holds = (title: string) => {
    const own = searchWords(title);
    return (
      name.length > 0 &&
      name.every((word) =>
        own.some((mine) => mine.startsWith(word) || (mine.length >= 4 && word.startsWith(mine))),
      )
    );
  };
  const keys = calendars
    .filter((calendar) => calendar.isVisible && holds(calendar.summary))
    .map(calendarKey);
  const lists = taskLists
    .filter((list) => list.isVisible && holds(list.title))
    .map((list) => `${list.accountId}:${list.id}`);
  return {
    ...(keys.length > 0 ? { calendars: keys } : {}),
    ...(lists.length > 0 ? { lists } : {}),
  };
};

/** A plan's words for its days: `when`, or a span's `from` and `to`. */
export interface AskDaysSaid {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly when?: string | undefined;
}

/** `date` moved by `years`; the last day of a month stays its last ("Feb 28" to "Feb 29"). */
const yearsOn = (date: string, years: number): string => {
  const day = Temporal.PlainDate.from(date);
  const first = day.with({ day: 1 }).add({ years });
  return (
    day.day === day.daysInMonth ? first.with({ day: first.daysInMonth }) : day.add({ years })
  ).toString();
};

/**
 * The days a plan's words for them name, read by the closed vocabulary of
 * dates. A month named bare leans with the answer, at either end of a
 * span too: for `next` the one still to come, for `latest` the one
 * already begun. A span whose end reads before its start ("November to
 * February") is the one today is in or nearest: its start a year back
 * while that is still to come, else its end a year on. Undefined when
 * the reader reads one of them not, or not whole: "the first week of
 * June" is not June, "not last month" not last month.
 */
export const askDays = (
  { from, to, when }: AskDaysSaid,
  answer: AskAnswer,
  today: string,
): { readonly from?: string | undefined; readonly to?: string | undefined } | undefined => {
  const lean = answer === 'next' ? 'ahead' : answer === 'latest' ? 'back' : undefined;
  const read = (value: string) => {
    const words = value.trim().split(/\s+/u);
    const days = searchDatesIn(words, today, { dated: true, lean });
    return days?.first === 0 && days.count === words.length ? days : undefined;
  };
  if (when !== undefined) {
    return read(when);
  }
  const start = from === undefined ? undefined : read(from)?.from;
  const end = to === undefined ? undefined : read(to)?.to;
  if ((from !== undefined && start === undefined) || (to !== undefined && end === undefined)) {
    return undefined;
  }
  if (start === undefined || end === undefined || end >= start) {
    return { from: start, to: end };
  }
  return today < start
    ? { from: yearsOn(start, -1), to: end }
    : { from: start, to: yearsOn(end, 1) };
};

/** The plan's words for its days, each as said; undefined when one was not said. */
const daysSaidIn = (
  written: Readonly<Record<string, unknown>>,
  said: ReadonlyArray<string>,
): AskDaysSaid | undefined => {
  const keys = written['when'] === undefined ? (['from', 'to'] as const) : (['when'] as const);
  const kept: Record<string, string> = {};
  for (const key of keys) {
    if (written[key] !== undefined) {
      const value = allSaid(written[key], said);
      if (value === undefined) {
        return undefined;
      }
      kept[key] = value;
    }
  }
  return kept;
};

/**
 * Why a plan cannot be answered as written: it named days the code cannot
 * read, a word to look for that was not said, or a calendar or list none
 * is called. Run without it, the answer would be about more than was
 * asked, stated as fact.
 */
const unkeptPart = ({
  calendarFound,
  days,
  terms,
  written,
}: {
  readonly calendarFound: boolean;
  readonly days: ReturnType<typeof askDays>;
  readonly terms: ReadonlyArray<string>;
  readonly written: Readonly<Record<string, unknown>>;
}): string | undefined => {
  if (days === undefined) {
    return "Couldn't tell which days you mean — try “this year”, “last month” or a month's name.";
  }
  if (searchWords(text(written['words'])).length > terms.length) {
    return "Couldn't tell what to look for — try the words of a title, a name or a place.";
  }
  if (written['calendar'] !== undefined && !calendarFound) {
    return 'No calendar or list goes by that name.';
  }
  return undefined;
};

/**
 * The model's plan held to the words said (`said`: the question, and in a
 * follow-up the question and plan before it): words to look for as
 * said, the calendar looked up, the days read by code. Days it cannot
 * read, a word not said or a calendar none is called make the reading
 * fail, since without them the answer would be about more than was
 * asked; what it could hold stays the plan a follow-up reads. A plan
 * that names nothing to look for still runs: "what's next?" asks for the
 * next event of all.
 */
export const askReadingOf = (answer: unknown, said: string, context: AskContext): AskReading => {
  const written = tunedAskAnswer(answer);
  // No object, or one with nothing of a plan in it (`{}`, a draft's
  // fields): else a list of everything.
  if (written === undefined || Object.keys(written).length === 0) {
    return { kind: 'failed', reason: "That couldn't be read — try rephrasing." };
  }
  if (written['nothingToFind'] === true) {
    return { kind: 'nothing' };
  }
  const act = actOf(written['act']);
  if (act !== undefined) {
    return { act, kind: 'act' };
  }
  const words = searchWords(said);
  const chosen = ANSWERS.find((entry) => entry === written['answer']) ?? 'list';
  const terms = saidWords(written['words'], words);
  const calendarName = saidWords(written['calendar'], words);
  const containers = containersNamed(calendarName, context);
  const calendarFound = containers.calendars !== undefined || containers.lists !== undefined;
  const daysSaid = daysSaidIn(written, words);
  const days = daysSaid === undefined ? undefined : askDays(daysSaid, chosen, context.today);
  const kind =
    written['kind'] === 'event' || written['kind'] === 'task' ? written['kind'] : undefined;
  const read = days !== undefined;
  const kept: Readonly<Record<string, unknown>> = {
    answer: chosen,
    calendar: calendarFound ? calendarName.join(' ') : undefined,
    from: read && written['when'] === undefined ? written['from'] : undefined,
    kind,
    to: read && written['when'] === undefined ? written['to'] : undefined,
    when: read ? written['when'] : undefined,
    words: terms.join(' '),
  };
  // In the order the model writes a plan: a follow-up shows it as it was trained to read it.
  const plan = Object.fromEntries(
    ASK_ORDER.flatMap((key) =>
      kept[key] === undefined || kept[key] === '' ? [] : [[key, kept[key]]],
    ),
  );
  const unkept = unkeptPart({ calendarFound, days, terms, written });
  if (unkept !== undefined) {
    return { kind: 'failed', plan, reason: unkept };
  }
  const { from, to } = days ?? {};
  return {
    answer: chosen,
    kind: 'plan',
    plan,
    query: cleanSearchQuery({ ...containers, from, kind, terms: [...terms], to }),
  };
};

/**
 * The turn a question after this one reads: this one where code kept a
 * plan of it (one it answers, or what it held of a refused one), else the
 * one before. Words that asked nothing, or to do something with an
 * answer, leave the one before: the next question is still about what
 * was found. The app's thread keeps it so (`askTurnBefore`), and the
 * training threads follow it.
 */
export const askTurnAfter = (
  before: AskTurn | undefined,
  reading: AskReading,
  question: string,
): AskTurn | undefined =>
  reading.kind === 'nothing' || reading.kind === 'act' || reading.plan === undefined
    ? before
    : { plan: reading.plan, question };

/**
 * What a plan may take its values from: the question, and in a follow-up
 * the question before it and the values of its plan ("how often this
 * year?" keeps the words it was asked about).
 */
export const askSaid = ({
  before,
  question,
}: {
  readonly before?: AskTurn | undefined;
  readonly question: string;
}): string =>
  [
    question,
    ...(before === undefined ? [] : [before.question, ...Object.values(before.plan).map(String)]),
  ].join('\n');

/** Said for words that ask to plan or change something before any question found it. */
const NOTHING_TO_ACT_ON = 'Ask about an event or a to-do first, then say what to do with it.';

/** A question, and the turn before it for a follow-up, with what its plan is read against. */
export type AskQuestion = AskContext & {
  readonly before?: AskTurn | undefined;
  readonly question: string;
};

/** How Ask your calendar plans a question: on the Assistant's model, or on a general one (`generalAsk.ts`). */
export type AskJob = (input: AskQuestion) => Promise<AskReading>;

/**
 * Ask your calendar on a model, its prompt made by `prompt`: asked
 * without a schema (the Assistant's model learnt the short form, and a
 * general one is told it), the plan read by the code as it is written.
 */
export const askOn =
  (
    model: LanguageModel,
    prompt: (turn: Pick<AskQuestion, 'before' | 'question'>) => string,
  ): AskJob =>
  async ({ before, question, ...context }) => {
    if (!question.trim()) {
      return { kind: 'failed', reason: 'Ask a question about your calendar.' };
    }
    if ((await model.status()) !== 'ready') {
      throw ModelUnavailableError.make({ message: "The Assistant's model is not ready." });
    }
    let answer: unknown;
    try {
      answer = await model.generateJson({
        jsonSchema: undefined,
        prompt: prompt({ before, question }),
      });
    } catch {
      return { kind: 'failed', reason: "That couldn't be read — try rephrasing." };
    }
    const reading = askReadingOf(answer, askSaid({ before, question }), context);
    // An act is about what a question found: without one before, there is nothing to act on.
    return reading.kind === 'act' && before === undefined
      ? { kind: 'failed', reason: NOTHING_TO_ACT_ON }
      : reading;
  };

/** One question (and the turn before it, for a follow-up) through the Assistant's model. */
export const tunedAsk = (model: LanguageModel, input: AskQuestion): Promise<AskReading> =>
  askOn(model, buildTunedAskPrompt)(input);
