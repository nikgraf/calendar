#!/usr/bin/env node
/**
 * ci.yml's `result` job: prints each job's outcome against what the change
 * needed of it, and fails when any fails the run (scripts/ciResult.ts).
 *
 *   NEEDS='<toJSON(needs)>' EVENT=<github.event_name> node scripts/ci-result.ts
 */
import process from 'node:process';
import { runOf, verdicts } from './ciResult.ts';

const needs: unknown = JSON.parse(process.env['NEEDS'] ?? 'null');
const run = runOf(needs, process.env['EVENT'] ?? '');
process.stdout.write(
  `${run.event}: desktop jobs ${run.desktop ? 'needed' : 'not needed'}, ` +
    `iOS jobs ${run.ios ? 'needed' : 'not needed'}\n`,
);
const judged = verdicts(needs, run);
for (const { line, ok } of judged) {
  process.stdout.write(ok ? `  ok  ${line}\n` : `::error::${line}\n`);
}
if (judged.some(({ ok }) => !ok)) {
  process.exitCode = 1;
}
