import {
  type LanguageModel,
  type QuickAddResult,
  type RefineResult,
  tunedAnswer,
  tunedAnswerResult,
  type TunedContainers,
  tunedPrompt as turnPrompt,
  tunedTurn as turnOf,
  writesDay,
} from '@calendar/ai';
import type { BenchDraft } from './check.ts';
import { turnDraftOf } from './plain.ts';

export {
  buildTunedPrompt,
  buildTunedRefinePrompt,
  shortDraft,
  TUNED_DRAFT_MARKER,
  tunedAnswer,
} from '@calendar/ai';

/**
 * The tuned arm of the bench: the app's tuned path (`tuned.ts` in
 * `@calendar/ai`) over the bench's drafts. A model trained for this one
 * job, asked without the conventions. The prompt is the days, the draft where there
 * is one, and the words; the answer is the draft as the plain arm asks
 * for it, written short (a part that is not there is left out, in one
 * fixed order), with a day the model cannot look up and a repeat's
 * ruled-out weekdays written as they were said (`said.ts` works them
 * out). The code after that is the plain arm's: shapes, a form's
 * defaults, never the phrase. A model that was not trained on these
 * prompts has nothing to go by, so this arm measures a training run and
 * nothing else. The training examples are made here too (`tunedExample`),
 * so what a model is trained on and what it is asked cannot drift apart.
 */

interface TunedTurn extends TunedContainers {
  /** `HH:MM`, the time of day the words are said at, where it is known. */
  readonly clock?: string | undefined;
  readonly draft: BenchDraft | undefined;
  readonly earlier: ReadonlyArray<string>;
  readonly referenceDate: string;
  readonly text: string;
}

/** The prompt of a turn, or undefined where the draft is nothing a turn can change. */
export const tunedPrompt = (turn: TunedTurn): string | undefined => {
  if (turn.draft === undefined) {
    return turnPrompt({ ...turn, draft: undefined });
  }
  const draft = turnDraftOf(turn.draft);
  return draft === undefined ? undefined : turnPrompt({ ...turn, draft });
};

/** One line of training data: a turn's prompt and the answer to learn, as a chat. */
export interface TunedExample {
  /**
   * The time of day the turn was said at, where its thread has one: the
   * prompt never shows it, and held-back scoring needs it to work out a
   * weekday code (`agreement.ts`). mlx-lm reads `messages` alone.
   */
  readonly clock?: string;
  readonly messages: readonly [
    { readonly content: string; readonly role: 'user' },
    { readonly content: string; readonly role: 'assistant' },
  ];
}

/**
 * A label keeps a last day only where it makes another draft than the
 * same answer without it. The teacher writes a draft's last day in every
 * later answer (the plain prompt asks it to), and the code keeps a
 * draft's days and moves them with its first day by itself, as it keeps
 * a first day the turn did not say: so a model writes a last day only
 * where the turn gives one. A new last day, a first day that does not
 * take the days along, or one day again are what the turn said. The
 * tuned prompt shows the draft's last day (`buildTunedRefinePrompt`) for
 * the turns that count from it ("a day longer"). A first phrase's last
 * day goes the same way where it says nothing: on a to-do, which has
 * none, and on a night that ends after midnight, which its times say.
 */
const withoutIdleLastDay = (
  answer: Readonly<Record<string, unknown>>,
  turn: TunedTurn,
): Record<string, unknown> => {
  const draft = turn.draft === undefined ? undefined : turnDraftOf(turn.draft);
  if (answer['endDate'] === undefined || (turn.draft !== undefined && draft === undefined)) {
    return { ...answer };
  }
  const { endDate: _unsaid, ...without } = answer;
  const comesTo = (written: unknown) =>
    JSON.stringify(tunedAnswerResult(written, { ...turn, draft }));
  return comesTo(answer) === comesTo(without) ? without : { ...answer };
};

/**
 * A turn and the answer a teacher gave it through the plain arm, as a
 * training example. Undefined where there is nothing to learn from: no
 * prompt, or an answer that is no draft.
 */
export const tunedExample = (turn: TunedTurn, teacherAnswer: unknown): TunedExample | undefined => {
  const prompt = tunedPrompt(turn);
  const written = tunedAnswer(teacherAnswer, {
    calendars: turn.calendars,
    first: turn.draft === undefined,
    lists: turn.lists,
  });
  const answer = written === undefined ? undefined : withoutIdleLastDay(written, turn);
  return prompt === undefined || answer === undefined
    ? undefined
    : {
        ...(turn.clock === undefined ? {} : { clock: turn.clock }),
        messages: [
          { content: prompt, role: 'user' },
          { content: JSON.stringify(answer), role: 'assistant' },
        ],
      };
};

/** One turn through the tuned arm: the first phrase, or a change to the draft. */
export const tunedTurn = async (
  model: LanguageModel,
  turn: TunedTurn,
): Promise<QuickAddResult | RefineResult> => {
  const draft = turn.draft === undefined ? undefined : turnDraftOf(turn.draft);
  if (turn.draft !== undefined && draft === undefined && turn.text.trim()) {
    return { kind: 'rejected', reason: 'not an event' };
  }
  let saidDay = false;
  const result = await turnOf(
    model,
    { ...turn, draft },
    {
      adjust: (answer) => {
        saidDay = writesDay(answer);
        return answer;
      },
    },
  );
  // A later turn that wrote a day says so, as the app's reader does
  // (`tunedReader`'s change): the thread ends a copy's wait by it.
  return draft !== undefined && saidDay && result.kind === 'parsed'
    ? { ...result, saidDay: true }
    : result;
};
