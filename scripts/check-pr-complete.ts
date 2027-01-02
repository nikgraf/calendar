#!/usr/bin/env node
/**
 * The `PR complete` check (.github/workflows/pr-complete.yml): reads a PR's
 * body and files from GitHub and fails when something is still owed —
 * the short opening, the user section, the steps to try it, the hook
 * check of changed React code and the protocol check of changed code outside it
 * as they are now, a review stage, a listed finding without its outcome or left unfixed without
 * its entry after the decisions, a platform's screenshots or the
 * decisions record (scripts/prComplete.ts says what counts).
 *
 *   GITHUB_TOKEN=$(gh auth token) node scripts/check-pr-complete.ts <number> [--ready] [--status]
 *
 * A draft, a bot's PR and one labelled `skip-pr-check` pass unchecked, and
 * `skip-hook-check` or `skip-protocol-check` waives that check alone;
 * `--ready` checks a draft as if it were ready (before asking Nik to mark
 * it so). `--status` (the workflow's) posts the verdict as the `PR
 * complete` commit status on the PR's head and exits 0 either way: a later
 * status under that name replaces it, while a failed run's own check would
 * stay on the commit. GITHUB_REPOSITORY defaults to nikgraf/calendar.
 */
import { appendFileSync } from 'node:fs';
import { isRecord } from './isRecord.ts';
import {
  type ChangedFile,
  CODE_CHECKS,
  checkedCode,
  codeChanged,
  type CompleteStatus,
  completeStatus,
  filesToCheck,
  missingParts,
  type OwedCheck,
  verdictInputsChanged,
} from './prComplete.ts';

interface PullResponse {
  readonly body: string | null;
  readonly draft: boolean;
  readonly head: { readonly ref: string; readonly sha: string };
  readonly labels: ReadonlyArray<{ readonly name: string }>;
  readonly user: { readonly type: string };
}

const SKIP_LABEL = 'skip-pr-check';
/** The commit status's name, which the workflow's job is not: its own check always passes. */
const STATUS_CONTEXT = 'PR complete';

const number = Number(process.argv[2]);
const asReady = process.argv.includes('--ready');
const postsStatus = process.argv.includes('--status');
const repo = process.env['GITHUB_REPOSITORY'] ?? 'nikgraf/calendar';
const token = process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN'] ?? '';

const headers = {
  Accept: 'application/vnd.github+json',
  ...(token === '' ? {} : { Authorization: `Bearer ${token}` }),
  'X-GitHub-Api-Version': '2022-11-28',
};

const get = async (path: string, accept = headers.Accept): Promise<Response> =>
  fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: { ...headers, Accept: accept },
  });

const api = async (path: string): Promise<unknown> => {
  const response = await get(path);
  if (!response.ok) {
    throw new Error(`GET ${path}: ${String(response.status)} ${await response.text()}`);
  }
  return (await response.json()) as unknown;
};

/** The run that posted it, when on GitHub Actions: the status links there for the full list. */
const runUrl = (): string | undefined => {
  const runId = process.env['GITHUB_RUN_ID'];
  return runId === undefined
    ? undefined
    : `${process.env['GITHUB_SERVER_URL'] ?? 'https://github.com'}/${repo}/actions/runs/${runId}`;
};

/** Sets the `PR complete` status on `sha`. */
const postStatus = async (sha: string, status: CompleteStatus): Promise<void> => {
  const target = runUrl();
  const response = await fetch(`https://api.github.com/repos/${repo}/statuses/${sha}`, {
    body: JSON.stringify({
      context: STATUS_CONTEXT,
      description: status.description,
      state: status.state,
      ...(target === undefined ? {} : { target_url: target }),
    }),
    headers,
    method: 'POST',
  });
  if (!response.ok) {
    throw new Error(`POST /statuses/${sha}: ${String(response.status)} ${await response.text()}`);
  }
  console.log(`Posted "${STATUS_CONTEXT}" ${status.state} on ${sha}: ${status.description}`);
};

