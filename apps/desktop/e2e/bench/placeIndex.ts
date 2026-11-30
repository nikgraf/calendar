import { readFileSync } from 'node:fs';
// By subpath: `placeIndexBuild.ts` runs under plain node, which cannot load core's whole index.
import { koelnerKey } from '@calendar/core/geo/phonetic';
import { distanceMeters, type GeoPoint } from '@calendar/core/geo/regions';
import { foldSearchText } from '@calendar/core/search/match';

/**
 * A spike, measured on the bench and in no app: whether a place the user
 * has never been to can be found by how its heard text resembles a name
 * in a local list of the area's names (cafés, stations, streets, parks:
 * tens of thousands for a city, from OpenStreetMap). MapKit's search does
 * not read "Kaffeebrückel" as Café Prückel; a list that holds the name
 * can be asked which of its names the letters or the sound come closest
 * to, and the name found is then looked up as written.
 *
 * A list is data that is looked up, never a list that says what a phrase
 * means: the words asked are the location a model already read.
 */

/** One name of the list: what it is called, where it is and what kind of thing it is. */
export interface ListedPlace {
  /** What the list's source calls its kind ("amenity=cafe", "highway=residential"); empty when it says none. */
  readonly kind: string;
  readonly lat: number;
  readonly lng: number;
  readonly name: string;
}

/** How a text is held against a name. */
export const INDEX_VARIANTS = ['letters', 'sound', 'both'] as const;
export type IndexVariant = (typeof INDEX_VARIANTS)[number];

/** A part of a name a text may be: its letters and its sound, and the share of the name it is. */
interface Run {
  readonly cover: number;
  readonly letters: string;
  readonly sound: string;
}

interface Entry {
  /** Meters from where the index's user is. */
  readonly away: number;
  /** The whole name as compared: one name is one entry. */
  readonly key: string;
  readonly place: ListedPlace;
  readonly runs: ReadonlyArray<Run>;
  /**
   * The nearest street of the name, where one of its places is a street:
   * a café called like its street must not cost the street its house
   * numbers.
   */
  readonly street?: ListedPlace | undefined;
}

export interface PlaceIndex {
  readonly entries: ReadonlyArray<Entry>;
  readonly near: GeoPoint;
}

/** A name of the list a text resembles. */
export interface IndexHit {
  /** Meters from the index's user. */
  readonly away: number;
  readonly place: ListedPlace;
  /**
   * What is asked of the map: the name, with the house number the text
   * said after a street's ("Wollzeile" and "5").
   */
  readonly query: string;
  /** 0 to 1: how alike, less what of the name the text leaves out. */
  readonly score: number;
  /** The text, of the ones asked, that came closest. */
  readonly text: string;
}

/** A text's words as compared: folded, ß as ss, letters and digits only. */
const wordsOf = (text: string): ReadonlyArray<string> =>
  foldSearchText(text)
    .replaceAll('ß', 'ss')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

const NUMBERED = /\p{N}/u;

/** A name as one key: its words run together. */
export const nameKey = (name: string): string => wordsOf(name).join('');

/**
 * What a name leaves out counts this much against it: "Hauptbahnhof" is
 * Wien Hauptbahnhof, but a name that is the text whole comes first.
 */
const PART_COST = 0.2;
/** A part of a name shorter than this, in letters, is no name of its own ("am", "zum", "Café"). */
const PART_LETTERS = 5;
/** A first or last word holding at most this share of the text's letters may be beside the name. */
const BESIDE = 0.25;

/**
 * The parts of a name a text may be: the whole, its leading words
 * ("Figlmüller" of Figlmüller Bäckerstraße) and its last ones
 * ("Hauptbahnhof" of Wien Hauptbahnhof, "Prückel" of Café Prückel).
 */
const runsOf = (words: ReadonlyArray<string>): ReadonlyArray<Run> => {
  const whole = words.join('');
  const parts = new Set<string>([whole]);
  for (let count = 1; count < words.length; count += 1) {
    parts.add(words.slice(0, count).join(''));
    parts.add(words.slice(-count).join(''));
  }
  return [...parts]
    .filter((letters) => letters === whole || letters.length >= PART_LETTERS)
    .map((letters) => ({
      cover: letters.length / whole.length,
      letters,
      sound: koelnerKey(letters),
    }));
};

/** The kinds whose names take a house number: OpenStreetMap's `highway`, a street. */
const isStreet = (place: ListedPlace): boolean => place.kind.startsWith('highway=');

/**
 * The list as it is asked: one entry per name (a chain's branches and a
 * street's segments are one name; the nearest to the user stands for
 * it), each with the parts a text may be.
 */
