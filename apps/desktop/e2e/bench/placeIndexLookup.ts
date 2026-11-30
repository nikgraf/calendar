import { mergePlaceCandidates, type PlaceCandidate, preselectedPlace } from '@calendar/core';
import {
  INDEX_VARIANTS,
  type IndexHit,
  type IndexVariant,
  type PlaceIndex,
  rankIndex,
} from './placeIndex.ts';
import type { PlaceLookup } from './placeLookup.ts';
import { isPlaceMeant, type ListedName } from './places.ts';

/**
 * A list of names as a third source of the place lookup, beside the
 * user's past places and MapKit's search: the names the words resemble
 * (`rankIndex`), each asked of MapKit as it is written, so what is
 * offered is a place of MapKit's like any other. Asked where the lookup
 * took nothing: a place the words name is not second-guessed (a run may
 * ask it always, and then offers its names after the place taken).
 */

/** Names asked of MapKit per location at most: each is a search. */
export const LISTED_ASKED = 3;

export interface ListedOptions {
  /**
   * The list is asked where the lookup took a place too: its names are
   * then offered after that place, which stays taken. Without it the list
   * is asked only where the lookup took nothing.
   */
  readonly always: boolean;
  /**
   * The score from which the first name is taken unasked, where MapKit
   * has it and the lookup took nothing; without one a listed name is
   * offered and never taken.
   */
  readonly take?: number | undefined;
  readonly variant: IndexVariant;
}

/** In place of a file: the names the cases themselves give for their places. */
export const CASES_LIST = 'cases';

/**
 * The list a run names and how it is asked: MODEL_BENCH_PLACE_INDEX its
 * file (or `cases`), MODEL_BENCH_PLACE_INDEX_VARIANT how the words are held against a
 * name (`both` without it), MODEL_BENCH_PLACE_INDEX_TAKE the score from
 * which the first name is taken, MODEL_BENCH_PLACE_INDEX_ASK=always
 * that it is asked where the lookup took a place too. None when no list
 * is named; a variant, a score or a way of asking that is none stops the
 * run rather than run as another.
 */
export const listedOptionsOf = (
  env: Readonly<Record<string, string | undefined>>,
): (ListedOptions & { readonly path: string }) | undefined => {
  const path = env['MODEL_BENCH_PLACE_INDEX']?.trim();
  if (path === undefined || path === '') {
    return undefined;
  }
  const variant = env['MODEL_BENCH_PLACE_INDEX_VARIANT']?.trim() || 'both';
  if (!(INDEX_VARIANTS as ReadonlyArray<string>).includes(variant)) {
    throw new Error(
      `MODEL_BENCH_PLACE_INDEX_VARIANT is no variant "${variant}": ${INDEX_VARIANTS.join(', ')}`,
    );
  }
  const asked = env['MODEL_BENCH_PLACE_INDEX_TAKE']?.trim();
  const take = asked === undefined || asked === '' ? undefined : Number(asked);
  if (take !== undefined && !(take > 0 && take <= 1)) {
    throw new Error(`MODEL_BENCH_PLACE_INDEX_TAKE is a score above 0, up to 1: "${asked ?? ''}"`);
  }
  const ask = env['MODEL_BENCH_PLACE_INDEX_ASK']?.trim() || 'untaken';
  if (ask !== 'always' && ask !== 'untaken') {
    throw new Error(`MODEL_BENCH_PLACE_INDEX_ASK is "always" or "untaken": "${ask}"`);
  }
  return { always: ask === 'always', path, take, variant: variant as IndexVariant };
};

/** What MapKit has under each name, by what was asked: a name asked twice is one search. */
export type NamedCache = Map<
  string,
  Promise<{
    readonly candidates: ReadonlyArray<PlaceCandidate>;
    readonly failures: ReadonlyArray<string>;
  }>
>;

/** A run's list: its names as asked, how, and what MapKit said of each so far. */
export interface Listed {
  readonly cache: NamedCache;
  readonly index: PlaceIndex;
  readonly options: ListedOptions;
}

/**
 * The candidates a list adds to a lookup's, and what became of each
 * name: MapKit's best place under it, marked as another reading of the
 * words (offered, never taken) unless it is the first and alike enough
 * to take.
 */
