import { captureNotes, MAX_CAPTURE_CHARS, prepareCaptureText } from './capture.ts';
import { capturePieces } from './capturePieces.ts';
import { ModelUnavailableError, type LanguageModel } from './model.ts';
import type { QuickAddPrefill } from './normalizeQuickAdd.ts';
import type { ImageInput, TextRecognizer } from './textRecognition.ts';
import { buildTunedCapturePrompt, tunedPiecesDrafts } from './tunedCapture.ts';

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
      /** The source was longer than a capture reads (`MAX_CAPTURE_CHARS`); the tail was dropped. */
      readonly truncated: boolean;
    }
  | { readonly kind: 'rejected'; readonly reason: string };

const UNREADABLE = "That couldn't be read — try again or paste the text instead.";

/**
 * A text or an image in, editor prefills out, read by the Assistant's own
 * model (`tunedCapture.ts`): `model` is that model, and without it the
 * capture is unavailable (`ModelUnavailableError`), as Ask your calendar
 * is. Only OCR and the model call are impure; text preparation, the
 * prompt and the reading of the answer are pure around them, so the whole
 * path runs against fakes in tests.
 */
export const parseCapture = async (
  { model, recognizer }: { model: LanguageModel; recognizer: TextRecognizer },
  source: CaptureSource,
  {
    onPhase,
    referenceDate,
    timeZone,
  }: {
    onPhase?: ((phase: CapturePhase) => void) | undefined;
    referenceDate: string;
    timeZone: string;
  },
): Promise<CaptureResult> => {
  if ((await model.status()) !== 'ready') {
    throw new ModelUnavailableError({ message: 'No on-device model is available.' });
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
  const readings: Array<{ readonly answer: unknown; readonly text: string }> = [];
  for (const piece of capturePieces(text)) {
    try {
      // One at a time: both runtimes answer one prompt at once.
      const answer = await model.generateJson({
        jsonSchema: undefined,
        prompt: buildTunedCapturePrompt({ referenceDate, text: piece }),
      });
      readings.push({ answer, text: piece });
    } catch {
      // A piece the model failed on is left out; the others still count.
    }
  }
  const drafts = tunedPiecesDrafts(readings, { referenceDate, timeZone });
  if (drafts === undefined) {
    return { kind: 'rejected', reason: UNREADABLE };
  }
  if (drafts.length === 0) {
    return { kind: 'rejected', reason: 'No dated events were found.' };
  }
  return { drafts, kind: 'parsed', notes: captureNotes(raw), truncated };
};