/** The fields of GitHub's pull request this check reads, or an error naming what came instead. */
const readPull = async (): Promise<PullResponse> => {
  const path = `/pulls/${String(number)}`;
  const pull = await api(path);
  if (
    !isRecord(pull) ||
    (typeof pull.body !== 'string' && pull.body !== null) ||
    typeof pull.draft !== 'boolean' ||
    !isRecord(pull.head) ||
    typeof pull.head.ref !== 'string' ||
    typeof pull.head.sha !== 'string' ||
    !Array.isArray(pull.labels) ||
    !isRecord(pull.user) ||
    typeof pull.user.type !== 'string'
  ) {
    throw new Error(`GET ${path}: not a pull request`);
  }
  return {
    body: pull.body,
    draft: pull.draft,
    head: { ref: pull.head.ref, sha: pull.head.sha },
    labels: pull.labels.flatMap((label: unknown) =>
      isRecord(label) && typeof label.name === 'string' ? [{ name: label.name }] : [],
    ),
    user: { type: pull.user.type },
  };
};

/** Every file of the PR; GitHub pages them 100 at a time, up to 3000. */
const allFiles = async (): Promise<ReadonlyArray<ChangedFile>> => {
  const files: Array<ChangedFile> = [];
  for (let page = 1; page <= 30; page++) {
    const path = `/pulls/${String(number)}/files?per_page=100&page=${String(page)}`;
    const batch = await api(path);
    if (!Array.isArray(batch)) {
      throw new Error(`GET ${path}: not a list of files`);
    }
    for (const file of batch) {
      if (
        !isRecord(file) ||
        typeof file.changes !== 'number' ||
        typeof file.filename !== 'string' ||
        typeof file.status !== 'string'
      ) {
        throw new Error(`GET ${path}: not a list of files`);
      }
      const { changes, filename, patch, status } = file;
      files.push({ changes, filename, status, ...(typeof patch === 'string' ? { patch } : {}) });
    }
    if (batch.length < 100) {
      break;
    }
  }
  return files;
};

/** A file's text at a commit; undefined when that commit has no such file. */
const textAt = async (file: string, sha: string): Promise<string | undefined> => {
  // Expo Router's names hold brackets and parentheses.
  const path = `/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`;
  const response = await get(path, 'application/vnd.github.raw+json');
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`GET ${path}: ${String(response.status)} ${await response.text()}`);
  }
  return response.text();
};

/**
 * The checked files whose code is not what the check ran on. It
 * compares the files themselves, not the history between the commits: a
 * rebase or a merge of main that leaves them alone keeps the check good.
 */
const changedSince = async (
  pull: PullResponse,
  { check, files }: Omit<OwedCheck, 'changedSince'>,
): Promise<OwedCheck['changedSince']> => {
  const checked = checkedCode(check, pull.body ?? '', files);
  if (checked === undefined) {
    return [];
  }
  const path = `/commits/${checked.commit}`;
  const response = await get(path, 'application/vnd.github.sha');
  // 422: no commit starts with these digits.
  if (response.status === 404 || response.status === 422) {
    return 'no commit';
  }
  if (!response.ok) {
    throw new Error(`GET ${path}: ${String(response.status)} ${await response.text()}`);
  }
  const sha = (await response.text()).trim();
  const changed: Array<string> = [];
  for (const file of checked.files) {
    const before = await textAt(file, sha);
    const after = await textAt(file, pull.head.sha);
    if (before === undefined || after === undefined || codeChanged(check, file, before, after)) {
      changed.push(file);
    }
  }
  return changed;
};

/** The patch's added lines, split into runs wherever a context or removed line or a hunk header comes between. */
const addedRuns = (patch: string): ReadonlyArray<ReadonlyArray<string>> => {
  const runs: Array<Array<string>> = [[]];
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      runs.at(-1)?.push(line.slice(1));
    } else if ((runs.at(-1)?.length ?? 0) > 0) {
      runs.push([]);
    }
  }
  return runs.filter((run) => run.length > 0);
};

type Verdict = { readonly missing: ReadonlyArray<string> } | { readonly skipped: string };

