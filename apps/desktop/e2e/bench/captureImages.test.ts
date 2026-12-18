import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TUNED_CAPTURE_SHAPE } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  captureAsk,
  type CaptureCase,
  checkCapture,
  loadCaptureCases,
  scoreCapture,
} from './capture.ts';
import {
  appStops,
  CAPTURE_IMAGE_ARMS,
  type CaptureImageCaseReport,
  captureImageArms,
  formatArmTable,
  imageAsk,
  imageOf,
  imageRequest,
} from './captureImages.ts';

const DIR = join(import.meta.dirname, 'capture-images');

const pagesIn = (dir: string): ReadonlyArray<string> => {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.html'));
  } catch {
    return [];
  }
};

describe('the capture image cases', () => {
  const cases = loadCaptureCases(DIR);

  it('are each a page drawn: its case, its image and the text read off it', () => {
    const pages = [
      ...pagesIn(DIR).map((name) => name.slice(0, -'.html'.length)),
      ...pagesIn(join(DIR, 'blind')).map((name) => name.slice(0, -'.html'.length)),
    ].sort();
    expect(cases.map((each) => each.id).sort()).toEqual(pages);
    for (const each of cases) {
      expect(imageOf(DIR, each), each.id).toBeDefined();
      expect(each.text, `${each.id}: run bench:capture-images`).not.toBe('');
      expect(each.tags, each.id).toContain('image');
    }
  });

  it('each say how they are shot', () => {
    for (const each of cases) {
      const page = readFileSync(
        join(each.blind ? join(DIR, 'blind') : DIR, `${each.id}.html`),
        'utf8',
      );
      const frame = /<meta name="capture-frame" content="([^"]+)"/u.exec(page)?.[1];
      expect(frame, each.id).toMatch(/^\d+x\d+@[\d.]+ (png|jpeg)$/u);
      // A photo is a JPEG, a screenshot a PNG: the image beside it says which was drawn.
      expect(imageOf(DIR, each)?.mime, each.id).toBe(
        frame?.endsWith('jpeg') ? 'image/jpeg' : 'image/png',
      );
    }
  });
});

describe('captureImageArms', () => {
  it('is every arm unless MODEL_BENCH_ARMS names some, in the bench order', () => {
    expect(captureImageArms(undefined)).toEqual(CAPTURE_IMAGE_ARMS);
    expect(captureImageArms(' ')).toEqual(CAPTURE_IMAGE_ARMS);
    expect(captureImageArms('image, ocr')).toEqual(['ocr', 'image']);
  });

  it('stops the run on an arm it does not know', () => {
    expect(() => captureImageArms('ocr,pixels')).toThrow(/pixels/u);
  });
});

describe('imageAsk', () => {
  const captureCase: CaptureCase = {
    blind: false,
    events: [],
    id: 'lunch',
    lang: 'en',
    tags: ['image'],
    text: 'Lunch on Friday at 12:30',
    today: '2026-12-07',
  };
  const image = { mime: 'image/png', path: '/cases/lunch.png' } as const;
  const seen = { base64: 'AAAA', image, read: 'Lunch on Fridav at 12:30' };

  it('asks the perfect reading as the capture bench does', () => {
    const asked = imageAsk('text', captureCase, seen);
    expect(asked.content).toBe(captureAsk('tuned', captureCase).prompt);
    expect(asked.text).toBe(captureCase.text);
  });

  it("asks Vision's reading as the app does, and holds the drafts to it", () => {
    const asked = imageAsk('ocr', captureCase, seen);
    expect(asked.content).toBe(captureAsk('tuned', { ...captureCase, text: seen.read }).prompt);
    expect(asked.text).toBe(seen.read);
  });

  it('stops where the app stops: Vision read nothing', () => {
    const blank = { ...seen, read: ' \n ' };
    expect(appStops('ocr', imageAsk('ocr', captureCase, blank))).toBe(true);
    expect(appStops('ocr', imageAsk('ocr', captureCase, seen))).toBe(false);
    // The image arms still have the image to look at.
    expect(appStops('image', imageAsk('image', captureCase, blank))).toBe(false);
    expect(appStops('both', imageAsk('both', captureCase, blank))).toBe(false);
  });

  it("puts the image where the prompt's text goes", () => {
    const asked = imageAsk('image', captureCase, seen);
    const lead = captureAsk('tuned', { ...captureCase, text: '' }).prompt;
    expect(lead.endsWith('Text:\n')).toBe(true);
    expect(asked.content).toEqual([
      { text: lead, type: 'text' },
      { image_url: { url: 'data:image/png;base64,AAAA' }, type: 'image_url' },
    ]);
    expect(asked.prompt).toBe(`${lead}[image lunch.png]`);
    expect(asked.text).toBe(seen.read);
  });

  it("puts the image before the prompt that holds Vision's reading", () => {
    const asked = imageAsk('both', captureCase, {
      ...seen,
      image: { ...image, mime: 'image/jpeg' },
    });
    const prompt = captureAsk('tuned', { ...captureCase, text: seen.read }).prompt;
    expect(asked.content).toEqual([
      { image_url: { url: 'data:image/jpeg;base64,AAAA' }, type: 'image_url' },
      { text: prompt, type: 'text' },
    ]);
    expect(asked.prompt).toBe(`[image lunch.png]\n${prompt}`);
    expect(asked.text).toBe(seen.read);
  });
});

