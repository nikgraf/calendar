import { GeoLocation, type PlaceCandidate, preselectedPlace } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { buildIndex, type IndexHit, type ListedPlace } from './placeIndex.ts';
import { askListed, listedCandidates, listedOptionsOf } from './placeIndexLookup.ts';
import type { PlaceLookup } from './placeLookup.ts';

const candidate = (
  name: string,
  more: Partial<Pick<PlaceCandidate, 'alternative' | 'match'>> = {},
  at = 0,
): PlaceCandidate => ({
  geo: new GeoLocation({ lat: 48.2 + at / 100, lng: 16.37, name, source: name }),
  match: 'exact',
  source: 'mapkit',
  ...more,
});

const hit = (name: string, score: number): IndexHit => ({
  away: 0,
  place: { kind: 'amenity=cafe', lat: 48.2, lng: 16.37, name },
  query: name,
  score,
  text: 'Kaffeebrückel',
});

const answers =
  (
    byName: Readonly<Record<string, ReadonlyArray<PlaceCandidate>>>,
    failures: ReadonlyArray<string> = [],
  ) =>
  (query: string) =>
    Promise.resolve({ candidates: byName[query] ?? [], failures });

describe('listedCandidates', () => {
  it('offers what MapKit has under each name, marked as another reading, and says what became of each', async () => {
    const found = await listedCandidates(
      [hit('Café Prückel', 0.85), hit('Café Brückl', 0.8), hit('Kaffee Brücke', 0.7)],
      answers({
        'Café Prückel': [candidate('Café Prückel'), candidate('Prückel am Ring', {}, 1)],
        'Kaffee Brücke': [candidate('Brücke Café', {}, 2)],
      }),
      { names: ['Café Prückel'], take: undefined },
    );
    expect(found.candidates.map((each) => [each.geo.name, each.alternative])).toEqual([
      ['Café Prückel', 'Café Prückel'],
      ['Brücke Café', 'Kaffee Brücke'],
    ]);
    expect(preselectedPlace(found.candidates)).toBeUndefined();
    expect(found.listed).toEqual([
      {
        found: 'Café Prückel',
        meant: true,
        name: 'Café Prückel',
        query: 'Café Prückel',
        score: 0.85,
        taken: false,
        text: 'Kaffeebrückel',
      },
      {
        meant: false,
        name: 'Café Brückl',
        query: 'Café Brückl',
        score: 0.8,
        taken: false,
        text: 'Kaffeebrückel',
      },
      {
        found: 'Brücke Café',
        meant: false,
        name: 'Kaffee Brücke',
        query: 'Kaffee Brücke',
        score: 0.7,
        taken: false,
        text: 'Kaffeebrückel',
      },
    ]);
  });

  it('takes the first name from the score asked, and only the first', async () => {
    const byName = {
      'Café Brückl': [candidate('Café Brückl', {}, 1)],
      'Café Prückel': [candidate('Café Prückel')],
    };
    const high = await listedCandidates(
      [hit('Café Prückel', 0.9), hit('Café Brückl', 0.9)],
      answers(byName),
      { names: ['Café Prückel'], take: 0.85 },
    );
    expect(preselectedPlace(high.candidates)?.geo.name).toBe('Café Prückel');
    expect(high.listed.map((each) => each.taken)).toEqual([true, false]);
    const low = await listedCandidates([hit('Café Prückel', 0.8)], answers(byName), {
      names: ['Café Prückel'],
      take: 0.85,
    });
    expect(preselectedPlace(low.candidates)).toBeUndefined();
    // The first name MapKit has nothing under takes nothing, and the second is not taken for it.
    const second = await listedCandidates(
      [hit('Kaffee Brücke', 0.95), hit('Café Prückel', 0.9)],
      answers(byName),
      { names: ['Café Prückel'], take: 0.85 },
    );
    expect(preselectedPlace(second.candidates)).toBeUndefined();
  });

  it('hands on the searches MapKit let down', async () => {
    const found = await listedCandidates(
      [hit('Café Prückel', 0.9)],
      answers({}, ['geo.resolve: throttled']),
      { names: ['Café Prückel'], take: undefined },
    );
    expect(found.failures).toEqual(['geo.resolve: throttled']);
  });
});

