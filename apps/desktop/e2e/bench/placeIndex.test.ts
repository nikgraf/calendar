import { describe, expect, it } from 'vite-plus/test';
import {
  buildIndex,
  editDistance,
  formatPlaceList,
  houseNumbersOf,
  type IndexVariant,
  isListedPlaceMeant,
  type ListedPlace,
  nameKey,
  parsePlaceList,
  rankIndex,
  sampleList,
  withoutHouseNumber,
} from './placeIndex.ts';

const STEPHANSPLATZ = { lat: 48.2082, lng: 16.3738 };

const place = (name: string, kind = 'amenity=cafe', lat = 48.21, lng = 16.37): ListedPlace => ({
  kind,
  lat,
  lng,
  name,
});

const LIST: ReadonlyArray<ListedPlace> = [
  place('Café Prückel'),
  place('Café Central'),
  place('Café Sperl'),
  place('Plachutta Wollzeile', 'amenity=restaurant'),
  place('Gasthaus Pöschl', 'amenity=restaurant'),
  place('Wien Westbahnhof', 'railway=station', 48.1967, 16.3373),
  place('Wien Hauptbahnhof', 'railway=station', 48.1851, 16.3761),
  place('Wollzeile', 'highway=residential'),
  place('Augarten', 'leisure=park', 48.2255, 16.3745),
  place('Augartenbrücke', 'bridge', 48.2181, 16.3713),
];

const first = (text: string, variant: IndexVariant, list = LIST) =>
  rankIndex(buildIndex(list, STEPHANSPLATZ), [text], { variant })[0]?.place.name;

describe('editDistance', () => {
  it('counts a change, a letter more or less, and two swapped as one each', () => {
    expect(editDistance('pruckel', 'pruckel')).toBe(0);
    expect(editDistance('bruckel', 'pruckel')).toBe(1);
    expect(editDistance('pruckl', 'pruckel')).toBe(1);
    expect(editDistance('pruckle', 'pruckel')).toBe(1);
    expect(editDistance('kaffee', 'cafe')).toBe(3);
  });

  it('counts the same with a most as without, up to it', () => {
    // A generator with a fixed start: the same words run after run.
    let state = 7;
    const next = (below: number): number => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state % below;
    };
    const word = (): string => Array.from({ length: next(9) }, () => 'abcd'[next(4)]!).join('');
    for (let run = 0; run < 400; run += 1) {
      const [a, b] = [word(), word()];
      const whole = editDistance(a, b);
      for (const most of [0, 1, 2, 4, 8]) {
        expect(editDistance(a, b, most), `${a}|${b}|${String(most)}`).toBe(
          whole <= most ? whole : most + 1,
        );
      }
    }
  });

  it('stops counting past the most that is asked', () => {
    expect(editDistance('wollzeile', 'augarten', 2)).toBe(3);
    expect(editDistance('ab', 'abcdef', 2)).toBe(3);
    expect(editDistance('pruckle', 'pruckel', 1)).toBe(1);
  });
});

