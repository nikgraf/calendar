import { generalAsk } from './generalAsk.ts';
import { generalFinder } from './generalFinder.ts';
import type { LanguageModel } from './model.ts';
import { type CaptureJob, generalCapture, tunedCapture } from './parseCapture.ts';
import { generalReader, type PhraseReader, tunedReader } from './phraseReader.ts';
import { type AskJob, tunedAsk } from './tunedAsk.ts';
import { type FinderReader, tunedFinder } from './tunedFinder.ts';

/**
 * The Assistant's four jobs on one model: what is said in the editor
 * (`reader`), find a time's sentence (`finder`), a question to the
 * calendar (`ask`), and a pasted, shared or photographed text
 * (`capture`). An app builds one set from the model the user chose, so
 * the four never disagree about where the words go:
 *
 * - `tunedJobs`: the Assistant's own model, asked with the tuned prompts,
 *   which only name the job (`tuned.ts`): no other model reads them.
 * - `generalJobs`: a model server, asked with the general prompts, which
 *   state the job in prose (the ones the training data's teacher answers).
 *
 * The code that reads the answers is one for both. Each job checks its
 * model's status first and throws `ModelUnavailableError` without it, for
 * the caller's notice.
 */
export interface AssistantJobs {
  readonly ask: AskJob;
  readonly capture: CaptureJob;
  readonly finder: FinderReader;
  readonly reader: PhraseReader;
}

export const tunedJobs = (model: LanguageModel): AssistantJobs => ({
  ask: (input) => tunedAsk(model, input),
  capture: tunedCapture(model),
  finder: tunedFinder(model),
  reader: tunedReader(model),
});

export const generalJobs = (model: LanguageModel): AssistantJobs => ({
  ask: (input) => generalAsk(model, input),
  capture: generalCapture(model),
  finder: generalFinder(model),
  reader: generalReader(model),
});