describe('askListed', () => {
  const LIST: ReadonlyArray<ListedPlace> = [
    { kind: 'amenity=cafe', lat: 48.2068, lng: 16.3799, name: 'Café Prückel' },
    { kind: 'amenity=cafe', lat: 48.2104, lng: 16.3654, name: 'Café Central' },
  ];
  const index = buildIndex(LIST, { lat: 48.2082, lng: 16.3738 });

  const lookup = (asked: Array<string>): PlaceLookup => ({
    ask: () => Promise.reject(new Error('not asked here')),
    named: (_near, name) => {
      asked.push(name);
      return Promise.resolve({ candidates: [candidate(name)], failures: [] });
    },
  });

  it("puts the list's places before a lookup's that took nothing, each place once", async () => {
    const asked: Array<string> = [];
    const answer = await askListed(
      {
        candidates: [
          candidate('Café Brücke', { match: 'search' }, 3),
          candidate('Café Prückel', { alternative: 'Cafe Bruckel', match: 'phonetic' }),
        ],
        failures: [],
      },
      {
        cache: new Map(),
        index,
        names: ['Café Prückel'],
        near: 'vienna',
        options: { always: false, take: undefined, variant: 'both' },
        places: lookup(asked),
        texts: ['Kaffeebrückel'],
      },
    );
    expect(asked).toEqual(['Café Prückel']);
    expect(answer.candidates.map((each) => each.geo.name)).toEqual(['Café Prückel', 'Café Brücke']);
    expect(answer.listed?.map((each) => each.name)).toEqual(['Café Prückel']);
  });

  it('lists a place once when the lookup took it and a listed name finds it again', async () => {
    const asked: Array<string> = [];
    // The lookup took Café Prückel; asked always, the list's first name is that place too.
    const answer = await askListed(
      { candidates: [candidate('Café Prückel'), candidate('Café Brücke', {}, 3)], failures: [] },
      {
        cache: new Map(),
        index,
        names: ['Café Prückel'],
        near: 'vienna',
        options: { always: true, take: undefined, variant: 'both' },
        places: lookup(asked),
        texts: ['Kaffeebrückel'],
      },
    );
    expect(answer.candidates.map((each) => each.geo.name)).toEqual(['Café Prückel', 'Café Brücke']);
    expect(preselectedPlace(answer.candidates)?.geo.name).toBe('Café Prückel');
  });

  it("lists a place once when two of the list's names are it", async () => {
    // "Stephansplatz" and "Stephansplatz U": MapKit answers both with the square.
    const square: ReadonlyArray<ListedPlace> = [
      { kind: 'place=square', lat: 48.2085, lng: 16.3731, name: 'Stephansplatz' },
      { kind: 'railway=station', lat: 48.2083, lng: 16.3722, name: 'Stephansplatz U' },
    ];
    const answer = await askListed(
      { candidates: [candidate('Kaffeehaus', { match: 'search' }, 5)], failures: [] },
      {
        cache: new Map(),
        index: buildIndex(square, { lat: 48.2082, lng: 16.3738 }),
        names: ['Stephansplatz'],
        near: 'vienna',
        options: { always: false, take: undefined, variant: 'both' },
        places: {
          ask: () => Promise.reject(new Error('not asked here')),
          named: () => Promise.resolve({ candidates: [candidate('Stephansplatz')], failures: [] }),
        },
        texts: ['Stefanplatz'],
      },
    );
    expect(answer.candidates.map((each) => each.geo.name)).toEqual(['Stephansplatz', 'Kaffeehaus']);
    // Both names are still said to have found it.
    expect(answer.listed?.map((each) => each.found)).toEqual(['Stephansplatz', 'Stephansplatz']);
  });

  it('asks MapKit again for a name whose search it let down', async () => {
    const asked: Array<string> = [];
    const cache = new Map();
    let fails = true;
    const places: PlaceLookup = {
      ask: () => Promise.reject(new Error('not asked here')),
      named: (_near, name) => {
        asked.push(name);
        const failed = fails;
        fails = false;
        return Promise.resolve(
          failed
            ? { candidates: [], failures: ['geo.resolve: throttled'] }
            : { candidates: [candidate(name)], failures: [] },
        );
      },
    };
    const once = () =>
      askListed(
        { candidates: [], failures: [] },
        {
          cache,
          index,
          names: ['Café Prückel'],
          near: 'vienna',
          options: { always: false, take: undefined, variant: 'both' },
          places,
          texts: ['Kaffeebrückel'],
        },
      );
    const let_down = await once();
    expect(let_down.failures).toEqual(['geo.resolve: throttled']);
    expect(let_down.candidates).toEqual([]);
    const again = await once();
    expect(asked).toEqual(['Café Prückel', 'Café Prückel']);
    expect(again.candidates.map((each) => each.geo.name)).toEqual(['Café Prückel']);
    // And a search that threw is asked again too.
    const thrown: PlaceLookup = {
      ask: places.ask,
      named: () => Promise.reject(new Error('helper gone')),
    };
    const fresh = new Map();
    const run = () =>
      askListed(
        { candidates: [], failures: [] },
        {
          cache: fresh,
          index,
          names: ['Café Prückel'],
          near: 'vienna',
          options: { always: false, take: undefined, variant: 'both' },
          places: thrown,
          texts: ['Kaffeebrückel'],
        },
      );
    await expect(run()).rejects.toThrow('helper gone');
    expect(fresh.size).toBe(0);
  });

  it('leaves a lookup that took a place as it is, and asks nothing', async () => {
    const asked: Array<string> = [];
    const taken = { candidates: [candidate('Café Central')], failures: [] };
    const answer = await askListed(taken, {
      cache: new Map(),
      index,
      names: ['Café Central'],
      near: 'vienna',
      options: { always: false, take: 0.8, variant: 'both' },
      places: lookup(asked),
      texts: ['Cafe Zentral'],
    });
    expect(answer).toBe(taken);
    expect(asked).toEqual([]);
  });

  it('asked always, offers its names after the place the lookup took, and takes none', async () => {
    const asked: Array<string> = [];
    const answer = await askListed(
      {
        candidates: [
          candidate('Café Brücke', {}, 3),
          candidate('Brückenwirt', { match: 'search' }, 4),
        ],
        failures: [],
      },
      {
        cache: new Map(),
        index,
        names: ['Café Prückel'],
        near: 'vienna',
        options: { always: true, take: 0.5, variant: 'both' },
        places: lookup(asked),
        texts: ['Kaffeebrückel'],
      },
    );
    expect(asked).toEqual(['Café Prückel']);
    expect(answer.candidates.map((each) => each.geo.name)).toEqual([
      'Café Brücke',
      'Café Prückel',
      'Brückenwirt',
    ]);
    expect(preselectedPlace(answer.candidates)?.geo.name).toBe('Café Brücke');
    expect(answer.listed?.map((each) => each.taken)).toEqual([false]);
  });

  it('asks MapKit for a name once, however many turns the list gives it for', async () => {
    const asked: Array<string> = [];
    const cache = new Map();
    const once = () =>
      askListed(
        { candidates: [], failures: [] },
        {
          cache,
          index,
          names: ['Café Prückel'],
          near: 'vienna',
          options: { always: false, take: undefined, variant: 'both' },
          places: lookup(asked),
          texts: ['Kaffeebrückel'],
        },
      );
    await once();
    await once();
    expect(asked).toEqual(['Café Prückel']);
  });
});

