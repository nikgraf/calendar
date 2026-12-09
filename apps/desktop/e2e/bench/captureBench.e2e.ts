import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUNED_PROMPT_RELEASE } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  CAPTURE_PIPELINES,
  captureAsks,
  type CaptureCaseReport,
  captureDrafts,
  type CapturePipeline,
  type CaptureReport,
  checkCapture,
  compareCaptureReports,
  formatCaptureReport,
  loadCaptureCases,
  rescoreCapture,
  scoreCapture,
  selectCaptureCases,
} from './capture.ts';
import { namedCases } from './flips.ts';
import { benchProviders, gitSha, recording } from './providers.ts';

/**
 * The capture bench: texts a person pastes or shares (`capture/`, the
 * blind ones in `capture/blind/`), read on each model the MODEL_BENCH_*
 * variables name, through the Assistant's model's own prompt
 * (`buildTunedCapturePrompt`) and its answer made into drafts as the app
 * makes them (`tunedCaptureDrafts`), then held against the events a
 * person would put in the calendar, part by part (`capture.ts`): the
 * events found and made up, title, day, last day, times, place. Measured,
 * never gated: it prints a table, writes a report under
 * output/bench/capture/ and passes.
 *
 * MODEL_BENCH_PIPELINE=teacher asks the teacher's prompt instead
 * (`train/captureLabel.ts`, the job spelled out), for a model that was
 * not trained on the job: what the training labels are worth.
 *
 *   MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/captureBench.e2e.ts
 */

const TIME_ZONE = 'Europe/Vienna';
const CASES_DIR = join(import.meta.dirname, 'capture');
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

/** How the models are asked, per MODEL_BENCH_PIPELINE: the tuned prompt unless it names another. */
const pipelineOf = (): CapturePipeline => {
  const asked = (process.env['MODEL_BENCH_PIPELINE'] ?? '').trim();
  if (asked === '') {
    return 'tuned';
  }
  const known = CAPTURE_PIPELINES.find((pipeline) => pipeline === asked);
  if (known === undefined) {
    throw new Error(
      `MODEL_BENCH_PIPELINE names no capture pipeline "${asked}": ${CAPTURE_PIPELINES.join(', ')}`,
    );
  }
  return known;
};

const slug = (text: string): string => text.replaceAll(/[^\w.-]+/gu, '-').replaceAll(/^-|-$/gu, '');

const stampOf = (when: string): string =>
  when.replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15);

const writeReport = (dir: string, report: CaptureReport): string => {
  mkdirSync(dir, { recursive: true });
  const source = report.rescored
    ? `-of-${stampOf(report.rescored.when)}-${report.rescored.sha}`
    : '';
  const path = join(
    dir,
    `capture-${stampOf(report.when)}-${report.sha}-${slug(report.provider)}-${report.pipeline}${source}.json`,
  );
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
};

/** The capture reports MODEL_BENCH_RESCORE names: files, or every capture report in a folder. */
const reportsToRescore = (value: string): ReadonlyArray<string> =>
  value
    .split(',')
    .map((path) => path.trim())
    .filter(Boolean)
    .flatMap((path) =>
      statSync(path).isDirectory()
        ? readdirSync(path)
            .filter((name) => name.startsWith('capture-') && name.endsWith('.json'))
            .sort()
            .map((name) => join(path, name))
        : [path],
    );

