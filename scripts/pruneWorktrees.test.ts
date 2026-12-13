import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';

const SCRIPT = join(import.meta.dirname, 'prune-worktrees.sh');

/** Git's own variables would point the calls at this repo when a hook runs the tests. */
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

let root: string;
let main: string;

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    {
      cwd,
      encoding: 'utf8',
      env: cleanEnv,
    },
  );
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  }
  return result.stdout.trim();
};

/** A stand-in for `gh pr list`: prints the commits of the branch's merged PRs. */
const setMerged = (commits: Readonly<Record<string, string>>) => {
  const cases = Object.entries(commits).map(([branch, oid]) => `*" ${branch} "*) echo ${oid} ;;`);
  writeFileSync(
    join(root, 'bin/gh'),
    `#!/bin/sh\ncase " $* " in\n${cases.join('\n')}\n*) ;;\nesac\n`,
    { mode: 0o755 },
  );
};

/** A worktree with one commit of its own, as a session leaves it. */
const addWorktree = (path: string, branch: string) => {
  git(main, 'worktree', 'add', '-q', '-b', branch, path);
  git(path, 'commit', '-q', '--allow-empty', '-m', branch);
  return git(path, 'rev-parse', 'HEAD');
};

const prune = (...args: ReadonlyArray<string>) =>
  spawnSync(SCRIPT, args, {
    cwd: main,
    encoding: 'utf8',
    env: { ...cleanEnv, PATH: `${join(root, 'bin')}:${process.env['PATH']}` },
  });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'prune-worktrees-')));
  main = join(root, 'calendar');
  mkdirSync(main);
  mkdirSync(join(root, 'bin'));
  git(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, '.gitignore'), 'dist/\n');
  git(main, 'add', '.gitignore');
  git(main, 'commit', '-q', '-m', 'first');
  setMerged({});
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

// Each test runs dozens of git processes, which takes seconds on a busy machine.
describe('prune-worktrees.sh', { timeout: 60_000 }, () => {
  it('removes a merged sibling, its ignored files and its branch', () => {
    const tree = `${main}-done`;
    setMerged({ 'todo/done': addWorktree(tree, 'todo/done') });
    mkdirSync(join(tree, 'dist'));
    writeFileSync(join(tree, 'dist/out.js'), '');

    expect(prune('--dry-run').stdout).toContain(`would go ${tree}`);
    expect(existsSync(tree)).toBe(true);

    const result = prune();
    expect(result.stdout).toContain(`removed  ${tree}`);
    expect(result.status).toBe(0);
    expect(existsSync(tree)).toBe(false);
    expect(git(main, 'branch', '--list', 'todo/done')).toBe('');
  });

  it('keeps work that is not in a merged PR', () => {
    const open = `${main}-open`;
    const ahead = `${main}-ahead`;
    addWorktree(open, 'todo/open');
    setMerged({ 'todo/ahead': addWorktree(ahead, 'todo/ahead') });
    git(ahead, 'commit', '-q', '--allow-empty', '-m', 'after the merge');

    const { stdout } = prune();
    expect(stdout).toContain(`kept     ${open}: its last commit is in no merged PR`);
    expect(stdout).toContain(`kept     ${ahead}: its last commit is in no merged PR`);
    expect(existsSync(open) && existsSync(ahead)).toBe(true);
  });

  it('keeps a merged worktree that still holds something', () => {
    const dirty = `${main}-dirty`;
    const locked = `${main}-locked`;
    const detached = `${main}-detached`;
    setMerged({
      'todo/detached': addWorktree(detached, 'todo/detached'),
      'todo/dirty': addWorktree(dirty, 'todo/dirty'),
      'todo/locked': addWorktree(locked, 'todo/locked'),
    });
    writeFileSync(join(dirty, 'notes.md'), 'untracked');
    git(main, 'worktree', 'lock', locked);
    git(detached, 'checkout', '-q', '--detach');

    const { stdout } = prune();
    expect(stdout).toContain(`kept     ${dirty}: uncommitted changes`);
    expect(stdout).toContain(`kept     ${locked}: locked`);
    expect(stdout).toContain(`kept     ${detached}: detached HEAD`);
    expect([dirty, locked, detached].every((tree) => existsSync(tree))).toBe(true);
  });

  it('keeps a merged worktree a process runs in', async () => {
    const tree = `${main}-busy`;
    setMerged({ 'todo/busy': addWorktree(tree, 'todo/busy') });
    const child = spawn('sleep', ['60'], { cwd: tree });
    await once(child, 'spawn');
    try {
      expect(prune().stdout).toContain(`kept     ${tree}: a process runs in it`);
    } finally {
      child.kill();
    }
  });

  it('keeps everything when GitHub does not answer', () => {
    const tree = `${main}-offline`;
    addWorktree(tree, 'todo/offline');
    writeFileSync(join(root, 'bin/gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

    expect(prune().stdout).toContain(`kept     ${tree}: GitHub did not answer`);
    expect(existsSync(tree)).toBe(true);
  });

  it('leaves the worktrees other tools made', () => {
    const tree = join(root, 't3/calendar');
    setMerged({ 'todo/t3': addWorktree(tree, 'todo/t3') });

    expect(prune().stdout).toBe('');
    expect(existsSync(tree)).toBe(true);
  });
});
