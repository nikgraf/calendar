import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { openAiModel } from '../providers.ts';
import {
  isAskPrompt,
  isCapturePrompt,
  isFinderPrompt,
  type RowAgreement,
  rowAgreement,
  showsContainers,
  totalsOf,
} from './agreement.ts';

/**
 * A trained model against the held-back turns (`valid.jsonl`): how often
 * it gives the answer it was to learn, the two worked out first.
 *
 *   TRAIN_AGREE=1 E2E=1 TRAIN_AGREE_URL=http://127.0.0.1:8089/v1 TRAIN_AGREE_OUT=<answers.jsonl> \
 *     pnpm exec vp test run apps/desktop/e2e/bench/train/agreement.e2e.ts
 *
 * TRAIN_AGREE_URL is a served model (`serve.py`, `llama-server`); its
 * answers are written to TRAIN_AGREE_OUT. TRAIN_AGREE_ANSWERS scores a
 * file written that way instead of asking, so an earlier model's answers
 * can be held against today's data. TRAIN_AGREE_ROWS names such a file
 * too and keeps only the turns it holds: two models on the same turns.
 * TRAIN_DIR is where `valid.jsonl` is. Find a time's held-back sentences
 * and Ask your calendar's held-back questions are counted apart, field by
 * field. Never part of `pnpm test`.
 */

const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url));

interface Example {
  /** The time of day a draft turn was said at (since model v8). */
  readonly clock?: string;
  readonly messages: readonly [{ readonly content: string }, { readonly content: string }];
}

interface Answered {
  readonly clock?: string;
  readonly got: unknown;
  readonly prompt: string;
}

const readLines = <Line>(path: string): Array<Line> =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Line)
    : [];

const share = ({ agree, rows }: { readonly agree: number; readonly rows: number }): string =>
  `${String(agree)}/${String(rows)}`;

describe.skipIf(!process.env['TRAIN_AGREE'])('a trained model on the held-back turns', () => {
  it('agrees with the answers it was to learn', { timeout: 120 * 60_000 }, async () => {
    const dir = process.env['TRAIN_DIR'] ?? join(ROOT, 'output', 'bench', 'finetune', 'data');
    const examples = readLines<Example>(join(dir, 'valid.jsonl'));
    expect(examples.length).toBeGreaterThan(0);
    const answersPath = process.env['TRAIN_AGREE_ANSWERS'];
    const given =
      answersPath === undefined
        ? undefined
        : new Map(readLines<Answered>(answersPath).map((row) => [row.prompt, row.got]));
    const rowsPath = process.env['TRAIN_AGREE_ROWS'];
    const only =
      rowsPath === undefined
        ? undefined
        : new Set(readLines<Answered>(rowsPath).map((row) => row.prompt));
    const url = process.env['TRAIN_AGREE_URL'] ?? 'http://127.0.0.1:8089/v1';
    const model = openAiModel(url, 'tuned', undefined);
    const answered: Array<Answered & { readonly want: unknown }> = [];
    for (const example of examples) {
      const prompt = example.messages[0].content;
      if (
        (only !== undefined && !only.has(prompt)) ||
        (given !== undefined && !given.has(prompt))
      ) {
        continue;
      }
      const want: unknown = JSON.parse(example.messages[1].content);
      let got: unknown;
      if (given === undefined) {
        try {
          got = await model.generateJson({ jsonSchema: undefined, prompt });
        } catch (error) {
          got = error instanceof Error ? error.message : String(error);
        }
      } else {
        got = given.get(prompt);
      }
      answered.push({
        ...(example.clock === undefined ? {} : { clock: example.clock }),
        got,
        prompt,
        want,
      });
    }
    // Written before anything is counted: the answers took the run, the counting can be done again.
    const outPath = process.env['TRAIN_AGREE_OUT'];
    if (outPath !== undefined && given === undefined) {
      writeFileSync(outPath, `${answered.map((row) => JSON.stringify(row)).join('\n')}\n`);
    }
    const first: Array<RowAgreement> = [];
    const later: Array<RowAgreement> = [];
    const finder: Array<RowAgreement> = [];
    const asked: Array<RowAgreement> = [];
    const captured: Array<RowAgreement> = [];
    const named: Array<RowAgreement> = [];
    for (const { clock, got, prompt, want } of answered) {
      const row = rowAgreement(prompt, want, got, clock);
      if (row === undefined) {
        continue;
      }
      if (isAskPrompt(prompt)) {
        asked.push(row);
      } else if (isCapturePrompt(prompt)) {
        captured.push(row);
      } else if (isFinderPrompt(prompt)) {
        finder.push(row);
      } else {
        (prompt.includes('\nPhrase: ') ? first : later).push(row);
        if (showsContainers(prompt)) {
          named.push(row);
        }
      }
    }
    const all = totalsOf([...first, ...later]);
    const withNames = totalsOf(named);
    const found = totalsOf(finder);
    const questions = totalsOf(asked);
    const texts = totalsOf(captured);
    const byPart = (totals: ReturnType<typeof totalsOf>): ReadonlyArray<string> =>
      Object.entries(totals.byPart)
        .sort(([, a], [, b]) => b.rows - a.rows)
        .map(([part, tally]) => `  ${part.padEnd(18)} ${share(tally)}`);
    const lines = [
      `\nHELD-BACK TURNS — ${given === undefined ? url : (answersPath ?? '')}`,
      `turns ${String(all.rows)} of ${String(examples.length)} · the same once worked out ${String(all.sameWorked)} · as written ${String(all.same)}`,
      `first phrases ${String(totalsOf(first).sameWorked)}/${String(first.length)} · later turns ${String(totalsOf(later).sameWorked)}/${String(later.length)}`,
      `with calendars or lists in the prompt ${String(withNames.sameWorked)}/${String(named.length)} · without ${String(all.sameWorked - withNames.sameWorked)}/${String(all.rows - named.length)}`,
      `answers to learn written as said: ${String(all.writtenAsSaid.sameWorked)}/${String(all.writtenAsSaid.rows)} the same`,
      `date, by where the day to learn lies: listed ${share(all.bySpan.listed)} · beyond ${share(all.bySpan.beyond)} · past ${share(all.bySpan.past)} · none ${share(all.bySpan.none)}`,
      ...byPart(all),
      ...(finder.length === 0
        ? []
        : [
            `find a time: ${String(found.same)}/${String(found.rows)} sentences the same`,
            ...byPart(found),
          ]),
      ...(asked.length === 0
        ? []
        : [
            `ask your calendar: ${String(questions.same)}/${String(questions.rows)} questions the same`,
            ...byPart(questions),
          ]),
      ...(captured.length === 0
        ? []
        : [
            `capture: ${String(texts.sameWorked)}/${String(texts.rows)} texts the same once read as the app reads them`,
            ...byPart(texts),
          ]),
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  });
});
