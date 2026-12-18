import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

// A workflow job that checks out `scripts/` alone runs its scripts with
// nothing else of the repo there: an import that leaves `scripts/` fails
// before the script starts. For `PR complete` that is a missing status; for
// the release classifier, which reads a failure as "no production build",
// a release that silently never ships.

const root = resolve(import.meta.dirname, '..');
const workflows = join(root, '.github/workflows');

/** Each job of a workflow, by name, as its lines. */
const jobsOf = (text: string): Map<string, string> => {
  const jobs = new Map<string, string>();
  let name: string | undefined;
  for (const line of text.split('\n')) {
    const header = /^ {2}([\w-]+):\s*$/.exec(line);
    if (header) {
      name = header[1];
    }
    if (name !== undefined) {
      jobs.set(name, `${jobs.get(name) ?? ''}${line}\n`);
    }
  }
  return jobs;
};

/** The scripts the sparse jobs run: `node scripts/<file>`. */
const sparseScripts = (): ReadonlyArray<string> =>
  readdirSync(workflows)
    .filter((file) => file.endsWith('.yml'))
    .flatMap((file) =>
      [...jobsOf(readFileSync(join(workflows, file), 'utf8')).values()]
        .filter((job) => /sparse-checkout:\s*scripts\s*$/m.test(job))
        .flatMap((job) => [...job.matchAll(/node (scripts\/[\w./-]+\.(?:ts|mjs))/g)])
        .flatMap(([, path]) => (path === undefined ? [] : [path])),
    );

/** Every file a script reaches through relative imports, itself included. */
const reached = (entry: string): ReadonlySet<string> => {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    const source = readFileSync(join(root, file), 'utf8');
    for (const [, specifier] of source.matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
      if (specifier !== undefined) {
        visit(relative(root, resolve(root, dirname(file), specifier)));
      }
    }
  };
  visit(entry);
  return seen;
};

describe('scripts run from a checkout of scripts/ alone', () => {
  it('finds the jobs that run them', () => {
    expect(sparseScripts()).toEqual(
      expect.arrayContaining(['scripts/check-pr-complete.ts', 'scripts/desktop-release.ts']),
    );
  });

  it.each(sparseScripts())('%s imports nothing outside scripts/', (script) => {
    expect([...reached(script)].filter((file) => !file.startsWith('scripts/'))).toEqual([]);
  });
});
