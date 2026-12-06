import type { LanguageModel } from './model.ts';
import type { QuickAddResult, RefineResult } from './normalizeQuickAdd.ts';
import { worked, workedTimes } from './said.ts';
import { upcomingDays } from './shared.ts';
import { answerResult, type DraftState, draftState, type TurnDraft } from './tunedResult.ts';

/**
 * The tuned path: a model trained for this one job, asked without the
 * product's conventions. The prompt is the days, the draft where there is
 * one, and the words; the answer is the whole draft after the turn,
 * written short (a part that is not there is left out, in one fixed
 * order), with a day the model cannot look up and a repeat's ruled-out
 * weekdays written as they were said (`said.ts` works them out). The code
 * after that (`answerResult`) checks shapes and fills a form's defaults,
 * and never reads the phrase. A model that was not trained on these
 * prompts has nothing to go by. The prompt's bytes are the ones the model
 * was trained on (the bench's `train/` makes the data with these same
 * functions): a change here needs a model trained again.
 */

/**
 * The release of the Assistant's model that was trained on these prompts
 * (find a time's with them, `tunedFinder.ts`, and Ask's, `tunedAsk.ts`).
 * An app asks only the file its manifest names, so the two are one pair:
 * `assistantModel.test.ts` fails where the published release is another.
 * A change to a prompt's bytes moves this, together with a model trained
 * on the new bytes.
 */
export const TUNED_PROMPT_RELEASE = 'v4';

export const TUNED_PHRASE_MARKER = 'Phrase: ';
export const TUNED_DRAFT_MARKER = 'Draft: ';
export const TUNED_CHANGE_MARKER = 'Now: ';

/** The order a draft is written in, the model's answer and the draft it is shown alike. */
const ORDER = [
  'kind',
  'title',
  'date',
  'endDate',
  'startTime',
  'endTime',
  'timeAssumed',
  'location',
  'repeat',
  'guests',
  'invite',
  'uninvite',
  'notes',
  'reminders',
] as const;

