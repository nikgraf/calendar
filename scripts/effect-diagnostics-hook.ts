#!/usr/bin/env node
/**
 * Codex's `PostToolUse` hook after an `apply_patch` (.codex/hooks.json):
 * reads the hook's JSON on stdin, checks each project the patch touched
 * with the Effect-patched `tsc`, and hands the errors to the model as
 * `additionalContext`. Prints nothing when there are none. The rules are in
 * scripts/editDiagnostics.ts.
 *
 *   node scripts/effect-diagnostics-hook.ts < hook-input.json
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { checkFailed, errorLines, patchedFiles, projectOf, report } from './editDiagnostics.ts';

const root = join(import.meta.dirname, '..');

/** One field of a parsed JSON value, or undefined. */
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value
    ? (Object.getOwnPropertyDescriptor(value, key)?.value as unknown)
    : undefined;

const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
const cwd = field(input, 'cwd');
// The patch's text, as Codex 0.172 sends it.
const command = field(field(input, 'tool_input'), 'command');
const patch = typeof command === 'string' ? command : '';

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const projects = new Set(
  patchedFiles(patch, typeof cwd === 'string' ? cwd : root).flatMap(
    (file) => projectOf(file, root, isFile) ?? [],
  ),
);

const errors = [...projects].flatMap((tsconfig) => {
  const run = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules/@effect/tsgo/dist/effect-tsgo.cjs'),
      'tsc',
      '-p',
      tsconfig,
      '--noEmit',
      '--incremental',
      'false',
      '--pretty',
      'false',
    ],
    { cwd: dirname(tsconfig), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const found = errorLines(run.stdout ?? '', dirname(tsconfig), root);
  if (found.length > 0 || (run.error === undefined && run.status === 0)) {
    return found;
  }
  return [
    checkFailed(relative(root, tsconfig), run.error?.message ?? (run.stderr || run.stdout || '')),
  ];
});

const text = report(errors);
if (text !== undefined) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { additionalContext: text, hookEventName: 'PostToolUse' },
    }),
  );
}
