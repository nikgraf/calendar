import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  addHour,
  buildTunedCapturePrompt,
  CAPTURE_TEXT_MARKER,
  capturePieces,
  MAX_CAPTURE_CHARS,
  prepareCaptureText,
  type QuickAddPrefill,
  TUNED_CAPTURE_TEXT_CHARS,
  tunedPiecesDrafts,
} from '@calendar/ai';
import { searchWords, Temporal } from '@calendar/core';
import { Schema } from 'effect';
import { type Flip, flipLines } from './flips.ts';
import { earlierRun, notCompared } from './report.ts';
import { buildCaptureLabelPrompt } from './train/captureLabel.ts';

/**
 * The capture bench's cases: a text a person pastes or shares (a mail, a
 * chat, a booking, what the recogniser reads off a poster or a
 * screenshot) and the events a person would put in the calendar from
 * it, every part stated — so a part the text leaves out is checked too.
 * One file per case under `capture/`; the blind ones under
 * `capture/blind/`, so the open ones can be read while the blind ones
 * stay out of sight. A case names its own day (`today`): a text holds
 * its dates written out, and what "next Friday" or "the 14th" means
 * moves with the day it is read on.
 *
 * Each expected event:
 *
 * - `title`: the titles a person would accept, any one of them (the
 *   draft's title holds its words, folded and in order, with at most five
 *   more beside them);
 * - `date`, `endDate`: its day and, for one over several days, its last;
 * - `start`: `HH:MM`, or `null` for all day; `end`: the end the text
 *   states, left out where it states none (the draft then ends an hour
 *   after the start, at 23:59 at the latest, as the app makes it:
 *   `addHour`);
 * - `place`: the places a person would accept, any one of them (the
 *   draft's place holds its words), or `null` for none.
 *
 * `events: []` is a text with no event in it.
 */

const Clock = Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/u));
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));

const ExpectedEvent = Schema.Struct({
  date: Day,
  end: Schema.optional(Clock),
  endDate: Schema.optional(Day),
  place: Schema.NullOr(Schema.Array(Schema.String)),
  start: Schema.NullOr(Clock),
  title: Schema.Array(Schema.String),
});

export type ExpectedEvent = typeof ExpectedEvent.Type;

const CaseFile = Schema.Struct({
  events: Schema.Array(ExpectedEvent),
  lang: Schema.Literals(['de', 'en']),
  tags: Schema.Array(Schema.String),
  text: Schema.String,
  today: Day,
});

export interface CaptureCase extends Readonly<typeof CaseFile.Type> {
  /** Counted in every score, named in no table. */
  readonly blind: boolean;
  /** The file's name without `.json`. */
  readonly id: string;
}

const decodeCase = Schema.decodeUnknownSync(CaseFile);

const realDay = (day: string): boolean => {
  try {
    return Temporal.PlainDate.from(day, { overflow: 'reject' }).toString() === day;
  } catch {
    return false;
  }
};

/** A case's own mistakes, which no answer could be scored against. */
const caseProblem = (each: typeof CaseFile.Type): string | undefined => {
  if (!realDay(each.today)) {
    return `today is no day: ${each.today}`;
  }
  for (const event of each.events) {
    if (event.title.length === 0) {
      return 'an event accepts no title';
    }
    if (!realDay(event.date) || (event.endDate !== undefined && !realDay(event.endDate))) {
      return `no such day: ${event.date}`;
    }
    if (event.endDate !== undefined && event.endDate <= event.date) {
      return `the last day ${event.endDate} is not after ${event.date}`;
    }
    if (event.start === null && event.end !== undefined) {
      return 'an all-day event states an end';
    }
  }
  return undefined;
};

const filesIn = (dir: string): ReadonlyArray<string> => {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
};

/** The cases under `dir` and `dir/blind`: ids (file names) unique, every case one that can be scored. */
export const loadCaptureCases = (dir: string): ReadonlyArray<CaptureCase> => {
  const seen = new Set<string>();
  return [
    ...filesIn(dir).map((path) => ({ blind: false, path })),
    ...filesIn(join(dir, 'blind')).map((path) => ({ blind: true, path })),
  ].map(({ blind, path }) => {
    const id = basename(path, '.json');
    if (seen.has(id)) {
      throw new Error(`capture: the case "${id}" is there twice`);
    }
    seen.add(id);
    const read = decodeCase(JSON.parse(readFileSync(path, 'utf8')));
    const problem = caseProblem(read);
    if (problem !== undefined) {
      throw new Error(`capture: "${id}": ${problem}`);
    }
    return { ...read, blind, id };
  });
};

