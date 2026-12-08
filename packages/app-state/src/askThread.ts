import type { AskAct, AskJob, AskTurn } from '@calendar/ai';
import {
  type AskAnswer,
  askAnswerSentence,
  type AskResult,
  type BackendClient,
  type CalendarInfo,
  type SearchBestHit,
  type SearchQuery,
  type TaskListInfo,
} from '@calendar/core';
import { Effect } from 'effect';
import { useRef, useState } from 'react';
import { errorMessage } from './action.ts';
import {
  askActEntryNow,
  askActGone,
  type AskActLookup,
  type AskActOpening,
  askActOpening,
  askActRefusal,
  askActSentence,
  askActTarget,
} from './askAct.ts';
import { useToday } from './hooks.ts';

/**
 * Ask your calendar: a thread of questions, each planned by the model
 * the app asks (`AskJob`: the Assistant's own, or a model server), run
 * over the search index (the `ask`
 * rpc) and answered in a sentence the code writes (`askAnswerSentence`).
 * A follow-up reads the plan before it ("how often this year?"), or asks
 * for something done with what it found ("plan another one next Friday",
 * "move it to 3": `askAct.ts`), which opens the editor. There is no undo:
 * a question is cheap to ask again, and an act writes nothing itself.
 */

/** How a question was answered. */
export type AskOutcome =
  | {
      readonly answer: AskAnswer;
      readonly kind: 'answered';
      /** What was looked for: Search opens it as words and tokens. */
      readonly query: SearchQuery;
      readonly result: AskResult;
      readonly sentence: string;
    }
  /**
   * The words asked for something done with the entry the answer before
   * found (`row`, under the question `found`): the editor opened on it.
   */
  | {
      readonly act: AskAct;
      readonly found: string;
      readonly kind: 'acted';
      readonly row: SearchBestHit;
      readonly sentence: string;
    }
  /** The words asked the calendar nothing. */
  | { readonly kind: 'nothing' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface AskThreadTurn {
  readonly outcome: AskOutcome;
  /** The plan the question was answered by: the next question's prompt shows it. */
  readonly plan?: Readonly<Record<string, unknown>> | undefined;
  readonly question: string;
}

/** The turn a follow-up reads: the latest question a plan answered. */
export const askTurnBefore = (turns: ReadonlyArray<AskThreadTurn>): AskTurn | undefined => {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const { plan, question } = turns[index]!;
    if (plan !== undefined) {
      return { plan, question };
    }
  }
  return undefined;
};

/**
 * What an act's words did: the entry the latest planned question found is
 * the one they are about (`askActTarget`), or the reason there is none.
 * The turn carries no plan, so a question after it still reads the one
 * that found the entry.
 */
export const actedOn = (
  act: AskAct,
  turns: ReadonlyArray<AskThreadTurn>,
  containers: {
    readonly calendars: ReadonlyArray<CalendarInfo>;
    readonly taskLists: ReadonlyArray<TaskListInfo>;
  },
): Exclude<AskOutcome, { readonly kind: 'answered' | 'nothing' }> => {
  const before = turns.findLast((turn) => turn.plan !== undefined);
  const answered = before?.outcome.kind === 'answered' ? before.outcome : undefined;
  const target = askActTarget(
    act,
    answered === undefined ? undefined : { answer: answered.answer, rows: answered.result.rows },
    containers,
  );
  return 'reason' in target
    ? { kind: 'failed', reason: target.reason }
    : {
        act,
        found: before?.question ?? '',
        kind: 'acted',
        row: target.row,
        sentence: askActSentence(act, target.row),
      };
};

/** The calendars and lists there are: what says whether an entry can be changed. */
interface Containers {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
}

/**
 * An act on its entry as it is stored now. The answer's row is a copy
 * from when the question was asked: an act before this one may have
 * saved a change to it, and so may a sync. Not found again — deleted, or
 * moved where the lookup does not follow it (`askActEntryNow`) — is a
 * reason in the thread, and so is a reminder found on another list that
 * takes no change.
 */
const onEntryNow = async (
  acted: Extract<AskOutcome, { readonly kind: 'acted' }>,
  backend: AskActLookup,
  containers: Containers,
): Promise<AskOutcome> => {
  const row = await askActEntryNow(backend, acted.row);
  if (row === null) {
    return { kind: 'failed', reason: askActGone(acted.row) };
  }
  const refusal = askActRefusal(acted.act, row, containers);
  return refusal === undefined
    ? { ...acted, row, sentence: askActSentence(acted.act, row) }
    : { kind: 'failed', reason: refusal };
};

export interface AskInput {
  /** How a question is planned: the Assistant's job set's `ask`. */
  readonly ask: AskJob;
  readonly backend: Pick<BackendClient, 'ask'> & AskActLookup;
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly timeZone: string;
  readonly today: string;
}

/**
 * One question answered, after the turns before it: planned, held to the
 * words, run, and put in a sentence. A model that is not here throws
 * (`ModelUnavailableError`), for the caller's notice.
 */
