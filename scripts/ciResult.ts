/**
 * Whether a CI run passed: what ci.yml's `result` job (the check "CI
 * result") reports, so one required check covers every job, today's and
 * any added later (ciResult.test.ts holds the job's `needs` to the jobs of
 * the file). The CLI is `scripts/ci-result.ts`.
 *
 * A job skipped by its `if:` reports as skipped, which GitHub counts as
 * passing. That is how the classifier spares the macOS jobs a change that
 * cannot affect them, but it also passed a job whose `if:` went wrong, and
 * every job at once when `changes` itself failed and its outputs were
 * empty. Here a skip passes only where the classifier says the job had
 * nothing to do.
 */
import { isRecord } from './isRecord.ts';

/** What the `changes` job classified this run as. */
export interface Run {
  readonly desktop: boolean;
  readonly event: string;
  readonly ios: boolean;
}

/** Each job `result` waits for, and whether `run` needed it (it must succeed) or not (it may skip). */
export const NEEDED: Readonly<Record<string, (run: Run) => boolean>> = {
  changes: () => true,
  e2e: (run) => run.desktop,
  'e2e-reminders': (run) => run.desktop,
  gate: () => true,
  'ios-e2e-shards': (run) => run.ios,
  'package-smoke': (run) => run.event === 'pull_request' && run.desktop,
};

const field = (value: unknown, name: string): unknown =>
  isRecord(value) ? value[name] : undefined;

/** The run as the `changes` job's outputs in `needs` (`toJSON(needs)`) describe it. */
export const runOf = (needs: unknown, event: string): Run => {
  const outputs = field(field(needs, 'changes'), 'outputs');
  return {
    desktop: field(outputs, 'desktop') === 'true',
    event,
    ios: field(outputs, 'ios') === 'true',
  };
};

/** One job's outcome, and whether it fails the run. */
export interface Verdict {
  readonly job: string;
  /** What GitHub reported, then why it does or does not fail the run, when that needs saying. */
  readonly line: string;
  readonly ok: boolean;
}

/** Each job of `needs` judged against what `run` needed of it. */
export const verdicts = (needs: unknown, run: Run): ReadonlyArray<Verdict> => {
  const judged = Object.entries(NEEDED).map(([job, needed]): Verdict => {
    const reported = field(field(needs, job), 'result');
    const result = typeof reported === 'string' ? reported : 'not reported';
    if (result === 'skipped') {
      return needed(run)
        ? { job, line: `${job}: skipped, but this change needed it`, ok: false }
        : { job, line: `${job}: skipped, not needed for this change`, ok: true };
    }
    return { job, line: `${job}: ${result}`, ok: result === 'success' };
  });
  const unknown = (isRecord(needs) ? Object.keys(needs) : [])
    .filter((job) => !(job in NEEDED))
    .map((job): Verdict => ({
      job,
      line: `${job}: no rule in scripts/ciResult.ts says when this change needs it`,
      ok: false,
    }));
  return [...judged, ...unknown];
};
