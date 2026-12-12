#!/usr/bin/env node
/**
 * Whether a branch moves the iOS native fingerprint, and which sources
 * move it: this checkout's fingerprint (its working tree, so before a push
 * too) against its merge base with <ref>, for both variants. A moved
 * fingerprint costs EAS builds: CI requests an `e2e-simulator` build for
 * the development one, and merging into main builds TestFlight for the
 * production one. native-change.yml runs it on every PR.
 *
 *   node apps/ios/e2e/ci/fingerprint-diff.ts <ref> [--summary <file>] [--output <file>]
 *
 * Prints a Markdown report, appended to <file> too with --summary (CI:
 * $GITHUB_STEP_SUMMARY); --output appends `changed=true|false` to <file>
 * (CI: $GITHUB_OUTPUT). The base is exported into a temporary directory
 * with its own `pnpm install` (no lifecycle scripts): autolinking reads
 * node_modules, so the base's own packages decide its fingerprint.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { diffSources, type SourceChange } from './nativeFingerprint.ts';

/** What the command line asks for, or why it cannot be read. */
type Args =
  | {
      readonly kind: 'compare';
      readonly output: string | undefined;
      readonly ref: string;
      readonly summary: string | undefined;
    }
  | { readonly kind: 'refused'; readonly reason: string };

const USAGE = 'usage: fingerprint-diff.ts <ref> [--summary <file>] [--output <file>]';

/** The value after `flag`; undefined when the flag is absent or last. */
const option = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
};

const args = (): Args => {
  const [ref] = process.argv.slice(2);
  const missing = ['--summary', '--output'].find(
    (flag) => process.argv.includes(flag) && option(flag) === undefined,
  );
  if (ref === undefined || ref.startsWith('--') || missing !== undefined) {
    return { kind: 'refused', reason: USAGE };
  }
  return { kind: 'compare', output: option('--output'), ref, summary: option('--summary') };
};

const app = fileURLToPath(new URL('../..', import.meta.url));
const script = fileURLToPath(new URL('fingerprint.ts', import.meta.url));

/** A command's stdout; its stderr, and any child's output, go to stderr. */
const run = (command: string, args: ReadonlyArray<string>, cwd: string): string =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** The same, with the command's stdout on stderr: the report owns stdout. */
const runQuietly = (command: string, args: ReadonlyArray<string>, cwd: string): void => {
  execFileSync(command, args, { cwd, stdio: ['ignore', 2, 2] });
};

const VARIANTS = [
  { builds: 'TestFlight', name: 'production', variant: undefined },
  { builds: 'the dev client and the e2e build', name: 'development', variant: 'development' },
] as const;
type Variant = (typeof VARIANTS)[number];

interface Fingerprint {
  readonly hash: string;
  readonly json: unknown;
}