export const answerQuestion = async (
  question: string,
  turns: ReadonlyArray<AskThreadTurn>,
  { ask, backend, timeZone, today, ...context }: AskInput,
): Promise<AskThreadTurn> => {
  const reading = await ask({
    ...context,
    before: askTurnBefore(turns),
    question,
    today,
  });
  if (reading.kind === 'nothing') {
    return { outcome: reading, question };
  }
  if (reading.kind === 'act') {
    const acted = actedOn(reading.act, turns, context);
    return {
      outcome: acted.kind === 'acted' ? await onEntryNow(acted, backend, context) : acted,
      question,
    };
  }
  if (reading.kind === 'failed') {
    // What the code held of a refused plan is the next question's turn before.
    return { outcome: { kind: 'failed', reason: reading.reason }, plan: reading.plan, question };
  }
  const { answer, plan, query } = reading;
  const result = await Effect.runPromise(backend.ask({ answer, query, timeZone }));
  return {
    outcome: {
      answer,
      kind: 'answered',
      query,
      result,
      sentence: askAnswerSentence({ answer, query, result, timeZone, today }),
    },
    plan,
    question,
  };
};

/** A thread as the hook holds it. */
export interface AskThreadState {
  /** The question asked last: a newer one, a new thread or a dropped phrase takes the next id. */
  readonly id: number;
  /** The question on its way. */
  readonly pending: string | null;
  readonly turns: ReadonlyArray<AskThreadTurn>;
}

/**
 * A turn lands only while its question is the one asked last in the
 * thread. A thread started while it was on its way (Escape and ⌘↩ on the
 * Mac) keeps its own turns and its own question on the way; a dictated
 * phrase let go of (its words grew) leaves no turn.
 */
export const landAskTurn = (
  thread: AskThreadState,
  askedAs: number,
  turn: AskThreadTurn,
): AskThreadState =>
  thread.id === askedAs ? { ...thread, pending: null, turns: [...thread.turns, turn] } : thread;

const ACT_UNOPENED =
  'This was read after you had moved on, so nothing was opened. Say it again to open it.';

/**
 * A read turn as it lands. An act's is handed to the app first (`open`,
 * with the editor to open: `askActOpening`), while the thread is still on
 * its question (`current`). The app opens nothing once the person has
 * left the thread while the words were read (its panel closed, another
 * tab in front, a row opened over it): an editor does not open over what
 * they went to, and the turn says that nothing was opened.
 */
export const landingTurn = (
  turn: AskThreadTurn,
  {
    context,
    current,
    open,
  }: {
    readonly context: Containers & { readonly timeZone: string; readonly today: string };
    readonly current: boolean;
    readonly open: ((opening: AskActOpening) => boolean) | undefined;
  },
): AskThreadTurn => {
  if (turn.outcome.kind !== 'acted' || !current) {
    return turn;
  }
  const opened = open?.(askActOpening(turn.outcome, turn.question, context)) ?? false;
  return opened
    ? turn
    : { outcome: { kind: 'failed', reason: ACT_UNOPENED }, question: turn.question };
};

/** A question asked as `id`: a follow-up keeps the turns, a new thread (`fresh`) starts without. */
export const askedQuestion = (
  thread: AskThreadState,
  id: number,
  question: string,
  fresh: boolean,
): AskThreadState => ({ id, pending: question, turns: fresh ? [] : thread.turns });

/** The question on its way let go of: `id` moves on, so its answer does not land. */
export const droppedQuestion = (thread: AskThreadState, id: number): AskThreadState => ({
  ...thread,
  id,
  pending: null,
});

/**
 * The thread as a hook: its turns and the question on its way. `start`
 * asks a question as a new thread (the Ask row, the lesson); `ask`
 * follows up on the turns before it, once the question on its way is in
 * (the apps hold the field until then); `drop` lets the question on its
 * way go (`dropPhrase`: a dictated phrase that grew). A question that
 * fails (the model gone, the lookup) is a turn that says so, so neither
 * rejects: each resolves when the turn is in. An act's turn is handed on
 * (`onAct`) as the editor to open for it, unless the thread moved on
 * while its words were read; `onAct` answers whether the app opened it
 * (`landingTurn`).
 */
export const useAskThread = ({
  onAct,
  timeZone,
  ...input
}: Omit<AskInput, 'today'> & {
  /**
   * An act was asked for: the app opens its editor (`askActOpening`) and
   * says so, or opens nothing because the thread is no longer in front.
   */
  readonly onAct?: ((opening: AskActOpening) => boolean) | undefined;
}) => {
  const [thread, setThread] = useState<AskThreadState>({ id: 0, pending: null, turns: [] });
  const ids = useRef(0);
  const today = useToday(timeZone);
  const run = async (id: number, question: string, before: ReadonlyArray<AskThreadTurn>) => {
    let turn: AskThreadTurn;
    try {
      turn = await answerQuestion(question, before, { ...input, timeZone, today });
    } catch (error) {
      turn = { outcome: { kind: 'failed', reason: errorMessage(error) }, question };
    }
    const { calendars, taskLists } = input;
    const landed = landingTurn(turn, {
      context: { calendars, taskLists, timeZone, today },
      current: ids.current === id,
      open: onAct,
    });
    setThread((latest) => landAskTurn(latest, id, landed));
    return undefined;
  };
  return {
    ask: (question: string): Promise<undefined> => {
      ids.current += 1;
      const id = ids.current;
      setThread((latest) => askedQuestion(latest, id, question, false));
      return run(id, question, thread.turns);
    },
    drop: () => {
      ids.current += 1;
      const id = ids.current;
      setThread((latest) => droppedQuestion(latest, id));
    },
    /** The question being answered: shown in the thread until its turn is in. */
    pending: thread.pending,
    start: (question: string): Promise<undefined> => {
      ids.current += 1;
      const id = ids.current;
      setThread((latest) => askedQuestion(latest, id, question, true));
      return run(id, question, []);
    },
    today,
    turns: thread.turns,
  };
};
