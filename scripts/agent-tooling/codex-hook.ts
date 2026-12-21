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
 * A session inside a trusted checkout whose own hook is approved gets both:
 * this one cannot tell whether that approval is still current, and a
 * report given twice beats none.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { hasScript } from './checkout.ts';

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
      return hasScript(folder, HOOK) ? folder : undefined;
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

// A checkout hook launches its own compiler. Give each a private process
// group so a timeout stops both before the 180-second Codex deadline.
const runHook = (checkout: string) =>
  new Promise<string>((resolveOutput, reject) => {
    const child = spawn(process.execPath, ['--preserve-symlinks-main', join(checkout, HOOK)], {
      detached: true,
    });
    const stop = (reason: string) => {
      if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
        try {
          if (process.platform === 'win32') {
            child.kill();
          } else {
            process.kill(-child.pid, 'SIGKILL');
          }
        } catch {
          // The group may already have exited.
        }
      }
      reject(new Error(reason));
    };
    const timer = setTimeout(() => stop('timed out'), Math.ceil(150_000 / checkouts.size));
    let output = '';
    let error = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      output += text;
      if (output.length > 64 * 1024 * 1024) {
        stop('output too large');
      }
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      error = (error + text).slice(0, 300);
    });
    child.on('error', reject);
    child.stdin.on('error', (cause) => stop(cause.message));
    child.on('close', (status) => {
      clearTimeout(timer);
      if (status === 0) {
        resolveOutput(output.trim());
      } else {
        reject(new Error(error || 'no output'));
      }
    });
    child.stdin.end(raw);
  });

const report = async (checkout: string) => {
  const failed = (reason: string) => [
    `In ${checkout}: the check could not run (${reason.trim().slice(0, 300) || 'no output'})`,
  ];
  let out: string;
  try {
    out = await runHook(checkout);
  } catch (error) {
    return failed(error instanceof Error ? error.message : 'unknown error');
  }
  if (!out) {
    return [];
  }
  try {
    const context = field(field(JSON.parse(out), 'hookSpecificOutput'), 'additionalContext');
    return typeof context === 'string'
      ? [`In ${checkout}:\n${context}`]
      : failed('invalid response');
  } catch {
    return failed('invalid JSON');
  }
};

const reports: Array<string> = [];
for (const checkout of checkouts) {
  reports.push(...(await report(checkout)));
}

if (reports.length > 0) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { additionalContext: reports.join('\n\n'), hookEventName: 'PostToolUse' },
    }),
  );
}
