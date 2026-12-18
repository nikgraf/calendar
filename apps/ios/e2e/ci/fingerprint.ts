#!/usr/bin/env node
/**
 * The iOS native fingerprint, for everything that builds, fetches or
 * publishes by it: ios.yml's build-or-update decision, the e2e build
 * ci.yml fetches, the live suite's dev client, and local runs. Prints the
 * hash, and fails with the reason when @expo/fingerprint left native
 * sources out (nativeFingerprint.ts) or could not run.
 *
 *   node e2e/ci/fingerprint.ts [--out <file>]     (in apps/ios)
 *
 * Run it under the APP_VARIANT of the build it must match (unset is
 * production, `development` the dev client and the e2e build). --out also
 * writes the whole fingerprint, every source with its hash, to <file>.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { checkFingerprint, extraSourcePaths } from './nativeFingerprint.ts';

const app = fileURLToPath(new URL('../..', import.meta.url));

/** The hash to print, or why there is none. */
type Outcome =
  | { readonly hash: string; readonly kind: 'hash' }
  | { readonly kind: 'refused'; readonly reason: string };

const refused = (reason: string): Outcome => ({ kind: 'refused', reason });

/** `fingerprint:generate`'s JSON, or undefined when it failed (its output went to stderr). */
const generate = (): string | undefined => {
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
  const outIndex = process.argv.indexOf('--out');
  const out = outIndex === -1 ? undefined : process.argv[outIndex + 1];
  if (outIndex !== -1 && out === undefined) {
    return refused('--out needs a file');
  }
  const json = generate();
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
