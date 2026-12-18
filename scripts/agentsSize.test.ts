import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

/**
 * Codex reads only the first 32 KiB of `AGENTS.md` (`project_doc_max_bytes`'
 * default) and drops the rest without a word, so a longer file loses its
 * last sections for every Codex session and review round. The cap leaves a
 * margin below that; past it, move a rule's detail into the doc it belongs
 * to (AGENTS.md → Deep docs) instead of raising the number.
 */
const CAP_BYTES = 30 * 1024;

describe('AGENTS.md', () => {
  it('fits in what Codex reads, with a margin', () => {
    const bytes = readFileSync(join(import.meta.dirname, '..', 'AGENTS.md')).byteLength;
    expect(bytes, `AGENTS.md is ${bytes} bytes; the cap is ${CAP_BYTES}`).toBeLessThanOrEqual(
      CAP_BYTES,
    );
  });
});
