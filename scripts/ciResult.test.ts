import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { NEEDED, type Run, runOf, verdicts } from './ciResult.ts';

const pr = (changes: { readonly desktop: boolean; readonly ios: boolean }): Run => ({
  ...changes,
  event: 'pull_request',
});

/** `toJSON(needs)` as GitHub gives it: each job's result, and the classifier's outputs. */
const needs = (
  results: Readonly<Record<string, string>>,
  outputs: { readonly desktop: string; readonly ios: string },
) =>
  Object.fromEntries(
    Object.entries(results).map(([job, result]) => [
      job,
      { outputs: job === 'changes' ? outputs : {}, result },
    ]),
  );

const allPassed = {
  changes: 'success',
  e2e: 'success',
  'e2e-reminders': 'success',
  gate: 'success',
  'ios-e2e-shards': 'success',
  'package-smoke': 'success',
};

const failures = (value: unknown, run: Run) =>
  verdicts(value, run)
    .filter(({ ok }) => !ok)
    .map(({ line }) => line);

describe('verdicts', () => {
  it('passes a PR whose every job passed', () => {
    const value = needs(allPassed, { desktop: 'true', ios: 'true' });
    expect(failures(value, runOf(value, 'pull_request'))).toEqual([]);
  });

  it('passes the skips the classifier asked for (a docs-only change)', () => {
    const value = needs(
      {
        ...allPassed,
        e2e: 'skipped',
        'e2e-reminders': 'skipped',
        'ios-e2e-shards': 'skipped',
        'package-smoke': 'skipped',
      },
      { desktop: 'false', ios: 'false' },
    );
    expect(failures(value, runOf(value, 'pull_request'))).toEqual([]);
  });

  it('fails a job skipped although the change needed it', () => {
    const value = needs(
      { ...allPassed, 'ios-e2e-shards': 'skipped' },
      { desktop: 'true', ios: 'true' },
    );
    expect(failures(value, runOf(value, 'pull_request'))).toEqual([
      'ios-e2e-shards: skipped, but this change needed it',
    ]);
  });

  it('fails a run whose classifier failed, though everything after it skipped', () => {
    // Its outputs are empty then, so nothing reads as needed but itself.
    const value = needs(
      {
        changes: 'failure',
        e2e: 'skipped',
        'e2e-reminders': 'skipped',
        gate: 'success',
        'ios-e2e-shards': 'skipped',
        'package-smoke': 'skipped',
      },
      { desktop: '', ios: '' },
    );
    expect(failures(value, runOf(value, 'pull_request'))).toEqual(['changes: failure']);
  });

  it('fails a job that failed, was cancelled or never reported', () => {
    const value = needs(
      { ...allPassed, e2e: 'failure', 'e2e-reminders': 'cancelled' },
      { desktop: 'true', ios: 'true' },
    );
    const { 'package-smoke': _, ...withoutSmoke } = value;
    expect(failures(withoutSmoke, runOf(value, 'pull_request'))).toEqual([
      'e2e: failure',
      'e2e-reminders: cancelled',
      'package-smoke: not reported',
    ]);
  });

  it('fails a failed job the change did not need', () => {
    expect(
      failures(
        needs({ ...allPassed, e2e: 'failure' }, { desktop: 'false', ios: 'true' }),
        pr({ desktop: false, ios: true }),
      ),
    ).toEqual(['e2e: failure']);
  });

  it('needs the packaging smoke on pull requests only', () => {
    const value = needs(
      { ...allPassed, 'package-smoke': 'skipped' },
      { desktop: 'true', ios: 'true' },
    );
    expect(failures(value, runOf(value, 'push'))).toEqual([]);
    expect(failures(value, runOf(value, 'pull_request'))).toEqual([
      'package-smoke: skipped, but this change needed it',
    ]);
  });

  it('fails a job it has no rule for', () => {
    const value = needs({ ...allPassed, lint: 'success' }, { desktop: 'true', ios: 'true' });
    expect(failures(value, runOf(value, 'pull_request'))).toEqual([
      'lint: no rule in scripts/ciResult.ts says when this change needs it',
    ]);
  });
});

describe('ci.yml', () => {
  const text = readFileSync(
    join(resolve(import.meta.dirname, '..'), '.github/workflows/ci.yml'),
    'utf8',
  );
  const jobs = [...(text.split(/^jobs:$/m)[1] ?? '').matchAll(/^ {2}([\w-]+):\s*$/gm)].flatMap(
    ([, job]) => (job === undefined ? [] : [job]),
  );
  // The releases follow a push to main; they test nothing about the change.
  const releases = ['desktop-build', 'desktop-release'];

  it('has the result job wait for every job but the releases, and only those', () => {
    const resultNeeds = /^ {2}result:\n(?:.*\n)*? {4}needs: \[([^\]]*)\]/m.exec(text)?.[1];
    expect(jobs).toContain('result');
    expect(
      resultNeeds
        ?.split(',')
        .map((job) => job.trim())
        .toSorted(),
    ).toEqual(jobs.filter((job) => job !== 'result' && !releases.includes(job)).toSorted());
  });

  it('runs the result job on a cancelled run too', () => {
    // Skipped by its condition, a required check counts as passing: a run
    // cancelled by hand would let its PR merge untested.
    const condition = /^ {2}result:\n(?:.*\n)*? {4}if: (.*)$/m.exec(text)?.[1];
    expect(condition).toBe('always()');
  });

  it('has a rule for each job the result job waits for', () => {
    expect(Object.keys(NEEDED).toSorted()).toEqual(
      jobs.filter((job) => job !== 'result' && !releases.includes(job)).toSorted(),
    );
  });
});
