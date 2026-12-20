import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { effectFiles } from './lint/effectFiles.ts';

const root = join(import.meta.dirname, '..');

/** An import from React that names an effect hook, in one line or several. */
const EFFECT_IMPORT =
  /import\s[^;]*\{[^}]*\buse(?:Insertion|Layout)?Effect\b[^}]*\}\s*from 'react';/;

describe('the files that may use an effect', () => {
  it('all still do: one that lost its last effect, or went, leaves the list', () => {
    const done = effectFiles.filter(
      (file) =>
        !existsSync(join(root, file)) ||
        !EFFECT_IMPORT.test(readFileSync(join(root, file), 'utf8')),
    );
    expect(done).toEqual([]);
  });

  it('are named once each, in order', () => {
    expect(effectFiles).toEqual([...new Set(effectFiles)].toSorted());
  });
});
