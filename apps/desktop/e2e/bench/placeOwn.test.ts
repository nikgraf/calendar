import { GeoLocation, type PlaceCandidate, preselectedPlace } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { ownHits, ownIndex, withOwn } from './placeOwn.ts';

const NEAR = { lat: 48.2082, lng: 16.3738 };
const index = ownIndex(['Praterstern', 'Stephansplatz', 'Kahlenberg', 'Coffee Hawelka'], NEAR);

const candidate = (
  name: string,
  { alternative, match = 'exact', source = 'mapkit' }: Partial<PlaceCandidate> = {},
): PlaceCandidate => ({
  ...(alternative === undefined ? {} : { alternative }),
  geo: new GeoLocation({ lat: 48.3, lng: 16.4, name, source: name }),
  match,
  source,
});

const names = (candidates: ReadonlyArray<PlaceCandidate>): ReadonlyArray<string> =>
  candidates.map((entry) => entry.geo.name ?? entry.geo.source);

describe('withOwn', () => {
  it('takes an own place the words are but for a letter', () => {
    const merged = withOwn([], ownHits(index, ['Stephansplats']));
    expect(names(merged)[0]).toBe('Stephansplatz');
    expect(preselectedPlace(merged)?.geo.source).toBe('Stephansplatz');
  });

  it('takes it before a place MapKit took, which stays offered', () => {
    const merged = withOwn([candidate('Stephansplats Imbiss')], ownHits(index, ['Stephansplats']));
    expect(names(merged)).toEqual(['Stephansplatz', 'Stephansplats Imbiss']);
    expect(preselectedPlace(merged)?.source).toBe('history');
  });

  it('only offers an own place that is less alike, after a place MapKit took', () => {
    const hits = ownHits(index, ['Bratestern']);
    expect(hits[0]?.place.name).toBe('Praterstern');
    expect(hits[0]?.score).toBeLessThan(0.9);
    const taken = candidate('Bratestern Bar');
    expect(names(withOwn([taken], hits)).slice(0, 2)).toEqual(['Bratestern Bar', 'Praterstern']);
    expect(preselectedPlace(withOwn([taken], hits))).toBe(taken);
    // Nothing taken: the own place stands first and is still not taken.
    const offered = withOwn([candidate('Somewhere', { match: 'search' })], hits);
    expect(names(offered)[0]).toBe('Praterstern');
    expect(preselectedPlace(offered)).toBeUndefined();
  });

  it('leaves a past place the app took, and words that resemble no own place', () => {
    const past = [candidate('Kahlenberg', { match: 'phonetic', source: 'history' })];
    expect(withOwn(past, ownHits(index, ['Kalgenberg']))).toBe(past);
    const found = [candidate('Zoo')];
    expect(withOwn(found, ownHits(index, ['Zoo']))).toBe(found);
  });

  it('lists a place once that the lookup offered already', () => {
    const merged = withOwn(
      [
        candidate('Praterstern', {
          alternative: 'Praterstern',
          match: 'phonetic',
          source: 'history',
        }),
      ],
      ownHits(index, ['Bratestern', 'Praterstern']),
    );
    expect(names(merged).filter((name) => name === 'Praterstern')).toHaveLength(1);
  });
});
