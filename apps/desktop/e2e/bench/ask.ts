import { readFileSync } from 'node:fs';
import { type AskContext, askDays, type AskReading, askReadingOf, askSaid } from '@calendar/ai';
import {
  AskAnswer,
  CalendarInfo,
  calendarKey,
  foldSearchText,
  searchWords,
  TaskListInfo,
} from '@calendar/core';
import { Schema } from 'effect';
import { type Flip, flipLines } from './flips.ts';
import { earlierRun, notCompared, otherDay } from './report.ts';

/**
 * The ask bench's cases: questions to Ask your calendar ("when did I
 * last have lunch with Sarah?", "wie oft war ich heuer beim Zahnarzt?"),
 * alone or as a follow-up (`before`: the question before it and the plan
 * it was answered by, as the app keeps it), and what a person means by
 * them as the app runs it — every part stated, so a part the words leave
 * out is checked too:
 *
 * - `answer`: `latest`, `next`, `count` or `list`;
 * - `words`: what is looked for, any of a few readings (each one compared
 *   as its set of words, folded; `""` is none);
 * - `days`: the days as said, any of a few readings (`"this year"`, or
 *   `{ "from": "January", "to": "March" }` for a span's ends), worked out
 *   by the app's own date reader on the day the bench runs, or `null` for
 *   none — so a case holds on any day;
 * - `calendar`: the calendar or list it names (by name), or `null`;
 * - `kind`: `event`, `task`, or `null` for both — or a few of them, where
 *   each searches the same ("what's left on my groceries list?");
 *
 * or `{ "nothing": true }` for words that ask the calendar nothing, or
 * `{ "act": "new" }` / `{ "act": "change" }` for words after an answer
 * that ask to plan another one like what was found, or to change it (such
 * a case is a follow-up: it has a `before`).
 *
 * The plan is read as the app reads it (`askReadingOf`: held to the
 * words, the calendar looked up, the days read), so the bench scores what
 * a person would see searched.
 */

const DaysSaid = Schema.Union([
  Schema.String,
  Schema.Struct({ from: Schema.String, to: Schema.String }),
]);

type DaysSaid = typeof DaysSaid.Type;

const Kind = Schema.NullOr(Schema.Literals(['event', 'task']));

const Plan = Schema.Struct({
  answer: AskAnswer,
  calendar: Schema.NullOr(Schema.String),
  days: Schema.NullOr(Schema.Array(DaysSaid)),
  kind: Schema.Union([Kind, Schema.Array(Kind)]),
  words: Schema.Array(Schema.String),
});

const AskExpectation = Schema.Union([
  Schema.Struct({ nothing: Schema.Literal(true) }),
  Schema.Struct({ act: Schema.Literals(['change', 'new']) }),
  Plan,
]);

export type AskExpectation = typeof AskExpectation.Type;

const AskCase = Schema.Struct({
  /** A follow-up: the question before it and its plan as the app kept it. */
  before: Schema.optional(
    Schema.Struct({
      plan: Schema.Record(Schema.String, Schema.String),
      question: Schema.String,
    }),
  ),
  /** A blind case: counted in every score, named in no table (the README's blind set). */
  blind: Schema.optional(Schema.Boolean),
  expect: AskExpectation,
  id: Schema.String,
  lang: Schema.Literals(['de', 'en']),
  text: Schema.String,
});

export type AskCase = typeof AskCase.Type;

const decodeCases = Schema.decodeUnknownSync(Schema.Array(AskCase));

/** A day the date reader reads every month and weekday name on, to check a case's days. */
const CHECK_DAY = '2026-06-17';

