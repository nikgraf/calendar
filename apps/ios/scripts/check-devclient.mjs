// Warns when the dev client installed on the booted simulator was built for
// a different native fingerprint than the working tree: JS from Metro then
// runs against stale native code (a missing Expo module, an old pod), which
// fails in ways that look like app bugs. Advisory only (exit 0).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const warn = (message) => {
  process.stderr.write(`${message}\n`);
};
const say = (message) => {
  process.stdout.write(`${message}\n`);
};

const root = fileURLToPath(new URL('..', import.meta.url));
// The dev client is the dev variant (app.config.js): its bundle id, and a
// fingerprint computed for that variant — production hashes differently.
const run = (command, args) =>
  execFileSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APP_VARIANT: 'development' },
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

let container;
try {
  container = run('xcrun', ['simctl', 'get_app_container', 'booted', 'com.solunivo.app.dev']);
} catch {
  warn('[check-devclient] no booted simulator with Solunivo Dev installed — skipping');
  process.exit(0);
}
// The fingerprint the build was made for. Not Expo.plist's
// EXUpdatesRuntimeVersion: under runtimeVersion.policy "fingerprint" that
// says `file:fingerprint`, pointing at this file.
let installed;
try {
  installed = readFileSync(join(container, 'EXUpdates.bundle', 'fingerprint'), 'utf8').trim();
} catch {
  warn("[check-devclient] could not read the installed dev client's fingerprint — skipping");
  process.exit(0);
}
let local;
try {
  // The checked fingerprint (e2e/ci/fingerprint.ts); its reason for
  // failing goes to stderr.
  local = execFileSync(process.execPath, ['e2e/ci/fingerprint.ts'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APP_VARIANT: 'development' },
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
} catch {
  warn("[check-devclient] the working tree's fingerprint failed (above) — skipping");
  process.exit(0);
}
if (installed !== local) {
  warn(
    `[check-devclient] installed dev client is for fingerprint ${installed}, the working tree is ` +
      `${local} — install the matching one (\`pnpm ios:devclient\` from the repo root) before ` +
      'trusting native behavior.',
  );
} else {
  say(`[check-devclient] dev client matches the working tree (${local})`);
}
