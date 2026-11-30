import type { BenchCase, Expectation } from './cases.ts';
import { fold } from './check.ts';
import { distanceMeters } from '@calendar/core/geo/regions';
import {
  houseNumbersOf,
  type IndexHit,
  type IndexVariant,
  isListedPlaceMeant,
  type ListedPlace,
  nameKey,
  type PlaceIndex,
  rankIndex,
  withoutHouseNumber,
} from './placeIndex.ts';
import type { ListedName, PlaceOutcome } from './places.ts';
import type { BenchReport, TurnReport } from './report.ts';

/**
 * What a list of names would have done for the turns of a model bench
 * report whose place was asked of MapKit: where the place meant stands
 * among the names the list gives for the words that were asked, and how
 * often a wrong name stands first as high as the right ones do. Scored
 * from the report's words alone: no model, no MapKit.
 */

/** What the lookup made of a turn's place without a list. */
export const STANDINGS = ['missed', 'offered', 'text', 'taken'] as const;
export type Standing = (typeof STANDINGS)[number];

/** A turn whose place a run asked for, as a list is held against it. */
export interface AskedTurn {
  /** A blind case's turn is counted and never named. */
  readonly blind: boolean;
  readonly id: string;
  /** What a run that asked a list too got from it, MapKit's answers with it. */
  readonly listed?: ReadonlyArray<ListedName> | undefined;
  /** The case's names for the place meant. */
  readonly names: ReadonlyArray<string>;
  readonly standing: Standing;
  /** The location as the draft held it, then the hearing's other readings of it. */
  readonly texts: ReadonlyArray<string>;
  /**
   * The place the lookup took unasked, when it is not the place meant: a
   * wrong place stands in the draft, and a list asked only where nothing
   * was taken is not asked here.
   */
  readonly took?: string | undefined;
}

const placeOf = (turn: TurnReport): PlaceOutcome | undefined =>
  (turn.outcome as { readonly draft?: { readonly place?: PlaceOutcome } } | null | undefined)?.draft
    ?.place;

/** Whether the location's text alone is right: it holds, or is, the text the case expects. */
const rightAsText = (location: string, expectation: Expectation): boolean =>
  (typeof expectation.location !== 'string' ||
    fold(location).includes(fold(expectation.location))) &&
  (expectation.locationIs === undefined || fold(location) === fold(expectation.locationIs));

/**
 * Where the lookup stood without a list, as the report's own tally
 * reads it: taken, offered, right by its text alone, or missed.
 */
const standingOf = (place: PlaceOutcome, location: string, expectation: Expectation): Standing => {
  const before = place.withoutList ?? place;
  if (before.taken) {
    return 'taken';
  }
  if (before.offered !== undefined) {
    return 'offered';
  }
  return rightAsText(location, expectation) ? 'text' : 'missed';
};

/**
 * The place the lookup took without a list, where it is not the one
 * meant. A report from before the name was kept says it by its first
 * candidate: taken when it resembles the words and no other reading
 * found it (`preselectedPlace`).
 */
const wrongTake = (place: PlaceOutcome): { readonly took?: string } => {
  const before = place.withoutList ?? place;
  if (before.taken) {
    return {};
  }
  const [first] = place.candidates;
  const took =
    before.took ??
    (place.withoutList === undefined &&
    first !== undefined &&
    first.match !== 'search' &&
    first.alternative === undefined
      ? first.name
      : undefined);
  return took === undefined ? {} : { took };
};

/**
 * The turns of a report whose place was asked, with the words asked and
 * the names their cases give. A report from before the words were kept
 * (`PlaceOutcome.asked`) has none: it needs a run.
 */
export const askedTurns = (
  report: BenchReport,
  cases: ReadonlyArray<BenchCase>,
): ReadonlyArray<AskedTurn> => {
  const byId = new Map(cases.map((benchCase) => [benchCase.id, benchCase]));
  return report.cases.flatMap((caseReport) =>
    caseReport.turns.flatMap((turn, at): ReadonlyArray<AskedTurn> => {
      const place = placeOf(turn);
      const benchCase = byId.get(caseReport.id);
      const expectation = benchCase?.turns[at]?.expect;
      const names = expectation?.place;
      if (
        place?.asked === undefined ||
        benchCase === undefined ||
        expectation === undefined ||
        names === undefined
      ) {
        return [];
      }
      return [
        {
          // Blind as the case is now, as a rescore reads it: a report from before the flag
          // must not have its words printed. And blind still when only the report says so.
          blind: benchCase.blind || caseReport.blind === true,
          id: `${caseReport.id}#${String(at + 1)}`,
          ...(place.listed === undefined ? {} : { listed: place.listed }),
          names,
          standing: standingOf(place, place.asked.location, expectation),
          ...wrongTake(place),
          texts: [place.asked.location, ...place.asked.alternatives],
        },
      ];
    }),
  );
};