/** The cases in `ask.json`: one array, ids unique, every day's words ones the app reads. */
export const loadAskCases = (path: string): ReadonlyArray<AskCase> => {
  const cases = decodeCases(JSON.parse(readFileSync(path, 'utf8')));
  const seen = new Set<string>();
  for (const askCase of cases) {
    if (seen.has(askCase.id)) {
      throw new Error(`ask.json: the id "${askCase.id}" is there twice`);
    }
    seen.add(askCase.id);
    const { expect } = askCase;
    if ('act' in expect && askCase.before === undefined) {
      throw new Error(`ask.json: "${askCase.id}" expects an act and has no question before it`);
    }
    const said = 'nothing' in expect || 'act' in expect ? [] : (expect.days ?? []);
    for (const days of said) {
      const parts = typeof days === 'string' ? [days] : [days.from, days.to];
      const unread = parts.find((part) => askDays({ when: part }, 'list', CHECK_DAY) === undefined);
      if (unread !== undefined) {
        throw new Error(`ask.json: "${askCase.id}" names days the app does not read: "${unread}"`);
      }
    }
  }
  return cases;
};

const calendar = (id: string, summary: string) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'bench',
    colorHex: '#4285f4',
    id,
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary,
    timeZone: 'Europe/Vienna',
  });

const list = (id: string, title: string) =>
  TaskListInfo.make({ accountId: 'bench', id, isVisible: true, provider: 'google', title });

/** The calendars and lists a case's question may name. */
export const BENCH_CONTAINERS: Pick<AskContext, 'calendars' | 'taskLists'> = {
  calendars: [
    calendar('work', 'Work'),
    calendar('family', 'Family'),
    calendar('arbeit', 'Arbeit'),
    calendar('familie', 'Familie'),
    calendar('football', 'Football club'),
  ],
  taskLists: [
    list('groceries', 'Groceries'),
    list('errands', 'Errands'),
    list('einkauf', 'Einkauf'),
    list('haushalt', 'Haushalt'),
  ],
};

/** The parts a plan is scored on, in the order a report lists them. */
export const ASK_FIELDS = ['answer', 'words', 'days', 'calendar', 'kind'] as const;

export type AskField = (typeof ASK_FIELDS)[number];

/** What an answer gave for each part, as a report shows it. */
export type AskGot = Readonly<Record<AskField, string>>;

export interface AskCheck {
  readonly failed: ReadonlyArray<AskField>;
  readonly got: AskGot;
}

const NONE = '-';

const wordsKey = (words: ReadonlyArray<string>): string =>
  [...new Set(words)].sort().join(' ') || NONE;

/** The days a reading searches, as a report shows them. */
const daysText = (from: string | undefined, to: string | undefined): string =>
  from === undefined && to === undefined ? NONE : `${from ?? ''}..${to ?? ''}`;

/** The days a case's words name on `today`, read as the app reads them for its answer. */
const expectedDays = (days: DaysSaid, answer: AskAnswer, today: string): string => {
  const read = askDays(typeof days === 'string' ? { when: days } : days, answer, today);
  return daysText(read?.from, read?.to);
};

/** The names of the calendars and lists a query searches. */
const containersText = (reading: Extract<AskReading, { kind: 'plan' }>): string => {
  const names = [
    ...BENCH_CONTAINERS.calendars
      .filter((each) => reading.query.calendars?.includes(calendarKey(each)) === true)
      .map((each) => each.summary),
    ...BENCH_CONTAINERS.taskLists
      .filter((each) => reading.query.lists?.includes(`${each.accountId}:${each.id}`) === true)
      .map((each) => each.title),
  ];
  return names.length === 0 ? NONE : names.sort().join(', ');
};

const everyField = (got: string): AskGot =>
  Object.fromEntries(ASK_FIELDS.map((field) => [field, got])) as Record<AskField, string>;

const readingText = (reading: AskReading): string => {
  if (reading.kind === 'failed') {
    return `refused: ${reading.reason}`;
  }
  if (reading.kind === 'act') {
    return `act: ${reading.act}`;
  }
  return reading.kind === 'plan' ? 'a plan' : reading.kind;
};

/**
 * A reading held against its case: each part right or wrong, and what it
 * was. A question that asks nothing is right only read as nothing, and
 * words that ask to do something only read as that act; any other read
 * as one of them, or refused, gets every part wrong.
 */
