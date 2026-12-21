import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// Both launchers are user-wide. Ask the repository chosen at install time
// for its current worktrees, including ones created since installation.
const common = readFileSync(join(import.meta.dirname, 'git-common-dir'), 'utf8');
const git = (dir: string, ...args: Array<string>) =>
  execFileSync('git', [`--git-dir=${dir}`, ...args], {
    cwd: common,
    encoding: 'utf8',
    env: { HOME: process.env['HOME'], PATH: process.env['PATH'] },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const registered = () => {
  try {
    return git(common, 'worktree', 'list', '--porcelain', '-z')
      .split('\0\0')
      .flatMap((record) => {
        const [first] = record.split('\0');
        return first?.startsWith('worktree ') ? [first.slice('worktree '.length)] : [];
      });
  } catch {
    // Removing a checkout must not break every other agent session.
    return [];
  }
};
const roots = new Set(registered());

/** Reject stale registrations, unrelated projects and redirected entry points. */
export const hasScript = (folder: string, script: string): boolean => {
  try {
    const root = realpathSync(folder);
    if (!roots.has(root)) {
      return false;
    }
    const path = join(root, script);
    return (
      realpathSync(path) === path &&
      realpathSync(
        git(
          join(root, '.git'),
          'rev-parse',
          '--path-format=absolute',
          '--git-common-dir',
        ).trimEnd(),
      ) === common
    );
  } catch {
    return false;
  }
};
