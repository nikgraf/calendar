import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { loadCases } from './cases.ts';
import {
  buildIndex,
  INDEX_VARIANTS,
  type IndexVariant,
  type ListedPlace,
  loadPlaceList,
  nameKey,
  type PlaceIndex,
  rankIndex,
  sampleList,
} from './placeIndex.ts';
import { CASES_LIST, listedOptionsOf } from './placeIndexLookup.ts';
import {
  type AskedTurn,
  askedTurns,
  casesList,
  costLines,
  meantNames,
  otherLocations,
  rankLine,
  rankTurn,
  REACH_DEPTHS,
  reachLine,
  type RankTally,
  STANDINGS,
  type TakeCost,
  takeCosts,
  takeCostsOfRun,
  tallyLine,
  tallyRanks,
  tookNothing,
  type TurnRank,
} from './placeIndexScore.ts';
import { CITIES } from './places.ts';
import { gitSha } from './providers.ts';
import type { BenchReport } from './report.ts';

/**
 * The place index bench: what a list of the area's names would have done
 * for the places of a model bench run (`MODEL_BENCH_PLACES=mapkit`),
 * scored from that run's report without a model or MapKit. Each turn's
 * words (the location its draft held and the hearing's other readings of
 * it) are held against the list by letters, by sound and by both, on the
 * cases' own names, on a thousand names drawn from the list and on the
 * whole list: where the place meant stands, and how often another name
 * stands first as high. Measured, never gated.
 *
 *   MODEL_BENCH=1 E2E=1 MODEL_BENCH_PLACE_INDEX_REPORT=<report.json> MODEL_BENCH_PLACE_INDEX=<list.tsv> \
 *     pnpm exec vp test run apps/desktop/e2e/bench/placeIndexBench.e2e.ts
 *
 * Without MODEL_BENCH_PLACE_INDEX only the cases' own names are a list.
 * MODEL_BENCH_PLACE_INDEX_VARIANT picks the variant whose turns are
 * printed one by one (`both`). A report of a run that asked a list too
 * also says what MapKit made of the list's names.
 */

const BENCH_DIR = import.meta.dirname;
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
/** The city the model bench's user lives in. */
const NEAR = CITIES['vienna']!;
/** Names in the list drawn from the whole one, and the draws it is averaged over. */
const SAMPLE_SIZE = 1000;
const SAMPLE_SEEDS = [1, 2, 3] as const;

const stampOf = (when: string): string =>
  when.replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15);

interface ListScore {
  /** Every turn by its location's words alone, without the hearing's other readings. */
  readonly alone: RankTally;
  readonly costs: ReadonlyArray<TakeCost>;
  readonly costsUntaken: ReadonlyArray<TakeCost>;
  readonly list: string;
  /** Milliseconds the whole list takes per turn, on this machine. */
  readonly msPerTurn: number;
  readonly names: number;
  readonly standings: Readonly<Record<string, RankTally>>;
  readonly tally: RankTally;
  readonly turns: ReadonlyArray<{
    readonly at?: number | undefined;
    readonly first?: string | undefined;
    readonly id: string;
    readonly score?: number | undefined;
  }>;
  readonly variant: IndexVariant;
}

const scoreList = (
  list: string,
  index: PlaceIndex,
  turns: ReadonlyArray<AskedTurn>,
  variant: IndexVariant,
): { readonly ranks: ReadonlyArray<TurnRank>; readonly score: ListScore } => {
  const started = performance.now();
  const ranks = turns.map((turn) => rankTurn(index, turn, variant));
  const msPerTurn = (performance.now() - started) / Math.max(1, turns.length);
  // The readings set aside: what the location's own words find.
  const alone = turns.map((turn) =>
    rankTurn(index, { ...turn, texts: turn.texts.slice(0, 1) }, variant),
  );
  return {
    ranks,
    score: {
      alone: tallyRanks(index, alone),
      costs: takeCosts(ranks),
      // Where the lookup took nothing: the turns a list's first name could be taken in.
      costsUntaken: takeCosts(ranks.filter((rank) => tookNothing(rank.turn))),
      list,
      msPerTurn,
      names: index.entries.length,
      standings: Object.fromEntries(
        STANDINGS.map((standing) => [
          standing,
          tallyRanks(
            index,
            ranks.filter((rank) => rank.turn.standing === standing),
          ),
        ]),
      ),
      tally: tallyRanks(index, ranks),
      // A blind case's turn is in the counts and in no list.
      turns: ranks
        .filter((rank) => !rank.turn.blind)
        .map((rank) => ({
          ...(rank.at === undefined ? {} : { at: rank.at }),
          ...(rank.first === undefined
            ? {}
            : { first: rank.first.place.name, score: rank.first.score }),
          id: rank.turn.id,
        })),
      variant,
    },
  };
};

