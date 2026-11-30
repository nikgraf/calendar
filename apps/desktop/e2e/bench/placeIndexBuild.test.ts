import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { parsePlaceList } from './placeIndex.ts';

const SCRIPT = join(import.meta.dirname, 'placeIndexBuild.ts');

/** The script as it is run by hand: under plain node, which loads no bundler's module graph. */
const run = (args: ReadonlyArray<string>): string =>
  execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: 'pipe' });

describe('placeIndexBuild.ts', () => {
  it('runs under node and writes the list of the answers it is given', () => {
    const dir = mkdtempSync(join(tmpdir(), 'place-index-build-'));
    try {
      const answer = join(dir, 'answer.tsv');
      const towns = join(dir, 'towns.tsv');
      const out = join(dir, 'list.tsv');
      writeFileSync(
        answer,
        [
          '@type\t@id\t@lat\t@lon\tname\tamenity\thighway',
          'node\t1\t48.2068\t16.3799\tCafé Prückel\tcafe\t',
          'way\t2\t48.2085\t16.376\tWollzeile\t\tresidential',
          'node\t3\t48.2\t16.3\tA sign\t\t',
        ].join('\n'),
      );
      writeFileSync(
        towns,
        '@type\t@id\t@lat\t@lon\tname\tplace\nnode\t4\t48.2\t15.63\tSt. Pölten\tcity\n',
      );
      const said = run([out, answer, towns]);
      expect(said).toContain('3 lines, 3 names');
      expect(said).toContain('1 lines skipped');
      expect(parsePlaceList(readFileSync(out, 'utf8'))).toEqual([
        { kind: 'amenity=cafe', lat: 48.2068, lng: 16.3799, name: 'Café Prückel' },
        { kind: 'highway=residential', lat: 48.2085, lng: 16.376, name: 'Wollzeile' },
        { kind: 'place=city', lat: 48.2, lng: 15.63, name: 'St. Pölten' },
      ]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it('says how it is used when it is given no answers, and writes nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'place-index-build-'));
    try {
      const out = join(dir, 'list.tsv');
      let failure: { status?: number | null; stderr?: string } | undefined;
      try {
        run([out]);
      } catch (error) {
        failure = error as { status?: number | null; stderr?: string };
      }
      expect(failure?.status).toBe(2);
      expect(failure?.stderr).toContain('usage: node apps/desktop/e2e/bench/placeIndexBuild.ts');
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
