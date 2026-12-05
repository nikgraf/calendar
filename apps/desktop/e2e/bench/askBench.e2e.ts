import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTunedAskPrompt, TUNED_PROMPT_RELEASE } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  ASK_PIPELINES,
  type AskCase,
  type AskCaseReport,
  type AskPipeline,
  type AskReport,
  compareAskReports,
  formatAskReport,
  loadAskCases,
  readAskAnswer,
  rescoreAsk,
  scoreAsk,
} from './ask.ts';
import { namedCases } from './flips.ts';
import { benchProviders, benchToday, gitSha, recording } from './providers.ts';
import { buildAskLabelPrompt } from './train/askLabel.ts';

/**
 * The ask bench: questions to Ask your calendar (`ask.json`), single and
 * follow-ups, through the Assistant's model's own prompt
 * (`buildTunedAskPrompt`) on each model the MODEL_BENCH_* variables
 * name, its plan read as the app reads it (`askReadingOf`) and scored
 * part by part (`ask.ts`): the answer asked for, the words looked for,
 * the days, the calendar or list, events or to-dos. Measured, never
 * gated: it prints a table, writes a report under output/bench/ask/ and
 * passes.
 *
 * MODEL_BENCH_PIPELINE=teacher asks the teacher's prompt instead
 * (`train/askLabel.ts`, the job spelled out), for a model that was not
 * trained on the job: what the training labels are worth.
 *
 *   MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/askBench.e2e.ts
 */

const TIME_ZONE = 'Europe/Vienna';
const BENCH_DIR = import.meta.dirname;
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

/** How the models are asked, per MODEL_BENCH_PIPELINE: the tuned prompt unless it says `teacher`. */
const pipelineOf = (): AskPipeline => {
  const asked = (process.env['MODEL_BENCH_PIPELINE'] ?? '').trim();
  if (asked === '') {
    return 'tuned';
  }
  const known = ASK_PIPELINES.find((pipeline) => pipeline === asked);
  if (known === undefined) {
    throw new Error(
      `MODEL_BENCH_PIPELINE names no ask pipeline "${asked}": ${ASK_PIPELINES.join(', ')}`,
    );
  }
  return known;
};

const slug = (text: string): string => text.replaceAll(/[^\w.-]+/gu, '-').replaceAll(/^-|-$/gu, '');

const stampOf = (when: string): string =>
  when.replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15);

const writeReport = (dir: string, report: AskReport): string => {
  mkdirSync(dir, { recursive: true });
  const source = report.rescored
    ? `-of-${stampOf(report.rescored.when)}-${report.rescored.sha}`
    : '';
  const path = join(
    dir,
    `ask-${stampOf(report.when)}-${report.sha}-${slug(report.provider)}-${report.pipeline}${source}.json`,
  );
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
};

/**
 * The cases MODEL_BENCH_CASES names: a language ("de", "en"), or a part of
 * an id. A selection names open cases only, unless the blind ones are
 * shown: a run of a few cases would give a blind one's outcome away.
 */
const selected = (
  cases: ReadonlyArray<AskCase>,
  { showBlind }: { readonly showBlind: boolean },
): ReadonlyArray<AskCase> => {
  const terms = (process.env['MODEL_BENCH_CASES'] ?? '')
    .split(',')
    .map((term) => term.trim())
    .filter(Boolean);
  return terms.length === 0
    ? cases
    : cases.filter(
        (each) =>
          (showBlind || each.blind !== true) &&
          terms.some((term) =>
            term === 'de' || term === 'en' ? each.lang === term : each.id.includes(term),
          ),
      );
};

/** The ask reports MODEL_BENCH_RESCORE names: files, or every ask report in a folder. */
const reportsToRescore = (value: string): ReadonlyArray<string> =>
  value
    .split(',')
    .map((path) => path.trim())
    .filter(Boolean)
    .flatMap((path) =>
      statSync(path).isDirectory()
        ? readdirSync(path)
            .filter((name) => name.startsWith('ask-') && name.endsWith('.json'))
            .sort()
            .map((name) => join(path, name))
        : [path],
    );

