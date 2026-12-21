import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vite-plus/test';

const launcher = join(import.meta.dirname, 'agent-tooling');
const hook = 'scripts/effect-diagnostics-hook.ts';
const relay = 'scripts/effect-language-server.ts';

it(
  'only runs registered worktrees and keeps other reports after one bad response',
  { timeout: 30_000 },
  () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'effect worktrees ')));
    try {
      const repo = join(root, 'calendar');
      const linked = join(root, 'linked');
      const outside = join(root, 'unrelated');
      const git = (...args: Array<string>) =>
        execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
      git('init', '-q', repo);
      git(
        '-C',
        repo,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-qm',
        'fixture',
      );
      writeFileSync(join(root, 'git-common-dir'), join(repo, '.git'));
      for (const file of ['claude-launch.ts', 'codex-hook.ts', 'checkout.ts']) {
        copyFileSync(join(launcher, file), join(root, file));
      }
      // A worktree created after installation must also get diagnostics.
      git('-C', repo, 'worktree', 'add', '--detach', linked);
      for (const folder of [repo, linked, outside]) {
        mkdirSync(join(folder, 'scripts'), { recursive: true });
        mkdirSync(join(folder, 'node_modules/@effect/tsgo/dist'), { recursive: true });
        writeFileSync(join(folder, 'node_modules/@effect/tsgo/dist/effect-tsgo.cjs'), '');
        writeFileSync(join(folder, relay), 'console.log("started")');
        writeFileSync(
          join(folder, hook),
          'console.log(JSON.stringify({hookSpecificOutput:{additionalContext:"diagnostic"}}))',
        );
      }
      const runHook = (folders = [repo, outside, linked]) =>
        execFileSync(process.execPath, [join(root, 'codex-hook.ts')], {
          cwd: root,
          encoding: 'utf8',
          input: JSON.stringify({
            cwd: root,
            tool_input: {
              command: folders.map((dir) => `*** Update File: ${dir}/a.ts`).join('\n'),
            },
          }),
        });
      const runClaude = (folder: string) =>
        spawnSync(process.execPath, [join(root, 'claude-launch.ts')], {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_PROJECT_DIR: folder },
        }).stdout;
      expect(runHook()).not.toContain(outside);
      expect(runClaude(outside)).toBe('');
      expect(runClaude(root)).toContain('started');
      const alias = join(root, 'alias');
      symlinkSync(repo, alias, 'dir');
      writeFileSync(
        join(repo, hook),
        'console.log(JSON.stringify({hookSpecificOutput:{additionalContext:import.meta.dirname}}))',
      );
      expect(runHook([alias])).toContain(join(alias, 'scripts'));
      writeFileSync(join(repo, hook), 'console.log("invalid JSON")');
      const reports = runHook();
      expect(reports).toContain('could not run');
      expect(reports).toContain(linked);
      expect(reports).toContain('diagnostic');
      for (const file of [hook, relay]) {
        rmSync(join(linked, file));
        symlinkSync(join(outside, file), join(linked, file));
      }
      expect(runHook()).not.toContain(linked);
      expect(runClaude(linked)).toBe('');
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
);

it('reports a Codex process that exits before approving the hook', () => {
  const home = mkdtempSync(join(tmpdir(), 'effect installer '));
  try {
    writeFileSync(join(home, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'install-agent-tooling.ts')],
      {
        encoding: 'utf8',
        env: { HOME: home, PATH: `${home}:/usr/bin:/bin` },
        timeout: 10_000,
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Codex app-server');
    expect(result.stdout).not.toContain('and approved');
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});
