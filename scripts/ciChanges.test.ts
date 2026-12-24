import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';

// Which macOS jobs a change needs is decided by a shell step in ci.yml (the
// `changes` job). These tests run that step as it stands in the file, with a
// `gh` that lists the changed files.

const workflow = readFileSync(
  join(resolve(import.meta.dirname, '..'), '.github/workflows/ci.yml'),
  'utf8',
);

/** The step's script, with the expressions GitHub fills in for a pull request. */
const script = (
  /^ {6}- id: classify\n(?:.*\n)*? {8}run: \|\n((?: {10}.*\n|\n)+)/m.exec(workflow)?.[1] ?? ''
)
  .replaceAll(/^ {10}/gm, '')
  .replaceAll('${{ github.event_name }}', 'pull_request')
  .replaceAll('${{ github.event.number }}', '1');

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
});

afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

/** The step's outputs for a pull request that changes `files`. */
const classify = (...files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const output = join(dir, 'output');
  writeFileSync(join(dir, 'files'), files.map((file) => `${file}\n`).join(''));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\ncat '${join(dir, 'files')}'\n`, { mode: 0o755 });
  writeFileSync(output, '');
  // Actions runs a step without a `shell:` as `bash -e`.
  const result = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_OUTPUT: output,
      PATH: `${dir}:${process.env['PATH'] ?? ''}`,
      REPO: 'example/repo',
    },
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return readFileSync(output, 'utf8').trim().split('\n');
};

const BOTH = ['desktop=true', 'ios=true'];
const DESKTOP = ['desktop=true', 'ios=false'];
const IOS = ['desktop=false', 'ios=true'];
const NEITHER = ['desktop=false', 'ios=false'];

describe('the changes job', () => {
  it('runs neither app’s jobs for docs and the website, its workflow included', () => {
    expect(classify('README.md', 'docs/decisions.md', 'docs/images/flow.png')).toEqual(NEITHER);
    expect(classify('.github/workflows/website.yml')).toEqual(NEITHER);
    expect(
      classify('.github/workflows/website.yml', 'apps/web/wrangler.jsonc', 'docs/distribution.md'),
    ).toEqual(NEITHER);
  });

  it('runs both for every other workflow, and for a name that only looks like the website’s', () => {
    expect(classify('.github/workflows/ci.yml')).toEqual(BOTH);
    expect(classify('.github/workflows/gate.yml', '.github/workflows/website.yml')).toEqual(BOTH);
    expect(classify('.github/workflows/website.yml.sh')).toEqual(BOTH);
    expect(classify('scripts/.github/workflows/website.yml')).toEqual(BOTH);
  });

  it('runs one app’s jobs for that app’s code beside the website’s workflow', () => {
    expect(classify('.github/workflows/website.yml', 'apps/desktop/main.ts')).toEqual(DESKTOP);
    expect(classify('.github/workflows/website.yml', 'packages/agent/src/index.ts')).toEqual(
      DESKTOP,
    );
    expect(classify('.github/workflows/website.yml', 'apps/ios/app.config.js')).toEqual(IOS);
  });

  it('runs both for shared code, the brand images of the iPhone app and an empty list', () => {
    expect(classify('packages/core/src/index.ts')).toEqual(BOTH);
    expect(classify('apps/ios/assets/icon.png')).toEqual(BOTH);
    expect(classify()).toEqual(BOTH);
  });
});
