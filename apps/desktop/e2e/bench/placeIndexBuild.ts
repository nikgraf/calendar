import { readFileSync, writeFileSync } from 'node:fs';
import { formatPlaceList, nameKey } from './placeIndex.ts';
import { listFromOverpass } from './placeIndexSource.ts';

/**
 * Writes the place list the bench asks (`MODEL_BENCH_PLACE_INDEX`) from
 * answers of the Overpass API saved as files (README → Place index says
 * the query, the licence and that nothing is fetched without Nik's yes):
 *
 *   node apps/desktop/e2e/bench/placeIndexBuild.ts <list.tsv> <overpass-answer.tsv>...
 *
 * The list and the answers stay outside the repo: they are
 * OpenStreetMap's data (ODbL), not this repo's.
 */

const [out, ...sources] = process.argv.slice(2);

if (out === undefined || sources.length === 0) {
  process.stderr.write(
    'usage: node apps/desktop/e2e/bench/placeIndexBuild.ts <list.tsv> <overpass-answer.tsv>...\n',
  );
  process.exitCode = 2;
} else {
  const { places, skipped } = listFromOverpass(sources.map((path) => readFileSync(path, 'utf8')));
  const text = formatPlaceList(places);
  writeFileSync(out, text);
  const names = new Set(places.map((place) => nameKey(place.name))).size;
  process.stdout.write(
    `${String(places.length)} lines, ${String(names)} names, ${String(Buffer.byteLength(text))} bytes → ${out} (${String(skipped)} lines skipped: no kind or no coordinates)\n`,
  );
}