export const listedCandidates = async (
  hits: ReadonlyArray<IndexHit>,
  named: (query: string) => Promise<{
    readonly candidates: ReadonlyArray<PlaceCandidate>;
    readonly failures: ReadonlyArray<string>;
  }>,
  { names, take }: { readonly names: ReadonlyArray<string>; readonly take: number | undefined },
): Promise<{
  readonly candidates: ReadonlyArray<PlaceCandidate>;
  readonly failures: ReadonlyArray<string>;
  readonly listed: ReadonlyArray<ListedName>;
}> => {
  const candidates: Array<PlaceCandidate> = [];
  const failures: Array<string> = [];
  const listed: Array<ListedName> = [];
  for (const [at, hit] of hits.entries()) {
    const answer = await named(hit.query);
    failures.push(...answer.failures);
    const [place] = answer.candidates;
    // Only the first can be taken, and only when nothing better stands before it.
    const taken = place !== undefined && at === 0 && take !== undefined && hit.score >= take;
    if (place !== undefined) {
      candidates.push(taken ? place : { ...place, alternative: hit.place.name });
    }
    listed.push({
      ...(place === undefined ? {} : { found: place.geo.name ?? place.geo.source }),
      meant: place !== undefined && isPlaceMeant(place, names),
      name: hit.place.name,
      query: hit.query,
      score: hit.score,
      taken,
      text: hit.text,
    });
  }
  return { candidates, failures, listed };
};

/**
 * The lookup's candidates with a list's before them, each place once: a
 * name the list found is the likelier guess where the words as written
 * and their other readings named nothing that was taken. A place the
 * lookup took stays first and taken, the list's right after it.
 */
export const withListed = (
  candidates: ReadonlyArray<PlaceCandidate>,
  listed: ReadonlyArray<PlaceCandidate>,
): ReadonlyArray<PlaceCandidate> => {
  const took = preselectedPlace(candidates);
  // Merged from nothing, so each is held against all before it: the place taken and a listed
  // name that is it, or two listed names MapKit answers with one place, are one place.
  return mergePlaceCandidates(
    [],
    [...(took === undefined ? [] : [took]), ...listed, ...candidates],
  );
};

/** A lookup's answer, with the names a list gave where one was asked. */
export interface ListedAnswer {
  readonly candidates: ReadonlyArray<PlaceCandidate>;
  readonly failures: ReadonlyArray<string>;
  readonly listed?: ReadonlyArray<ListedName> | undefined;
}

/**
 * A lookup's answer with the list asked too, where it took nothing:
 * `texts` is the location and the hearing's other readings of it.
 */
export const askListed = async (
  answer: {
    readonly candidates: ReadonlyArray<PlaceCandidate>;
    readonly failures: ReadonlyArray<string>;
  },
  {
    cache,
    index,
    names,
    near,
    options,
    places,
    texts,
  }: {
    readonly cache: NamedCache;
    readonly index: PlaceIndex;
    /** The case's names for the place meant: only the report reads them. */
    readonly names: ReadonlyArray<string>;
    readonly near: string;
    readonly options: ListedOptions;
    readonly places: PlaceLookup;
    readonly texts: ReadonlyArray<string>;
  },
): Promise<ListedAnswer> => {
  const took = preselectedPlace(answer.candidates);
  if (took !== undefined && !options.always) {
    return answer;
  }
  const hits = rankIndex(index, texts, { limit: LISTED_ASKED, variant: options.variant });
  const named = (query: string) => {
    let waiting = cache.get(query);
    if (waiting === undefined) {
      waiting = places.named(near, query).then((found) => {
        if (found.failures.length > 0) {
          // A search MapKit let down is asked again the next time, not kept as "no such place".
          cache.delete(query);
        }
        return found;
      });
      waiting.catch(() => cache.delete(query));
      cache.set(query, waiting);
    }
    return waiting;
  };
  // Beside a place the lookup took, a listed name is only ever offered.
  const found = await listedCandidates(hits, named, {
    names,
    take: took === undefined ? options.take : undefined,
  });
  return {
    candidates: withListed(answer.candidates, found.candidates),
    failures: [...answer.failures, ...found.failures],
    listed: found.listed,
  };
};
