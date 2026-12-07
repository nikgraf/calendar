import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUNED_PROMPT_RELEASE } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  CAPTURE_PIPELINES,
  captureAsk,
  type CaptureCase,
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
} from './capture.ts';
import { namedCases } from './flips.ts';
import { benchProviders, connectHelper, findHelper, gitSha, recording } from './providers.ts';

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
 * MODEL_BENCH_PIPELINE=current asks today's prompt and schema
 * (`buildCapturePrompt`), as the app asks Apple's model.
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

/**
 * The cases MODEL_BENCH_CASES names: a language ("de", "en"), a tag
 * ("#span"), or a part of an id. A selection names open cases only,
 * unless the blind ones are shown: a run of a few cases would give a
 * blind one's outcome away.
 */
const selected = (
  cases: ReadonlyArray<CaptureCase>,
  { showBlind }: { readonly showBlind: boolean },
): ReadonlyArray<CaptureCase> => {
  const terms = (process.env['MODEL_BENCH_CASES'] ?? '')
    .split(',')
    .map((term) => term.trim())
    .filter(Boolean);
  const named = (each: CaptureCase, term: string): boolean => {
    if (term === 'de' || term === 'en') {
      return each.lang === term;
    }
    return term.startsWith('#') ? each.tags.includes(term.slice(1)) : each.id.includes(term);
  };
  return terms.length === 0
    ? cases
    : cases.filter((each) => (showBlind || !each.blind) && terms.some((term) => named(each, term)));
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
    const cases = selected(loadCaptureCases(CASES_DIR), table);
    const compareWith = process.env['MODEL_BENCH_COMPARE'];
    const earlier =
      compareWith === undefined
        ? undefined
        : (JSON.parse(readFileSync(compareWith, 'utf8')) as CaptureReport);
    // Apple's model only for today's prompt: it was never asked the tuned one.
    const helperBinary = pipeline === 'current' ? findHelper() : undefined;
    const helper = helperBinary === undefined ? undefined : connectHelper(helperBinary);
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
      const available = await benchProviders(helper, log);
      if (available.length === 0) {
        log(
          'No model to bench: name a served model (MODEL_BENCH_OPENAI, MODEL_BENCH_OLLAMA), or build the desktop helper for the current pipeline.',
        );
      }
      for (const provider of available) {
        const recorded = recording(provider.model);
        const model =
          provider.around === undefined ? recorded.model : provider.around(recorded.model);
        const contextTokens = (await model.info?.().catch(() => undefined))?.contextTokens;
        const reports: Array<CaptureCaseReport> = [];
        for (const captureCase of cases) {
          const asked = captureAsk(pipeline, captureCase, {
            ...(contextTokens === undefined ? {} : { contextTokens }),
            timeZone: TIME_ZONE,
          });
          const calls = recorded.begin();
          const started = Date.now();
          let read: unknown;
          let error: string | undefined;
          try {
            read = await model.generateJson({ jsonSchema: asked.jsonSchema, prompt: asked.prompt });
          } catch (error_) {
            error = error_ instanceof Error ? error_.message : String(error_);
          }
          const [call] = calls;
          const drafts =
            error === undefined
              ? captureDrafts(pipeline, read, {
                  referenceDate: captureCase.today,
                  text: asked.text,
                  timeZone: TIME_ZONE,
                })
              : undefined;
          reports.push({
            ...checkCapture(captureCase.events, drafts),
            answer: call === undefined ? read : call.answer,
            blind: captureCase.blind,
            ...(error === undefined ? {} : { error }),
            id: captureCase.id,
            lang: captureCase.lang,
            ms: Date.now() - started,
            prompt: call?.prompt ?? asked.prompt,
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
      helper?.close();
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    expect(cases.length).toBeGreaterThan(0);
  });
});
