#!/usr/bin/env node
/**
 * Whether a branch moves the iOS native fingerprint, and which sources
 * move it: this checkout's fingerprint (its working tree, so before a push
 * too) against its merge base with <ref>, for both variants. A moved
 * fingerprint costs EAS builds: CI requests an `e2e-simulator` build for
 * the development one, and merging builds TestFlight for the production
 * one. native-change.yml runs it on every PR.
 *
 *   node apps/ios/e2e/ci/fingerprint-diff.ts <ref> [--summary <file>] [--output <file>]
 *
 * Prints a Markdown report, appended to <file> too with --summary (CI:
 * $GITHUB_STEP_SUMMARY); --output appends `changed=true|false` to <file>
 * (CI: $GITHUB_OUTPUT). The base is checked out into a temporary worktree
 * with its own `pnpm install` (no lifecycle scripts): autolinking reads
 * node_modules, so the base's own packages decide its fingerprint.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { diffSources, type SourceChange } from './nativeFingerprint.ts';

function fail(message: string): never {
  process.stderr.write(`::error::${message}\n`);
  process.exit(1);
}

/** The value after `flag`, when the flag is given. */
const option = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return process.argv[index + 1] ?? fail(`${flag} needs a value`);
};

const ref = process.argv[2];
if (ref === undefined || ref.startsWith('--')) {
  fail('usage: fingerprint-diff.ts <ref> [--summary <file>] [--output <file>]');
}
const summary = option('--summary');
const output = option('--output');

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

const base = run('git', ['merge-base', ref, 'HEAD'], app).trim();
const scratch = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'fingerprint-base-'));
const checkout = join(scratch, 'repo');
// Unset until both sides are fingerprinted. `fail` exits at once, which
// would skip the `finally`, so it comes after the cleanup.
let compared: ReadonlyArray<Compared> | undefined;
try {
  runQuietly('git', ['worktree', 'add', '--detach', checkout, base], app);
  runQuietly(
    'pnpm',
    ['install', '--frozen-lockfile', '--ignore-scripts', '--prefer-offline'],
    checkout,
  );
  compared = VARIANTS.map((variant) => {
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
  // Reported below, after the cleanup.
} finally {
  try {
    runQuietly('git', ['worktree', 'remove', '--force', checkout], app);
  } catch {
    // Never added: nothing to remove.
  }
  rmSync(scratch, { force: true, recursive: true });
}
if (compared === undefined) {
  fail('could not fingerprint both sides (the output above says why)');
}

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

const report = [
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
          'development one, and merging builds TestFlight for the production one. ' +
          'Sources that moved:',
        '',
        ...changeLines(),
      ]
    : ['CI reuses the e2e build, and merging ships as an OTA update.']),
  '',
].join('\n');

process.stdout.write(report);
if (summary !== undefined) {
  appendFileSync(summary, report);
}
if (output !== undefined) {
  appendFileSync(output, `changed=${moved.length > 0}\n`);
}
