import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildTunedCapturePrompt, TUNED_CAPTURE_SHAPE } from '@calendar/ai';
import { servedAnswer } from '../../electron/servedRequest.ts';
import {
  captureAsk,
  type CaptureCase,
  type CaptureCaseReport,
  type CaptureReport,
} from './capture.ts';
import { openAiRequest } from './providers.ts';

/**
 * The capture image bench: the cases under `capture-images/` are capture
 * cases (the same events, scored the same way, `capture.ts`) whose text is
 * an image a person pastes or shares: an iPhone screenshot, a Mac window, a
 * photo of a poster. Each is drawn from its HTML by
 * `renderCaptureImages.mjs`, which also writes the case's `text`: what a
 * perfect reader would read off the image. A case is asked four ways
 * (`CAPTURE_IMAGE_ARMS`), so a run tells what is lost where:
 *
 * - `text`: the perfect reading in the Assistant's model's own prompt, as
 *   the capture bench asks a case: the model's part alone;
 * - `ocr`: what Vision reads off the image (the helper's
 *   `ocr.recognizeText`, as the app reads a screenshot or a photo) in the
 *   same prompt: the app's way today;
 * - `image`: the image itself where the prompt's text goes, the model
 *   reading it with its own vision tower (llama-server's `--mmproj`);
 * - `both`: the image before the prompt that holds Vision's text.
 *
 * Every arm's drafts are held to the text it had, as the app holds them
 * (`tunedCaptureDrafts`: a place only where the text has its words);
 * `image` to Vision's text, which the app would keep for the notes and
 * that check whichever way the model read.
 */

export const CAPTURE_IMAGE_ARMS = ['text', 'ocr', 'image', 'both'] as const;
export type CaptureImageArm = (typeof CAPTURE_IMAGE_ARMS)[number];

/** The arms MODEL_BENCH_ARMS names, in the bench's order; every arm when it names none. */
export const captureImageArms = (value: string | undefined): ReadonlyArray<CaptureImageArm> => {
  const asked = (value ?? '')
    .split(',')
    .map((arm) => arm.trim())
    .filter(Boolean);
  const unknown = asked.filter((arm) => !CAPTURE_IMAGE_ARMS.some((known) => known === arm));
  if (unknown.length > 0) {
    throw new Error(
      `MODEL_BENCH_ARMS names no arm ${unknown.join(', ')}: ${CAPTURE_IMAGE_ARMS.join(', ')}`,
    );
  }
  return asked.length === 0
    ? CAPTURE_IMAGE_ARMS
    : CAPTURE_IMAGE_ARMS.filter((arm) => asked.includes(arm));
};

export interface CaseImage {
  readonly mime: 'image/jpeg' | 'image/png';
  readonly path: string;
}

/** A case's image beside its file: `<id>.png` (a screenshot) or `<id>.jpg` (a photo). */
export const imageOf = (dir: string, captureCase: CaptureCase): CaseImage | undefined => {
  const folder = captureCase.blind ? join(dir, 'blind') : dir;
  const png = join(folder, `${captureCase.id}.png`);
  if (existsSync(png)) {
    return { mime: 'image/png', path: png };
  }
  const jpg = join(folder, `${captureCase.id}.jpg`);
  return existsSync(jpg) ? { mime: 'image/jpeg', path: jpg } : undefined;
};

/** What a message holds: text, or an image as a data URL (OpenAI's content parts). */
export type ContentPart =
  | { readonly text: string; readonly type: 'text' }
  | { readonly image_url: { readonly url: string }; readonly type: 'image_url' };

export interface ImageAsk {
  readonly content: ReadonlyArray<ContentPart> | string;
  /** The prompt as a report keeps it: the image named, not its bytes. */
  readonly prompt: string;
  /** The text the drafts are held to. */
  readonly text: string;
}

const imagePart = (image: CaseImage, base64: string): ContentPart => ({
  image_url: { url: `data:${image.mime};base64,${base64}` },
  type: 'image_url',
});

/** How a report names the image a prompt held. */
const imageMark = (image: CaseImage): string => `[image ${image.path.split('/').at(-1) ?? ''}]`;

/**
 * A case as one arm asks it. `read` is what Vision read off the image, the
 * text every arm but `text` is held to; `base64` the image's bytes.
 */
