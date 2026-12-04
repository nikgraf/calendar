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
 * calendar nothing.
 *
 * The code holds the plan to the words: a word to look for that was not
 * said is dropped, a calendar is looked up among the user's own, and the
 * days are read from the words said by the closed vocabulary of dates
 * (`searchDates.ts`), so no date is the model's arithmetic. Days, words
 * or a calendar it can keep none of make the question one it could not
 * read, rather than one about everything. The prompt's
 * bytes are the ones the model was trained on: a change here needs a
 * model trained again.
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
 * order, empty ones left out; `{"nothingToFind":true}` as it is.
 * Undefined for an answer that is no object.
 */
export const tunedAskAnswer = (answer: unknown): Record<string, unknown> | undefined => {
  if (!isRecord(answer)) {
    return undefined;
  }
  if (answer['nothingToFind'] === true) {
    return { nothingToFind: true };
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
  | { readonly kind: 'failed'; readonly reason: string };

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

/**
 * The days a plan's words for them name, read by the closed vocabulary of
 * dates. A month named bare leans with the answer: for `next` the one
 * still to come, for `latest` the one already begun. A span whose end
 * reads before its start ("November to February") ends in the year
 * after. Undefined when the reader reads one of them not.
 */
export const askDays = (
  { from, to, when }: AskDaysSaid,
  answer: AskAnswer,
  today: string,
): { readonly from?: string | undefined; readonly to?: string | undefined } | undefined => {
  const read = (value: string, lean?: 'ahead' | 'back') =>
    searchDatesIn(value.split(/\s+/u), today, lean);
  if (when !== undefined) {
    return read(when, answer === 'next' ? 'ahead' : answer === 'latest' ? 'back' : undefined);
  }
  const start = from === undefined ? undefined : read(from)?.from;
  const end = to === undefined ? undefined : read(to)?.to;
  if ((from !== undefined && start === undefined) || (to !== undefined && end === undefined)) {
    return undefined;
  }
  return {
    from: start,
    to:
      start !== undefined && end !== undefined && end < start
        ? Temporal.PlainDate.from(end).add({ years: 1 }).toString()
        : end,
  };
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
 * Why a plan cannot be answered as written: it named days, something to
 * look for, or a calendar or list, and the code kept none of it. Run
 * without it, the question would be answered over everything.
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
  if (written['words'] !== undefined && terms.length === 0) {
    return "Couldn't tell what to look for — try the words of a title, a name or a place.";
  }
  if (written['calendar'] !== undefined && !calendarFound) {
    return 'No calendar or list goes by that name.';
  }
  return undefined;
};

/**
 * The model's plan held to the words said (`said`: the question, and in a
 * follow-up the question and plan before it): a word to look for only
 * where it was said, the calendar looked up, the days read by code. Days,
 * words or a calendar the code keeps none of make the reading fail, since
 * without them the answer would be about everything. A plan that names
 * nothing to look for still runs: "what's next?" asks for the next event
 * of all.
 */
export const askReadingOf = (answer: unknown, said: string, context: AskContext): AskReading => {
  const written = tunedAskAnswer(answer);
  if (written === undefined) {
    return { kind: 'failed', reason: "That couldn't be read — try rephrasing." };
  }
  if (written['nothingToFind'] === true) {
    return { kind: 'nothing' };
  }
  const words = searchWords(said);
  const chosen = ANSWERS.find((entry) => entry === written['answer']) ?? 'list';
  const terms = saidWords(written['words'], words);
  const calendarName = saidWords(written['calendar'], words);
  const containers = containersNamed(calendarName, context);
  const calendarFound = containers.calendars !== undefined || containers.lists !== undefined;
  const daysSaid = daysSaidIn(written, words);
  const days = daysSaid === undefined ? undefined : askDays(daysSaid, chosen, context.today);
  const unkept = unkeptPart({ calendarFound, days, terms, written });
  if (unkept !== undefined) {
    return { kind: 'failed', reason: unkept };
  }
  const kind =
    written['kind'] === 'event' || written['kind'] === 'task' ? written['kind'] : undefined;
  const { from, to } = days ?? {};
  const kept: Readonly<Record<string, unknown>> = {
    answer: chosen,
    calendar: calendarFound ? calendarName.join(' ') : undefined,
    from: written['when'] === undefined ? written['from'] : undefined,
    kind,
    to: written['when'] === undefined ? written['to'] : undefined,
    when: written['when'],
    words: terms.join(' '),
  };
  return {
    answer: chosen,
    kind: 'plan',
    // In the order the model writes a plan: a follow-up shows it as it was trained to read it.
    plan: Object.fromEntries(
      ASK_ORDER.flatMap((key) =>
        kept[key] === undefined || kept[key] === '' ? [] : [[key, kept[key]]],
      ),
    ),
    query: cleanSearchQuery({ ...containers, from, kind, terms: [...terms], to }),
  };
};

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

/** One question (and the turn before it, for a follow-up) through the Assistant's model. */
export const tunedAsk = async (
  model: LanguageModel,
  {
    before,
    question,
    ...context
  }: AskContext & { readonly before?: AskTurn | undefined; readonly question: string },
): Promise<AskReading> => {
  if (!question.trim()) {
    return { kind: 'failed', reason: 'Ask a question about your calendar.' };
  }
  if ((await model.status()) !== 'ready') {
    throw new ModelUnavailableError({ message: "The Assistant's model is not ready." });
  }
  let answer: unknown;
  try {
    // No schema, as for the Assistant: the model learnt the short form.
    answer = await model.generateJson({
      jsonSchema: undefined,
      prompt: buildTunedAskPrompt({ before, question }),
    });
  } catch {
    return { kind: 'failed', reason: "That couldn't be read — try rephrasing." };
  }
  return askReadingOf(answer, askSaid({ before, question }), context);
};
