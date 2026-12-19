import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

// Node runs the iOS live sidecar as-is (type stripping), with every module
// it imports. A workspace barrel among them stops it before it starts: core's
// pulls in jsonc-parser, whose ESM build has imports without extensions.
describe('google-live-scratch.ts', () => {
  it('starts under plain Node', () => {
    const run = spawnSync(process.execPath, [join(import.meta.dirname, 'google-live-scratch.ts')], {
      encoding: 'utf8',
    });
    expect(run.stderr).toContain('usage: google-live-scratch.ts');
    expect(run.status).toBe(2);
  });
});
