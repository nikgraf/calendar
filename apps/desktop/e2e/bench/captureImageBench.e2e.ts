import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUNED_PROMPT_RELEASE } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  captureDrafts,
  checkCapture,
  compareCaptureReports,
  formatCaptureReport,
  loadCaptureCases,
  scoreCapture,
  selectCaptureCases,
} from './capture.ts';
import {
  appStops,
  askServer,
  type AskTokens,
  captureImageArms,
  type CaptureImageCaseReport,
  type CaptureImageReport,
  formatArmTable,
  imageAsk,
  imageOf,
  imageRequest,
} from './captureImages.ts';
import { connectHelper, findHelper, gitSha, openAiExtra } from './providers.ts';

/**
 * The capture image bench (`captureImages.ts`): each image under
 * `capture-images/` read by Vision as the app reads it, then asked of the
 * served model four ways (`MODEL_BENCH_ARMS`: `text`, `ocr`, `image`,
 * `both`), every answer made into drafts as the app makes them and held
 * against the events a person would put in the calendar. Measured, never
 * gated: it prints a table per arm, the arms side by side and what each
 * changed against `ocr` (the app's way), writes a report per arm under
 * output/bench/capture-images/ and passes.
 *
 * The model is one OpenAI-compatible server (MODEL_BENCH_OPENAI_URL,
 * MODEL_BENCH_OPENAI); the image arms need it to see, as llama-server does
 * with the vision tower's file (`--mmproj`). Vision is the desktop helper's
 * (`pnpm --filter @calendar/desktop build:helper`, or MODEL_BENCH_HELPER).
 *
 *   MODEL_BENCH=1 E2E=1 MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8091/v1 MODEL_BENCH_OPENAI=assistant-v6 \
 *     pnpm exec vp test run apps/desktop/e2e/bench/captureImageBench.e2e.ts
 */

const TIME_ZONE = 'Europe/Vienna';
const CASES_DIR = join(import.meta.dirname, 'capture-images');
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

const slug = (text: string): string => text.replaceAll(/[^\w.-]+/gu, '-').replaceAll(/^-|-$/gu, '');

const stampOf = (when: string): string =>
  when.replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15);

const writeReport = (dir: string, report: CaptureImageReport): string => {
  mkdirSync(dir, { recursive: true });
  const path = join(
    dir,
    `capture-image-${stampOf(report.when)}-${report.sha}-${slug(report.provider)}-${report.arm}.json`,
  );
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
};

const failure = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