/**
 * The cases' own names as a list: every place meant, at the user's point
 * (no place is nearer). The open cases' only: a list's names are printed
 * and kept in reports, and a blind case's words are in neither.
 */
export const casesList = (
  cases: ReadonlyArray<BenchCase>,
  near: { readonly lat: number; readonly lng: number },
): ReadonlyArray<ListedPlace> =>
  [
    ...new Set(
      cases
        .filter((benchCase) => !benchCase.blind)
        .flatMap((benchCase) => benchCase.turns.flatMap((turn) => turn.expect.place ?? [])),
    ),
  ].map((name) => ({
    // An address is its street's name and a number: listed as a street, it takes the number said.
    kind: houseNumbersOf(name).length > 0 ? 'highway=cases' : '',
    lat: near.lat,
    lng: near.lng,
    name: withoutHouseNumber(name),
  }));

/**
 * The location texts of the cases that give no place meant, each once:
 * rooms, offices, made-up venues and places written as they are. What a
 * list offers for them says what it costs where it is not needed. The
 * open cases' only: a blind case's words are printed nowhere.
 */
export const otherLocations = (cases: ReadonlyArray<BenchCase>): ReadonlyArray<string> => [
  ...new Set(
    cases
      .filter((benchCase) => !benchCase.blind)
      .flatMap((benchCase) =>
        benchCase.turns.flatMap(({ expect: expectation }) => {
          const text =
            typeof expectation.location === 'string'
              ? expectation.location
              : expectation.locationIs;
          return expectation.place === undefined && text !== undefined ? [text] : [];
        }),
      ),
  ),
];

/**
 * The names of a whole list that are the turns' places: per turn the
 * list's names that are one of the case's names to the letter, else the
 * nearest that begins or ends with one. What a smaller list drawn from
 * the whole one keeps, so the draws differ only in the other names.
 */
export const meantNames = (
  places: ReadonlyArray<ListedPlace>,
  turns: ReadonlyArray<AskedTurn>,
  near: { readonly lat: number; readonly lng: number },
): ReadonlySet<string> => {
  const keyed = places.map((place) => ({ key: nameKey(place.name), place }));
  const kept = new Set<string>();
  for (const turn of turns) {
    // An address is its street here: the list holds no house numbers.
    const names = turn.names.map(withoutHouseNumber);
    const wanted = new Set(names.map(nameKey));
    const exact = keyed.filter(({ key }) => wanted.has(key));
    if (exact.length > 0) {
      for (const { key } of exact) {
        kept.add(key);
      }
      continue;
    }
    const alike = keyed
      .filter(({ place }) =>
        isListedPlaceMeant({ away: 0, place, query: place.name, score: 1, text: '' }, names),
      )
      .sort((a, b) => distanceMeters(near, a.place) - distanceMeters(near, b.place));
    if (alike[0] !== undefined) {
      kept.add(alike[0].key);
    }
  }
  return kept;
};

/** Names looked at per turn: past these the place meant is as good as absent. */
export const RANK_DEPTH = 10;

/** Where the place meant stands among a list's names for one turn. */
export interface TurnRank {
  /** Its place among the names, from 1; none when it is not among the first `RANK_DEPTH`. */
  readonly at?: number | undefined;
  /** The name that stands first, whatever it is. */
  readonly first?: IndexHit | undefined;
  readonly turn: AskedTurn;
}

export const rankTurn = (
  index: PlaceIndex,
  turn: AskedTurn,
  variant: IndexVariant,
  depth: number = RANK_DEPTH,
): TurnRank => {
  const hits = rankIndex(index, turn.texts, { limit: depth, variant });
  const at = hits.findIndex((hit) => isListedPlaceMeant(hit, turn.names));
  return { ...(at === -1 ? {} : { at: at + 1 }), first: hits[0], turn };
};

/** Whether a list holds a turn's place at all, under whichever of its names. */
export const listHolds = (index: PlaceIndex, turn: AskedTurn): boolean =>
  // Each of the place's names by itself: an address with its own house number, whole ("46/2").
  turn.names.some((name) => {
    const numbers = houseNumbersOf(name);
    return index.entries.some(({ place, street }) =>
      isListedPlaceMeant(
        {
          away: 0,
          place,
          query: [place.name, ...(street === undefined ? [] : numbers)].join(' '),
          score: 1,
          text: '',
        },
        [name],
      ),
    );
  });

export interface RankTally {
  /** Not among the first `RANK_DEPTH` names. */
  readonly absent: number;
  readonly first: number;
  /** Fourth to `RANK_DEPTH`th. */
  readonly lower: number;
  /** Second or third. */
  readonly topThree: number;
  readonly turns: number;
  /** Of the absent: the list does not hold the place under any of its names. */
  readonly unlisted: number;
}