/** Why the PR goes unchecked, or what it still lacks, from one read of it. */
const evaluate = async (pull: PullResponse): Promise<Verdict> => {
  const skip =
    pull.user.type === 'Bot'
      ? 'opened by a bot'
      : pull.labels.some(({ name }) => name === SKIP_LABEL)
        ? `labelled ${SKIP_LABEL}`
        : pull.draft && !asReady
          ? 'a draft (marking it ready runs the check)'
          : undefined;
  if (skip !== undefined) {
    return { skipped: skip };
  }
  const files = await allFiles();
  const decisionsAdded = addedRuns(
    files.find(({ filename }) => filename === 'docs/decisions.md')?.patch ?? '',
  );
  const checks: Array<OwedCheck> = [];
  for (const check of CODE_CHECKS) {
    if (!pull.labels.some(({ name }) => name === check.skipLabel)) {
      const owed = { check, files: filesToCheck(check, files) };
      checks.push({ ...owed, changedSince: await changedSince(pull, owed) });
    }
  }
  return {
    missing: missingParts({
      body: pull.body ?? '',
      branch: pull.head.ref,
      checks,
      decisionsAdded,
      files: files.map(({ filename }) => filename),
      number,
    }),
  };
};

/** Prints the verdict (and the step summary on Actions); true when the PR still lacks something. */
const report = (verdict: Verdict): boolean => {
  if ('skipped' in verdict) {
    console.log(`#${String(number)} is ${verdict.skipped}: not checked.`);
    return false;
  }
  const { missing } = verdict;
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  if (missing.length === 0) {
    console.log(`#${String(number)} is complete.`);
    if (summary !== undefined) {
      appendFileSync(summary, `#${String(number)} is complete.\n`);
    }
    return false;
  }
  for (const part of missing) {
    // An annotation only where the run itself fails: with --status the job
    // passes, and the status carries the verdict.
    console.log(
      process.env['GITHUB_ACTIONS'] === 'true' && !postsStatus ? `::error::${part}` : `- ${part}`,
    );
  }
  if (summary !== undefined) {
    appendFileSync(
      summary,
      [
        `#${String(number)} still owes:`,
        '',
        ...missing.map((part) => `- ${part}`),
        '',
        'See .agents/skills/ship-pr/SKILL.md.',
        '',
      ].join('\n'),
    );
  }
  return true;
};

/** How many times a run posts again because the PR kept changing under it; later runs carry on. */
const MAX_POSTS = 5;

/**
 * Posts the verdict, then reads the PR again: if what the verdict was read
 * from changed meanwhile, it evaluates and posts again. Runs overlap now
 * that none is cancelled, and a stalled run's older post can land after a
 * newer run's (green over an unfinished body, too); the last post to land
 * is then one whose run saw the PR unchanged after it, or a run started by
 * a later change posts after it.
 */
const postUntilSettled = async (first: PullResponse, firstVerdict: Verdict): Promise<void> => {
  let read = first;
  let verdict = firstVerdict;
  for (let post = 1; post <= MAX_POSTS; post++) {
    await postStatus(read.head.sha, completeStatus(verdict));
    const now = await readPull();
    if (!verdictInputsChanged(read, now)) {
      return;
    }
    console.log(`#${String(number)} changed while this run checked it: checking again.`);
    read = now;
    verdict = await evaluate(read);
    report(verdict);
  }
  console.log(
    `#${String(number)} kept changing: the runs its changes started post after this one.`,
  );
};

/** The exit code: 0 when complete, unchecked or posted as a status; 1 when something is owed; 2 on a bad call. */
const check = async (): Promise<number> => {
  if (!Number.isInteger(number) || number <= 0) {
    console.error('usage: check-pr-complete.ts <number> [--ready] [--status]');
    return 2;
  }
  const pull = await readPull();
  const verdict = await evaluate(pull);
  // Printed before the post, so a post that fails still leaves it in the log.
  const lacking = report(verdict);
  if (!postsStatus) {
    return lacking ? 1 : 0;
  }
  await postUntilSettled(pull, verdict);
  return 0;
};

// The exit code, not process.exit: output still on its way down a pipe is kept.
process.exitCode = await check();