export const buildIndex = (places: ReadonlyArray<ListedPlace>, near: GeoPoint): PlaceIndex => {
  const byName = new Map<string, Entry>();
  for (const place of places) {
    const words = wordsOf(place.name);
    const key = words.join('');
    if (key === '') {
      continue;
    }
    const away = distanceMeters(near, place);
    const known = byName.get(key);
    const nearer = known === undefined || away < known.away;
    const street =
      isStreet(place) && (known?.street === undefined || away < distanceMeters(near, known.street))
        ? place
        : known?.street;
    byName.set(key, {
      away: nearer ? away : known.away,
      key,
      place: nearer ? place : known.place,
      runs: known?.runs ?? runsOf(words),
      street,
    });
  }
  return { entries: [...byName.values()], near };
};

/**
 * Letters to change, add, drop or swap with a neighbour to turn one text
 * into the other, or more than `most` when it takes more than that.
 */
export const editDistance = (a: string, b: string, most: number = Infinity): number => {
  if (Math.abs(a.length - b.length) > most) {
    return most + 1;
  }
  let before: Array<number> = [];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1));
      // Two letters swapped ("Brückle", "Brückel") are one slip, not two.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cost = Math.min(cost, before[j - 2]! + 1);
      }
      next[j] = cost;
      least = Math.min(least, cost);
    }
    if (least > most) {
      return most + 1;
    }
    before = row;
    row = next;
  }
  return row[b.length]!;
};

/** 0 to 1: the share of the longer text's letters that are in place; 0 below `floor`. */
const alike = (a: string, b: string, floor: number): number => {
  const longer = Math.max(a.length, b.length);
  if (longer === 0) {
    return 0;
  }
  // A hair more than the product: 0.6 × 10 must not round down to five slips.
  const most = Math.floor((1 - floor) * longer + 1e-9);
  const distance = editDistance(a, b, most);
  return distance > most ? 0 : 1 - distance / longer;
};

/** A house number as it is compared: digits, and a letter at most ("5", "12a"); "7stern" is a word. */
const HOUSE_NUMBER = /^\p{N}+\p{L}?$/u;

/**
 * Some words cut at the house numbers at their ends: one stands before
 * or after a street's name ("Wollzeile 5", "5 Wollzeile"), and a number
 * between words is the name's own ("Straße des 17. Juni").
 */
const cutEnds = (
  words: ReadonlyArray<string>,
  isHouseNumber: (word: string) => boolean = (word) => HOUSE_NUMBER.test(word),
): { readonly ends: ReadonlyArray<string>; readonly inner: ReadonlyArray<string> } => {
  let from = 0;
  while (from < words.length && isHouseNumber(words[from]!)) {
    from += 1;
  }
  let to = words.length;
  while (to > from && isHouseNumber(words[to - 1]!)) {
    to -= 1;
  }
  return { ends: [...words.slice(0, from), ...words.slice(to)], inner: words.slice(from, to) };
};

/**
 * A name without the house number at its end ("Wollzeile" of "Wollzeile
 * 5"), as it is written: a written word is a house number when every
 * part of it that is compared is one ("3-5", "46/2").
 */
export const withoutHouseNumber = (name: string): string =>
  cutEnds(name.trim().split(/\s+/u), (word) => {
    const parts = wordsOf(word);
    return parts.length > 0 && parts.every((part) => HOUSE_NUMBER.test(part));
  }).inner.join(' ');

/** The house numbers at a name's ends, as compared ("5" of "Wollzeile 5"). */
export const houseNumbersOf = (name: string): ReadonlyArray<string> => cutEnds(wordsOf(name)).ends;

/** A text as it is held against the names: its letters and its sound, and the numbers it leaves out. */
interface Asked {
  /** The house-number words this form holds among its own ("17" in "Straße des 17. Juni"). */
  readonly held: ReadonlyArray<string>;
  /**
   * The numbers of the text this form leaves out: a house number, unless
   * the name it is held against has that number itself and the form does
   * not hold it (`houseNumbers`).
   */
  readonly left: ReadonlyArray<string>;
  readonly letters: string;
  readonly sound: string;
  readonly text: string;
}

/**
 * A text of fewer letters than this is no name's: so short, it is like
 * too many names by chance, and a list has places called "Cafe" and
 * "Bar" for a reading that is only that word.
 */
const ASKED_LETTERS = 5;

