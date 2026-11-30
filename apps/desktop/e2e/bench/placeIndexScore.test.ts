import { describe, expect, it } from 'vite-plus/test';
import type { BenchCase, Expectation } from './cases.ts';
import { buildIndex, type ListedPlace } from './placeIndex.ts';
import {
  type AskedTurn,
  askedTurns,
  casesList,
  listHolds,
  meantNames,
  otherLocations,
  rankLine,
  rankTurn,
  reachLine,
  takeCosts,
  takeCostsOfRun,
  tallyRanks,
  tookNothing,
} from './placeIndexScore.ts';
import type { ListedName, PlaceOutcome } from './places.ts';
import type { BenchReport, TurnReport } from './report.ts';

const NEAR = { lat: 48.2082, lng: 16.3738 };

const benchCase = (id: string, expectation: Expectation, blind = false): BenchCase => ({
  blind,
  contacts: 'team',
  id,
  lang: 'en',
  tags: [],
  turns: [{ expect: expectation, input: { text: 'words' } }],
});

const turn = (place: PlaceOutcome | undefined, failed: TurnReport['failed'] = []): TurnReport => ({
  calls: [],
  checked: ['location'],
  failed,
  input: 'words',
  notes: [],
  outcome: {
    draft: { choices: [], guests: [], item: { kind: 'event', prefill: {} }, place },
    kind: 'draft',
  },
});

const outcome = (location: string, more: Partial<PlaceOutcome> = {}): PlaceOutcome => ({
  asked: { alternatives: [], location },
  candidates: [],
  errors: [],
  taken: false,
  ...more,
});

const report = (cases: ReadonlyArray<readonly [string, TurnReport, boolean?]>): BenchReport => ({
  cases: cases.map(([id, each, blind]) => ({ blind, id, ok: true, tags: [], turns: [each] })),
  provider: 'openai:assistant+tuned',
  score: { cases: { ok: 0, total: 0 }, fields: {}, medianMs: 0, turns: { ok: 0, total: 0 } },
  sha: 'aaaaaaaa',
  timeZone: 'Europe/Vienna',
  today: '2026-11-25',
  when: '2026-11-25T10:00:00.000Z',
});

const asked = (more: Partial<AskedTurn> & Pick<AskedTurn, 'names' | 'texts'>): AskedTurn => ({
  blind: false,
  id: 'case#1',
  standing: 'missed',
  ...more,
});

const LIST: ReadonlyArray<ListedPlace> = [
  { kind: 'amenity=cafe', lat: 48.2068, lng: 16.3799, name: 'Café Prückel' },
  { kind: 'amenity=cafe', lat: 48.2104, lng: 16.3654, name: 'Café Brückl' },
  { kind: 'amenity=restaurant', lat: 48.2087, lng: 16.3791, name: 'Plachutta Wollzeile' },
  { kind: 'highway=residential', lat: 48.2085, lng: 16.376, name: 'Wollzeile' },
];

