import { describe, expect, it } from 'vite-plus/test';
import { checkFailed, errorLines, patchedFiles, projectOf, report } from './editDiagnostics.ts';

const ROOT = '/repo';

describe('patchedFiles', () => {
  it('lists the files a patch adds, updates, moves or deletes, once each', () => {
    // The shape Codex's hook input carries in `tool_input.command`.
    const patch = [
      '*** Begin Patch',
      '*** Update File: packages/sync/src/a.ts',
      '@@',
      '-  return 1;',
      '+  return 2;',
      '*** Add File: /repo/packages/core/src/b.ts',
      '+export const b = 1;',
      '*** Delete File: packages/core/src/gone.ts',
      '*** Update File: packages/sync/src/old.ts',
      '*** Move to: packages/sync/src/new.ts',
      '*** Update File: packages/sync/src/a.ts',
      '*** End Patch',
    ].join('\n');
    expect(patchedFiles(patch, ROOT)).toEqual([
      '/repo/packages/sync/src/a.ts',
      '/repo/packages/core/src/b.ts',
      '/repo/packages/core/src/gone.ts',
      '/repo/packages/sync/src/old.ts',
      '/repo/packages/sync/src/new.ts',
    ]);
  });
});

describe('projectOf', () => {
  const tsconfigs = new Set(['/repo/tsconfig.json', '/repo/packages/sync/tsconfig.json']);
  const isFile = (path: string) => tsconfigs.has(path);

  it('is the nearest tsconfig.json above a TypeScript file', () => {
    expect(projectOf('/repo/packages/sync/src/deep/a.ts', ROOT, isFile)).toBe(
      '/repo/packages/sync/tsconfig.json',
    );
    expect(projectOf('/repo/scripts/x.ts', ROOT, isFile)).toBe('/repo/tsconfig.json');
    expect(projectOf('/repo/packages/sync/src/view.tsx', ROOT, isFile)).toBe(
      '/repo/packages/sync/tsconfig.json',
    );
  });

  it('is none for other files and for files outside the repository', () => {
    expect(projectOf('/repo/packages/sync/README.md', ROOT, isFile)).toBeUndefined();
    expect(projectOf('/elsewhere/a.ts', ROOT, isFile)).toBeUndefined();
    expect(projectOf('/repo-other/a.ts', ROOT, isFile)).toBeUndefined();
  });
});

describe('errorLines', () => {
  it('keeps the errors, with paths from the repository root', () => {
    const output = [
      "src/a.ts(3,14): error TS2322: Type 'string' is not assignable to type 'number'.",
      'src/a.ts(5,3): error TS377001: This Effect value is neither yielded nor used in an assignment. effect(floatingEffect)',
      '',
      'Found 2 errors in the same file, starting at: src/a.ts:3',
    ].join('\n');
    expect(errorLines(output, '/repo/packages/sync', ROOT)).toEqual([
      "packages/sync/src/a.ts(3,14): error TS2322: Type 'string' is not assignable to type 'number'.",
      'packages/sync/src/a.ts(5,3): error TS377001: This Effect value is neither yielded nor used in an assignment. effect(floatingEffect)',
    ]);
  });
});

describe('report', () => {
  it('says nothing when there is nothing to fix', () => {
    expect(report([])).toBeUndefined();
  });

  it('lists each error once, under a line that says which checks fail on it', () => {
    const line = 'packages/sync/src/a.ts(5,3): error TS377001: …';
    expect(report([line, line])).toBe(
      `After this patch, the type checker with the Effect rules (\`pnpm check\` and \`pnpm typecheck\` fail on its errors) reports:\n${line}`,
    );
  });
});

describe('checkFailed', () => {
  it('tells the model the check did not run, with the start of what it said', () => {
    expect(
      checkFailed(
        'packages/sync/tsconfig.json',
        'Error: Unable to resolve @effect/tsgo-darwin-arm64\n  at x\n',
      ),
    ).toBe(
      'packages/sync/tsconfig.json: the check could not run (Error: Unable to resolve @effect/tsgo-darwin-arm64   at x)',
    );
    expect(checkFailed('tsconfig.json', '')).toBe(
      'tsconfig.json: the check could not run (no output)',
    );
  });
});