describe.skipIf(process.env['MODEL_BENCH'] !== '1')('capture bench', () => {
  it('reads each text on each model', { timeout: 180 * 60_000 }, async () => {
    const sha = gitSha(ROOT);
    const lines: Array<string> = [`\nCAPTURE BENCH — ${TIME_ZONE}, ${sha}\n`];
    const log = (line: string) => {
      lines.push(line);
    };
    const pipeline = pipelineOf();
    const outDir = join(process.env['MODEL_BENCH_OUT'] ?? join(ROOT, 'output', 'bench'), 'capture');
    // Blind cases are counted, never named, unless an expectation is being fixed.
    const table = { showBlind: process.env['MODEL_BENCH_BLIND'] === 'show' };
    const cases = selectCaptureCases(
      loadCaptureCases(CASES_DIR),
      process.env['MODEL_BENCH_CASES'],
      table,
    );
    const compareWith = process.env['MODEL_BENCH_COMPARE'];
    const earlier =
      compareWith === undefined
        ? undefined
        : (JSON.parse(readFileSync(compareWith, 'utf8')) as CaptureReport);
    try {
      const toRescore = process.env['MODEL_BENCH_RESCORE'];
      if (toRescore) {
        // Every case, whatever MODEL_BENCH_CASES says: a report is scored whole.
        const all = loadCaptureCases(CASES_DIR);
        for (const path of reportsToRescore(toRescore)) {
          const before = JSON.parse(readFileSync(path, 'utf8')) as CaptureReport;
          const { left, report } = rescoreCapture(before, all, {
            sha,
            when: new Date().toISOString(),
          });
          log(formatCaptureReport(report, table));
          log(compareCaptureReports(before, report, table));
          if (left.length > 0) {
            const blind = new Set(
              [...all, ...before.cases].filter((each) => each.blind).map((each) => each.id),
            );
            log(
              `   left out (gone, or other words now): ${namedCases(
                left.map((id) => ({ blind: blind.has(id), id })),
                table,
              )}`,
            );
          }
          log(`   report: ${writeReport(outDir, report)}\n`);
        }
        return;
      }
      // Served models only: Apple's model never reads the job's prompt.
      const available = await benchProviders(undefined, log);
      if (available.length === 0) {
        log('No model to bench: name a served model (MODEL_BENCH_OPENAI, MODEL_BENCH_OLLAMA).');
      }
      for (const provider of available) {
        const recorded = recording(provider.model);
        const model =
          provider.around === undefined ? recorded.model : provider.around(recorded.model);
        const reports: Array<CaptureCaseReport> = [];
        for (const captureCase of cases) {
          const started = Date.now();
          const asked: Array<{
            readonly answer: unknown;
            readonly prompt: string;
            readonly text: string;
          }> = [];
          let error: string | undefined;
          // A piece at a time, as the app asks them (`parseCapture`).
          for (const ask of captureAsks(pipeline, captureCase)) {
            const calls = recorded.begin();
            try {
              const read = await model.generateJson({
                jsonSchema: ask.jsonSchema,
                prompt: ask.prompt,
              });
              const [call] = calls;
              asked.push({
                answer: call === undefined ? read : call.answer,
                prompt: call?.prompt ?? ask.prompt,
                text: ask.text,
              });
            } catch (error_) {
              error ??= error_ instanceof Error ? error_.message : String(error_);
            }
          }
          const drafts = captureDrafts(
            asked.map(({ answer, text }) => ({ answer, text })),
            { referenceDate: captureCase.today, timeZone: TIME_ZONE },
          );
          const [first, ...later] = asked;
          reports.push({
            ...checkCapture(captureCase.events, drafts),
            answer: first?.answer,
            blind: captureCase.blind,
            ...(error === undefined ? {} : { error }),
            id: captureCase.id,
            lang: captureCase.lang,
            ms: Date.now() - started,
            ...(later.length > 0
              ? { pieces: later.map(({ answer, prompt }) => ({ answer, prompt })) }
              : {}),
            prompt: first?.prompt ?? '',
            tags: captureCase.tags,
            text: captureCase.text,
          });
        }
        const report: CaptureReport = {
          cases: reports,
          pipeline,
          provider: provider.name,
          score: scoreCapture(reports),
          settings:
            pipeline === 'tuned'
              ? [provider.settings, `tuned prompt ${TUNED_PROMPT_RELEASE}`]
                  .filter((part) => part !== undefined)
                  .join('; ')
              : provider.settings,
          sha,
          timeZone: TIME_ZONE,
          when: new Date().toISOString(),
        };
        log(formatCaptureReport(report, table));
        if (
          earlier !== undefined &&
          (earlier.provider === provider.name || available.length === 1)
        ) {
          log(compareCaptureReports(earlier, report, table));
        } else if (earlier !== undefined) {
          log(`   (MODEL_BENCH_COMPARE is a ${earlier.provider} report; not compared)`);
        }
        log(`   report: ${writeReport(outDir, report)}\n`);
      }
    } finally {
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    expect(cases.length).toBeGreaterThan(0);
  });
});