export const checkAsk = (expect: AskExpectation, reading: AskReading, today: string): AskCheck => {
  if ('nothing' in expect) {
    return {
      failed: reading.kind === 'nothing' ? [] : ASK_FIELDS,
      got: everyField(readingText(reading)),
    };
  }
  if ('act' in expect) {
    return {
      failed: reading.kind === 'act' && reading.act === expect.act ? [] : ASK_FIELDS,
      got: everyField(readingText(reading)),
    };
  }
  if (reading.kind !== 'plan') {
    return { failed: ASK_FIELDS, got: everyField(readingText(reading)) };
  }
  const { query } = reading;
  const got: AskGot = {
    answer: reading.answer,
    calendar: containersText(reading),
    days: daysText(query.from, query.to),
    kind: query.kind ?? NONE,
    words: wordsKey(query.terms),
  };
  const right: Readonly<Record<AskField, boolean>> = {
    answer: reading.answer === expect.answer,
    calendar:
      expect.calendar === null
        ? got.calendar === NONE
        : foldSearchText(got.calendar) === foldSearchText(expect.calendar),
    days:
      expect.days === null
        ? got.days === NONE
        : expect.days.map((days) => expectedDays(days, expect.answer, today)).includes(got.days),
    kind: [expect.kind].flat().includes(query.kind ?? null),
    words: expect.words.map((words) => wordsKey(searchWords(words))).includes(got.words),
  };
  return { failed: ASK_FIELDS.filter((field) => !right[field]), got };
};

/** A case's answer read as the app reads it, and held against the case. */
export const readAskAnswer = (answer: unknown, askCase: AskCase, today: string): AskCheck =>
  checkAsk(
    askCase.expect,
    askReadingOf(answer, askSaid({ before: askCase.before, question: askCase.text }), {
      ...BENCH_CONTAINERS,
      today,
    }),
    today,
  );

/** How the model is asked: the Assistant's model's own prompt, or the general one the teacher answers (`generalAsk.ts`). */
export const ASK_PIPELINES = ['tuned', 'teacher'] as const;
export type AskPipeline = (typeof ASK_PIPELINES)[number];

export interface AskCaseReport extends AskCheck {
  /** The model's answer as it came. */
  readonly answer: unknown;
  readonly blind?: boolean | undefined;
  readonly error?: string | undefined;
  readonly id: string;
  readonly lang: string;
  readonly ms: number;
  readonly prompt: string;
  readonly text: string;
}

export interface AskScore {
  readonly cases: number;
  readonly fields: Readonly<Record<AskField, number>>;
  readonly total: number;
}

export interface AskReport {
  readonly cases: ReadonlyArray<AskCaseReport>;
  readonly pipeline: AskPipeline;
  readonly provider: string;
  /** A report scored again (`MODEL_BENCH_RESCORE`): the run whose answers it holds. */
  readonly rescored?:
    | {
        readonly left?: ReadonlyArray<string> | undefined;
        readonly sha: string;
        readonly when: string;
      }
    | undefined;
  readonly score: AskScore;
  readonly settings?: string | undefined;
  readonly sha: string;
  readonly timeZone: string;
  readonly today: string;
  readonly when: string;
}

export const scoreAsk = (cases: ReadonlyArray<AskCaseReport>): AskScore => ({
  cases: cases.filter((each) => each.failed.length === 0).length,
  fields: Object.fromEntries(
    ASK_FIELDS.map((field) => [field, cases.filter((each) => !each.failed.includes(field)).length]),
  ) as Record<AskField, number>,
  total: cases.length,
});

/**
 * A report scored again by the cases and the code as they are now: the
 * answers it holds, read on the day they were given. A case that is gone
 * or says other words now is left out.
 */
export const rescoreAsk = (
  before: AskReport,
  cases: ReadonlyArray<AskCase>,
  stamp: { readonly sha: string; readonly when: string },
): { readonly left: ReadonlyArray<string>; readonly report: AskReport } => {
  const byId = new Map(cases.map((each) => [each.id, each]));
  const left: Array<string> = [];
  const kept: Array<AskCaseReport> = [];
  for (const old of before.cases) {
    const now = byId.get(old.id);
    if (now === undefined || now.text !== old.text) {
      left.push(old.id);
      continue;
    }
    kept.push({
      ...old,
      ...readAskAnswer(old.answer, now, before.today),
      blind: now.blind === true,
    });
  }
  return {
    left,
    report: {
      ...before,
      cases: kept,
      rescored: {
        ...(left.length > 0 ? { left } : {}),
        sha: before.rescored?.sha ?? before.sha,
        when: before.rescored?.when ?? before.when,
      },
      score: scoreAsk(kept),
      sha: stamp.sha,
      when: stamp.when,
    },
  };
};

