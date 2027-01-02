import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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

/** A stand-in for `gh pr list`: prints the commits of the branch's PRs in the asked state (gh's own default is open). */
const setPrs = (
  prs: Readonly<Record<string, { readonly oid: string; readonly state: 'merged' | 'open' }>>,
) => {
  const answers = Object.entries(prs).map(
    ([branch, { oid, state }]) =>
      `[ "$head" = '${branch}' ] && { [ "$state" = ${state} ] || [ "$state" = all ]; } && echo ${oid}`,
  );
  writeFileSync(
    join(root, 'bin/gh'),
    `#!/bin/sh
state=open
while [ $# -gt 0 ]; do
  case "$1" in --head) head="$2" ;; --state) state="$2" ;; esac
  shift
done
${answers.join('\n')}
exit 0
`,
    { mode: 0o755 },
  );
};

const merged = (oid: string) => ({ oid, state: 'merged' }) as const;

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
  writeFileSync(
    join(main, '.gitignore'),
    'dist/\noutput/bench/\ngoogle-oauth.json\n*.local.json\n.env\n.env.*\n',
  );
  git(main, 'add', '.gitignore');
  git(main, 'commit', '-q', '-m', 'first');
  setPrs({});
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

// Each test runs dozens of git processes, which takes seconds on a busy machine.
describe('prune-worktrees.sh', { timeout: 60_000 }, () => {
  it('removes a merged sibling, its ignored files and its branch', () => {
    const tree = `${main}-done`;
    setPrs({ 'todo/done': merged(addWorktree(tree, 'todo/done')) });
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
    const unpushed = `${main}-unpushed`;
    const open = `${main}-open`;
    const ahead = `${main}-ahead`;
    addWorktree(unpushed, 'todo/unpushed');
    setPrs({
      'todo/ahead': merged(addWorktree(ahead, 'todo/ahead')),
      'todo/open': { oid: addWorktree(open, 'todo/open'), state: 'open' },
    });
    git(ahead, 'commit', '-q', '--allow-empty', '-m', 'after the merge');

    const { stdout } = prune();
    for (const tree of [unpushed, open, ahead]) {
      expect(stdout).toContain(`kept     ${tree}: its last commit is in no merged PR`);
      expect(existsSync(tree)).toBe(true);
    }
  });

  it('keeps a merged worktree that still holds something', () => {
    const dirty = `${main}-dirty`;
    const locked = `${main}-locked`;
    const detached = `${main}-detached`;
    setPrs({
      'todo/detached': merged(addWorktree(detached, 'todo/detached')),
      'todo/dirty': merged(addWorktree(dirty, 'todo/dirty')),
      'todo/locked': merged(addWorktree(locked, 'todo/locked')),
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

  it.each([
    'output/bench/finetune/adapters',
    'google-live.local.json',
    'google-live.production.local.json',
    'apps/desktop/google-oauth.json',
    'apps/desktop/google-oauth.local.json',
    '.env',
    'apps/ios/.env.production.local',
  ])('keeps %s until the main checkout has it', (file) => {
    const tree = `${main}-holds`;
    setPrs({ 'todo/holds': merged(addWorktree(tree, 'todo/holds')) });
    const write = (checkout: string, content: string) => {
      mkdirSync(dirname(join(checkout, file)), { recursive: true });
      writeFileSync(join(checkout, file), content);
    };
    write(tree, 'its own');
    expect(prune().stdout).toContain(`kept     ${tree}: holds ${file}`);
    write(main, 'another');
    expect(prune().stdout).toContain(`kept     ${tree}: holds ${file}`);
    write(main, 'its own');
    expect(prune().stdout).toContain(`removed  ${tree}`);
  });

  it('finds the siblings of a main checkout with another name', () => {
    const tree = `${main}-done`;
    setPrs({ 'todo/done': merged(addWorktree(tree, 'todo/done')) });
    const renamed = join(root, 'maytide');
    renameSync(main, renamed);
    main = renamed;
    git(main, 'worktree', 'repair', tree);
    expect(prune().stdout).toContain(`removed  ${tree}`);
  });

  it('says so when a removal stops halfway', () => {
    const tree = `${main}-stuck`;
    setPrs({ 'todo/stuck': merged(addWorktree(tree, 'todo/stuck')) });
    mkdirSync(join(tree, 'dist'));
    writeFileSync(join(tree, 'dist/out.js'), '');
    chmodSync(join(tree, 'dist'), 0o500);
    try {
      const { status, stderr } = prune();
      expect(stderr).toContain(`LEFT OVER ${tree}`);
      expect(status).toBe(1);
    } finally {
      chmodSync(join(tree, 'dist'), 0o700);
    }
  });

  it('keeps a merged worktree a process runs in', async () => {
    const tree = `${main}-busy`;
    setPrs({ 'todo/busy': merged(addWorktree(tree, 'todo/busy')) });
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
    const t3 = join(root, 't3/calendar');
    const outer = `${main}-outer`;
    const nested = join(outer, '.claude/worktrees/inner');
    const outerHead = addWorktree(outer, 'todo/outer');
    // As Claude's own worktrees are: the outer one's status stays clean.
    writeFileSync(join(main, '.git/info/exclude'), '.claude/worktrees/\n');
    setPrs({
      'todo/nested': merged(addWorktree(nested, 'todo/nested')),
      'todo/outer': merged(outerHead),
      'todo/t3': merged(addWorktree(t3, 'todo/t3')),
    });

    const { stdout } = prune();
    expect(stdout).toContain(`kept     ${outer}: holds another worktree`);
    expect(stdout).not.toContain('removed');
    expect(existsSync(t3) && existsSync(nested)).toBe(true);
  });
});
