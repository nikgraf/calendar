#!/usr/bin/env node
/**
 * The iOS native fingerprint, for everything that builds, fetches or
 * publishes by it: ios.yml's build-or-update decision, the e2e build
 * ci.yml fetches, the live suite's dev client, and local runs. Prints the
 * hash, and fails with the reason when @expo/fingerprint left native
 * sources out (nativeFingerprint.ts) or could not run.
 *
 *   node e2e/ci/fingerprint.ts [--out <file>] [--app <dir>]     (in apps/ios)
 *
 * Run it under the APP_VARIANT of the build it must match (unset is
 * production, `development` the dev client and the e2e build). --out also
 * writes the whole fingerprint, every source with its hash, to <file>.
 * --app fingerprints the app at <dir> instead of this one, with that
 * checkout's own node_modules (fingerprint-diff.ts: the base of a branch).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { checkFingerprint, extraSourcePaths } from './nativeFingerprint.ts';

/** The hash to print, or why there is none. */
type Outcome =
  | { readonly hash: string; readonly kind: 'hash' }
  | { readonly kind: 'refused'; readonly reason: string };

const refused = (reason: string): Outcome => ({ kind: 'refused', reason });

/** The value after `flag`: absent, given, or missing (the flag is last). */
const option = (
  flag: string,
): { readonly kind: 'absent' | 'missing' } | { readonly kind: 'given'; readonly value: string } => {
  const index = process.argv.indexOf(flag);
  const value = process.argv[index + 1];
  if (index === -1) {
    return { kind: 'absent' };
  }
  return value === undefined ? { kind: 'missing' } : { kind: 'given', value };
};

/** `fingerprint:generate`'s JSON, or undefined when it failed (its output went to stderr). */
const generate = (app: string): string | undefined => {
  try {
    return execFileSync('npx', ['expo-updates', 'fingerprint:generate', '--platform', 'ios'], {
      cwd: app,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  } catch {
    return undefined;
  }
};

const parsed = (json: string): unknown => {
  try {
    const value: unknown = JSON.parse(json);
    return value;
  } catch {
    return undefined;
  }
};

const outcome = (): Outcome => {
  const outFlag = option('--out');
  const appFlag = option('--app');
  if (outFlag.kind === 'missing' || appFlag.kind === 'missing') {
    return refused('--out and --app each need a value');
  }
  const out = outFlag.kind === 'given' ? outFlag.value : undefined;
  const app =
    appFlag.kind === 'given'
      ? resolve(appFlag.value)
      : fileURLToPath(new URL('../..', import.meta.url));
  const json = generate(app);
  if (json === undefined) {
    return refused('expo-updates fingerprint:generate failed (its output is above)');
  }
  if (out !== undefined) {
    writeFileSync(out, json);
  }
  const fingerprint = parsed(json);
  if (fingerprint === undefined) {
    return refused('expo-updates fingerprint:generate printed no JSON');
  }

  // Loaded here as well: a config that throws in @expo/fingerprint loads
  // there as an empty one, and here it ends the run.
  const config: unknown = createRequire(import.meta.url)(join(app, 'fingerprint.config.cjs'));
  const modules = join(app, 'modules');
  const checked = checkFingerprint(fingerprint, {
    extraSources: extraSourcePaths(config),
    localModules: readdirSync(modules)
      .filter((name) => existsSync(join(modules, name, 'ios')))
      .map((name) => `modules/${name}/ios`),
  });
  return checked.kind === 'complete'
    ? { hash: checked.hash, kind: 'hash' }
    : // The annotation is the first line; the log shows each problem.
      refused(
        `the native fingerprint left native sources out, so its hash cannot be trusted ` +
          `(e2e/ci/nativeFingerprint.ts):\n${checked.problems.map((problem) => `  ${problem}`).join('\n')}`,
      );
};

// stderr: stdout is the hash a workflow captures. The runner reads its
// `::error::` commands from both. The process ends on its own: on a pipe
// both write asynchronously, and `process.exit` could drop the reason.
const result = outcome();
if (result.kind === 'hash') {
  process.stdout.write(`${result.hash}\n`);
} else {
  process.stderr.write(`::error::${result.reason}\n`);
  process.exitCode = 1;
}
