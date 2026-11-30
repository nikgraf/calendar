import { type ListedPlace, nameKey } from './placeIndex.ts';

/**
 * A place list out of OpenStreetMap, as the Overpass API answers in its
 * CSV form (README → Place index): tab-separated, a header line, the
 * columns `@type @id @lat @lon`, the names (`name`, `name:de`,
 * `name:en`, `alt_name`, `short_name`, `official_name`) and one column
 * per tag key that says what a thing is. Every name a thing has is a
 * line of the list (a station is said by its short name too), with the
 * first of its kind tags as its kind.
 */

/** A thing's names, in the columns that hold them; several in one are cut at `;`. */
const NAME_COLUMNS = ['name', 'name:de', 'name:en', 'alt_name', 'short_name', 'official_name'];

/**
 * The tag keys that say what a thing is, the ones a person says a place
 * by first: a café that is also a building is a café.
 */
const KIND_COLUMNS = [
  'amenity',
  'shop',
  'tourism',
  'leisure',
  'historic',
  'railway',
  'public_transport',
  'aeroway',
  'place',
  'natural',
  'office',
  'craft',
  'highway',
  'man_made',
  'landuse',
  'building',
];

/**
 * Things of one name in one square of this many degrees (about a
 * kilometre) are one line: a street's segments, a stop's platforms. A
 * street and what is not one are kept apart, so a stop called like its
 * street does not cost the street its line: the index keeps the nearest
 * place and the nearest street of a name (`buildIndex`), and this keeps
 * the file small.
 */
const SAME_NAME_DEGREES = 0.01;

export interface SourceResult {
  readonly places: ReadonlyArray<ListedPlace>;
  /** Lines that were no thing with a name, coordinates and a kind. */
  readonly skipped: number;
}

/**
 * The list one or more Overpass answers hold: a line per name of each
 * thing that has coordinates and a kind, one per name and square of the
 * map for its streets and one for everything else (the first met stays).
 */
export const listFromOverpass = (answers: ReadonlyArray<string>): SourceResult => {
  const places: Array<ListedPlace> = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const answer of answers) {
    const [header = '', ...lines] = answer.split('\n');
    const columns = header.split('\t').map((column) => column.trim());
    const at = (column: string): number => columns.indexOf(column);
    const lat = at('@lat');
    const lng = at('@lon');
    if (lat === -1 || lng === -1 || at('name') === -1) {
      throw new Error(
        'an Overpass answer begins with a header line that names @lat, @lon and name',
      );
    }
    for (const line of lines) {
      if (line.trim() === '') {
        continue;
      }
      const cells = line.split('\t');
      const cell = (column: string): string => cells[at(column)]?.trim() ?? '';
      const kindKey = KIND_COLUMNS.find((column) => cell(column) !== '');
      const where = { lat: Number(cells[lat]), lng: Number(cells[lng]) };
      // An empty cell is no coordinate: Number('') is 0.
      const placed =
        (cells[lat] ?? '').trim() !== '' &&
        (cells[lng] ?? '').trim() !== '' &&
        Number.isFinite(where.lat) &&
        Number.isFinite(where.lng);
      const names = [
        ...new Set(
          NAME_COLUMNS.flatMap((column) => cell(column).split(';'))
            .map((name) => name.trim())
            .filter((name) => name !== ''),
        ),
      ];
      if (cells.length !== columns.length || kindKey === undefined || !placed) {
        skipped += 1;
        continue;
      }
      for (const name of names) {
        const key = [
          nameKey(name),
          kindKey === 'highway' ? 'street' : 'place',
          Math.round(where.lat / SAME_NAME_DEGREES),
          Math.round(where.lng / SAME_NAME_DEGREES),
        ].join('|');
        if (nameKey(name) !== '' && !seen.has(key)) {
          seen.add(key);
          places.push({ kind: `${kindKey}=${cell(kindKey)}`, ...where, name });
        }
      }
    }
  }
  return { places, skipped };
};