describe('rankIndex', () => {
  it('finds by its sound a name the letters are far from', () => {
    expect(first('Kaffeebrückle', 'sound')).toBe('Café Prückel');
    expect(first('Blachuta', 'sound')).toBe('Plachutta Wollzeile');
    expect(first('Gasthouse Perschel', 'sound')).toBe('Gasthaus Pöschl');
  });

  it('finds by its letters a name a slip away', () => {
    expect(first('Plachuta', 'letters')).toBe('Plachutta Wollzeile');
    expect(first('Cafe Sperl', 'letters')).toBe('Café Sperl');
    expect(first('Westbanhof', 'letters')).toBe('Wien Westbahnhof');
  });

  it('reads a text as the last or the leading words of a name', () => {
    expect(first('Hauptbahnhof', 'both')).toBe('Wien Hauptbahnhof');
    expect(first('Prückel', 'both')).toBe('Café Prückel');
    expect(first('Plachutta', 'both')).toBe('Plachutta Wollzeile');
  });

  it('puts the name that is the text whole before one that holds it', () => {
    const hits = rankIndex(buildIndex(LIST, STEPHANSPLATZ), ['Augarten'], { variant: 'both' });
    expect(hits.map((hit) => hit.place.name)).toEqual(['Augarten', 'Augartenbrücke']);
    expect(hits[0]?.score).toBe(1);
  });

  it('sets a first or last word of at most a quarter of the letters aside', () => {
    const list = [...LIST, place('Burggarten', 'leisure=park', 48.2044, 16.3657)];
    const hit = (text: string) =>
      rankIndex(buildIndex(list, STEPHANSPLATZ), [text], { variant: 'both' })[0];
    // "the" is three of thirteen letters: the rest is the name whole.
    expect(hit('the Burggarten')).toMatchObject({ place: { name: 'Burggarten' }, score: 1 });
    expect(hit('Burggarten bis')).toMatchObject({ place: { name: 'Burggarten' }, score: 1 });
    // Three of eleven is more than a quarter: the words stay as they are, and are only like the name.
    expect(hit('the Augarten')?.place.name).toBe('Augarten');
    expect(hit('the Augarten')!.score).toBeLessThan(0.8);
  });

  it('offers nothing for a text no name is like, and nothing for one of a few letters of a name', () => {
    expect(first('Besprechungsraum 4', 'both')).toBeUndefined();
    // "Café" is a part of three names and the whole of none.
    expect(first('Kaffee', 'both')).toBeUndefined();
    expect(first('', 'both')).toBeUndefined();
  });

  it('takes the nearer of two names that are as alike', () => {
    // Each one letter from the words, at the same length: one score. The far one is first by its letters.
    const near = place('Zum Hirschin', 'amenity=restaurant', 48.209, 16.374);
    const far = place('Zum Hirschan', 'amenity=restaurant', 48.3, 16.5);
    for (const variant of ['letters', 'both'] as const) {
      const ranked = (list: ReadonlyArray<ListedPlace>) =>
        rankIndex(buildIndex(list, STEPHANSPLATZ), ['Zum Hirschen'], { variant });
      const [first, second] = ranked([far, near]);
      expect(first?.score).toBe(second?.score);
      expect([first?.place.name, second?.place.name]).toEqual(['Zum Hirschin', 'Zum Hirschan']);
      expect(ranked([near, far]).map((hit) => hit.place.name)).toEqual([
        'Zum Hirschin',
        'Zum Hirschan',
      ]);
    }
  });

  it('keeps one entry per name: the branch nearest to the user', () => {
    const index = buildIndex(
      [
        place('Anker', 'shop=bakery', 48.3, 16.5),
        place('Anker', 'shop=bakery', 48.2083, 16.3739),
        place('ANKER', 'shop=bakery', 48.25, 16.4),
      ],
      STEPHANSPLATZ,
    );
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0]?.place.lat).toBe(48.2083);
  });

  it('asks the map for a street with the house number the text said', () => {
    const [hit] = rankIndex(buildIndex(LIST, STEPHANSPLATZ), ['Wohlzeile 5'], { variant: 'both' });
    expect(hit?.place.name).toBe('Wollzeile');
    expect(hit?.query).toBe('Wollzeile 5');
    // A number beside a name that is no street's is not its house number.
    const [cafe] = rankIndex(buildIndex(LIST, STEPHANSPLATZ), ['Café Sperl 7'], {
      variant: 'both',
    });
    expect(cafe?.query).toBe('Café Sperl');
  });

  it('keeps a street its house numbers when a nearer place has its name', () => {
    const list = [
      place('Praterstrasse', 'public_transport=stop_position', 48.2083, 16.3739),
      place('Praterstraße', 'highway=secondary', 48.2148, 16.3832),
    ];
    const index = buildIndex(list, STEPHANSPLATZ);
    expect(index.entries).toHaveLength(1);
    const [numbered] = rankIndex(index, ['Braterstraße 1'], { variant: 'both' });
    expect(numbered?.query).toBe('Praterstraße 1');
    expect(numbered?.place.kind).toBe('highway=secondary');
    // Without a number said, the nearest place of the name stands for it.
    const [plain] = rankIndex(index, ['Braterstraße'], { variant: 'both' });
    expect(plain?.query).toBe('Praterstrasse');
    expect(plain!.away).toBeLessThan(numbered!.away);
  });

  it('has no name for a text of a few letters, a place called just that included', () => {
    const list = [...LIST, place('Cafe'), place('Bar', 'amenity=bar')];
    const hits = rankIndex(buildIndex(list, STEPHANSPLATZ), ['cafe', 'Bar', 'Kaffeebrückle'], {
      variant: 'both',
    });
    expect(hits[0]?.place.name).toBe('Café Prückel');
    expect(hits.map((hit) => hit.place.name)).not.toContain('Cafe');
    expect(hits.map((hit) => hit.place.name)).not.toContain('Bar');
  });

  it('reads a number that is part of a name as the name, not as a house number', () => {
    const list = [
      ...LIST,
      place('Café 7stern', 'amenity=cafe', 48.2022, 16.3525),
      place('Straße des 17. Juni', 'highway=primary', 48.21, 16.37),
      place('Linie 43', 'highway=bus_stop', 48.215, 16.35),
    ];
    const hit = (text: string) =>
      rankIndex(buildIndex(list, STEPHANSPLATZ), [text], { variant: 'both' })[0];
    expect(hit('Café 7stern')).toMatchObject({ query: 'Café 7stern', score: 1 });
    // The 17 is the street's name: no house number is made of it.
    expect(hit('Straße des 17. Juni')).toMatchObject({ query: 'Straße des 17. Juni', score: 1 });
    // A number after the name is the house: the name's own stays in the name.
    expect(hit('Straße des 17. Juni 135')).toMatchObject({
      query: 'Straße des 17. Juni 135',
      score: 1,
    });
    expect(hit('Strasse des 17 Juni 135')?.query).toBe('Straße des 17. Juni 135');
    // A number in front is a house number too ("5 Wollzeile").
    expect(hit('5 Wollzeile')).toMatchObject({ query: 'Wollzeile 5', score: 1 });
    // A house number that is the same as the name's own is still the house.
    expect(hit('Straße des 17. Juni 17')).toMatchObject({
      query: 'Straße des 17. Juni 17',
      score: 1,
    });
    expect(
      rankIndex(buildIndex(list, STEPHANSPLATZ), ['Straße des 17. Juni 17'], {
        variant: 'sound',
      })[0]?.query,
    ).toBe('Straße des 17. Juni 17');
    // The house number said is not taken for another the name holds.
    expect(hit('Linie 43')).toMatchObject({ query: 'Linie 43', score: 1 });
    expect(hit('Wollzeile 5')).toMatchObject({ query: 'Wollzeile 5', score: 1 });
    // By sound a number counts for nothing: the house number is kept all the same.
    const bySound = (text: string) =>
      rankIndex(buildIndex(list, STEPHANSPLATZ), [text], { variant: 'sound' })[0];
    expect(bySound('Wohlzeile 5')).toMatchObject({ query: 'Wollzeile 5', score: 1 });
    expect(bySound('Linie 43')).toMatchObject({ query: 'Linie 43', score: 1 });
  });

  it('says which of the texts asked came closest', () => {
    const [hit] = rankIndex(
      buildIndex(LIST, STEPHANSPLATZ),
      ['Wespernhof', 'Westbahnhof', 'vest barn hof'],
      { variant: 'both' },
    );
    expect(hit?.place.name).toBe('Wien Westbahnhof');
    expect(hit?.text).toBe('Westbahnhof');
  });

  it('returns at most the hits asked for, the most alike first', () => {
    const hits = rankIndex(buildIndex(LIST, STEPHANSPLATZ), ['Cafe Sperl'], {
      limit: 2,
      variant: 'letters',
    });
    expect(hits).toHaveLength(2);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
  });
});

