/**
 * What Codex's `PostToolUse` hook (`.codex/hooks.json`) tells the model
 * after an `apply_patch`: the type errors and the Effect rules' errors
 * (the `@effect/language-service` plugin in `tsconfig.base.json`, the
 * lint's Effect rules) in the projects the patch touched, as the
 * Effect-patched `tsc` reports them. Codex has no language server; this is
 * what Claude Code gets from `.claude/skills/effect-language-service/`
 * after each edit, from a cold check (about a second or two a project).
 *
 * The CLI is `scripts/effect-diagnostics-hook.ts`; this module is pure so
 * the gate tests it.
 */
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * The files an `apply_patch` adds, changes, moves or deletes, as absolute
 * paths: a deleted file's project is checked too, for what imported it.
 */
export const patchedFiles = (patch: string, cwd: string): ReadonlyArray<string> => {
  const files = [
    ...patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to|Delete File): (.+)$/gm),
  ].map(([, path = '']) => {
    const trimmed = path.trim();
    return isAbsolute(trimmed) ? trimmed : resolve(cwd, trimmed);
  });
  return [...new Set(files)];
};

const CHECKED = /\.(?:[cm]?tsx?)$/;

/**
 * The tsconfig.json that checks a file: the nearest one above it inside
 * the repository, if the file is TypeScript under it.
 */
export const projectOf = (
  file: string,
  root: string,
  isFile: (path: string) => boolean,
): string | undefined => {
  if (!CHECKED.test(file) || relative(root, file).startsWith('..')) {
    return;
  }
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const tsconfig = join(folder, 'tsconfig.json');
    if (isFile(tsconfig)) {
      return tsconfig;
    }
    if (folder === root || !folder.startsWith(root + sep)) {
      return;
    }
  }
};

/** A diagnostic line of `tsc`'s output: `path(line,column): error TS…: message`. */
const DIAGNOSTIC = /^(.+?)\(\d+,\d+\): error /;

/**
 * The errors of one project's `tsc` run, as lines with paths from the
 * repository root. The gate keeps main free of them, so each one is the
 * edit's (or another unfinished change's), wherever it is.
 */
export const errorLines = (output: string, projectFolder: string, root: string) =>
  output
    .split('\n')
    .filter((line) => DIAGNOSTIC.test(line))
    .map((line) => {
      const path = DIAGNOSTIC.exec(line)?.[1] ?? '';
      const fromRoot = relative(root, resolve(projectFolder, path));
      return `${fromRoot}${line.slice(path.length)}`;
    });

/** The text the model reads after the patch, or nothing when there is nothing to fix. */
export const report = (errors: ReadonlyArray<string>): string | undefined => {
  if (errors.length === 0) {
    return;
  }
  const unique = [...new Set(errors)];
  return [
    'After this patch, the type checker with the Effect rules (`pnpm check` and `pnpm typecheck` fail on its errors) reports:',
    ...unique,
  ].join('\n');
};

/**
 * What the model reads when a project's check ran into trouble instead of
 * finding errors (the compiler missing or crashing): never silence, which
 * would read as a clean patch.
 */
export const checkFailed = (tsconfig: string, detail: string): string =>
  `${tsconfig}: the check could not run (${detail.trim().split('\n').slice(0, 5).join(' ').slice(0, 400) || 'no output'})`;
