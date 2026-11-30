import { describe, expect, it } from 'vite-plus/test';
import { listFromOverpass } from './placeIndexSource.ts';

const HEADER = [
  '@type',
  '@id',
  '@lat',
  '@lon',
  'name',
  'name:en',
  'alt_name',
  'amenity',
  'railway',
  'highway',
  'building',
].join('\t');

const row = (cells: Readonly<Record<string, string>>): string =>
  HEADER.split('\t')
    .map((column) => cells[column] ?? '')
    .join('\t');

const answer = (...rows: ReadonlyArray<string>): string => `${[HEADER, ...rows].join('\n')}\n`;

describe('listFromOverpass', () => {
  it('lists a thing under each of its names, with its first kind', () => {
    const { places, skipped } = listFromOverpass([
      answer(
        row({
          '@lat': '48.1851',
          '@lon': '16.3761',
          alt_name: 'Hauptbahnhof Wien;Wien Hbf',
          building: 'train_station',
          name: 'Wien Hauptbahnhof',
          'name:en': 'Vienna Central Station',
          railway: 'station',
        }),
      ),
    ]);
    expect(skipped).toBe(0);
    expect(places.map((place) => place.name)).toEqual([
      'Wien Hauptbahnhof',
      'Vienna Central Station',
      'Hauptbahnhof Wien',
      'Wien Hbf',
    ]);
    expect(places.every((place) => place.kind === 'railway=station')).toBe(true);
    expect(places[0]).toMatchObject({ lat: 48.1851, lng: 16.3761 });
  });

  it('keeps one line per name in a square of the map and one per square it is in', () => {
    const { places } = listFromOverpass([
      answer(
        row({ '@lat': '48.2082', '@lon': '16.3738', highway: 'residential', name: 'Wollzeile' }),
        row({ '@lat': '48.2085', '@lon': '16.3742', highway: 'residential', name: 'Wollzeile' }),
        row({ '@lat': '48.2082', '@lon': '16.3738', amenity: 'cafe', name: 'Anker' }),
        row({ '@lat': '48.2500', '@lon': '16.4500', amenity: 'cafe', name: 'Anker' }),
      ),
    ]);
    expect(places.map((place) => place.name)).toEqual(['Wollzeile', 'Anker', 'Anker']);
  });

  it('keeps a street beside a stop of its name in the same square', () => {
    // Overpass lists nodes before ways: the stop is met first.
    const { places } = listFromOverpass([
      answer(
        row({ '@lat': '48.2082', '@lon': '16.3738', name: 'Rettichgasse', railway: 'tram_stop' }),
        row({ '@lat': '48.2083', '@lon': '16.3739', name: 'Rettichgasse', railway: 'tram_stop' }),
        row({ '@lat': '48.2084', '@lon': '16.3740', highway: 'residential', name: 'Rettichgasse' }),
        row({ '@lat': '48.2085', '@lon': '16.3741', highway: 'residential', name: 'Rettichgasse' }),
      ),
    ]);
    expect(places.map((place) => place.kind)).toEqual(['railway=tram_stop', 'highway=residential']);
  });

  it('skips what has no kind, no coordinates or the wrong number of cells, and counts it', () => {
    const { places, skipped } = listFromOverpass([
      answer(
        row({ '@lat': '48.2', '@lon': '16.3', name: 'A sign with a name' }),
        row({ amenity: 'cafe', name: 'Nowhere' }),
        'way\t1\t48.2\t16.3\tToo few cells',
        row({ '@lat': '48.2', '@lon': '16.3', amenity: 'cafe', name: 'Café Sperl' }),
      ),
    ]);
    expect(places.map((place) => place.name)).toEqual(['Café Sperl']);
    expect(skipped).toBe(3);
  });

  it('reads several answers into one list, each by its own columns', () => {
    const towns = [
      '@type\t@id\t@lat\t@lon\tname\tplace',
      'node\t1\t48.14\t11.58\tMünchen\tcity',
    ].join('\n');
    const { places } = listFromOverpass([
      answer(row({ '@lat': '48.2', '@lon': '16.3', amenity: 'cafe', name: 'Café Sperl' })),
      towns,
    ]);
    expect(places.map((place) => `${place.name} ${place.kind}`)).toEqual([
      'Café Sperl amenity=cafe',
      'München place=city',
    ]);
  });

  it('refuses a file that is no Overpass answer', () => {
    expect(() => listFromOverpass(['<html>rate limited</html>'])).toThrow(/header line/);
  });
});
