import { captureNotes, MAX_CAPTURE_CHARS, prepareCaptureText } from './capture.ts';
import { capturePieces } from './capturePieces.ts';
import { buildGeneralCapturePrompt } from './generalCapture.ts';
import { ModelUnavailableError, type LanguageModel } from './model.ts';
import type { QuickAddPrefill } from './normalizeQuickAdd.ts';
import type { ImageInput, TextRecognizer } from './textRecognition.ts';
import { buildTunedCapturePrompt, tunedPiecesReading } from './tunedCapture.ts';

/** What the user pasted or shared. */
export type CaptureSource =
  | { readonly image: ImageInput; readonly kind: 'image' }
  | { readonly kind: 'text'; readonly text: string };

/** The two slow steps, so a UI can say which one it is waiting on. */
export type CapturePhase = 'extracting' | 'reading';

/**
 * Why some of a text's events may be missing from its drafts: a piece the
 * model failed on (`unread`), a text longer than a capture reads (`cut`,
 * `MAX_CAPTURE_CHARS`), or more events than were kept (`capped`: more
 * than a capture makes, or an answer as long as one gets). The first
 * that holds.
 */
export type CaptureMissing = 'capped' | 'cut' | 'unread';

export type CaptureResult =
  | {
      readonly drafts: ReadonlyArray<QuickAddPrefill>;
      readonly kind: 'parsed';
      /** Set when a piece was unreadable, the text was cut short or the event count hit a cap. */
      readonly missing: CaptureMissing | undefined;
      /**
       * The text the drafts were read from, pasted or recognised, as their
       * notes (`captureNotes`): the editor shows it in each draft's notes
       * field, to change or delete before anything is saved.
       */
      readonly notes: string;
    }
  | { readonly kind: 'rejected'; readonly reason: string };

const UNREADABLE = "That couldn't be read — try again or paste the text instead.";

/** A run its caller stopped (`signal`): nobody shows it. */
const STOPPED = 'The capture was stopped.';

/** What a capture reads with besides its model: the text recognizer for an image, and the day. */
export interface CaptureInput {
  readonly onPhase?: ((phase: CapturePhase) => void) | undefined;
  readonly recognizer: TextRecognizer;
  readonly referenceDate: string;
  /** Stops the run between two prompts: the model is asked nothing more once it aborts. */
  readonly signal?: AbortSignal | undefined;
  readonly timeZone: string;
}

/** How capture reads a text or an image: on the Assistant's model, or on a general one. */
export type CaptureJob = (source: CaptureSource, input: CaptureInput) => Promise<CaptureResult>;

/**
 * A text or an image in, editor prefills out, read by a model asked with
 * `prompt` (the Assistant's, `tunedCapture.ts`, or a general model's,
 * `generalCapture.ts`): both answer in the short form the code reads
 * (`tunedPiecesReading`), a long text or a schedule a piece at a time
 * (`capturePieces`). Without its model the capture is unavailable
 * (`ModelUnavailableError`), as Ask your calendar is. Only OCR and the
 * model calls are impure; text preparation, the prompt and the reading of
 * the answers are pure around them, so the whole path runs against fakes
 * in tests.
 */
export const captureOn =
  (
    model: LanguageModel,
    prompt: (input: { readonly referenceDate: string; readonly text: string }) => string,
  ): CaptureJob =>
  async (source, { onPhase, recognizer, referenceDate, signal, timeZone }) => {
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

    // A long text or a schedule is read a piece at a time, each as long as a training row's text.
    const { text, truncated } = prepareCaptureText(raw, MAX_CAPTURE_CHARS);
    if (!text) {
      return { kind: 'rejected', reason: 'There was nothing to read.' };
    }

    onPhase?.('extracting');
    const pieces = capturePieces(text);
    const readings: Array<{ readonly answer: unknown; readonly text: string }> = [];
    for (const piece of pieces) {
      if (signal?.aborted === true) {
        return { kind: 'rejected', reason: STOPPED };
      }
      try {
        // One at a time: both runtimes answer one prompt at once.
        const answer = await model.generateJson({
          jsonSchema: undefined,
          prompt: prompt({ referenceDate, text: piece }),
        });
        readings.push({ answer, text: piece });
      } catch {
        // A piece the model failed on is left out; the others still count, and the result says so.
      }
    }
    const { capped, drafts, unread } = tunedPiecesReading(readings, { referenceDate, timeZone });
    const notRead = pieces.length - readings.length + unread;
    if (notRead === pieces.length) {
      return { kind: 'rejected', reason: UNREADABLE };
    }
    if (drafts.length === 0) {
      // No events in what was read: a piece not read may have held them.
      return {
        kind: 'rejected',
        reason: notRead > 0 ? UNREADABLE : 'No dated events were found.',
      };
    }
    const missing = notRead > 0 ? 'unread' : truncated ? 'cut' : capped ? 'capped' : undefined;
    return { drafts, kind: 'parsed', missing, notes: captureNotes(raw) };
  };

/** Capture on the Assistant's own model. */
export const tunedCapture = (model: LanguageModel): CaptureJob =>
  captureOn(model, buildTunedCapturePrompt);

/** Capture on a general model: the job spelled out (`generalCapture.ts`). */
export const generalCapture = (model: LanguageModel): CaptureJob =>
  captureOn(model, buildGeneralCapturePrompt);