export interface AskTableOptions {
  /** Name the blind cases like the open ones. For fixing an expectation, never for writing briefs or prompts. */
  readonly showBlind?: boolean | undefined;
}

const median = (values: ReadonlyArray<number>): number => {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
};

const scoreLine = (label: string, score: AskScore): string =>
  `   ${label}cases ${String(score.cases)}/${String(score.total)} · ${ASK_FIELDS.map(
    (field) => `${field} ${String(score.fields[field])}/${String(score.total)}`,
  ).join(' · ')}`;

/** Each language, the follow-ups, and the open and the blind cases apart. */
const setLines = (cases: ReadonlyArray<AskCaseReport>): ReadonlyArray<string> => {
  const sets: ReadonlyArray<readonly [string, ReadonlyArray<AskCaseReport>]> = [
    ['en', cases.filter((each) => each.lang === 'en')],
    ['de', cases.filter((each) => each.lang === 'de')],
    ['blind', cases.filter((each) => each.blind === true)],
  ];
  return sets
    .filter(([, set]) => set.length > 0 && set.length < cases.length)
    .map(([name, set]) => scoreLine(`${name.padEnd(6)}`, scoreAsk(set)));
};

/**
 * The run as a table: the score, each language and the blind cases
 * apart, then every case the plan got wrong with what it read. A blind
 * case has no line of its own.
 */
export const formatAskReport = (
  report: AskReport,
  { showBlind = false }: AskTableOptions = {},
): string => {
  const lines = [
    `== ${report.provider} [${report.pipeline}]${report.settings ? ` (${report.settings})` : ''}${
      report.rescored ? ` — the answers of ${report.rescored.sha}, ${report.rescored.when}` : ''
    }`,
    `   median ${(median(report.cases.map((each) => each.ms)) / 1000).toFixed(1)}s per question`,
    scoreLine('', report.score),
    ...setLines(report.cases),
  ];
  for (const each of report.cases) {
    if (each.failed.length === 0 || (each.blind === true && !showBlind)) {
      continue;
    }
    lines.push(
      `   ✗ ${each.id}${each.blind === true ? ' (blind)' : ''}  "${each.text}"`,
      `       ${each.failed.map((field) => `${field}=${each.got[field]}`).join(' · ')}`,
    );
  }
  return lines.join('\n');
};

/**
 * Two runs side by side: the cases that flipped (a blind one counted,
 * not named) and whether chance alone would move as many (`flips.ts`).
 * Cases only one report holds, or whose words are not the same in both,
 * are left out.
 */
export const compareAskReports = (
  before: AskReport,
  after: AskReport,
  options: AskTableOptions = {},
): string => {
  const earlier = new Map(before.cases.map((each) => [each.id, each]));
  const lines = [
    `   vs ${earlierRun(before, after)}: ${String(before.score.cases)}/${String(before.score.total)} → ${String(after.score.cases)}/${String(after.score.total)}`,
    ...(before.pipeline === after.pipeline
      ? []
      : [`   asked differently: ${before.pipeline} → ${after.pipeline}`]),
    ...otherDay(before, after),
  ];
  const apart: Array<Flip> = [];
  const fixed: Array<Flip> = [];
  const broke: Array<Flip> = [];
  for (const each of after.cases) {
    const previous = earlier.get(each.id);
    if (previous === undefined) {
      continue;
    }
    const flip = { blind: each.blind === true, id: each.id };
    if (previous.text !== each.text) {
      apart.push(flip);
    } else if ((previous.failed.length === 0) !== (each.failed.length === 0)) {
      (each.failed.length === 0 ? fixed : broke).push(flip);
    }
  }
  lines.push(...notCompared(apart, options), ...flipLines({ broke, fixed }, options));
  return lines.join('\n');
};