export const imageAsk = (
  arm: CaptureImageArm,
  captureCase: CaptureCase,
  { base64, image, read }: { base64: string; image: CaseImage; read: string },
): ImageAsk => {
  if (arm === 'text') {
    const asked = captureAsk('tuned', captureCase);
    return { content: asked.prompt, prompt: asked.prompt, text: asked.text };
  }
  const fromVision = captureAsk('tuned', { ...captureCase, text: read });
  if (arm === 'ocr') {
    return { content: fromVision.prompt, prompt: fromVision.prompt, text: fromVision.text };
  }
  if (arm === 'image') {
    // The prompt with no text: it ends in the marker, and the image goes where the text would.
    const lead = buildTunedCapturePrompt({ referenceDate: captureCase.today, text: '' });
    return {
      content: [{ text: lead, type: 'text' }, imagePart(image, base64)],
      prompt: `${lead}${imageMark(image)}`,
      text: fromVision.text,
    };
  }
  return {
    content: [imagePart(image, base64), { text: fromVision.prompt, type: 'text' }],
    prompt: `${imageMark(image)}\n${fromVision.prompt}`,
    text: fromVision.text,
  };
};

/**
 * Whether the app would stop before the model: where Vision read nothing it
 * can use, it says so and asks nothing (`parseCapture`). Only `ocr` is the
 * app's way; the image arms still have the image.
 */
export const appStops = (arm: CaptureImageArm, ask: ImageAsk): boolean =>
  arm === 'ocr' && ask.text === '';

/**
 * The chat request for one ask: a text prompt as the capture bench sends
 * it (`openAiRequest`, no schema of the fields), an image ask with the same settings and
 * its parts as the message's content; every arm held to capture's answer
 * shape, as the app holds a capture.
 */
export const imageRequest = ({
  ask,
  extra,
  model,
}: {
  readonly ask: ImageAsk;
  readonly extra: Readonly<Record<string, unknown>>;
  readonly model: string;
}): Record<string, unknown> => {
  const request = openAiRequest({ extra, jsonSchema: undefined, model, prompt: ask.prompt });
  return {
    ...request,
    messages: [{ content: ask.content, role: 'user' }],
    // Every arm asks the capture job, the `both` arm's prompt with the image named before it.
    response_format: { schema: TUNED_CAPTURE_SHAPE, type: 'json_object' },
  };
};

/** What one ask cost on the server, as it reports it. */
export interface AskTokens {
  readonly completion?: number | undefined;
  readonly prompt?: number | undefined;
}

const REQUEST_TIMEOUT_MS = 180_000;

/** One ask on an OpenAI-compatible server: the answer as JSON, and what it cost. */
export const askServer = async (
  baseUrl: string,
  apiKey: string | undefined,
  body: Record<string, unknown>,
): Promise<{ readonly answer: unknown; readonly tokens: AskTokens }> => {
  const response = await fetch(`${baseUrl.replace(/\/+$/u, '')}/chat/completions`, {
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`the server answered HTTP ${String(response.status)}`);
  }
  const reply = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: { completion_tokens?: number; prompt_tokens?: number };
  };
  const content = reply.choices?.[0]?.message?.content;
  const tokens = {
    completion: reply.usage?.completion_tokens,
    prompt: reply.usage?.prompt_tokens,
  };
  if (typeof content !== 'string') {
    throw new Error('the server answered with no text');
  }
  return { answer: servedAnswer(content), tokens };
};

export interface CaptureImageCaseReport extends CaptureCaseReport {
  /** What Vision read off the image, which every arm but `text` was held to. */
  readonly read: string;
  readonly tokens?: AskTokens | undefined;
}

export interface CaptureImageReport extends CaptureReport {
  readonly arm: CaptureImageArm;
  readonly cases: ReadonlyArray<CaptureImageCaseReport>;
}

const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length === 0
    ? 0
    : sorted.length % 2 === 0
      ? (sorted[middle - 1]! + sorted[middle]!) / 2
      : sorted[middle]!;
};

/** The arms side by side: one line each, cases right and each part, the prompt's size and time. */
export const formatArmTable = (reports: ReadonlyArray<CaptureImageReport>): string => {
  const rows = reports.map((report) => {
    const { events, fields } = report.score;
    // A case the server failed, or answered without its usage, has no tokens to count.
    const prompt = median(
      report.cases.flatMap((each) =>
        each.tokens?.prompt === undefined ? [] : [each.tokens.prompt],
      ),
    );
    return [
      report.arm.padEnd(6),
      `${String(report.score.cases)}/${String(report.score.total)}`.padStart(6),
      ...(['found', 'title', 'day', 'times', 'place'] as const).map((field) =>
        `${String(fields[field])}/${String(events)}`.padStart(8),
      ),
      String(report.score.madeUp).padStart(8),
      String(Math.round(prompt)).padStart(8),
      `${(median(report.cases.map((each) => each.ms)) / 1000).toFixed(1)}s`.padStart(7),
    ].join(' ');
  });
  return [
    `   arm     cases    found    title      day    times    place  made up   tokens   median`,
    ...rows.map((row) => `   ${row}`),
  ].join('\n');
};
