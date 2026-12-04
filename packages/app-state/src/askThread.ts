import { type AskTurn, type LanguageModel, tunedAsk } from '@calendar/ai';
import {
  type AskAnswer,
  askAnswerSentence,
  type AskResult,
  type BackendClient,
  type CalendarInfo,
  type SearchQuery,
  type TaskListInfo,
} from '@calendar/core';
import { Effect } from 'effect';
import { useState } from 'react';
import { errorMessage } from './action.ts';
import { useToday } from './hooks.ts';

/**
 * Ask your calendar: a thread of questions, each planned by the
 * Assistant's model (`tunedAsk`), run over the search index (the `ask`
 * rpc) and answered in a sentence the code writes (`askAnswerSentence`).
 * A follow-up reads the plan before it ("how often this year?"). There is
 * no undo: a question is cheap to ask again.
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

export interface AskInput {
  readonly backend: Pick<BackendClient, 'ask'>;
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly model: LanguageModel;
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
  { backend, model, timeZone, today, ...context }: AskInput,
): Promise<AskThreadTurn> => {
  const reading = await tunedAsk(model, {
    ...context,
    before: askTurnBefore(turns),
    question,
    today,
  });
  if (reading.kind !== 'plan') {
    return { outcome: reading, question };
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

/**
 * The thread as a hook: its turns and the question on its way. `start`
 * asks a question as a new thread (the Ask row, the lesson); `ask`
 * follows up on the turns before it. A question that fails (the model
 * gone, the lookup) is a turn that says so, so neither rejects: each
 * resolves when the turn is in.
 */
export const useAskThread = ({ timeZone, ...input }: Omit<AskInput, 'today'>) => {
  const [turns, setTurns] = useState<ReadonlyArray<AskThreadTurn>>([]);
  const [pending, setPending] = useState<string | null>(null);
  const today = useToday(timeZone);
  const run = async (question: string, before: ReadonlyArray<AskThreadTurn>) => {
    setPending(question);
    let turn: AskThreadTurn;
    try {
      turn = await answerQuestion(question, before, { ...input, timeZone, today });
    } catch (error) {
      turn = { outcome: { kind: 'failed', reason: errorMessage(error) }, question };
    }
    setTurns((latest) => [...latest, turn]);
    setPending(null);
    return undefined;
  };
  return {
    ask: (question: string): Promise<undefined> => run(question, turns),
    /** The question being answered: shown in the thread until its turn is in. */
    pending,
    start: (question: string): Promise<undefined> => {
      setTurns([]);
      return run(question, []);
    },
    today,
    turns,
  };
};
