import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

// A tag like `@v7` is a pointer its owner can move, so whoever controls the
// action's repository controls what CI runs with this repo's secrets. Every
// action outside the repo is pinned to a full commit SHA, with its release
// in a trailing comment: Dependabot (`.github/dependabot.yml`) moves both.

const workflows = resolve(import.meta.dirname, '..', '.github/workflows');

/** Each `uses:` of a workflow that names an action outside this repo. */
const remoteUses = (): ReadonlyArray<string> =>
  readdirSync(workflows)
    .filter((file) => file.endsWith('.yml'))
    .flatMap((file) =>
      [...readFileSync(join(workflows, file), 'utf8').matchAll(/^\s*(?:-\s+)?uses:\s*(.+)$/gm)]
        .flatMap(([, value]) => (value === undefined ? [] : [value.trim()]))
        .filter((value) => !value.startsWith('./'))
        .map((value) => `${file}: ${value}`),
    );

describe('GitHub Actions', () => {
  it('finds the workflows’ actions', () => {
    expect(remoteUses().length).toBeGreaterThan(0);
  });

  it('pins every action outside the repo to a commit, with its release beside it', () => {
    const pin = /: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;
    expect(remoteUses().filter((use) => !pin.test(use))).toEqual([]);
  });
});