describe('imageRequest', () => {
  it('sends the parts as the message, at temperature 0, with the extra and capture’s shape', () => {
    const ask = {
      content: [{ text: 'Events', type: 'text' } as const],
      prompt: 'Events',
      text: '',
    };
    expect(imageRequest({ ask, extra: { top_k: 1 }, model: 'assistant-v6' })).toEqual({
      messages: [{ content: [{ text: 'Events', type: 'text' }], role: 'user' }],
      model: 'assistant-v6',
      response_format: { schema: TUNED_CAPTURE_SHAPE, type: 'json_object' },
      temperature: 0,
      top_k: 1,
    });
  });

  it('sends a text prompt as the capture bench sends it', () => {
    const ask = {
      content: 'Events from a text as JSON.',
      prompt: 'Events from a text as JSON.',
      text: '',
    };
    expect(imageRequest({ ask, extra: {}, model: 'm' })).toEqual({
      messages: [{ content: 'Events from a text as JSON.', role: 'user' }],
      model: 'm',
      response_format: { schema: TUNED_CAPTURE_SHAPE, type: 'json_object' },
      temperature: 0,
    });
  });

  it('holds every arm to the same shape, the one with the image named before its prompt too', () => {
    const image = { mime: 'image/png', path: '/cases/poster.png' } as const;
    const captureCase: CaptureCase = {
      blind: false,
      events: [],
      id: 'poster',
      lang: 'en',
      tags: ['image'],
      text: 'Concert Friday 8pm',
      today: '2026-11-25',
    };
    const formats = (['text', 'ocr', 'image', 'both'] as const).map(
      (arm) =>
        imageRequest({
          ask: imageAsk(arm, captureCase, { base64: 'AA==', image, read: 'Concert Friday 8pm' }),
          extra: {},
          model: 'm',
        })['response_format'],
    );
    expect(formats).toEqual(
      Array.from({ length: 4 }, () => ({ schema: TUNED_CAPTURE_SHAPE, type: 'json_object' })),
    );
  });
});

describe('formatArmTable', () => {
  it('counts the tokens of the cases the server answered, as a whole number', () => {
    const caseReport = (ms: number, prompt?: number): CaptureImageCaseReport => ({
      ...checkCapture([], prompt === undefined ? undefined : []),
      answer: prompt === undefined ? undefined : { events: [] },
      blind: false,
      ...(prompt === undefined ? { error: 'fetch failed' } : {}),
      id: `case-${String(ms)}`,
      lang: 'en',
      ms,
      prompt: '',
      read: '',
      tags: [],
      text: '',
      tokens: prompt === undefined ? undefined : { completion: 20, prompt },
    });
    const cases = [caseReport(200, 300), caseReport(400), caseReport(600, 317)];
    const [, row] = formatArmTable([
      {
        arm: 'image',
        cases,
        pipeline: 'tuned',
        provider: 'openai:test',
        score: scoreCapture(cases),
        sha: 'abc1234',
        timeZone: 'Europe/Vienna',
        when: '2026-12-08T09:00:00.000Z',
      },
    ]).split('\n');
    expect(row).toMatch(/^ {3}image +\d\/3 .* 309 +0\.4s$/u);
  });
});