/**
 * The forms of a text that may be a name: without the house numbers at
 * its ends ("Wollzeile 5"), without any house number, and its words
 * whole, numbers and all, since a name can hold one ("Linie 43",
 * "Straße des 17. Juni"). Each also without a short first or last word,
 * which stood next to the name ("the Burggarten", "Schwedenplatz
 * heute").
 */
const askedOf = (text: string): ReadonlyArray<Asked> => {
  const all = wordsOf(text);
  const { ends, inner } = cutEnds(all);
  // The forms that read a number as a house number first: where two are as alike (by sound a
  // number counts for nothing), the house number is kept, and dropped again if the name has it.
  const forms: ReadonlyArray<{
    readonly left: ReadonlyArray<string>;
    readonly words: ReadonlyArray<string>;
  }> = [
    { left: ends, words: inner },
    {
      left: all.filter((word) => HOUSE_NUMBER.test(word)),
      words: all.filter((word) => !HOUSE_NUMBER.test(word)),
    },
    { left: [], words: all },
  ];
  const asked = new Map<string, Asked>();
  for (const { left, words } of forms) {
    const letters = words.join('').length;
    const beside = (word: string | undefined) =>
      words.length > 1 &&
      word !== undefined &&
      !NUMBERED.test(word) &&
      word.length <= BESIDE * letters;
    const runs = [
      words,
      ...(beside(words[0]) ? [words.slice(1)] : []),
      ...(beside(words.at(-1)) ? [words.slice(0, -1)] : []),
    ];
    for (const run of runs) {
      const joined = run.join('');
      // One form once: a text without numbers is the same three times.
      const key = `${joined}|${left.join(' ')}`;
      if (joined.length >= ASKED_LETTERS && !asked.has(key)) {
        asked.set(key, {
          held: run.filter((word) => HOUSE_NUMBER.test(word)),
          left,
          letters: joined,
          sound: koelnerKey(joined),
          text,
        });
      }
    }
  }
  return [...asked.values()];
};

/**
 * The house numbers a text says beside a name: the numbers its form left
 * out, less the ones that are the name's own. The name's own are counted
 * off once each, and only those the form does not hold already: "Straße
 * des 17. Juni 17" is number 17 of that street, whichever form it was
 * found by, and "Linie 43" has no house number.
 */
const houseNumbers = (asked: Asked, name: string): ReadonlyArray<string> => {
  const owed = wordsOf(name).filter((word) => HOUSE_NUMBER.test(word));
  for (const held of asked.held) {
    const at = owed.indexOf(held);
    if (at !== -1) {
      owed.splice(at, 1);
    }
  }
  return asked.left.filter((number) => {
    const at = owed.indexOf(number);
    if (at === -1) {
      return true;
    }
    owed.splice(at, 1);
    return false;
  });
};

/** Below this no name is the text's: nothing so unlike is offered. */
export const INDEX_FLOOR = 0.5;

/** How alike a text and a part of a name are, by the variant asked. */
const likeness = (asked: Asked, run: Run, variant: IndexVariant): number => {
  if (variant === 'letters') {
    return alike(asked.letters, run.letters, INDEX_FLOOR);
  }
  if (variant === 'sound') {
    return asked.sound === '' ? 0 : alike(asked.sound, run.sound, INDEX_FLOOR);
  }
  // Both: the mean, so a name is neither taken on a sound alone that many
  // names share ("43": Kaffee, Café, Kuh) nor lost for the one letter
  // that changes its sound. The letters are only counted as far as the
  // mean can still reach the floor.
  const sound = asked.sound === '' ? 0 : alike(asked.sound, run.sound, 0);
  const needed = Math.max(0, 2 * INDEX_FLOOR - sound);
  const letters = alike(asked.letters, run.letters, needed);
  return letters < needed ? 0 : (letters + sound) / 2;
};

/** Scores are one score to the hundredth: among those the nearer place comes first. */
const tierOf = (score: number): number => Math.round(score * 100);

/**
 * The names of the list the texts resemble, the most alike first and the
 * nearer first among equals: `texts` is the location as a draft holds it
 * and the hearing's other readings of it. At most `limit`, none below
 * `INDEX_FLOOR`.
 */