/**
 * The cases MODEL_BENCH_CASES names (`value`, comma-separated): a language
 * ("de", "en"), a tag ("#span"), or a part of an id. A selection names
 * open cases only, unless the blind ones are shown: a run of a few cases
 * would give a blind one's outcome away.
 */
export const selectCaptureCases = (
  cases: ReadonlyArray<CaptureCase>,
  value: string | undefined,
  { showBlind }: { readonly showBlind: boolean },
): ReadonlyArray<CaptureCase> => {
  const terms = (value ?? '')
    .split(',')
    .map((term) => term.trim())
    .filter(Boolean);
  const named = (each: CaptureCase, term: string): boolean => {
    if (term === 'de' || term === 'en') {
      return each.lang === term;
    }
    return term.startsWith('#') ? each.tags.includes(term.slice(1)) : each.id.includes(term);
  };
  return terms.length === 0
    ? cases
    : cases.filter((each) => (showBlind || !each.blind) && terms.some((term) => named(each, term)));
};

/**
 * How the model is asked: the Assistant's model's own prompt (`tuned`),
 * or the teacher's (`teacher`, `train/captureLabel.ts`: the job spelled
 * out, for a model not trained on it).
 */
export const CAPTURE_PIPELINES = ['tuned', 'teacher'] as const;
export type CapturePipeline = (typeof CAPTURE_PIPELINES)[number];

/**
 * A report's pipeline: one of today's, or `current`, Apple's model on the
 * prompt and schema capture had before it moved to the Assistant's model
 * (the baseline, 2026-12-07). The code that made its drafts is gone, so a
 * rescore reads them back from the report's lines (`storedDrafts`).
 */
export type ReportPipeline = CapturePipeline | 'current';

export interface CaptureAsk {
  readonly jsonSchema: unknown;
  readonly prompt: string;
  /** The text as the model was given it. */
  readonly text: string;
}

const askOf = (pipeline: CapturePipeline, referenceDate: string, text: string): CaptureAsk => {
  const asked = { referenceDate, text };
  return {
    jsonSchema: undefined,
    prompt: pipeline === 'tuned' ? buildTunedCapturePrompt(asked) : buildCaptureLabelPrompt(asked),
    text,
  };
};

/**
 * A case as the app asks it: the text prepared as the app prepares it
 * (`MAX_CAPTURE_CHARS`) and cut into the pieces it reads one at a time
 * (`capturePieces`), each in the prompt of the pipeline, without a
 * schema.
 */
export const captureAsks = (
  pipeline: CapturePipeline,
  captureCase: CaptureCase,
): ReadonlyArray<CaptureAsk> => {
  const { text } = prepareCaptureText(captureCase.text, MAX_CAPTURE_CHARS);
  return capturePieces(text).map((piece) => askOf(pipeline, captureCase.today, piece));
};

/**
 * A case asked in one prompt, its text cut at what one prompt holds
 * (`TUNED_CAPTURE_TEXT_CHARS`): the image bench's, whose texts are what
 * Vision reads off a poster, short enough for one.
 */
export const captureAsk = (pipeline: CapturePipeline, captureCase: CaptureCase): CaptureAsk =>
  askOf(
    pipeline,
    captureCase.today,
    prepareCaptureText(captureCase.text, TUNED_CAPTURE_TEXT_CHARS).text,
  );

/**
 * A model's answers, one a piece, as the app makes drafts of them;
 * undefined where no piece was read. The teacher writes whole dates,
 * which the same reader takes as they are.
 */
export const captureDrafts = (
  readings: ReadonlyArray<{ readonly answer: unknown; readonly text: string }>,
  { referenceDate, timeZone }: { referenceDate: string; timeZone: string },
): ReadonlyArray<QuickAddPrefill> | undefined =>
  tunedPiecesDrafts(readings, { referenceDate, timeZone });

/** The parts an expected event is scored on, in the order a report lists them. */
export const CAPTURE_FIELDS = ['found', 'title', 'day', 'lastDay', 'times', 'place'] as const;
export type CaptureField = (typeof CAPTURE_FIELDS)[number];

export interface EventCheck {
  readonly failed: ReadonlyArray<CaptureField>;
  /** The draft it was matched with, as a report shows it; `-` for none. */
  readonly got: string;
}