/** The app at `dir`'s fingerprint for `variant`, checked (fingerprint.ts). */
const fingerprintOf = (dir: string, variant: Variant, file: string): Fingerprint => {
  const hash = execFileSync(process.execPath, [script, '--app', dir, '--out', file], {
    encoding: 'utf8',
    // Node leaves a variable whose value is undefined out: production unsets it.
    env: { ...process.env, APP_VARIANT: variant.variant },
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return { hash, json };
};

interface Compared {
  readonly base: Fingerprint;
  readonly changes: ReadonlyArray<SourceChange>;
  readonly head: Fingerprint;
  readonly variant: Variant;
}

/** Both variants fingerprinted at `base` and here, or undefined when a side failed (stderr says why). */
const compare = (base: string): ReadonlyArray<Compared> | undefined => {
  const scratch = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'fingerprint-base-'));
  const checkout = join(scratch, 'repo');
  try {
    // An export, not a worktree: a run cut short (Ctrl-C skips the
    // `finally`) leaves only a temporary directory, never a worktree
    // registered in the developer's repo. From the top: run in a
    // subdirectory, `git archive` exports only that one.
    mkdirSync(checkout);
    runQuietly(
      'bash',
      ['-o', 'pipefail', '-c', 'git archive "$1" | tar -x -C "$2"', 'bash', base, checkout],
      run('git', ['rev-parse', '--show-toplevel'], app).trim(),
    );
    runQuietly(
      'pnpm',
      ['install', '--frozen-lockfile', '--ignore-scripts', '--prefer-offline'],
      checkout,
    );
    return VARIANTS.map((variant) => {
      const before = fingerprintOf(join(checkout, 'apps/ios'), variant, join(scratch, 'base.json'));
      const after = fingerprintOf(app, variant, join(scratch, 'head.json'));
      return {
        base: before,
        changes: diffSources(before.json, after.json),
        head: after,
        variant,
      };
    });
  } catch {
    return undefined;
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
};

/**
 * Whether this checkout's install is not the one its lockfile describes (a
 * rebase or a pull moved the lockfile): the branch side counts native
 * packages by the versions installed, the base by a fresh install. pnpm
 * keeps the lockfile it installed from in node_modules/.pnpm/lock.yaml:
 * pnpm-lock.yaml's last YAML document, byte for byte.
 */
const installIsStale = (root: string): boolean => {
  try {
    const lockfile = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
    const installed = readFileSync(join(root, 'node_modules/.pnpm/lock.yaml'), 'utf8');
    return lockfile.slice(lockfile.lastIndexOf('\n---\n') + '\n---\n'.length) !== installed;
  } catch {
    return false;
  }
};

const report = (
  base: string,
  compared: ReadonlyArray<Compared>,
  stale: boolean,
): { readonly moved: boolean; readonly text: string } => {
  const moved = compared.filter(({ base: before, head: after }) => before.hash !== after.hash);

  /** Each changed source once, with the variants it moved when not both. */
  const changeLines = (): ReadonlyArray<string> => {
    const variantsOf = new Map<string, { change: SourceChange; variants: Array<string> }>();
    for (const { changes, variant } of moved) {
      for (const change of changes) {
        const key = `${change.change} ${change.name}`;
        const seen = variantsOf.get(key);
        if (seen === undefined) {
          variantsOf.set(key, { change, variants: [variant.name] });
        } else {
          seen.variants.push(variant.name);
        }
      }
    }
    return [...variantsOf.values()].map(
      ({ change, variants }) =>
        `- ${change.change} \`${change.name}\` (${change.reasons.join(', ')})` +
        (variants.length < moved.length ? ` — ${variants.join(', ')} only` : ''),
    );
  };

  const text = [
    `### iOS native fingerprint: ${moved.length > 0 ? 'moved' : 'unchanged'}`,
    '',
    `| Variant | Builds | Base (${base.slice(0, 7)}) | This branch |`,
    '| --- | --- | --- | --- |',
    ...compared.map(
      ({ base: before, head: after, variant }) =>
        `| ${variant.name} | ${variant.builds} | \`${before.hash.slice(0, 12)}\` | \`${after.hash.slice(0, 12)}\` |`,
    ),
    '',
    ...(moved.length > 0
      ? [
          'Each moved fingerprint costs an EAS build: CI requests the e2e build for the ' +
            'development one, and merging into main builds TestFlight for the production one. ' +
            'Sources that moved:',
          '',
          ...changeLines(),
        ]
      : ['CI reuses the e2e build, and merging into main ships as an OTA update.']),
    '',
    ...(stale
      ? [
          "> This checkout's install does not match `pnpm-lock.yaml`, and this branch was " +
            'fingerprinted with it: run `pnpm install` and compare again.',
          '',
        ]
      : []),
  ].join('\n');

  return { moved: moved.length > 0, text };
};

// The process ends on its own: on a pipe, stdout and stderr write
// asynchronously, and `process.exit` could drop the report or the reason.
const parsed = args();
if (parsed.kind === 'refused') {
  process.stderr.write(`::error::${parsed.reason}\n`);
  process.exitCode = 1;
} else {
  const base = run('git', ['merge-base', parsed.ref, 'HEAD'], app).trim();
  const compared = compare(base);
  if (compared === undefined) {
    process.stderr.write('::error::could not fingerprint both sides (the output above says why)\n');
    process.exitCode = 1;
  } else {
    const root = run('git', ['rev-parse', '--show-toplevel'], app).trim();
    const { moved, text } = report(base, compared, installIsStale(root));
    process.stdout.write(text);
    if (parsed.summary !== undefined) {
      appendFileSync(parsed.summary, text);
    }
    if (parsed.output !== undefined) {
      appendFileSync(parsed.output, `changed=${moved}\n`);
    }
  }
}
