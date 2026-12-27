import { execFile } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import {
  ADMIN_APPLESCRIPT,
  type AdminRunner,
  installCommandLink,
  readCommandLink,
  removeCommandLink,
} from './commandLink.ts';

let root: string;
let dir: string;
let wrapper: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'command-link-'));
  dir = join(root, 'bin');
  wrapper = join(root, 'Maytide.app/Contents/Resources/maytide-cli');
});
afterEach(() => {
  chmodSync(root, 0o755);
  if (existsSync(dir)) {
    chmodSync(dir, 0o755);
  }
  rmSync(root, { force: true, recursive: true });
});

const place = () => ({ dir, name: 'maytide', wrapper });
const link = () => join(dir, 'maytide');

/** Never reached: the folder is writable. */
const noAdmin: AdminRunner = () => Promise.reject(new Error('admin asked'));

/** Stands in for the password dialog: opens the folder up again, then runs the script unprivileged. */
const fakeAdmin =
  (calls: Array<ReadonlyArray<string>>, whileAsking: () => void = () => {}): AdminRunner =>
  (prompt, script, args) => {
    calls.push([prompt, ...args]);
    chmodSync(root, 0o755);
    if (existsSync(dir)) {
      chmodSync(dir, 0o755);
    }
    whileAsking();
    return new Promise((resolve, reject) =>
      execFile('/bin/sh', ['-c', script, 'maytide', ...args], (error, _out, stderr) =>
        error ? reject(new Error(stderr)) : resolve('done'),
      ),
    );
  };