/** What a run that asked a list too got from MapKit for the list's names. */
const runLines = (turns: ReadonlyArray<AskedTurn>): ReadonlyArray<string> => {
  const asked = turns.filter((turn) => turn.listed !== undefined);
  if (asked.length === 0) {
    return [];
  }
  const firstMeant = asked.filter((turn) => turn.listed?.[0]?.meant === true).length;
  const anyMeant = asked.filter((turn) => turn.listed?.some((name) => name.meant)).length;
  const names = asked.flatMap((turn) => turn.listed ?? []);
  // A run that asks always asks beside a place the lookup took too: nothing is taken there.
  const untaken = asked.filter(tookNothing).length;
  const where =
    untaken === asked.length
      ? 'the lookup had taken nothing'
      : `in ${String(untaken)} the lookup had taken nothing, in ${String(asked.length - untaken)} it had taken a place`;
  return [
    `\n   The run asked its list for ${String(asked.length)} turns (${where}) and MapKit for ${String(names.length)} names:`,
    `   MapKit has a place nearby under ${String(names.filter((name) => name.found !== undefined).length)} of them; the place meant is under the first name in ${String(firstMeant)} turns, under one of the three in ${String(anyMeant)}.`,
    `   The first name MapKit has a place under, taken unasked, over the ${String(untaken)} turns where the lookup had taken nothing:`,
    ...costLines(takeCostsOfRun(asked)),
  ];
};