describe.skipIf(process.env['MODEL_BENCH'] !== '1')('capture image bench', () => {
  it('reads each image each way', { timeout: 180 * 60_000 }, async () => {
    const sha = gitSha(ROOT);
    const lines: Array<string> = [`\nCAPTURE IMAGE BENCH — ${TIME_ZONE}, ${sha}\n`];
    const log = (line: string) => {
      lines.push(line);
    };
    const arms = captureImageArms(process.env['MODEL_BENCH_ARMS']);
    const outDir = join(
      process.env['MODEL_BENCH_OUT'] ?? join(ROOT, 'output', 'bench'),
      'capture-images',
    );
    // Blind cases are counted, never named, unless an expectation is being fixed.
    const table = { showBlind: process.env['MODEL_BENCH_BLIND'] === 'show' };
    const cases = selectCaptureCases(
      loadCaptureCases(CASES_DIR),
      process.env['MODEL_BENCH_CASES'],
      table,
    );
    const [model, ...others] = (process.env['MODEL_BENCH_OPENAI'] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    if (model === undefined || others.length > 0) {
      throw new Error('MODEL_BENCH_OPENAI names the one served model the images are asked of');
    }
    const url = process.env['MODEL_BENCH_OPENAI_URL'] ?? 'http://localhost:1234/v1';
    const apiKey = process.env['MODEL_BENCH_OPENAI_KEY'];
    const extra = openAiExtra(process.env['MODEL_BENCH_OPENAI_EXTRA']);
    const binary = findHelper();
    if (binary === undefined) {
      throw new Error(
        'No helper to read the images: pnpm --filter @calendar/desktop build:helper, or MODEL_BENCH_HELPER',
      );
    }
    const helper = connectHelper(binary);
    try {
      // Vision reads each image once: every arm but `text` holds that reading.
      const seen = new Map<string, { base64: string; read: string; readMs: number }>();
      for (const captureCase of cases) {
        const image = imageOf(CASES_DIR, captureCase);
        if (image === undefined) {
          throw new Error(`${captureCase.id} has no image: run bench:capture-images`);
        }
        const base64 = readFileSync(image.path).toString('base64');
        const started = Date.now();
        const result = (await helper.request('ocr.recognizeText', { imageBase64: base64 })) as {
          text: string;
        };
        seen.set(captureCase.id, { base64, read: result.text, readMs: Date.now() - started });
      }
      const readMs = [...seen.values()].map((each) => each.readMs).sort((a, b) => a - b);
      log(
        `Vision read ${String(seen.size)} images, ${(readMs[Math.floor(readMs.length / 2)]! / 1000).toFixed(1)}s each (median)\n`,
      );
      const reports: Array<CaptureImageReport> = [];
      for (const arm of arms) {
        const caseReports: Array<CaptureImageCaseReport> = [];
        for (const captureCase of cases) {
          const image = imageOf(CASES_DIR, captureCase)!;
          const { base64, read } = seen.get(captureCase.id)!;
          const ask = imageAsk(arm, captureCase, { base64, image, read });
          const started = Date.now();
          let answer: unknown;
          let tokens: AskTokens | undefined;
          let error: string | undefined;
          // Where Vision read nothing, the app asks no model and makes no drafts.
          const stops = appStops(arm, ask);
          if (!stops) {
            try {
              ({ answer, tokens } = await askServer(
                url,
                apiKey,
                imageRequest({ ask, extra, model }),
              ));
            } catch (error_) {
              error = failure(error_);
            }
          }
          const drafts = stops
            ? []
            : error === undefined
              ? captureDrafts(answer, {
                  referenceDate: captureCase.today,
                  text: ask.text,
                  timeZone: TIME_ZONE,
                })
              : undefined;
          caseReports.push({
            ...checkCapture(captureCase.events, drafts),
            answer,
            blind: captureCase.blind,
            ...(error === undefined ? {} : { error }),
            id: captureCase.id,
            lang: captureCase.lang,
            ms: Date.now() - started,
            prompt: ask.prompt,
            read,
            tags: captureCase.tags,
            text: captureCase.text,
            tokens,
          });
        }
        const report: CaptureImageReport = {
          arm,
          cases: caseReports,
          pipeline: 'tuned',
          provider: `openai:${model}`,
          score: scoreCapture(caseReports),
          settings: [
            url,
            Object.keys(extra).length > 0 ? JSON.stringify(extra) : undefined,
            `tuned prompt ${TUNED_PROMPT_RELEASE}`,
          ]
            .filter((part) => part !== undefined)
            .join('; '),
          sha,
          timeZone: TIME_ZONE,
          when: new Date().toISOString(),
        };
        reports.push(report);
        log(formatCaptureReport({ ...report, provider: `${report.provider} · ${arm}` }, table));
        log(`   report: ${writeReport(outDir, report)}\n`);
      }
      log(`== the arms side by side, openai:${model}`);
      log(formatArmTable(reports));
      const app = reports.find((report) => report.arm === 'ocr');
      for (const report of reports) {
        if (app !== undefined && report !== app) {
          log(
            compareCaptureReports(
              { ...app, provider: 'ocr' },
              { ...report, provider: report.arm },
              table,
            ).replace(/^ {3}vs /u, `   ${report.arm} vs `),
          );
        }
      }
    } finally {
      helper.close();
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    expect(cases.length).toBeGreaterThan(0);
  });
});