describe('the maytide command on PATH', () => {
  it('installs into a writable folder without asking, and removes it again', async () => {
    expect(await readCommandLink(place())).toEqual({ kind: 'absent', path: link() });
    expect(await installCommandLink(place(), noAdmin)).toBe('done');
    expect(readlinkSync(link())).toBe(wrapper);
    expect(await readCommandLink(place())).toEqual({ kind: 'installed', path: link() });
    expect(await removeCommandLink(place(), noAdmin)).toBe('done');
    expect(await readCommandLink(place())).toEqual({ kind: 'absent', path: link() });
  });

  it('asks for a password only when the folder is not writable, and the script does the work', async () => {
    chmodSync(root, 0o555);
    const calls: Array<ReadonlyArray<string>> = [];
    expect(await installCommandLink(place(), fakeAdmin(calls))).toBe('done');
    expect(calls).toEqual([
      [expect.stringContaining('add the maytide command'), dir, wrapper, link()],
    ]);
    expect(readlinkSync(link())).toBe(wrapper);
    chmodSync(dir, 0o555);
    expect(await removeCommandLink(place(), fakeAdmin(calls))).toBe('done');
    expect(calls).toHaveLength(2);
    expect(existsSync(link())).toBe(false);
  });

  it('a link another program puts there while the password dialog is open stays', async () => {
    const theirs = '/opt/homebrew/Cellar/maytide/1.0/bin/maytide';
    const plant = () => {
      rmSync(link(), { force: true });
      symlinkSync(theirs, link());
    };
    mkdirSync(dir);
    chmodSync(dir, 0o555);
    const calls: Array<ReadonlyArray<string>> = [];
    await expect(installCommandLink(place(), fakeAdmin(calls, plant))).rejects.toThrow(
      /not Maytide’s/u,
    );
    expect(readlinkSync(link())).toBe(theirs);

    // Remove: ours when the pane read it, theirs by the time the dialog was answered.
    rmSync(link());
    symlinkSync(wrapper, link());
    chmodSync(dir, 0o555);
    await expect(removeCommandLink(place(), fakeAdmin(calls, plant))).rejects.toThrow(
      /not Maytide’s/u,
    );
    expect(readlinkSync(link())).toBe(theirs);
    expect(calls).toHaveLength(2);
  });

  it('a link that only looks like another copy’s stays', async () => {
    // Named like the wrapper, but no app; and one that leads out of its app.
    const loose = join(root, 'evil/Contents/Resources/maytide-cli');
    const bundled = join(root, 'Evil.app/Contents/Resources/maytide-cli');
    const script = join(root, 'script');
    writeFileSync(script, '#!/bin/sh\n');
    mkdirSync(join(root, 'evil/Contents/Resources'), { recursive: true });
    mkdirSync(join(root, 'Evil.app/Contents/Resources'), { recursive: true });
    writeFileSync(loose, '#!/bin/sh\n');
    symlinkSync(script, bundled);
    mkdirSync(dir);
    for (const target of [loose, bundled]) {
      const plant = () => {
        rmSync(link(), { force: true });
        symlinkSync(target, link());
      };
      plant();
      expect(await readCommandLink(place())).toEqual({ kind: 'taken', path: link() });
      // Planted while the dialog is open, the script judges it the same.
      rmSync(link());
      chmodSync(dir, 0o555);
      await expect(installCommandLink(place(), fakeAdmin([], plant))).rejects.toThrow(
        /not Maytide’s/u,
      );
      expect(readlinkSync(link())).toBe(target);
      rmSync(link());
    }
  });

  it('a link it may not follow is unreadable, not another copy’s', async () => {
    const locked = join(root, 'locked');
    const target = join(locked, 'Other.app/Contents/Resources/maytide-cli');
    mkdirSync(dir);
    mkdirSync(locked);
    symlinkSync(target, link());
    chmodSync(locked, 0o000);
    try {
      expect(await readCommandLink(place())).toMatchObject({ kind: 'unreadable', path: link() });
      await expect(installCommandLink(place(), noAdmin)).rejects.toThrow(/could not be read/u);
      expect(readlinkSync(link())).toBe(target);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it('the script replaces and removes another copy’s link, dangling or not', async () => {
    const other = join(root, 'Old.app/Contents/Resources/maytide-cli');
    mkdirSync(dir);
    for (const exists of [false, true]) {
      if (exists) {
        mkdirSync(join(root, 'Old.app/Contents/Resources'), { recursive: true });
        writeFileSync(other, '#!/bin/sh\n');
      }
      symlinkSync(other, link());
      chmodSync(dir, 0o555);
      expect(await installCommandLink(place(), fakeAdmin([]))).toBe('done');
      expect(readlinkSync(link())).toBe(wrapper);
      rmSync(link());
      symlinkSync(other, link());
      chmodSync(dir, 0o555);
      expect(await removeCommandLink(place(), fakeAdmin([]))).toBe('done');
      expect(await readCommandLink(place())).toEqual({ kind: 'absent', path: link() });
    }
  });

  it('the script leaves a folder alone that other users can change', async () => {
    mkdirSync(dir);
    const open = () => chmodSync(dir, 0o777);
    chmodSync(dir, 0o555);
    await expect(installCommandLink(place(), fakeAdmin([], open))).rejects.toThrow(
      /Other users can change/u,
    );
    expect(await readCommandLink(place())).toEqual({ kind: 'absent', path: link() });
    symlinkSync(wrapper, link());
    chmodSync(dir, 0o555);
    await expect(removeCommandLink(place(), fakeAdmin([], open))).rejects.toThrow(
      /Other users can change/u,
    );
    expect(readlinkSync(link())).toBe(wrapper);
  });

  it('replaces another copy’s link, even a dangling one', async () => {
    const other = '/Applications/Old Maytide.app/Contents/Resources/maytide-cli';
    await installCommandLink({ dir, name: 'maytide', wrapper: other }, noAdmin);
    expect(await readCommandLink(place())).toEqual({
      kind: 'otherCopy',
      path: link(),
      target: other,
    });
    expect(await installCommandLink(place(), noAdmin)).toBe('done');
    expect(readlinkSync(link())).toBe(wrapper);
  });

  it('leaves another program alone', async () => {
    await installCommandLink(place(), noAdmin);
    rmSync(link());
    writeFileSync(link(), '#!/bin/sh\n');
    expect(await readCommandLink(place())).toEqual({ kind: 'taken', path: link() });
    await expect(installCommandLink(place(), noAdmin)).rejects.toThrow(/another program/u);
    await expect(removeCommandLink(place(), noAdmin)).rejects.toThrow(/another program/u);
    rmSync(link());
    symlinkSync('/opt/homebrew/bin/something', link());
    expect(await readCommandLink(place())).toEqual({ kind: 'taken', path: link() });
  });

  it('offers nothing from a translocated app', async () => {
    const translocated = {
      dir,
      name: 'maytide',
      wrapper:
        '/private/var/folders/x/AppTranslocation/ABC/d/Maytide.app/Contents/Resources/maytide-cli',
    };
    expect(await readCommandLink(translocated)).toEqual({ kind: 'translocated', path: link() });
    await expect(installCommandLink(translocated, noAdmin)).rejects.toThrow(/Applications/u);
  });

  it('the installed link runs the bundled wrapper, which finds its bundle and is named maytide', async () => {
    // A stand-in bundle: the real wrapper, and an "app binary" that prints what it was given.
    const resources = join(root, 'Maytide.app/Contents/Resources');
    const macos = join(root, 'Maytide.app/Contents/MacOS');
    mkdirSync(resources, { recursive: true });
    mkdirSync(macos, { recursive: true });
    copyFileSync(join(import.meta.dirname, '../../resources/maytide-cli'), wrapper);
    chmodSync(wrapper, 0o755);
    writeFileSync(
      join(macos, 'maytide'),
      '#!/bin/sh\nprintf "%s|%s|%s|%s\\n" "$MAYTIDE_CLI_NAME" "$MAYTIDE_CLI_BUNDLE" "$1" "$2"\n',
    );
    chmodSync(join(macos, 'maytide'), 0o755);
    await installCommandLink(place(), noAdmin);
    const out = await new Promise<string>((resolve, reject) =>
      execFile(link(), ['--help'], (error, stdout, stderr) =>
        error ? reject(new Error(stderr)) : resolve(stdout),
      ),
    );
    // The wrapper's own `pwd`: the folder as reached, not its realpath.
    expect(out.trim()).toBe(
      `maytide|${join(root, 'Maytide.app')}|${resources}/app/dist-electron/cli.mjs|--help`,
    );
  });

  it.runIf(process.platform === 'darwin')(
    'the password dialog’s AppleScript compiles',
    async () => {
      const out = join(root, 'admin.scpt');
      await new Promise<void>((resolve, reject) =>
        execFile(
          '/usr/bin/osacompile',
          ['-o', out, ...ADMIN_APPLESCRIPT.flatMap((line) => ['-e', line])],
          (error, _out, stderr) => (error ? reject(new Error(stderr)) : resolve()),
        ),
      );
      expect(existsSync(out)).toBe(true);
    },
  );
});