describe('listedOptionsOf', () => {
  it('is nothing without a list, and both ways of comparing without a variant', () => {
    expect(listedOptionsOf({})).toBeUndefined();
    expect(listedOptionsOf({ MODEL_BENCH_PLACE_INDEX: '/lists/vienna.tsv' })).toEqual({
      always: false,
      path: '/lists/vienna.tsv',
      take: undefined,
      variant: 'both',
    });
  });

  it('reads the variant, the score to take from and whether it is asked always', () => {
    expect(
      listedOptionsOf({
        MODEL_BENCH_PLACE_INDEX: 'list.tsv',
        MODEL_BENCH_PLACE_INDEX_ASK: 'always',
        MODEL_BENCH_PLACE_INDEX_TAKE: '0.9',
        MODEL_BENCH_PLACE_INDEX_VARIANT: 'sound',
      }),
    ).toEqual({ always: true, path: 'list.tsv', take: 0.9, variant: 'sound' });
  });

  it('stops on a variant, a score or a way of asking that is none', () => {
    expect(() =>
      listedOptionsOf({ MODEL_BENCH_PLACE_INDEX: 'l.tsv', MODEL_BENCH_PLACE_INDEX_ASK: 'yes' }),
    ).toThrow(/"always" or "untaken"/);
    expect(() =>
      listedOptionsOf({
        MODEL_BENCH_PLACE_INDEX: 'l.tsv',
        MODEL_BENCH_PLACE_INDEX_VARIANT: 'phonetic',
      }),
    ).toThrow(/no variant "phonetic"/);
    expect(() =>
      listedOptionsOf({ MODEL_BENCH_PLACE_INDEX: 'l.tsv', MODEL_BENCH_PLACE_INDEX_TAKE: 'high' }),
    ).toThrow(/a score above 0/);
    expect(() =>
      listedOptionsOf({ MODEL_BENCH_PLACE_INDEX: 'l.tsv', MODEL_BENCH_PLACE_INDEX_TAKE: '85' }),
    ).toThrow(/a score above 0/);
  });
});