export interface CaptureCheck {
  readonly events: ReadonlyArray<EventCheck>;
  /** Drafts no expected event was matched with, as a report shows them. */
  readonly madeUp: ReadonlyArray<string>;
  /** The answer was no reading at all. */
  readonly unread: boolean;
}

/** How many words a title may have beside those of the accepted title it holds. */
const TITLE_SLACK = 5;

/** Whether `words` holds every one of `own`, in order, others between them allowed. */
const holdsInOrder = (words: ReadonlyArray<string>, own: ReadonlyArray<string>): boolean => {
  let at = 0;
  for (const word of words) {
    if (word === own[at]) {
      at += 1;
    }
  }
  return at === own.length;
};

const titleRight = (draft: QuickAddPrefill, event: ExpectedEvent): boolean => {
  const words = searchWords(draft.title);
  return event.title.some((title) => {
    const own = searchWords(title);
    return own.length > 0 && words.length - own.length <= TITLE_SLACK && holdsInOrder(words, own);
  });
};

const placeRight = (draft: QuickAddPrefill, event: ExpectedEvent): boolean => {
  if (event.place === null) {
    return draft.location === undefined;
  }
  const words = new Set(searchWords(draft.location ?? ''));
  return event.place.some((place) => {
    const own = searchWords(place);
    return own.length > 0 && own.every((word) => words.has(word));
  });
};

const timesRight = (draft: QuickAddPrefill, event: ExpectedEvent): boolean =>
  event.start === null
    ? draft.isAllDay
    : !draft.isAllDay &&
      draft.startTime === event.start &&
      draft.endTime === (event.end ?? addHour(event.start));

/**
 * How strongly a draft stands for an expected event: its day and start,
 * its day, its title, none; the title also settles a tie of day and start
 * (two deadlines on one day, whatever order the drafts come in).
 */
const affinity = (draft: QuickAddPrefill, event: ExpectedEvent): number => {
  const titled = titleRight(draft, event) ? 1 : 0;
  if (draft.date === event.date) {
    const started = event.start === null ? draft.isAllDay : draft.startTime === event.start;
    return (started ? 4 : 2) + titled;
  }
  return titled;
};

/** The drafts matched with the expected events, the strongest pairs first. */
const matched = (
  drafts: ReadonlyArray<QuickAddPrefill>,
  events: ReadonlyArray<ExpectedEvent>,
): ReadonlyMap<number, number> => {
  const pairs = events
    .flatMap((event, e) => drafts.map((draft, d) => ({ d, e, strength: affinity(draft, event) })))
    .filter((pair) => pair.strength > 0)
    .sort((a, b) => b.strength - a.strength || a.e - b.e || a.d - b.d);
  const byEvent = new Map<number, number>();
  const taken = new Set<number>();
  for (const pair of pairs) {
    if (!byEvent.has(pair.e) && !taken.has(pair.d)) {
      byEvent.set(pair.e, pair.d);
      taken.add(pair.d);
    }
  }
  return byEvent;
};

const LINE_PARTS = ' | ';

/** A draft as a report line shows it. */
export const draftText = (draft: QuickAddPrefill): string =>
  [
    draft.title,
    `${draft.date}${draft.endDate === undefined ? '' : `..${draft.endDate}`}`,
    draft.isAllDay ? 'all day' : `${draft.startTime}-${draft.endTime}`,
    ...(draft.location === undefined ? [] : [draft.location]),
  ].join(LINE_PARTS);

/** A report line read back as the draft it shows: every part a check reads (`draftText`). */
const draftOfLine = (line: string): QuickAddPrefill => {
  const [title = '', days = '', times = '', ...place] = line.split(LINE_PARTS);
  const [date = '', endDate] = days.split('..');
  const isAllDay = times === 'all day';
  const [startTime = '00:00', endTime = '23:59'] = isAllDay ? [] : times.split('-');
  return {
    date,
    endDate,
    endTime,
    isAllDay,
    location: place.length === 0 ? undefined : place.join(LINE_PARTS),
    startTime,
    title,
  };
};

/**
 * The drafts a report of the old prompt holds, read back from its lines,
 * those matched first: the code that made them is gone.
 */
const storedDrafts = (old: CaptureCaseReport): ReadonlyArray<QuickAddPrefill> | undefined =>
  old.unread
    ? undefined
    : [...old.events.map((each) => each.got).filter((got) => got !== '-'), ...old.madeUp].map(
        draftOfLine,
      );

/**
 * The drafts held against the expected events: each matched with the
 * draft that stands for it most (its day and start, else its day, else its
 * title), then scored part by part; one no draft stands for is missed, a
 * draft no event was matched with is made up.
 */