export const tallyRanks = (index: PlaceIndex, ranks: ReadonlyArray<TurnRank>): RankTally => {
  const absent = ranks.filter((rank) => rank.at === undefined);
  return {
    absent: absent.length,
    first: ranks.filter((rank) => rank.at === 1).length,
    lower: ranks.filter((rank) => rank.at !== undefined && rank.at > 3).length,
    topThree: ranks.filter((rank) => rank.at === 2 || rank.at === 3).length,
    turns: ranks.length,
    unlisted: absent.filter((rank) => !listHolds(index, rank.turn)).length,
  };
};

const pad = (value: number | string, width: number): string => String(value).padStart(width);

/** How far down a list is looked for the place meant, when the question is what a second look could reach. */
export const REACH_DEPTHS = [1, 3, 10, 30, 100] as const;

/**
 * Per depth, the turns whose place meant is among that many first names
 * (`ranks` looked the deepest of them down): what asking only three
 * names leaves in the list.
 */
export const reachLine = (label: string, ranks: ReadonlyArray<TurnRank>): string =>
  `   ${label.padEnd(34)} among the first ${REACH_DEPTHS.map(
    (depth) =>
      `${String(depth)}: ${pad(ranks.filter((rank) => rank.at !== undefined && rank.at <= depth).length, 2)}`,
  ).join(' · ')} of ${String(ranks.length)}`;

/** The scores a first name is taken from, as the cost table lists them. */
export const TAKE_SCORES = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.6, 0.5] as const;

/** At one score: the turns whose first name would be taken, right and wrong. */
export interface TakeCost {
  readonly right: number;
  readonly score: number;
  readonly wrong: number;
}

/**
 * What taking the first name unasked would do, per score from which it
 * is taken: the turns where that name is the place meant, and the ones
 * where it is another place (a wrong preselect).
 */
export const takeCosts = (ranks: ReadonlyArray<TurnRank>): ReadonlyArray<TakeCost> =>
  TAKE_SCORES.map((score) => {
    const taken = ranks.filter((rank) => rank.first !== undefined && rank.first.score >= score);
    const right = taken.filter((rank) => rank.at === 1).length;
    return { right, score, wrong: taken.length - right };
  });

/**
 * Whether the lookup took no place for a turn, right or wrong: the only
 * turns a list's first name can be taken in (beside a place the lookup
 * took, a listed name is only offered).
 */
export const tookNothing = (turn: AskedTurn): boolean =>
  turn.standing !== 'taken' && turn.took === undefined;

/**
 * The same from a run that asked MapKit for each name (`ListedName`),
 * over the turns where the lookup took nothing: taken is the first name
 * MapKit has a place under, right when that place is the place meant.
 */
export const takeCostsOfRun = (turns: ReadonlyArray<AskedTurn>): ReadonlyArray<TakeCost> =>
  TAKE_SCORES.map((score) => {
    const taken = turns.filter(tookNothing).flatMap((turn) => {
      const [first] = turn.listed ?? [];
      return first !== undefined && first.found !== undefined && first.score >= score
        ? [first]
        : [];
    });
    const right = taken.filter((first) => first.meant).length;
    return { right, score, wrong: taken.length - right };
  });

/** One line of the grid: a list and a variant, over some turns. */
export const tallyLine = (label: string, tally: RankTally): string =>
  `   ${label.padEnd(34)} first ${pad(tally.first, 2)} · top three ${pad(tally.first + tally.topThree, 2)} · lower ${pad(tally.lower, 2)} · absent ${pad(tally.absent, 2)} (not in the list ${pad(tally.unlisted, 2)}) of ${String(tally.turns)}`;

export const costLines = (costs: ReadonlyArray<TakeCost>): ReadonlyArray<string> =>
  costs.map(
    ({ right, score, wrong }) =>
      `      taken from ${score.toFixed(2)}: right ${pad(right, 2)} · wrong ${pad(wrong, 2)}`,
  );

/** A turn's line: what was asked, where the place meant stands and what stands first. */
export const rankLine = ({ at, first, turn }: TurnRank): string => {
  const where = at === undefined ? '–' : String(at);
  const head =
    first === undefined
      ? 'nothing'
      : `${first.place.name} ${first.score.toFixed(2)}${first.text === turn.texts[0] ? '' : ` as “${first.text}”`}`;
  const took = turn.took === undefined ? '' : ` (took ${turn.took})`;
  return `      ${turn.id.padEnd(22)} ${turn.standing.padEnd(7)} “${turn.texts[0] ?? ''}” → ${where.padStart(2)} | ${head}${took}`;
};
