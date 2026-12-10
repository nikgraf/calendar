/**
 * Codex's `PostToolUse` hook after an `apply_patch`, for a session that
 * starts above the calendar checkouts (T3 starts one in the workspace
 * folder holding `calendar/` and its worktrees), where the repo's own
 * `.codex/hooks.json` never loads. `scripts/install-agent-tooling.ts`
 * copies this file next to the user's `hooks.json`, so it imports nothing
 * from the repo.
 *
 * For each checkout the patch touched, it hands the hook's input unchanged
 * to that checkout's `scripts/effect-diagnostics-hook.ts`, which checks
 * only its own files, and joins what they report under each checkout's path.
 * It leaves out a checkout whose own hook Codex already runs (a session
 * started in a trusted checkout, its hook approved).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const HOOK = 'scripts/effect-diagnostics-hook.ts';

/** One field of a parsed JSON value, or undefined. */
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value
    ? (Object.getOwnPropertyDescriptor(value, key)?.value as unknown)
    : undefined;

const raw = readFileSync(0, 'utf8');
const input: unknown = JSON.parse(raw);
const cwdField = field(input, 'cwd');
const cwd = typeof cwdField === 'string' ? cwdField : process.cwd();
const command = field(field(input, 'tool_input'), 'command');
const patch = typeof command === 'string' ? command : '';

/** The nearest folder above a file that holds the repo's hook. */
const checkoutOf = (file: string): string | undefined => {
  for (let folder = dirname(file); folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(join(folder, HOOK))) {
      return folder;
    }
  }
  return undefined;
};

// The same file lines `scripts/editDiagnostics.ts` reads (`patchedFiles`).
const checkouts = new Set(
  [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to|Delete File): (.+)$/gm)].flatMap(
    ([, path = '']) => {
      const file = isAbsolute(path.trim()) ? path.trim() : resolve(cwd, path.trim());
      return checkoutOf(file) ?? [];
    },
  ),
);

/** One `[header]` section of Codex's config.toml, as text. */
const configText = (() => {
  try {
    return readFileSync(
      join(process.env['CODEX_HOME'] ?? join(homedir(), '.codex'), 'config.toml'),
      'utf8',
    );
  } catch {
    return '';
  }
})();
const section = (header: string): string | undefined => {
  const start = configText.indexOf(`[${header}]`);
  if (start === -1) {
    return undefined;
  }
  const end = configText.indexOf('\n[', start + header.length + 2);
  return configText.slice(start, end === -1 ? undefined : end);
};

/**
 * Whether Codex already runs the checkout's own hook (`.codex/hooks.json`):
 * the session started inside the checkout, Codex trusts it as a project,
 * and the hook has an approval. Then this one stays out of it, or each
 * patch would be checked twice.
 */
const ownHookRuns = (checkout: string) =>
  !relative(checkout, cwd).startsWith('..') &&
  existsSync(join(checkout, '.codex', 'hooks.json')) &&
  /trust_level\s*=\s*"trusted"/.test(section(`projects.${JSON.stringify(checkout)}`) ?? '') &&
  /trusted_hash/.test(
    section(
      `hooks.state.${JSON.stringify(`${join(checkout, '.codex', 'hooks.json')}:post_tool_use:0:0`)}`,
    ) ?? '',
  );

const reports = [...checkouts]
  .filter((checkout) => !ownHookRuns(checkout))
  .flatMap((checkout) => {
    const run = spawnSync(process.execPath, [join(checkout, HOOK)], {
      encoding: 'utf8',
      input: raw,
      maxBuffer: 64 * 1024 * 1024,
    });
    const out = run.stdout.trim();
    if (out === '') {
      return run.error === undefined && run.status === 0
        ? []
        : [
            `In ${checkout}: the check could not run (${(run.error?.message ?? run.stderr).trim().slice(0, 300) || 'no output'})`,
          ];
    }
    const context = field(field(JSON.parse(out), 'hookSpecificOutput'), 'additionalContext');
    return typeof context === 'string' ? [`In ${checkout}:\n${context}`] : [];
  });

if (reports.length > 0) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { additionalContext: reports.join('\n\n'), hookEventName: 'PostToolUse' },
    }),
  );
}