export const checkCapture = (
  events: ReadonlyArray<ExpectedEvent>,
  drafts: ReadonlyArray<QuickAddPrefill> | undefined,
): CaptureCheck => {
  const read = drafts ?? [];
  const pairs = matched(read, events);
  const used = new Set(pairs.values());
  return {
    events: events.map((event, e) => {
      const index = pairs.get(e);
      const draft = index === undefined ? undefined : read[index];
      if (draft === undefined) {
        return { failed: CAPTURE_FIELDS, got: '-' };
      }
      const right: Readonly<Record<CaptureField, boolean>> = {
        day: draft.date === event.date,
        found: true,
        lastDay: draft.endDate === event.endDate,
        place: placeRight(draft, event),
        times: timesRight(draft, event),
        title: titleRight(draft, event),
      };
      return { failed: CAPTURE_FIELDS.filter((field) => !right[field]), got: draftText(draft) };
    }),
    madeUp: read.filter((_, index) => !used.has(index)).map(draftText),
    unread: drafts === undefined,
  };
};

/** Whether a case read right: every event found and right in every part, nothing made up. */
export const caseRight = (check: CaptureCheck): boolean =>
  !check.unread && check.madeUp.length === 0 && check.events.every((e) => e.failed.length === 0);

export interface CaptureCaseReport extends CaptureCheck {
  /** The model's answer as it came: to the first piece, where the text was read in pieces. */
  readonly answer: unknown;
  readonly blind: boolean;
  readonly error?: string | undefined;
  readonly id: string;
  readonly lang: string;
  readonly ms: number;
  /** The later pieces' prompts and answers, where the text was read in pieces (`capturePieces`). */
  readonly pieces?: ReadonlyArray<{ readonly answer: unknown; readonly prompt: string }>;
  readonly prompt: string;
  readonly tags: ReadonlyArray<string>;
  /** The case's text, to tell a rescored case that was rewritten. */
  readonly text: string;
}

export interface CaptureScore {
  readonly cases: number;
  /** The expected events. */
  readonly events: number;
  readonly fields: Readonly<Record<CaptureField, number>>;
  readonly madeUp: number;
  readonly total: number;
}

export interface CaptureReport {
  readonly cases: ReadonlyArray<CaptureCaseReport>;
  readonly pipeline: ReportPipeline;
  readonly provider: string;
  /** A report scored again (`MODEL_BENCH_RESCORE`): the run whose answers it holds. */
  readonly rescored?:
    | {
        readonly left?: ReadonlyArray<string> | undefined;
        readonly sha: string;
        readonly when: string;
      }
    | undefined;
  readonly score: CaptureScore;
  readonly settings?: string | undefined;
  readonly sha: string;
  readonly timeZone: string;
  readonly when: string;
}

export const scoreCapture = (cases: ReadonlyArray<CaptureCaseReport>): CaptureScore => {
  const events = cases.flatMap((each) => each.events);
  return {
    cases: cases.filter(caseRight).length,
    events: events.length,
    fields: Object.fromEntries(
      CAPTURE_FIELDS.map((field) => [
        field,
        events.filter((event) => !event.failed.includes(field)).length,
      ]),
    ) as Record<CaptureField, number>,
    madeUp: cases.reduce((sum, each) => sum + each.madeUp.length, 0),
    total: cases.length,
  };
};

/** The text a prompt gave the model, as the prompt ends with it: the budget was the run's. */
const promptText = (prompt: string): string =>
  prompt.slice(prompt.indexOf(CAPTURE_TEXT_MARKER) + CAPTURE_TEXT_MARKER.length);

/**
 * A report scored again by the cases and the code as they are now: the
 * answers it holds, read on each case's day (a report of the old prompt:
 * the drafts its lines show). A case that is gone or says other words now
 * is left out.
 */
export const rescoreCapture = (
  before: CaptureReport,
  cases: ReadonlyArray<CaptureCase>,
  stamp: { readonly sha: string; readonly when: string },
): { readonly left: ReadonlyArray<string>; readonly report: CaptureReport } => {
  const byId = new Map(cases.map((each) => [each.id, each]));
  const left: Array<string> = [];
  const kept: Array<CaptureCaseReport> = [];
  for (const old of before.cases) {
    const now = byId.get(old.id);
    if (now === undefined || now.text !== old.text) {
      left.push(old.id);
      continue;
    }
    const drafts =
      before.pipeline === 'current'
        ? storedDrafts(old)
        : captureDrafts(
            [{ answer: old.answer, prompt: old.prompt }, ...(old.pieces ?? [])].map(
              ({ answer, prompt }) => ({ answer, text: promptText(prompt) }),
            ),
            { referenceDate: now.today, timeZone: before.timeZone },
          );
    kept.push({ ...old, ...checkCapture(now.events, drafts), blind: now.blind, tags: now.tags });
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
      score: scoreCapture(kept),
      sha: stamp.sha,
      when: stamp.when,
    },
  };
};

