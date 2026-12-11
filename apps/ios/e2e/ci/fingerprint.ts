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

// stderr: stdout is the hash a workflow captures. The runner reads its
// `::error::` commands from both.
const fail = (message: string): never => {
  process.stderr.write(`::error::${message}\n`);
  process.exit(1);
};

const outIndex = process.argv.indexOf('--out');
const out = outIndex === -1 ? undefined : process.argv[outIndex + 1];
if (outIndex !== -1 && out === undefined) {
  fail('--out needs a file');
}

let json = '';
try {
  json = execFileSync('npx', ['expo-updates', 'fingerprint:generate', '--platform', 'ios'], {
    cwd: app,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
} catch {
  fail('expo-updates fingerprint:generate failed (its output is above)');
}
if (out !== undefined) {
  writeFileSync(out, json);
}
let fingerprint: unknown;
try {
  fingerprint = JSON.parse(json);
} catch {
  fail('expo-updates fingerprint:generate printed no JSON');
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
if (checked.kind === 'incomplete') {
  // The annotation is the first line; the log shows each problem.
  fail(
    `the native fingerprint left native sources out, so its hash cannot be trusted ` +
      `(e2e/ci/nativeFingerprint.ts):\n${checked.problems.map((problem) => `  ${problem}`).join('\n')}`,
  );
} else {
  process.stdout.write(`${checked.hash}\n`);
}
