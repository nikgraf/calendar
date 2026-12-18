import {
  answerResult,
  type DraftState,
  draftState,
  generalTurn,
  type LanguageModel,
  type QuickAddPrefill,
  type QuickAddResult,
  type RefineResult,
  type TunedContainers,
  type TurnDraft,
} from '@calendar/ai';
import { convertQuickAddItem } from '@calendar/app-state/quickAddItem';
import type { BenchDraft } from './check.ts';

/**
 * The plain arm of the bench: what a model does when no code reads the
 * words, asked the general prompt (`generalPhrase.ts` in `@calendar/ai`:
 * the product's conventions in prose, the whole draft as the answer).
 * It is the arm the training data's teacher answers (`train/`), a
 * general model's measure beside the tuned arm (`MODEL_BENCH_PIPELINE`),
 * and what the app asks a model server. This file turns the bench's
 * drafts into the turns the app's code takes.
 */

const eventOf = (draft: BenchDraft): QuickAddPrefill | undefined => {
  const asEvent = convertQuickAddItem(draft.item, 'event');
  return asEvent.kind === 'event' ? asEvent.prefill : undefined;
};

/**
 * The bench's draft as a turn sees it: an event, a to-do seen as one. A
 * copy still waiting on its day counts a stretch said of the entry from
 * the entry's day, as the thread's turns do.
 */
export const turnDraftOf = (draft: BenchDraft): TurnDraft | undefined => {
  const prefill = eventOf(draft);
  const { copyOf } = draft;
  return prefill === undefined
    ? undefined
    : {
        ...(copyOf !== undefined && prefill.date === copyOf.waits ? { entryDate: copyOf.day } : {}),
        guests: draft.guests.map((guest) => guest.email),
        kind: draft.item.kind,
        notes: draft.notes,
        prefill,
        reminders: draft.reminders,
      };
};

/** The bench's draft in the model's terms. */
export const plainState = (draft: BenchDraft): DraftState | undefined => {
  const turn = turnDraftOf(draft);
  return turn === undefined ? undefined : draftState(turn);
};

/**
 * The model's answer as a turn's result: the app's own code for it
 * (`answerResult` in `@calendar/ai`), which never reads the words.
 */
export const plainResult = (
  answer: unknown,
  {
    calendars,
    draft,
    lists,
    referenceDate,
  }: TunedContainers & {
    readonly draft: BenchDraft | undefined;
    readonly referenceDate: string;
  },
): QuickAddResult | RefineResult =>
  answerResult(answer, {
    calendars,
    draft: draft === undefined ? undefined : turnDraftOf(draft),
    lists,
    referenceDate,
  });

/** One turn through the plain arm: the first phrase, or a change to the draft. */
export const plainTurn = async (
  model: LanguageModel,
  {
    calendars,
    clock,
    draft,
    earlier,
    lists,
    referenceDate,
    text,
    timeZone,
  }: TunedContainers & {
    /** `HH:MM`, the time of day the words are said at, where it is known. */
    readonly clock?: string | undefined;
    readonly draft: BenchDraft | undefined;
    readonly earlier: ReadonlyArray<string>;
    readonly referenceDate: string;
    readonly text: string;
    readonly timeZone: string;
  },
): Promise<QuickAddResult | RefineResult> => {
  const turn = draft === undefined ? undefined : turnDraftOf(draft);
  if (draft !== undefined && turn === undefined) {
    return { kind: 'rejected', reason: 'not an event' };
  }
  return generalTurn(model, {
    calendars,
    clock,
    draft: turn,
    earlier,
    lists,
    referenceDate,
    text,
    timeZone,
  });
};
