import {
  GeoLocation,
  mergePlaceCandidates,
  type PlaceCandidate,
  preselectedPlace,
} from '@calendar/core';
import { buildIndex, type IndexHit, type PlaceIndex, rankIndex } from './placeIndex.ts';

/**
 * The user's own places held against the words by the place index's
 * ranking (`rankIndex`: letters and sound, the words' other readings
 * too), beside the app's own matching of them (`rankPastPlaces`): what a
 * run with the cases' places as past events (MODEL_BENCH_PLACE_HISTORY)
 * records next to each place, so one run says what the app does today
 * for a place the user has been to and what the ranking would add. A
 * measurement: in no app.
 */

/** From this score the place most alike is taken unasked; below it is offered. */
export const OWN_TAKE = 0.9;
/** Own places added per location at most. */
const OWN_ASKED = 3;
/**
 * The scores from which an own place is offered that a run records side by side: the lowest
 * is the ranking's own floor, the highest offers nothing that is not taken.
 */
export const OWN_FLOORS = [0.5, 0.6, 0.7, 0.8, OWN_TAKE] as const;

/** The names as an index, every place at the user's point: no place is nearer. */
export const ownIndex = (
  names: ReadonlyArray<string>,
  near: { readonly lat: number; readonly lng: number },
): PlaceIndex =>
  buildIndex(
    names.map((name) => ({ kind: 'own', lat: near.lat, lng: near.lng, name })),
    near,
  );

/** The own places the words resemble, the most alike first. */
export const ownHits = (index: PlaceIndex, texts: ReadonlyArray<string>): ReadonlyArray<IndexHit> =>
  rankIndex(index, texts, { limit: OWN_ASKED, variant: 'both' });

const ownCandidate = (hit: IndexHit, taken: boolean): PlaceCandidate => ({
  // Marked with the words it was found for, it is offered and never taken (`preselectedPlace`).
  ...(taken ? {} : { alternative: hit.text }),
  geo: new GeoLocation({ lat: hit.place.lat, lng: hit.place.lng, source: hit.place.name }),
  match: 'phonetic',
  source: 'history',
});

/**
 * The lookup's candidates with the own places the ranking found. A past
 * place the app's matching took stands as it is. Else the place most
 * alike is taken from `OWN_TAKE`, before anything MapKit took (a place
 * the user has been to beats a search hit, as in the app); below it the
 * own places are offered from a score of `floor`, after a place MapKit
 * took and before the rest.
 */
export const withOwn = (
  candidates: ReadonlyArray<PlaceCandidate>,
  found: ReadonlyArray<IndexHit>,
  floor = 0,
): ReadonlyArray<PlaceCandidate> => {
  const took = preselectedPlace(candidates);
  const hits = found.filter((hit) => hit.score >= floor);
  const [first] = hits;
  if (took?.source === 'history' || first === undefined) {
    return candidates;
  }
  const sure = first.score >= OWN_TAKE;
  const own = hits.map((hit, at) => ownCandidate(hit, sure && at === 0));
  return mergePlaceCandidates(
    [],
    [...(sure || took === undefined ? [] : [took]), ...own, ...candidates],
  );
};