const promptOf = (pipeline: AskPipeline, askCase: AskCase): string => {
  const asked = { before: askCase.before, question: askCase.text };
  return pipeline === 'teacher' ? buildAskLabelPrompt(asked) : buildTunedAskPrompt(asked);
};

describe.skipIf(process.env['MODEL_BENCH'] !== '1')('ask bench', () => {
  it('reads each question on each model', { timeout: 120 * 60_000 }, async () => {
    const today = benchToday(TIME_ZONE);
    const sha = gitSha(ROOT);
    const lines: Array<string> = [`\nASK BENCH — today ${today}, ${TIME_ZONE}, ${sha}\n`];
    const log = (line: string) => {
      lines.push(line);
    };
    const pipeline = pipelineOf();
    const outDir = join(process.env['MODEL_BENCH_OUT'] ?? join(ROOT, 'output', 'bench'), 'ask');
    // Blind cases are counted, never named, unless an expectation is being fixed.
    const table = { showBlind: process.env['MODEL_BENCH_BLIND'] === 'show' };
    const casesPath = join(BENCH_DIR, 'ask.json');
    const cases = selected(loadAskCases(casesPath), table);
    const compareWith = process.env['MODEL_BENCH_COMPARE'];
    const earlier =
      compareWith === undefined
        ? undefined
        : (JSON.parse(readFileSync(compareWith, 'utf8')) as AskReport);
    try {
      const toRescore = process.env['MODEL_BENCH_RESCORE'];
      if (toRescore) {
        // Every case, whatever MODEL_BENCH_CASES says: a report is scored whole.
        const all = loadAskCases(casesPath);
        for (const path of reportsToRescore(toRescore)) {
          const before = JSON.parse(readFileSync(path, 'utf8')) as AskReport;
          const { left, report } = rescoreAsk(before, all, { sha, when: new Date().toISOString() });
          log(formatAskReport(report, table));
          log(compareAskReports(before, report, table));
          if (left.length > 0) {
            const blind = new Set(
              [...all, ...before.cases]
                .filter((each) => each.blind === true)
                .map((each) => each.id),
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
      // No helper: Apple's model never asks a question.
      const available = await benchProviders(undefined, log);
      if (available.length === 0) {
        log('No model to bench: name a served model (MODEL_BENCH_OLLAMA, MODEL_BENCH_OPENAI).');
      }
      for (const provider of available) {
        const recorded = recording(provider.model);
        const model =
          provider.around === undefined ? recorded.model : provider.around(recorded.model);
        const reports: Array<AskCaseReport> = [];
        for (const askCase of cases) {
          const prompt = promptOf(pipeline, askCase);
          const calls = recorded.begin();
          const started = Date.now();
          let read: unknown;
          let error: string | undefined;
          try {
            read = await model.generateJson({ jsonSchema: undefined, prompt });
          } catch (error_) {
            error = error_ instanceof Error ? error_.message : String(error_);
          }
          const [call] = calls;
          reports.push({
            ...readAskAnswer(read, askCase, today),
            answer: call === undefined ? read : call.answer,
            blind: askCase.blind === true,
            ...(error === undefined ? {} : { error }),
            id: askCase.id,
            lang: askCase.lang,
            ms: Date.now() - started,
            prompt: call?.prompt ?? prompt,
            text: askCase.text,
          });
        }
        const report: AskReport = {
          cases: reports,
          pipeline,
          provider: provider.name,
          score: scoreAsk(reports),
          settings:
            pipeline === 'tuned'
              ? [provider.settings, `tuned prompt ${TUNED_PROMPT_RELEASE}`]
                  .filter((part) => part !== undefined)
                  .join('; ')
              : provider.settings,
          sha,
          timeZone: TIME_ZONE,
          today,
          when: new Date().toISOString(),
        };
        log(formatAskReport(report, table));
        if (
          earlier !== undefined &&
          (earlier.provider === provider.name || available.length === 1)
        ) {
          log(compareAskReports(earlier, report, table));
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
