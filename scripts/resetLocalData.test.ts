import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';

// `pnpm reset:local` deletes databases, tokens and keychain keys. Beta and
// production hold real accounts and changes not yet synced, so a bare run
// resets the dev build alone, and naming a build resets the builds named. The script runs here against a scratch HOME,
// with `security` and `xcrun` replaced by shims that log their calls: the
// real login keychain and simulators are never touched.

const SCRIPT = join(import.meta.dirname, 'reset-local-data.sh');

const APPS = ['@calendar/desktop', 'Solunivo Beta', 'Solunivo'] as const;

/** The update caches and defaults of each packaged build. */
const UPDATES = [
  'Library/Caches/com.solunivo.desktop.beta',
  'Library/Caches/com.solunivo.desktop.beta.ShipIt',
  'Library/Preferences/com.solunivo.desktop.beta.plist',
  'Library/Caches/com.solunivo.desktop',
  'Library/Caches/com.solunivo.desktop.ShipIt',
  'Library/Preferences/com.solunivo.desktop.plist',
] as const;

let root: string;
let home: string;
let log: string;

const shim = (name: string, body: string) => {
  const path = join(root, 'bin', name);
  writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
  chmodSync(path, 0o755);
};

const run = (...args: ReadonlyArray<string>) =>
  spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      HOME: home,
      PATH: `${join(root, 'bin')}:/usr/bin:/bin`,
      TMPDIR: join(root, 'tmp'),
    },
  });

const support = (app: string) => join(home, 'Library/Application Support', app);

/** Each app whose profile is still there. */
const kept = () => APPS.filter((app) => existsSync(support(app)));

/** Each update cache or defaults file still there. */
const keptUpdates = () => UPDATES.filter((path) => existsSync(join(home, path)));

/** Each keychain item the script deleted. */
const deletedKeys = () =>
  readFileSync(log, 'utf8')
    .split('\n')
    .flatMap((line) => /^security delete-generic-password -s (.+)$/.exec(line)?.slice(1) ?? []);

/** Each app the script uninstalled from the simulator. */
const uninstalled = () =>
  readFileSync(log, 'utf8')
    .split('\n')
    .flatMap((line) => /^xcrun simctl uninstall SIM (.+)$/.exec(line)?.slice(1) ?? []);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'reset-local-'));
  home = join(root, 'home');
  log = join(root, 'calls.log');
  writeFileSync(log, '');
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'tmp', 'calendar-e2e-1'), { recursive: true });
  for (const app of APPS) {
    mkdirSync(support(app), { recursive: true });
    writeFileSync(join(support(app), 'calendar.db'), '');
  }
  for (const path of UPDATES) {
    mkdirSync(join(home, path), { recursive: true });
  }
  // Every keychain item and app exists.
  shim('security', 'exit 0');
  shim('xcrun', `if [ "$2" = list ]; then echo '{"devices":{"ios":[{"udid":"SIM"}]}}'; fi\nexit 0`);
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

describe('reset-local-data.sh', () => {
  it('resets the dev build alone by default', () => {
    const result = run();
    expect(result.status, result.stderr).toBe(0);
    expect(kept()).toEqual(['Solunivo Beta', 'Solunivo']);
    expect(deletedKeys()).toEqual(['@calendar/desktop Safe Storage']);
    expect(uninstalled()).toEqual(['com.solunivo.app.dev']);
    expect(keptUpdates()).toEqual([...UPDATES]);
    expect(existsSync(join(root, 'tmp', 'calendar-e2e-1'))).toBe(false);
  });

  it('resets Beta alone when named', () => {
    expect(run('--beta').status).toBe(0);
    expect(kept()).toEqual(['@calendar/desktop', 'Solunivo']);
    expect(deletedKeys()).toEqual(['Solunivo Beta Safe Storage']);
    expect(keptUpdates()).toEqual(UPDATES.filter((path) => !path.includes('.beta')));
    // Beta has no iOS app: no simulator is looked at.
    expect(readFileSync(log, 'utf8')).not.toContain('xcrun');
    expect(existsSync(join(root, 'tmp', 'calendar-e2e-1'))).toBe(true);
  });

  it('resets production alone when named, with its simulator app', () => {
    expect(run('--production').status).toBe(0);
    expect(kept()).toEqual(['@calendar/desktop', 'Solunivo Beta']);
    expect(deletedKeys()).toEqual(['Solunivo Safe Storage']);
    expect(uninstalled()).toEqual(['com.solunivo.app']);
    expect(keptUpdates()).toEqual(UPDATES.filter((path) => path.includes('.beta')));
  });

  it('adds the dev build to a named one with --dev', () => {
    expect(run('--dev', '--production').status).toBe(0);
    expect(kept()).toEqual(['Solunivo Beta']);
    expect(deletedKeys()).toEqual(['@calendar/desktop Safe Storage', 'Solunivo Safe Storage']);
    expect(uninstalled()).toEqual(['com.solunivo.app.dev', 'com.solunivo.app']);
  });

  it('resets every build with --all', () => {
    expect(run('--all').status).toBe(0);
    expect(kept()).toEqual([]);
    expect(keptUpdates()).toEqual([]);
    expect(deletedKeys()).toHaveLength(3);
  });

  it('refuses an unknown option before deleting anything', () => {
    const result = run('--prod');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('unknown option --prod');
    expect(kept()).toEqual([...APPS]);
    expect(deletedKeys()).toEqual([]);
  });
});
