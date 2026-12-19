// Writes apps/ios/src/modelSpikeCases.ts from the model bench's cases: the
// first phrase of each open one, which the measurement page (Settings ›
// Advanced › Model Spike) runs on the phone. A blind case is left out:
// the page shows every phrase with its answer, and a blind case is one
// nobody reads (apps/desktop/e2e/bench/README.md, Blind cases). So is a case
// said on a weekday or at a time of day of its own (`saidOn`, `clock`): the
// phone reads it on its own day and clock. Run it after a case changes, then
// `pnpm fix` for the formatting; modelSpikeCases.test.ts fails until the
// two agree.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = join(import.meta.dirname, '..', '..', '..');
const casesDir = join(root, 'apps', 'desktop', 'e2e', 'bench', 'cases');
const quote = (text) =>
  `'${text.replaceAll('\\', String.raw`\\`).replaceAll("'", String.raw`\'`)}'`;

const rows = readdirSync(casesDir)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({ benchCase: JSON.parse(readFileSync(join(casesDir, file), 'utf8')), file }))
  .filter(
    ({ benchCase }) =>
      benchCase.blind !== true && benchCase.saidOn === undefined && benchCase.clock === undefined,
  )
  .map(({ benchCase, file }) => {
    const { input } = benchCase.turns[0];
    // The names a case's prompts list: the phone's prompt has to read as the Mac's does.
    const names = (key) =>
      benchCase[key] === undefined ? '' : `${key}: [${benchCase[key].map(quote).join(', ')}], `;
    // Keys in the alphabet's order, as the linter wants an object written.
    return `  { ${names('calendars')}id: ${quote(basename(file, '.json'))}, lang: ${quote(benchCase.lang)}, ${names('lists')}text: ${quote(input.text ?? input.transcript)} },`;
  });

writeFileSync(
  join(root, 'apps', 'ios', 'src', 'modelSpikeCases.ts'),
  `/**
 * The first phrase of every open model bench case
 * (\`apps/desktop/e2e/bench/cases/*.json\`), copied here because the phone
 * cannot read the desktop's files. The blind cases are left out: the
 * measurement page shows each phrase with its answer. So are the cases
 * said on a weekday or at a time of day of their own: the phone reads
 * a phrase on its own day and clock. \`modelSpikeCases.test.ts\` fails when
 * the copy and the cases differ: change a case, then run
 * \`node apps/ios/scripts/model-spike-cases.mjs\` to write this file again.
 * A phrase that was recorded is its transcript.
 */
export interface SpikeCase {
  /** The calendars the case's user has, where it lists any: the prompt shows them. */
  readonly calendars?: ReadonlyArray<string>;
  /** The bench case's file name: the Mac scores the phone's answer by it. */
  readonly id: string;
  readonly lang: 'de' | 'en';
  /** The to-do lists the case's user has, where it lists any. */
  readonly lists?: ReadonlyArray<string>;
  readonly text: string;
}

export const SPIKE_CASES: ReadonlyArray<SpikeCase> = [
${rows.join('\n')}
];
`,
);
