import { captureNotes, prepareCaptureText } from './capture.ts';
import { buildGeneralCapturePrompt } from './generalCapture.ts';
import { ModelUnavailableError, type LanguageModel } from './model.ts';
import type { QuickAddPrefill } from './normalizeQuickAdd.ts';
import type { ImageInput, TextRecognizer } from './textRecognition.ts';
import {
  buildTunedCapturePrompt,
  TUNED_CAPTURE_TEXT_CHARS,
  tunedCaptureDrafts,
} from './tunedCapture.ts';

/** What the user pasted or shared. */
export type CaptureSource =
  | { readonly image: ImageInput; readonly kind: 'image' }
  | { readonly kind: 'text'; readonly text: string };

/** The two slow steps, so a UI can say which one it is waiting on. */
export type CapturePhase = 'extracting' | 'reading';

export type CaptureResult =
  | {
      readonly drafts: ReadonlyArray<QuickAddPrefill>;
      readonly kind: 'parsed';
      /**
       * The text the drafts were read from, pasted or recognised, as their
       * notes (`captureNotes`): the editor shows it in each draft's notes
       * field, to change or delete before anything is saved.
       */
      readonly notes: string;
      /** The source was longer than the model can take; the tail was dropped. */
      readonly truncated: boolean;
    }
  | { readonly kind: 'rejected'; readonly reason: string };

const UNREADABLE = "That couldn't be read — try again or paste the text instead.";

/** What a capture reads with besides its model: the text recognizer for an image, and the day. */
export interface CaptureInput {
  readonly onPhase?: ((phase: CapturePhase) => void) | undefined;
  readonly recognizer: TextRecognizer;
  readonly referenceDate: string;
  readonly timeZone: string;
}

/** How capture reads a text or an image: on the Assistant's model, or on a general one. */
export type CaptureJob = (source: CaptureSource, input: CaptureInput) => Promise<CaptureResult>;

/**
 * A text or an image in, editor prefills out, read by a model asked with
 * `prompt` (the Assistant's, `tunedCapture.ts`, or a general model's,
 * `generalCapture.ts`): both answer in the short form the code reads
 * (`tunedCaptureDrafts`). Without its model the capture is unavailable
 * (`ModelUnavailableError`), as Ask your calendar is. Only OCR and the
 * model call are impure; text preparation, the prompt and the reading of
 * the answer are pure around them, so the whole path runs against fakes
 * in tests.
 */
export const captureOn =
  (
    model: LanguageModel,
    prompt: (input: { readonly referenceDate: string; readonly text: string }) => string,
  ): CaptureJob =>
  async (source, { onPhase, recognizer, referenceDate, timeZone }) => {
    if ((await model.status()) !== 'ready') {
      throw ModelUnavailableError.make({ message: "The Assistant's model is not ready." });
    }

    let raw: string;
    if (source.kind === 'image') {
      onPhase?.('reading');
      try {
        raw = await recognizer.recognizeText(source.image);
      } catch {
        return { kind: 'rejected', reason: "That image couldn't be read." };
      }
      if (!raw.trim()) {
        return { kind: 'rejected', reason: 'No text was found in the image.' };
      }
    } else {
      raw = source.text;
    }

    // As much text as the Assistant's model's training rows held, on every device and model.
    const { text, truncated } = prepareCaptureText(raw, TUNED_CAPTURE_TEXT_CHARS);
    if (!text) {
      return { kind: 'rejected', reason: 'There was nothing to read.' };
    }

    onPhase?.('extracting');
    let parsed: unknown;
    try {
      parsed = await model.generateJson({
        jsonSchema: undefined,
        prompt: prompt({ referenceDate, text }),
      });
    } catch {
      return { kind: 'rejected', reason: UNREADABLE };
    }
    const drafts = tunedCaptureDrafts(parsed, { referenceDate, sourceText: text, timeZone });
    if (drafts === undefined) {
      return { kind: 'rejected', reason: UNREADABLE };
    }
    if (drafts.length === 0) {
      return { kind: 'rejected', reason: 'No dated events were found.' };
    }
    return { drafts, kind: 'parsed', notes: captureNotes(raw), truncated };
  };

/** Capture on the Assistant's own model. */
export const tunedCapture = (model: LanguageModel): CaptureJob =>
  captureOn(model, buildTunedCapturePrompt);

/** Capture on a general model: the job spelled out (`generalCapture.ts`). */
export const generalCapture = (model: LanguageModel): CaptureJob =>
  captureOn(model, buildGeneralCapturePrompt);