describe('withoutHouseNumber and houseNumbersOf', () => {
  it('cut a name at the house numbers at its ends, and leave a number inside it', () => {
    expect(withoutHouseNumber('Wollzeile 5')).toBe('Wollzeile');
    expect(houseNumbersOf('Wollzeile 5')).toEqual(['5']);
    expect(withoutHouseNumber('Währinger Straße 46/2')).toBe('Währinger Straße');
    expect(houseNumbersOf('Währinger Straße 46/2')).toEqual(['46', '2']);
    expect(withoutHouseNumber('12a Neubaugasse')).toBe('Neubaugasse');
    expect(withoutHouseNumber('Straße des 17. Juni 135')).toBe('Straße des 17. Juni');
    expect(houseNumbersOf('Straße des 17. Juni 135')).toEqual(['135']);
    // A word that only holds a digit is a word of the name.
    expect(withoutHouseNumber('Café 7stern')).toBe('Café 7stern');
    expect(houseNumbersOf('Café 7stern')).toEqual([]);
    expect(withoutHouseNumber('Café Prückel')).toBe('Café Prückel');
  });
});

describe('isListedPlaceMeant', () => {
  const hit = (name: string, query = name) => ({
    away: 0,
    place: place(name),
    query,
    score: 1,
    text: name,
  });

  it('is the name, or one that begins or ends with its words', () => {
    expect(isListedPlaceMeant(hit('Plachutta Wollzeile'), ['Plachutta'])).toBe(true);
    expect(isListedPlaceMeant(hit('Wien Hauptbahnhof'), ['Hauptbahnhof'])).toBe(true);
    expect(isListedPlaceMeant(hit('Café Prückel'), ['Cafe Pruckel'])).toBe(true);
  });

  it('is not a longer word that begins with it, nor a shorter name', () => {
    expect(isListedPlaceMeant(hit('Augartenbrücke'), ['Augarten'])).toBe(false);
    expect(isListedPlaceMeant(hit('Schwarzen'), ['Zum Schwarzen Kameel'])).toBe(false);
  });

  it('holds an address to the house number asked of the map', () => {
    expect(isListedPlaceMeant(hit('Wollzeile', 'Wollzeile 5'), ['Wollzeile 5'])).toBe(true);
    expect(isListedPlaceMeant(hit('Wollzeile'), ['Wollzeile 5'])).toBe(false);
  });
});