const REPEAT_ORDER = ['freq', 'interval', 'byDay', 'except', 'count', 'untilDate'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Nothing to write: a part that is absent, empty, or a flag that is off. */
const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

const inOrder = (
  source: Readonly<Record<string, unknown>>,
  order: ReadonlyArray<string>,
): Record<string, unknown> =>
  Object.fromEntries(
    order.flatMap((key) => {
      const value = source[key];
      return isBlank(value) ? [] : [[key, value]];
    }),
  );

/**
 * A draft written short: the parts it has, in the one order, a repeat's
 * parts likewise. Used for the answer a model is trained to give and for
 * the draft a later turn shows it.
 */
export const shortDraft = (draft: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const written = inOrder(draft, ORDER);
  const { repeat } = written;
  if (!isRecord(repeat)) {
    const { repeat: _none, ...rest } = written;
    return rest;
  }
  return { ...written, repeat: inOrder(repeat, REPEAT_ORDER) };
};

/**
 * A plain-arm answer as the tuned model is trained to write it: the
 * draft written short, or the one flag when there is nothing to put in a
 * calendar. Undefined for an answer that is no draft at all. A first
 * phrase keeps an empty list of notifications ("no reminder"): it gives
 * up the calendar's default, where no list keeps to it (`answerResult`).
 */
export const tunedAnswer = (
  answer: unknown,
  { first = false }: { readonly first?: boolean } = {},
): Record<string, unknown> | undefined => {
  if (!isRecord(answer)) {
    return undefined;
  }
  if (answer['nothingToSchedule'] === true) {
    return { nothingToSchedule: true };
  }
  const written = shortDraft(answer);
  if (typeof written['title'] !== 'string') {
    return undefined;
  }
  const none = Array.isArray(answer['reminders']) && answer['reminders'].length === 0;
  // `reminders` comes last in the order, so the empty list goes at the end.
  return first && none ? { ...written, reminders: [] } : written;
};

/** The first phrase: the days to look a weekday up in, and the words. */
export const buildTunedPrompt = ({
  phrase,
  referenceDate,
}: {
  readonly phrase: string;
  readonly referenceDate: string;
}): string =>
  [
    'Calendar entry as JSON.',
    `Days: ${upcomingDays(referenceDate)}`,
    `${TUNED_PHRASE_MARKER}${phrase}`,
  ].join('\n');

/** A later turn: the days, the draft so far, what was said before, and what is said now. */
export const buildTunedRefinePrompt = ({
  earlier,
  referenceDate,
  state,
  utterance,
}: {
  readonly earlier: ReadonlyArray<string>;
  readonly referenceDate: string;
  readonly state: DraftState;
  readonly utterance: string;
}): string =>
  [
    'Calendar entry as JSON, after the change.',
    `Days: ${upcomingDays(referenceDate)}`,
    // The whole draft, the last day of several with it: a turn that counts from it reads it here.
    `${TUNED_DRAFT_MARKER}${JSON.stringify(shortDraft({ ...state }))}`,
    `Said before: ${JSON.stringify(earlier)}`,
    `${TUNED_CHANGE_MARKER}${utterance}`,
  ].join('\n');

/** A turn of the tuned path: the draft it changes (none for a first phrase), what was said before, the words. */
export interface TunedTurn {
  readonly draft: TurnDraft | undefined;
  readonly earlier: ReadonlyArray<string>;
  readonly referenceDate: string;
  readonly text: string;
}

/** The prompt of a turn. */
export const tunedPrompt = ({ draft, earlier, referenceDate, text }: TunedTurn): string =>
  draft === undefined
    ? buildTunedPrompt({ phrase: text, referenceDate })
    : buildTunedRefinePrompt({ earlier, referenceDate, state: draftState(draft), utterance: text });

/**
 * What a tuned answer comes to for a turn: its day, its last day and its
 * times worked out from how they were said, then read as the draft after
 * the turn. `adjust` changes the worked-out answer first (the day on show).
 */
export const tunedAnswerResult = (
  answer: unknown,
  turn: Pick<TunedTurn, 'draft' | 'referenceDate'>,
  adjust?: (answer: unknown) => unknown,
): QuickAddResult | RefineResult => {
  const day = workedTimes(
    worked(answer, { draftDate: turn.draft?.prefill.date, referenceDate: turn.referenceDate }),
    { draft: turn.draft?.prefill },
  );
  return answerResult(adjust === undefined ? day : adjust(day), {
    draft: turn.draft,
    referenceDate: turn.referenceDate,
  });
};

const REFUSED = "That couldn't be read — try rephrasing.";

/**
 * What the model was asked and what it wrote back, before any code read
 * it: the session log keeps both (`sessionLog.ts`). No answer when the
 * model gave none it could be read from.
 */
export interface TunedExchange {
  readonly answer?: unknown;
  /** The model threw instead of answering (it stopped, or wrote no JSON). */
  readonly failed?: true | undefined;
  readonly prompt: string;
}

/** One turn through the tuned path: the first phrase, or a change to the draft. */
export const tunedTurn = async (
  model: LanguageModel,
  turn: TunedTurn,
  {
    adjust,
    onExchange,
  }: {
    /** Changes the worked-out answer before its result is made (the day on show, for words that name none). */
    readonly adjust?: ((answer: unknown) => unknown) | undefined;
    /** Told the prompt and the answer once the model was asked, whether or not it answered. */
    readonly onExchange?: ((exchange: TunedExchange) => void) | undefined;
  } = {},
): Promise<QuickAddResult | RefineResult> => {
  if (!turn.text.trim()) {
    return { kind: 'rejected', reason: 'Type what you want to schedule.' };
  }
  const prompt = tunedPrompt(turn);
  let answer: unknown;
  try {
    // No schema: one held over the answer would have every field written, and the model learnt the short form.
    answer = await model.generateJson({ jsonSchema: undefined, prompt });
  } catch {
    onExchange?.({ failed: true, prompt });
    return { kind: 'rejected', reason: REFUSED };
  }
  onExchange?.({ answer, prompt });
  return tunedAnswerResult(answer, turn, adjust);
};