export interface CaptureTableOptions {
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

const scoreLine = (label: string, score: CaptureScore): string =>
  `   ${label}cases ${String(score.cases)}/${String(score.total)} · ${CAPTURE_FIELDS.map(
    (field) => `${field} ${String(score.fields[field])}/${String(score.events)}`,
  ).join(' · ')} · made up ${String(score.madeUp)}`;

/** Each language, the blind cases and each tag apart. */
const setLines = (cases: ReadonlyArray<CaptureCaseReport>): ReadonlyArray<string> => {
  const tags = [...new Set(cases.flatMap((each) => each.tags))].sort();
  const sets: ReadonlyArray<readonly [string, ReadonlyArray<CaptureCaseReport>]> = [
    ['en', cases.filter((each) => each.lang === 'en')],
    ['de', cases.filter((each) => each.lang === 'de')],
    ['blind', cases.filter((each) => each.blind)],
    ...tags.map((tag) => [`#${tag}`, cases.filter((each) => each.tags.includes(tag))] as const),
  ];
  return sets
    .filter(([, set]) => set.length > 0 && set.length < cases.length)
    .map(([name, set]) => scoreLine(`${name.padEnd(12)}`, scoreCapture(set)));
};

/**
 * The run as a table: the score, each language, the blind cases and each
 * tag apart, then every case read wrong with what was made of it. A blind
 * case has no line of its own.
 */
export const formatCaptureReport = (
  report: CaptureReport,
  { showBlind = false }: CaptureTableOptions = {},
): string => {
  const lines = [
    `== ${report.provider} [${report.pipeline}]${report.settings ? ` (${report.settings})` : ''}${
      report.rescored ? ` — the answers of ${report.rescored.sha}, ${report.rescored.when}` : ''
    }`,
    `   median ${(median(report.cases.map((each) => each.ms)) / 1000).toFixed(1)}s per text`,
    scoreLine('', report.score),
    ...setLines(report.cases),
  ];
  for (const each of report.cases) {
    if (caseRight(each) || (each.blind && !showBlind)) {
      continue;
    }
    lines.push(
      `   ✗ ${each.id}${each.blind ? ' (blind)' : ''}${each.unread ? `  no reading${each.error ? `: ${each.error}` : ''}` : ''}`,
    );
    for (const [index, event] of each.events.entries()) {
      if (event.failed.length > 0) {
        lines.push(`       #${String(index + 1)} ${event.failed.join(', ')}: ${event.got}`);
      }
    }
    for (const draft of each.madeUp) {
      lines.push(`       + ${draft}`);
    }
  }
  return lines.join('\n');
};

/**
 * Two runs side by side: the cases that flipped (a blind one counted,
 * not named) and whether chance alone would move as many (`flips.ts`).
 * Cases only one report holds, or whose texts are not the same in both,
 * are left out.
 */
export const compareCaptureReports = (
  before: CaptureReport,
  after: CaptureReport,
  options: CaptureTableOptions = {},
): string => {
  const earlier = new Map(before.cases.map((each) => [each.id, each]));
  const lines = [
    `   vs ${earlierRun(before, after)}: ${String(before.score.cases)}/${String(before.score.total)} → ${String(after.score.cases)}/${String(after.score.total)}`,
    ...(before.pipeline === after.pipeline
      ? []
      : [`   asked differently: ${before.pipeline} → ${after.pipeline}`]),
  ];
  const apart: Array<Flip> = [];
  const fixed: Array<Flip> = [];
  const broke: Array<Flip> = [];
  for (const each of after.cases) {
    const previous = earlier.get(each.id);
    if (previous === undefined) {
      continue;
    }
    const flip = { blind: each.blind, id: each.id };
    if (previous.text !== each.text) {
      apart.push(flip);
    } else if (caseRight(previous) !== caseRight(each)) {
      (caseRight(each) ? fixed : broke).push(flip);
    }
  }
  lines.push(...notCompared(apart, options), ...flipLines({ broke, fixed }, options));
  return lines.join('\n');
};