export const rankIndex = (
  index: PlaceIndex,
  texts: ReadonlyArray<string>,
  { limit = 3, variant }: { readonly limit?: number; readonly variant: IndexVariant },
): ReadonlyArray<IndexHit> => {
  const asked = texts.flatMap(askedOf);
  const hits: Array<IndexHit> = [];
  for (const entry of index.entries) {
    let best: { readonly asked: Asked; readonly score: number } | undefined;
    for (const run of entry.runs) {
      const part = 1 - PART_COST * (1 - run.cover);
      for (const each of asked) {
        const score = likeness(each, run, variant) * part;
        if (score >= INDEX_FLOOR && (best === undefined || score > best.score)) {
          best = { asked: each, score };
        }
      }
    }
    if (best !== undefined) {
      // A number said beside a street's name is its house number, and the street is the place
      // then; a number the name has itself is the name's ("Linie 43").
      const numbers = houseNumbers(best.asked, entry.place.name);
      const street = numbers.length > 0 ? entry.street : undefined;
      const place = street ?? entry.place;
      hits.push({
        away: street === undefined ? entry.away : distanceMeters(index.near, street),
        place,
        query: [place.name, ...(street === undefined ? [] : numbers)].join(' '),
        score: best.score,
        text: best.asked.text,
      });
    }
  }
  return hits
    .sort(
      (a, b) =>
        tierOf(b.score) - tierOf(a.score) ||
        a.away - b.away ||
        a.place.name.localeCompare(b.place.name),
    )
    .slice(0, limit);
};

/**
 * Whether a listed name is the place meant: it begins or ends with the
 * words of one of the names the case gives for it ("Plachutta Wollzeile"
 * and "Wien Hauptbahnhof" for Plachutta and Hauptbahnhof; not
 * "Augartenbrücke" for Augarten). A house number the case names is the
 * street's, and is held against what would be asked of the map.
 */
export const isListedPlaceMeant = (hit: IndexHit, names: ReadonlyArray<string>): boolean => {
  const own = wordsOf(hit.query);
  return names.some((name) => {
    const meant = wordsOf(name);
    return (
      meant.length > 0 &&
      meant.length <= own.length &&
      (meant.every((word, at) => own[at] === word) ||
        meant.every((word, at) => own[own.length - meant.length + at] === word))
    );
  });
};

/**
 * A list file: tab-separated `name`, `lat`, `lng`, `kind` under a header
 * line, as `placeIndexBuild.ts` writes it from OpenStreetMap. A line that
 * is not that is named, never skipped.
 */
export const parsePlaceList = (text: string): ReadonlyArray<ListedPlace> => {
  const [header, ...lines] = text.split('\n');
  if (header?.trim() !== 'name\tlat\tlng\tkind') {
    throw new Error('a place list begins with the line "name<tab>lat<tab>lng<tab>kind"');
  }
  return lines.flatMap((line, at) => {
    if (line.trim() === '') {
      return [];
    }
    const [name = '', lat = '', lng = '', kind = ''] = line.split('\t');
    const place = { kind: kind.trim(), lat: Number(lat), lng: Number(lng), name: name.trim() };
    // An empty cell is no coordinate: Number('') is 0.
    const placed =
      lat.trim() !== '' &&
      lng.trim() !== '' &&
      Number.isFinite(place.lat) &&
      Number.isFinite(place.lng);
    if (place.name === '' || !placed) {
      throw new Error(`place list line ${String(at + 2)}: a name and its coordinates`);
    }
    return [place];
  });
};

export const loadPlaceList = (path: string): ReadonlyArray<ListedPlace> =>
  parsePlaceList(readFileSync(path, 'utf8'));

/** A list as its file holds it. */
export const formatPlaceList = (places: ReadonlyArray<ListedPlace>): string =>
  `${['name\tlat\tlng\tkind', ...places.map((place) => [place.name, String(place.lat), String(place.lng), place.kind].join('\t'))].join('\n')}\n`;

/** A number from 0 to 1 per call, the same run after run for one seed (mulberry32). */
const seeded = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/**
 * A smaller list out of a whole one, to tell what the other names cost:
 * the names `keep` says must stay (the places the cases mean, where the
 * whole list has them) and others drawn by `seed` up to `size` names.
 */
export const sampleList = (
  places: ReadonlyArray<ListedPlace>,
  {
    keep,
    seed,
    size,
  }: {
    readonly keep: (place: ListedPlace) => boolean;
    readonly seed: number;
    readonly size: number;
  },
): ReadonlyArray<ListedPlace> => {
  const kept = places.filter(keep);
  const keptNames = new Set(kept.map((place) => nameKey(place.name)));
  // One draw per name, so a chain's hundred branches are one chance.
  const names = [
    ...new Set(places.map((place) => nameKey(place.name)).filter((key) => !keptNames.has(key))),
  ];
  const random = seeded(seed);
  for (let at = names.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [names[at], names[other]] = [names[other]!, names[at]!];
  }
  const drawn = new Set(names.slice(0, Math.max(0, size - keptNames.size)));
  return [...kept, ...places.filter((place) => drawn.has(nameKey(place.name)))];
};