describe.skipIf(process.env['MODEL_BENCH'] !== '1')('place index bench', () => {
  // A whole city's names take minutes: the e2e suite's minute would fail it and run it again.
  it(
    'holds a list of names against the places a model bench run asked for',
    {
      timeout: 120 * 60_000,
    },
    () => {
      const sha = gitSha(ROOT);
      const reportPath = process.env['MODEL_BENCH_PLACE_INDEX_REPORT'];
      if (reportPath === undefined || reportPath === '') {
        throw new Error(
          'MODEL_BENCH_PLACE_INDEX_REPORT names the model bench report whose places are scored',
        );
      }
      const report = JSON.parse(readFileSync(reportPath, 'utf8')) as BenchReport;
      const cases = loadCases(join(BENCH_DIR, 'cases'));
      const turns = askedTurns(report, cases);
      const options = listedOptionsOf(process.env);
      const printed: IndexVariant =
        options?.variant ??
        INDEX_VARIANTS.find(
          (variant) => variant === process.env['MODEL_BENCH_PLACE_INDEX_VARIANT'],
        ) ??
        'both';
      const whole: ReadonlyArray<ListedPlace> | undefined =
        options === undefined || options.path === CASES_LIST
          ? undefined
          : loadPlaceList(options.path);
      // The cases' own names, as a run with MODEL_BENCH_PLACE_INDEX=cases lists them: every
      // open case's, whichever cases the run chose, so a rank here is a rank in that run.
      const own = casesList(cases, NEAR);
      const lines: Array<string> = [
        `\nPLACE INDEX BENCH — ${sha}, ${report.provider} of ${report.when} (${report.sha})`,
        `   ${String(turns.length)} turns with a place asked: ${STANDINGS.map(
          (standing) =>
            `${standing} ${String(turns.filter((turn) => turn.standing === standing).length)}`,
        ).join(' · ')} without a list\n`,
      ];
      if (turns.length === 0) {
        lines.push(
          '   The report keeps no words asked: run the model bench with MODEL_BENCH_PLACES=mapkit at this commit or later.',
        );
      }
      const wrong = turns.filter((turn) => turn.took !== undefined);
      lines.push(
        `   the lookup took a place unasked in ${String(
          turns.filter((turn) => turn.standing === 'taken').length + wrong.length,
        )} turns, in ${String(wrong.length)} of them a place that is not the one meant (${STANDINGS.filter(
          (standing) => standing !== 'taken',
        )
          .map(
            (standing) =>
              `${standing} ${String(wrong.filter((turn) => turn.standing === standing).length)}`,
          )
          .join(' · ')})\n`,
      );
      const lists: Array<{ readonly index: PlaceIndex; readonly name: string }> = [
        { index: buildIndex(own, NEAR), name: "the cases' names" },
      ];
      if (whole !== undefined) {
        // The names a smaller list must keep: the places the turns mean, where the whole list has them.
        const kept = meantNames(whole, turns, NEAR);
        const meant = (place: ListedPlace): boolean => kept.has(nameKey(place.name));
        for (const seed of SAMPLE_SEEDS) {
          lists.push({
            index: buildIndex(sampleList(whole, { keep: meant, seed, size: SAMPLE_SIZE }), NEAR),
            name: `a thousand, draw ${String(seed)}`,
          });
        }
        lists.push({ index: buildIndex(whole, NEAR), name: 'the whole list' });
      }
      const scores: Array<ListScore> = [];
      for (const { index, name } of lists) {
        lines.push(`== ${name}: ${String(index.entries.length)} names`);
        for (const variant of INDEX_VARIANTS) {
          const { ranks, score } = scoreList(name, index, turns, variant);
          scores.push(score);
          lines.push(tallyLine(`${variant}, every turn`, score.tally));
          for (const standing of STANDINGS) {
            const tally = score.standings[standing];
            if (tally !== undefined && tally.turns > 0) {
              lines.push(tallyLine(`   ${standing} without a list`, tally));
            }
          }
          lines.push(
            tallyLine(`   every turn, the words alone`, score.alone),
            `      the first name taken unasked, every turn (${score.msPerTurn.toFixed(0)} ms a turn):`,
            ...costLines(score.costs),
            '      the first name taken unasked, where the lookup took nothing:',
            ...costLines(score.costsUntaken),
          );
          if (variant === printed && !/draw [23]$/u.test(name)) {
            lines.push(...ranks.filter((rank) => !rank.turn.blind).map(rankLine));
          }
          if (variant === printed && index === lists.at(-1)?.index && whole !== undefined) {
            // How deep the whole list holds the places: what more than three names could reach.
            const deep = turns.map((turn) => rankTurn(index, turn, variant, REACH_DEPTHS.at(-1)));
            lines.push(
              reachLine('every turn', deep),
              reachLine(
                '   missed without a list',
                deep.filter((rank) => rank.turn.standing === 'missed'),
              ),
            );
          }
        }
        lines.push('');
      }
      lines.push(...runLines(turns));
      // What the whole list gives for locations that are no case's place meant: its cost elsewhere.
      const others = otherLocations(cases);
      const last = lists.at(-1);
      const offered: Array<{
        readonly first?: string;
        readonly score?: number;
        readonly text: string;
      }> = [];
      if (whole !== undefined && last !== undefined) {
        lines.push(
          `\n   ${String(others.length)} other location texts of the open cases (no place meant), on the whole list, ${printed}:`,
        );
        for (const text of others) {
          const [first] = rankIndex(last.index, [text], { limit: 1, variant: printed });
          offered.push({
            ...(first === undefined ? {} : { first: first.place.name, score: first.score }),
            text,
          });
          lines.push(
            `      “${text}” → ${first === undefined ? 'nothing' : `${first.place.name} ${first.score.toFixed(2)}`}`,
          );
        }
      }
      const when = new Date().toISOString();
      const dir = join(
        process.env['MODEL_BENCH_OUT'] ?? join(ROOT, 'output', 'bench'),
        'place-index',
      );
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `place-index-${stampOf(when)}-${sha}.json`);
      writeFileSync(
        path,
        `${JSON.stringify({ list: options?.path, offered, report: reportPath, scores, sha, when }, null, 2)}\n`,
      );
      lines.push(`   report: ${path}\n`);
      process.stdout.write(`${lines.join('\n')}\n`);
      expect(scores.length).toBeGreaterThan(0);
    },
  );
});