describe('a list file', () => {
  it('reads what it writes', () => {
    expect(parsePlaceList(formatPlaceList(LIST))).toEqual(LIST);
  });

  it('names a line that is no place, and a file without the header', () => {
    expect(() => parsePlaceList('name\tlat\tlng\tkind\nCafé\tnorth\t16.3\t\n')).toThrow(/line 2/);
    // Counted in the file, blank lines too; and an empty cell is no coordinate.
    expect(() =>
      parsePlaceList('name\tlat\tlng\tkind\nCafé\t48.2\t16.3\t\n\nBar\t\t16.3\t\n'),
    ).toThrow(/line 4/);
    expect(() => parsePlaceList('Café\t48.2\t16.3\t\n')).toThrow(/begins with the line/);
  });
});

describe('sampleList', () => {
  const many = Array.from({ length: 200 }, (_, at) => place(`Lokal ${String(at)}`));
  const keep = (each: ListedPlace) => each.name === 'Lokal 7' || each.name === 'Lokal 150';

  it('keeps the names it must and draws the rest, the same for one seed', () => {
    const drawn = sampleList(many, { keep, seed: 1, size: 20 });
    expect(drawn).toHaveLength(20);
    expect(drawn.filter(keep)).toHaveLength(2);
    expect(sampleList(many, { keep, seed: 1, size: 20 })).toEqual(drawn);
    expect(sampleList(many, { keep, seed: 2, size: 20 })).not.toEqual(drawn);
  });

  it('draws names, with every place of a name drawn', () => {
    const chain = [...many, place('Lokal 3', 'amenity=cafe', 48.3, 16.5)];
    const drawn = sampleList(chain, { keep: () => false, seed: 1, size: 200 });
    expect(new Set(drawn.map((each) => nameKey(each.name))).size).toBe(200);
    expect(drawn).toHaveLength(201);
  });
});
