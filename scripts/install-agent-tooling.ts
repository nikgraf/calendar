#!/usr/bin/env node
/**
 * Installs the agents' Effect checks per user, for sessions that start
 * above the calendar checkouts (T3 starts Claude Code and Codex in the
 * workspace folder holding `calendar/` and its worktrees), where the
 * repo's own plugin and hook never load: Claude Code's language server as
 * a user-level plugin, and Codex's `PostToolUse` hook in the user's
 * `hooks.json`, approved. Run it again after either file changes. The
 * contents are in scripts/agentTooling.ts.
 *
 *   node scripts/install-agent-tooling.ts
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  CLAUDE_PLUGIN,
  claudeLspConfig,
  claudePluginManifest,
  codexHandler,
  withCodexHook,
} from './agentTooling.ts';
import { isRecord } from './isRecord.ts';

const here = join(import.meta.dirname, 'agent-tooling');
const writeJson = (path: string, value: unknown) => {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};
const onPath = (command: string) => spawnSync('which', [command]).status === 0;

// VM provisioning stages these scripts separately from the trusted checkout.
const repository = process.argv[2] ?? join(import.meta.dirname, '..');
const common = realpathSync(
  execFileSync(
    'git',
    ['-C', repository, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
    { encoding: 'utf8' },
  ).trimEnd(),
);
const installScope = (directory: string) => {
  writeFileSync(join(directory, 'git-common-dir'), common);
  copyFileSync(join(here, 'checkout.ts'), join(directory, 'checkout.ts'));
};

const installClaude = () => {
  const plugin = join(homedir(), '.claude', 'skills', CLAUDE_PLUGIN);
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  installScope(plugin);
  writeJson(join(plugin, '.claude-plugin', 'plugin.json'), claudePluginManifest);
  writeJson(join(plugin, '.lsp.json'), claudeLspConfig);
  copyFileSync(join(here, 'claude-launch.ts'), join(plugin, 'launch.ts'));
  console.log(`Claude Code: the language server is installed in ${plugin}.`);
  console.log('  A running session picks it up after /reload-plugins or a restart.');
  console.log(
    `  It starts in every Claude Code session on this machine and fails outside a calendar workspace: remove ${plugin} where that matters.`,
  );
};

/** Codex's app-server, for the hook list and the trust write `/hooks` makes. */
const appServer = () => {
  const server = spawn('codex', ['app-server'], {
    killSignal: 'SIGKILL',
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 30_000,
  });
  const lines = createInterface({ input: server.stdout });
  const replies = lines[Symbol.asyncIterator]();
  const stop = () => {
    lines.close();
    server.kill('SIGKILL');
  };
  server.on('error', stop);
  server.stdin.on('error', stop);
  let next = 0;
  // Requests are sequential. Skip notifications while awaiting each reply.
  const request = async (method: string, params: unknown) => {
    next += 1;
    server.stdin.write(`${JSON.stringify({ id: next, method, params })}\n`);
    for (;;) {
      const reply = await replies.next();
      if (reply.done) {
        throw new Error(`Codex app-server closed before answering ${method}`);
      }
      const message: unknown = JSON.parse(reply.value);
      if (isRecord(message) && message['id'] === next) {
        return message;
      }
    }
  };
  const notify = (method: string) => {
    server.stdin.write(`${JSON.stringify({ method })}\n`);
  };
  return { close: stop, notify, request };
};

const approveCodexHook = async (hookPath: string) => {
  const server = appServer();
  try {
    await server.request('initialize', {
      clientInfo: { name: 'install-agent-tooling', title: 'install-agent-tooling', version: '1' },
    });
    server.notify('initialized');
    const listed = await server.request('hooks/list', { cwds: [process.cwd()] });
    const result = listed['result'];
    const data = isRecord(result) && Array.isArray(result['data']) ? result['data'] : [];
    const ours = data
      .flatMap((entry): ReadonlyArray<unknown> =>
        isRecord(entry) && Array.isArray(entry['hooks']) ? entry['hooks'] : [],
      )
      .filter(isRecord)
      .filter(
        (hook) =>
          hook['source'] === 'user' &&
          hook['eventName'] === 'postToolUse' &&
          hook['matcher'] === '^apply_patch$' &&
          hook['command'] === codexHandler(hookPath).command,
      );
    const key = ours[0]?.['key'];
    const hash = ours[0]?.['currentHash'];
    if (ours.length !== 1 || typeof key !== 'string' || typeof hash !== 'string') {
      throw new Error(`Codex lists ${ours.length} hooks running ${hookPath}, not one`);
    }
    if (ours[0]?.['trustStatus'] === 'trusted') {
      return;
    }
    const written = await server.request('config/batchWrite', {
      edits: [
        {
          keyPath: 'hooks.state',
          mergeStrategy: 'upsert',
          value: { [key]: { trusted_hash: hash } },
        },
      ],
      reloadUserConfig: true,
    });
    if (written['error'] !== undefined) {
      throw new Error(`Codex refused the approval: ${JSON.stringify(written['error'])}`);
    }
  } finally {
    server.close();
  }
};

const installCodex = async () => {
  const codexHome = process.env['CODEX_HOME'] ?? join(homedir(), '.codex');
  const hookPath = join(codexHome, 'effect-diagnostics', 'hook.ts');
  mkdirSync(join(codexHome, 'effect-diagnostics'), { recursive: true });
  installScope(join(codexHome, 'effect-diagnostics'));
  copyFileSync(join(here, 'codex-hook.ts'), hookPath);
  const hooksFile = join(codexHome, 'hooks.json');
  const existing: unknown = existsSync(hooksFile)
    ? JSON.parse(readFileSync(hooksFile, 'utf8'))
    : undefined;
  writeJson(hooksFile, withCodexHook(existing, hookPath));
  await approveCodexHook(hookPath);
  console.log(`Codex: the hook is installed in ${hooksFile} and approved.`);
  console.log('  Editing hooks.json revokes the approval: run this again after.');
};

if (onPath('claude')) {
  installClaude();
} else {
  console.log('Claude Code is not on PATH: skipped.');
}
if (onPath('codex')) {
  await installCodex();
} else {
  console.log('Codex is not on PATH: skipped.');
}