describe('askedTurns', () => {
  const cases = [
    benchCase('taken', { location: 'prückel', place: ['Café Prückel'] }),
    benchCase('offered', { location: 'prückel', place: ['Café Prückel'] }),
    benchCase('text', { location: 'prückel', place: ['Café Prückel'] }),
    benchCase('missed', { location: 'prückel', place: ['Café Prückel'] }),
    benchCase('hidden', { location: 'prückel', place: ['Café Prückel'] }, true),
    benchCase('no-place', { location: 'office' }),
  ];

  it('reads each turn with the words asked and where the lookup stood', () => {
    const turns = askedTurns(
      report([
        ['taken', turn(outcome('Café Prückel', { offered: 1, taken: true }))],
        ['offered', turn(outcome('Kaffeebrückel', { offered: 2 }))],
        ['text', turn(outcome('Café Prückel Wien'))],
        [
          'missed',
          turn(
            {
              ...outcome('Kaffeebrückel'),
              asked: { alternatives: ['Cafe Bruckel'], location: 'Kaffeebrückel' },
            },
            ['location'],
          ),
        ],
        ['hidden', turn(outcome('Kaffeebrückel'), ['location']), true],
        ['no-place', turn(outcome('office'))],
        ['gone', turn(outcome('Kaffeebrückel'))],
      ]),
      cases,
    );
    expect(turns.map((each) => [each.id, each.standing])).toEqual([
      ['taken#1', 'taken'],
      ['offered#1', 'offered'],
      ['text#1', 'text'],
      ['missed#1', 'missed'],
      ['hidden#1', 'missed'],
    ]);
    expect(turns.map((each) => each.took)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(turns[3]?.texts).toEqual(['Kaffeebrückel', 'Cafe Bruckel']);
    expect(turns[3]?.names).toEqual(['Café Prückel']);
    expect(turns.map((each) => each.blind)).toEqual([false, false, false, false, true]);
  });

  it('reads where the lookup stood before a list was asked, not what the list made of it', () => {
    const listed: ReadonlyArray<ListedName> = [
      {
        found: 'Café Prückel',
        meant: true,
        name: 'Café Prückel',
        query: 'Café Prückel',
        score: 0.85,
        taken: false,
        text: 'Kaffeebrückel',
      },
    ];
    const [missed, offered] = askedTurns(
      report([
        [
          'missed',
          turn(outcome('Kaffeebrückel', { listed, offered: 1, withoutList: { taken: false } })),
        ],
        [
          'offered',
          turn(
            outcome('Kaffeebrückel', {
              listed,
              offered: 1,
              withoutList: { offered: 3, taken: false },
            }),
          ),
        ],
      ]),
      cases,
    );
    expect(missed?.standing).toBe('missed');
    expect(missed?.listed).toEqual(listed);
    expect(offered?.standing).toBe('offered');
  });

  it('names the place the lookup took when it is not the one meant', () => {
    const wrong = { match: 'words', name: 'Brückenwirt', source: 'mapkit' } as const;
    const turns = askedTurns(
      report([
        // Its name kept by the run.
        ['missed', turn(outcome('Kaffeebrückel', { candidates: [wrong], took: 'Brückenwirt' }))],
        // An earlier report: the first candidate says it, unless it is only offered.
        ['offered', turn(outcome('Kaffeebrückel', { candidates: [wrong], offered: 2 }))],
        ['text', turn(outcome('Café Prückel', { candidates: [{ ...wrong, match: 'search' }] }))],
        [
          'taken',
          turn(
            outcome('Café Prückel', {
              candidates: [wrong],
              offered: 1,
              taken: true,
              took: 'Café Prückel',
            }),
          ),
        ],
        // A list asked always: what the lookup took before it, not what stands first now.
        [
          'hidden',
          turn(
            outcome('Kaffeebrückel', {
              candidates: [wrong],
              offered: 2,
              took: 'Brückenwirt',
              withoutList: { taken: false, took: 'Brückenwirt' },
            }),
          ),
        ],
      ]),
      cases,
    );
    // A listed name taken from a score is the run's take, not the lookup's: it had taken nothing.
    const [byList, beside] = askedTurns(
      report([
        [
          'missed',
          turn(
            outcome('Kaffeebrückel', {
              candidates: [{ match: 'exact', name: 'Café Brückl', source: 'mapkit' }],
              took: 'Café Brückl',
              withoutList: { taken: false },
            }),
          ),
        ],
        // And beside a place the lookup took wrongly, what stands in the outcome is still that place.
        [
          'offered',
          turn(
            outcome('Kaffeebrückel', {
              candidates: [wrong],
              offered: 2,
              took: 'Café Brückl',
              withoutList: { offered: 3, taken: false, took: 'Brückenwirt' },
            }),
          ),
        ],
      ]),
      cases,
    );
    expect(byList?.took).toBeUndefined();
    expect(beside?.took).toBe('Brückenwirt');
    expect([byList, beside].map((each) => tookNothing(each!))).toEqual([true, false]);
    expect(turns.map((each) => each.took)).toEqual([
      'Brückenwirt',
      'Brückenwirt',
      undefined,
      undefined,
      'Brückenwirt',
    ]);
  });

  it('counts a case as blind when it is blind now, whatever its report says', () => {
    // A report from before the case was made blind has no flag for it.
    const [turnNow] = askedTurns(report([['hidden', turn(outcome('Kaffeebrückel'))]]), cases);
    expect(turnNow?.blind).toBe(true);
    // And a case the report calls blind stays so when its flag has gone.
    const [turnThen] = askedTurns(
      report([['missed', turn(outcome('Kaffeebrückel')), true]]),
      cases,
    );
    expect(turnThen?.blind).toBe(true);
  });

  it('has nothing to read in a report that kept no words', () => {
    const { asked: _asked, ...before } = outcome('Kaffeebrückel');
    expect(askedTurns(report([['missed', turn(before, ['location'])]]), cases)).toEqual([]);
    expect(askedTurns(report([['missed', turn(undefined)]]), cases)).toEqual([]);
  });
});

describe('casesList', () => {
  it('lists every name the open cases give once, an address as its street', () => {
    const list = casesList(
      [
        benchCase('a', { place: ['Café Prückel'] }),
        benchCase('b', { place: ['Café Prückel', 'Prückel'] }),
        benchCase('c', { place: ['Wollzeile 5'] }),
        benchCase('d', { location: 'office' }),
        // A blind case's place is no name of a list that is printed.
        benchCase('e', { place: ['Kaffemik'] }, true),
      ],
      NEAR,
    );
    expect(list.map((place) => [place.name, place.kind])).toEqual([
      ['Café Prückel', ''],
      ['Prückel', ''],
      ['Wollzeile', 'highway=cases'],
    ]);
    // A number inside a name is the name's: only one at its end is a house number.
    expect(
      casesList([benchCase('f', { place: ['Café 7stern', 'Straße des 17. Juni 135'] })], NEAR).map(
        (place) => [place.name, place.kind],
      ),
    ).toEqual([
      ['Café 7stern', ''],
      ['Straße des 17. Juni', 'highway=cases'],
    ]);
    const index = buildIndex(list, NEAR);
    const address = asked({ names: ['Wollzeile 5'], texts: ['Waldseile 5'] });
    expect(rankTurn(index, address, 'both').at).toBe(1);
    expect(listHolds(index, address)).toBe(true);
    // A house number of two parts is held whole, and each of a place's names by its own number.
    const compound = asked({
      names: ['Wollzeile 46/2', 'Wollzeile 46'],
      texts: ['Wollzeile 46/2'],
    });
    expect(rankTurn(index, compound, 'both').at).toBe(1);
    expect(listHolds(index, compound)).toBe(true);
    expect(listHolds(index, asked({ names: ['Wollzeile 46/2'], texts: [] }))).toBe(true);
    expect(listHolds(index, asked({ names: ['Neubaugasse 46/2'], texts: [] }))).toBe(false);
  });
});

describe('meantNames', () => {
  const list: ReadonlyArray<ListedPlace> = [
    ...LIST,
    { kind: 'amenity=cafe', lat: 48.3, lng: 16.5, name: 'Café Prückel' },
    { kind: 'amenity=restaurant', lat: 48.19, lng: 16.3, name: 'Plachutta Hietzing' },
    { kind: 'tourism=hotel', lat: 47.8, lng: 13.04, name: 'Hotel Wollzeile' },
  ];

  it("keeps the names that are a turn's place to the letter, an address as its street", () => {
    const kept = meantNames(
      list,
      [asked({ names: ['Cafe Pruckel'], texts: [] }), asked({ names: ['Wollzeile 5'], texts: [] })],
      NEAR,
    );
    expect([...kept].sort()).toEqual(['cafepruckel', 'wollzeile']);
  });

  it('keeps the nearest name that begins or ends with a place the list has under no name of its own', () => {
    const kept = meantNames(
      list,
      [asked({ names: ['Plachutta'], texts: [] }), asked({ names: ['Kaffemik'], texts: [] })],
      NEAR,
    );
    expect([...kept]).toEqual(['plachuttawollzeile']);
  });
});

describe('otherLocations', () => {
  it('lists each location text that has no place meant, of the open cases only', () => {
    expect(
      otherLocations([
        benchCase('a', { location: 'office' }),
        benchCase('b', { locationIs: 'room 3' }),
        benchCase('c', { location: 'office' }),
        benchCase('d', { location: 'prückel', place: ['Café Prückel'] }),
        benchCase('e', { location: null }),
        benchCase('f', { location: 'a blind text' }, true),
        benchCase('g', { title: 'no location' }),
      ]),
    ).toEqual(['office', 'room 3']);
  });
});

describe('rankTurn and tallyRanks', () => {
  const index = buildIndex(LIST, NEAR);

  it('says where the place meant stands and what stands first', () => {
    const first = rankTurn(
      index,
      asked({ names: ['Café Prückel'], texts: ['Kaffeebrückel'] }),
      'both',
    );
    expect(first.at).toBe(1);
    expect(first.first?.place.name).toBe('Café Prückel');
    const second = rankTurn(
      index,
      asked({ names: ['Café Brückl'], texts: ['Kaffeebrückel'] }),
      'both',
    );
    expect(second.at).toBe(2);
    const absent = rankTurn(
      index,
      asked({ names: ['Kaffemik'], texts: ['Kaffeebrückel'] }),
      'both',
    );
    expect(absent.at).toBeUndefined();
    expect(absent.first?.place.name).toBe('Café Prückel');
  });

  it('reads a reading of the words too', () => {
    const rank = rankTurn(
      index,
      asked({ names: ['Plachutta'], texts: ['Blah Hooter', 'Blachuta'] }),
      'both',
    );
    expect(rank.at).toBe(1);
    expect(rank.first?.text).toBe('Blachuta');
  });

  it('counts first, second or third, lower and absent, and what the list does not hold', () => {
    const ranks = [
      rankTurn(index, asked({ names: ['Café Prückel'], texts: ['Kaffeebrückel'] }), 'both'),
      rankTurn(index, asked({ names: ['Café Brückl'], texts: ['Kaffeebrückel'] }), 'both'),
      rankTurn(index, asked({ names: ['Kaffemik'], texts: ['Kaffeebrückel'] }), 'both'),
      rankTurn(index, asked({ names: ['Plachutta'], texts: ['Besprechungsraum'] }), 'both'),
    ];
    expect(tallyRanks(index, ranks)).toEqual({
      absent: 2,
      first: 1,
      lower: 0,
      topThree: 1,
      turns: 4,
      unlisted: 1,
    });
  });
});

describe('reachLine', () => {
  it('looks as deep as it is asked for the place meant', () => {
    // Twelve names, each a letter further from the words than the one before.
    const many: ReadonlyArray<ListedPlace> = Array.from({ length: 12 }, (_, at) => ({
      kind: 'amenity=cafe',
      lat: 48.2082,
      lng: 16.3738,
      name: `Gasthaus Pöschl${'x'.repeat(at)}`,
    }));
    const index = buildIndex(many, NEAR);
    const twelfth = asked({
      names: [`Gasthaus Pöschl${'x'.repeat(11)}`],
      texts: ['Gasthaus Pöschl'],
    });
    expect(rankTurn(index, twelfth, 'letters').at).toBeUndefined();
    expect(rankTurn(index, twelfth, 'letters', 100).at).toBe(12);
  });

  it('counts per depth the turns whose place is among that many first names', () => {
    const turnAsked = asked({ names: [], texts: [] });
    expect(
      reachLine('missed', [
        { at: 1, turn: turnAsked },
        { at: 3, turn: turnAsked },
        { at: 25, turn: turnAsked },
        { turn: turnAsked },
      ]),
    ).toBe(
      '   missed                             among the first 1:  1 · 3:  2 · 10:  2 · 30:  3 · 100:  3 of 4',
    );
  });
});

describe('takeCosts', () => {
  const index = buildIndex(LIST, NEAR);
  const ranks = [
    // Right, whole: 1.
    rankTurn(index, asked({ names: ['Café Prückel'], texts: ['Café Prückel'] }), 'both'),
    // Right, a letter off.
    rankTurn(index, asked({ names: ['Café Prückel'], texts: ['Cafe Pruckl'] }), 'both'),
    // Wrong, whole: the words name another place of the list.
    rankTurn(index, asked({ names: ['Kaffemik'], texts: ['Café Brückl'] }), 'both'),
    // Nothing first.
    rankTurn(index, asked({ names: ['Kaffemik'], texts: ['Besprechungsraum'] }), 'both'),
  ];

  it('counts per score the first names that would be taken, right and wrong', () => {
    const costs = takeCosts(ranks);
    expect(costs.find((cost) => cost.score === 1)).toEqual({ right: 1, score: 1, wrong: 1 });
    expect(costs.find((cost) => cost.score === 0.5)).toEqual({ right: 2, score: 0.5, wrong: 1 });
  });

  it('counts a run only where the lookup had taken nothing', () => {
    const name: ListedName = {
      found: 'Café Prückel',
      meant: true,
      name: 'Café Prückel',
      query: 'Café Prückel',
      score: 1,
      taken: false,
      text: 'words',
    };
    const turns = [
      asked({ listed: [name], names: [], texts: [] }),
      // Asked always: beside a place taken rightly, and beside one taken wrongly, nothing is taken.
      asked({ listed: [name], names: [], standing: 'taken', texts: [] }),
      asked({ listed: [{ ...name, meant: false }], names: [], texts: [], took: 'Brückenwirt' }),
    ];
    expect(turns.map(tookNothing)).toEqual([true, false, false]);
    expect(takeCostsOfRun(turns).find((cost) => cost.score === 1)).toEqual({
      right: 1,
      score: 1,
      wrong: 0,
    });
  });

  it('counts a run by the first name MapKit had a place under', () => {
    const name = (more: Partial<ListedName>): ListedName => ({
      found: 'Café Prückel',
      meant: true,
      name: 'Café Prückel',
      query: 'Café Prückel',
      score: 0.9,
      taken: false,
      text: 'words',
      ...more,
    });
    const { found: _found, ...unknown } = name({ meant: false, score: 1 });
    const costs = takeCostsOfRun([
      asked({ listed: [name({})], names: [], texts: [] }),
      asked({ listed: [name({ meant: false, score: 0.96 })], names: [], texts: [] }),
      // MapKit has no place under the first name: nothing is taken, whatever the second is.
      asked({ listed: [unknown, name({ score: 1 })], names: [], texts: [] }),
      asked({ names: [], texts: [] }),
    ]);
    expect(costs.find((cost) => cost.score === 0.95)).toEqual({ right: 0, score: 0.95, wrong: 1 });
    expect(costs.find((cost) => cost.score === 0.9)).toEqual({ right: 1, score: 0.9, wrong: 1 });
  });
});

describe('rankLine', () => {
  it('names the turn, its standing, the words, the rank and the first name with its reading', () => {
    const index = buildIndex(LIST, NEAR);
    const line = rankLine(
      rankTurn(index, asked({ names: ['Plachutta'], texts: ['Blah Hooter', 'Blachuta'] }), 'both'),
    );
    expect(line).toContain('case#1');
    expect(line).toContain('missed');
    expect(line).toContain('“Blah Hooter” →  1 | Plachutta Wollzeile');
    expect(line).toContain('as “Blachuta”');
  });
});
