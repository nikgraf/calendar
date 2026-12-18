import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AskContext,
  askReadingOf,
  askTurnAfter,
  askSaid,
  type AskTurn,
  buildTunedAskPrompt,
  buildTunedFinderPrompt,
  capturePieces,
  type LanguageModel,
  prepareCaptureText,
  tunedAskAnswer,
  tunedCaptureAnswer,
  MAX_CAPTURE_CHARS,
  type TunedContainers,
  tunedFinderAnswer,
  worksOutDay,
} from '@calendar/ai';
import { CalendarInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { loadAskCases } from '../ask.ts';
import { loadCaptureCases } from '../capture.ts';
import { loadCases, loadContacts } from '../cases.ts';
import { applyResult, askCopy, type BenchDraft } from '../check.ts';
import { loadFinderCases } from '../finder.ts';
import { plainState, plainTurn, turnDraftOf } from '../plain.ts';
import { publishedReport } from '../published.ts';
import {
  openAiExtra,
  openAiJsonMode,
  openAiModel,
  type OpenAiUsage,
  recording,
} from '../providers.ts';
import { tunedAnswer, tunedExample, type TunedExample } from '../tuned.ts';
import { exampleAddresses, realAddresses, withExampleAddresses } from './addresses.ts';
import {
  asSaid,
  buildSaidPrompt,
  SAID_SCHEMA,
  type Said,
  type SaidForm,
  saidOf,
} from './asSaid.ts';
import { buildAskLabelPrompt } from './askLabel.ts';
import {
  buildCaptureLabelPrompt,
  captureExample,
  captureVoteKey,
  isCurrentLabel,
} from './captureLabel.ts';
import { leftOutForItsName } from './namesSaid.ts';
import {
  buildCaptureGeneratorPrompt,
  type CaptureBrief,
  CAPTURE_BRIEFS,
  CAPTURE_GENERATOR_SCHEMA,
  captureDateOf,
  captureTextsOf,
} from './captureTexts.ts';
import { buildFinderLabelPrompt, FINDER_LABEL_SCHEMA } from './finderLabel.ts';
import {
  type AskBrief,
  askBriefExamples,
  ASK_BRIEFS,
  bookOf,
  buildAskGeneratorPrompt,
  type Brief,
  briefExamples,
  BRIEFS,
  buildContainersPrompt,
  buildFinderGeneratorPrompt,
  buildGeneratorPrompt,
  buildNamesPrompt,
  CONTAINER_GENERATOR_SCHEMA,
  type ContainerPool,
  CONTAINERS_SCHEMA,
  containersOf,
  containerThreadsOf,
  drawnContainers,
  type FinderBrief,
  finderBriefExamples,
  FINDER_BRIEFS,
  FINDER_GENERATOR_SCHEMA,
  GENERATOR_SCHEMA,
  type Language,
  type Names,
  NAMES_SCHEMA,
  namesOf,
  nearBench,
  ownsContainers,
  clockOf,
  referenceDateOf,
  repeatsExample,
  sentencesOf,
  startsCopied,
  startsSaved,
  threadsOf,
  wordsKey,
} from './phrases.ts';
import { agreedAnswer } from './votes.ts';

/**
 * The training data for the tuned arm and the finder, in steps that each
 * leave a file behind and pick up where a run before them stopped:
 *
 *   names     the generator writes the people and places the phrases
 *             may name                                    → names.json
 *   containers  it writes the calendars and to-do lists a prompt may
 *             list, a pool for each language          → containers.json
 *   generate  it writes practice threads, one batch per brief
 *             (`phrases.ts`), for the briefs about naming a calendar or
 *             a list with each person's own beside them   → threads.jsonl
 *   label     a teacher answers every turn through the plain arm, the
 *             draft carried from turn to turn as the bench carries it,
 *             shown a thread's own calendars and lists where it has
 *             them; asked TRAIN_VOTES times, the answer the others agree
 *             with most is the label (`votes.ts`)         → labelled.jsonl
 *   containerProbe  the teacher answers TRAIN_LIMIT (300) first phrases
 *             labelled without names again, shown the names the export
 *             would draw for them: how many answers then name one says
 *             whether drawn names can stand beside the old labels
 *                                                  → containerProbe.jsonl
 *   said      the teacher is asked how each turn gave its day, its last
 *             day and its times, and which weekdays a repeat rules out
 *             (`asSaid.ts`)                               → said.jsonl
 *   finderGenerate  the generator writes find a time's sentences, one
 *             batch per finder brief                      → finder.jsonl
 *   finderLabel  the teacher answers each through the app's finder
 *             prompt, a length only where one is said
 *                                                   → finderLabelled.jsonl
 *   askGenerate  the generator writes questions to Ask your calendar,
 *             now and then with follow-ups, one batch per ask brief
 *                                                      → askThreads.jsonl
 *   askLabel  the teacher writes each question's plan on its own prompt
 *             (`askLabel.ts`), a follow-up shown the plan before it as
 *             the app keeps it; asked TRAIN_VOTES times like a turn
 *                                                     → askLabelled.jsonl
 *   captureGenerate  the generator writes texts for capture, one batch
 *             per capture brief (`captureTexts.ts`)   → captureTexts.jsonl
 *   captureLabel  the teacher lists each text's events on the teacher's
 *             capture prompt (`captureLabel.ts`), TRAIN_VOTES times
 *                                                 → captureLabelled.jsonl
 *   export    each labelled turn as a chat a model is trained on, its
 *             days, times and repeat written as said where the two
 *             answers agree, each finder sentence on the finder's own
 *             prompt and each question on the ask job's own prompt (a
 *             follow-up shown the plan before it as the app keeps it);
 *             a phrase that reads like a bench case as the bench
 *             is now is left out again, whenever it was labelled; a
 *             thread without calendars and lists of its own is shown
 *             some drawn from the pool, or none (`drawnContainers`); the
 *             threads and sentences split into training and validation
 *                                             → train.jsonl, valid.jsonl
 *   publish   the files calendar-models keeps of a version, copied to
 *             TRAIN_PUBLISH_DIR (its `data/<version>/`)
 *
 * Every answer of either model has its email addresses moved under
 * example.com before it is written (`addresses.ts`), and the export and
 * the copy that is published move any a file still holds.
 *
 *   TRAIN_DATA=names,containers,generate,label,said,finderGenerate,finderLabel,askGenerate,askLabel,captureGenerate,captureLabel,export E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/train/dataset.e2e.ts
 *
 * `round.sh data` beside this file runs it as a round does (README.md,
 * "Running a round").
 *
 * Both models are served behind an OpenAI-compatible endpoint and only
 * models whose licence and whose API's terms allow training other models
 * on their outputs may be named: DeepSeek V4 over DeepSeek's own API (MIT
 * weights; its Open Platform terms name distillation as a permitted use).
 * Never Claude: Anthropic's Usage Policy forbids using its outputs to
 * train an AI model, and a Claude model is refused here. TRAIN_GENERATOR
 * (deepseek-v4-pro) writes, TRAIN_TEACHER (deepseek-flash) labels;
 * TRAIN_GENERATOR_EXTRA and TRAIN_TEACHER_EXTRA join their requests (the
 * thinking switch), TRAIN_OPENAI_URL (https://api.deepseek.com),
 * TRAIN_OPENAI_KEY and TRAIN_OPENAI_JSON (object: JSON mode, the schema
 * in the prompt) say how to reach them. Every answer's token counts land
 * in usage.jsonl. TRAIN_DIR is where the files go
 * (output/bench/finetune/data), TRAIN_PER_BRIEF how many threads a batch
 * asks for (30), TRAIN_FINDER_PER_BRIEF how many finder sentences (20),
 * TRAIN_ASK_PER_BRIEF how many question threads (20),
 * TRAIN_LIMIT how many briefs or threads a step takes
 * (all), TRAIN_CONCURRENCY how many threads run at once (8), TRAIN_VOTES
 * how many times the teacher answers each turn (1; model v3's labels: 3),
 * TRAIN_FROM_BRIEF the first brief whose threads `label` takes (0),
 * TRAIN_TIMEOUT_SECONDS how long one answer may take (600).
 * Never part of `pnpm test`: it skips itself unless TRAIN_DATA is set.
 */

const TIME_ZONE = 'Europe/Vienna';

type Role = 'generator' | 'teacher';

const DEFAULT_MODEL: Readonly<Record<Role, string>> = {
  generator: 'deepseek-v4-pro',
  teacher: 'deepseek-flash',
};

/**
 * The model a role is played by, its token counts added up as it goes.
 * A Claude model is refused: its outputs may not be trained on.
 */
const trainingModel = (role: Role, dir: string, step: string) => {
  const name = (
    process.env[role === 'generator' ? 'TRAIN_GENERATOR' : 'TRAIN_TEACHER'] ?? DEFAULT_MODEL[role]
  ).trim();
  if (/claude|anthropic/iu.test(name)) {
    throw new Error(
      `${name}: Anthropic's Usage Policy forbids training a model on Claude's outputs — name an open model whose terms allow it`,
    );
  }
  const total = { calls: 0, completion: 0, hit: 0, miss: 0, prompt: 0 };
  const onUsage = (usage: OpenAiUsage) => {
    total.calls += 1;
    total.prompt += usage.prompt_tokens ?? 0;
    total.completion += usage.completion_tokens ?? 0;
    total.hit += usage.prompt_cache_hit_tokens ?? 0;
    total.miss += usage.prompt_cache_miss_tokens ?? 0;
  };
  const served = openAiModel(
    process.env['TRAIN_OPENAI_URL'] ?? 'https://api.deepseek.com',
    name,
    process.env['TRAIN_OPENAI_KEY'],
    openAiExtra(
      process.env[role === 'generator' ? 'TRAIN_GENERATOR_EXTRA' : 'TRAIN_TEACHER_EXTRA'],
    ),
    {
      jsonMode: openAiJsonMode(process.env['TRAIN_OPENAI_JSON'] ?? 'object'),
      onUsage,
      // A batch of long texts runs past the bench's two minutes.
      timeoutMs: numberOf('TRAIN_TIMEOUT_SECONDS', 600) * 1000,
    },
  );
  // No address outside the example domains reaches a file, whatever the brief told the model.
  const model: LanguageModel = {
    ...served,
    generateJson: async (request) => withExampleAddresses(await served.generateJson(request)),
  };
  return {
    model,
    name,
    /** Writes the step's token counts beside the data, for the cost of a run. */
    settle: () => {
      appendFileSync(
        join(dir, 'usage.jsonl'),
        `${JSON.stringify({ model: name, role, step, when: new Date().toISOString(), ...total })}\n`,
      );
      return total;
    },
  };
};

const usageLine = (usage: {
  readonly calls: number;
  readonly completion: number;
  readonly hit: number;
  readonly miss: number;
}): string =>
  `${String(usage.calls)} answers, ${String(usage.miss)} prompt tokens read fresh, ${String(usage.hit)} from cache, ${String(usage.completion)} written`;

const readNames = (dir: string): Names => {
  const path = join(dir, 'names.json');
  if (!existsSync(path)) {
    throw new Error(`${path} is missing: run the names step first`);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as Names;
};

const BENCH_CONTACTS = fileURLToPath(new URL('../contacts.json', import.meta.url));
const FINDER_CASES = fileURLToPath(new URL('../finder.json', import.meta.url));

const names = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'names.json');
  if (existsSync(path)) {
    log(`names: ${path} is there already`);
    return;
  }
  const generator = trainingModel('generator', dir, 'names');
  const answer = await generator.model.generateJson({
    jsonSchema: NAMES_SCHEMA,
    prompt: buildNamesPrompt(60, 40),
  });
  const benchBook = Object.values(loadContacts(BENCH_CONTACTS)).flat();
  const written = namesOf(answer, benchBook);
  writeFileSync(path, `${JSON.stringify(written, null, 2)}\n`);
  log(
    `names: ${String(written.people.length)} people and ${String(written.places.length)} places from ${generator.name}; ${usageLine(generator.settle())}`,
  );
};
const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url));
const CASES_DIR = fileURLToPath(new URL('../cases', import.meta.url));

/** The pool of calendar and list names, one for each language. */
type ContainerPools = Readonly<Record<Language, ContainerPool>>;

const readContainers = (dir: string): ContainerPools => {
  const path = join(dir, 'containers.json');
  if (!existsSync(path)) {
    throw new Error(`${path} is missing: run the containers step first`);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as ContainerPools;
};

/** How many calendars and how many lists the generator is asked for, per language. */
const POOL_SIZE = 40;

const containers = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'containers.json');
  if (existsSync(path)) {
    log(`containers: ${path} is there already`);
    return;
  }
  const generator = trainingModel('generator', dir, 'containers');
  const poolOf = async (language: Language): Promise<ContainerPool> =>
    containersOf(
      await generator.model.generateJson({
        jsonSchema: CONTAINERS_SCHEMA,
        prompt: buildContainersPrompt(language, POOL_SIZE),
      }),
    );
  const written: ContainerPools = { de: await poolOf('de'), en: await poolOf('en') };
  writeFileSync(path, `${JSON.stringify(written, null, 2)}\n`);
  log(
    `containers: ${(['de', 'en'] as const).map((language) => `${language} ${String(written[language].calendars.length)} calendars and ${String(written[language].lists.length)} lists`).join(', ')} from ${generator.name}; ${usageLine(generator.settle())}`,
  );
};

interface GeneratedThread extends Brief, TunedContainers {
  readonly briefIndex: number;
  readonly turns: ReadonlyArray<string>;
}

interface LabelledTurn {
  /** How many of the teacher's answers are the one kept, whole; absent where it was asked once. */
  readonly agreed?: number | undefined;
  /** What the teacher wrote, as it came: of several answers, the one the others agree with most. */
  readonly answer?: unknown;
  /** The draft the turn was said to; none for a first phrase. */
  readonly draft?: BenchDraft | undefined;
  readonly earlier: ReadonlyArray<string>;
  readonly error?: string | undefined;
  /** What the plain arm made of the answer. */
  readonly kind: string;
  readonly text: string;
  /** Every answer the teacher gave, where it was asked more than once. */
  readonly votes?: ReadonlyArray<unknown> | undefined;
}

interface LabelledThread extends Brief, TunedContainers {
  /** The time of day the teacher was told the words are said at (`clockOf`); none before model v8. */
  readonly clock?: string | undefined;
  readonly id: number;
  readonly referenceDate: string;
  readonly turns: ReadonlyArray<LabelledTurn>;
}

const readLines = <Line>(path: string): Array<Line> =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Line)
    : [];

const numberOf = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/** `size` at a time, in order of starting; one failure does not stop the rest. */
const pooled = async <Item>(
  items: ReadonlyArray<Item>,
  size: number,
  work: (item: Item) => Promise<void>,
): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) {
        await work(item);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
};

const generate = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'threads.jsonl');
  const done = new Set(readLines<GeneratedThread>(path).map((thread) => thread.briefIndex));
  const writer = trainingModel('generator', dir, 'generate');
  const generator = writer.model;
  const model = writer.name;
  const listed = readNames(dir);
  const perBrief = numberOf('TRAIN_PER_BRIEF', 30);
  const todo = BRIEFS.map((brief, briefIndex) => ({ brief, briefIndex }))
    .filter(({ briefIndex }) => !done.has(briefIndex))
    .slice(0, numberOf('TRAIN_LIMIT', BRIEFS.length));
  let written = 0;
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async ({ brief, briefIndex }) => {
    // A brief about naming a calendar or a list has each thread's person's own written beside it.
    const named = ownsContainers(brief);
    let answer: unknown;
    try {
      answer = await generator.generateJson({
        jsonSchema: named ? CONTAINER_GENERATOR_SCHEMA : GENERATOR_SCHEMA,
        prompt: buildGeneratorPrompt(brief, briefIndex, perBrief, listed),
      });
    } catch (error) {
      failed += 1;
      log(
        `generate: brief ${String(briefIndex)} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const threads: ReadonlyArray<TunedContainers & Pick<GeneratedThread, 'turns'>> = named
      ? containerThreadsOf(answer)
      : threadsOf(answer).map((turns) => ({ turns }));
    appendFileSync(
      path,
      threads
        .map(
          (thread) =>
            `${JSON.stringify({ ...brief, briefIndex, ...thread } satisfies GeneratedThread)}\n`,
        )
        .join(''),
    );
    written += threads.length;
  });
  log(
    `generate: ${String(todo.length - failed)} of ${String(todo.length)} briefs with ${model}, ${String(written)} threads written, ${String(done.size)} briefs were there already; ${usageLine(writer.settle())}`,
  );
};

/**
 * The threads worth labelling: no phrase twice, none that reads like a
 * case of the bench, none that repeats an example its own brief quotes.
 */
const threadsToLabel = <Thread extends { readonly turns: ReadonlyArray<string> }>(
  generated: ReadonlyArray<Thread>,
  benchPhrases: ReadonlyArray<string>,
  log: (line: string) => void,
  {
    examplesOf,
    step,
  }: {
    /** The examples a thread's own generator was shown. */
    readonly examplesOf: (thread: Thread) => ReadonlyArray<string>;
    readonly step: string;
  },
): ReadonlyArray<Thread & { readonly id: number }> => {
  const seen = new Set<string>();
  let twice = 0;
  let near = 0;
  let echo = 0;
  let cut = 0;
  const kept = generated.flatMap((thread, id) => {
    const [first, ...rest] = thread.turns;
    if (first === undefined) {
      return [];
    }
    // The same words are the same phrase, with a full stop or without.
    const said = wordsKey(first);
    if (seen.has(said)) {
      twice += 1;
      return [];
    }
    seen.add(said);
    if (nearBench(first, benchPhrases)) {
      near += 1;
      return [];
    }
    // Held against the examples its own generator was shown, and no other brief's.
    const examples = examplesOf(thread);
    if (repeatsExample(first, examples)) {
      echo += 1;
      return [];
    }
    // A follow-up that reads like one of the bench's, or repeats an example of its brief, ends the thread before it.
    const stop = rest.findIndex(
      (turn) => nearBench(turn, benchPhrases) || repeatsExample(turn, examples),
    );
    if (stop !== -1) {
      cut += 1;
    }
    return [{ ...thread, id, turns: [first, ...(stop === -1 ? rest : rest.slice(0, stop))] }];
  });
  log(
    `${step}: ${String(kept.length)} of ${String(generated.length)} threads kept (${String(twice)} said twice, ${String(near)} read like a bench case, ${String(echo)} repeat an example of their brief, ${String(cut)} cut before a follow-up that does either)`,
  );
  return kept;
};

/** Every phrase of the Assistant's bench as it is now, the blind cases' too (read by the code, by nobody else). */
const benchTurns = (): ReadonlyArray<string> =>
  loadCases(CASES_DIR).flatMap((benchCase) =>
    benchCase.turns.map((turn) => ('text' in turn.input ? turn.input.text : turn.input.transcript)),
  );

/** One answer of the teacher to a turn. */
interface Vote {
  readonly answer?: unknown;
  /** Whether the teacher was asked: the plain arm turns some turns down by itself. */
  readonly asked: boolean;
  readonly error?: string | undefined;
  readonly result: Awaited<ReturnType<typeof plainTurn>>;
}

const label = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'labelled.jsonl');
  const benchPhrases = benchTurns();
  const votes = numberOf('TRAIN_VOTES', 1);
  // A round's own briefs first, where a run may stop before the earlier rounds' are done.
  const fromBrief = numberOf('TRAIN_FROM_BRIEF', 0);
  const done = new Set(readLines<LabelledThread>(path).map((thread) => thread.id));
  const labeller = trainingModel('teacher', dir, 'label');
  const teacher = labeller.model;
  const model = labeller.name;
  const book = bookOf(readNames(dir).people);
  const todo = threadsToLabel(
    readLines<GeneratedThread>(join(dir, 'threads.jsonl')),
    benchPhrases,
    log,
    { examplesOf: briefExamples, step: 'label' },
  )
    .filter((thread) => !done.has(thread.id) && thread.briefIndex >= fromBrief)
    .slice(0, numberOf('TRAIN_LIMIT', Number.MAX_SAFE_INTEGER));
  let failed = 0;
  let asked = 0;
  let apart = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async (thread) => {
    const referenceDate = referenceDateOf(thread.id);
    const clock = clockOf(thread.id);
    const turns: Array<LabelledTurn> = [];
    const earlier: Array<string> = [];
    // The calendars and lists the thread's person has, where its generator wrote them.
    const own: TunedContainers = { calendars: thread.calendars, lists: thread.lists };
    let draft: BenchDraft | undefined;
    for (const [index, text] of thread.turns.entries()) {
      const turn = {
        ...own,
        clock,
        draft,
        earlier: [...earlier],
        referenceDate,
        text,
        timeZone: TIME_ZONE,
      };
      // One recorder an answer: answers are asked for side by side, as the threads are.
      const ask = async (): Promise<Vote> => {
        const recorded = recording(teacher);
        const calls = recorded.begin();
        const result = await plainTurn(recorded.model, turn);
        const call = calls[0];
        return { answer: call?.answer, asked: call !== undefined, error: call?.error, result };
      };
      // The first alone, so the others read the prompt from the provider's cache. A turn turned
      // down unasked (no words, a draft no turn can change) is not asked again.
      const first = await ask();
      const given = first.asked
        ? [first, ...(await Promise.all(Array.from({ length: votes - 1 }, ask)))]
        : [first];
      const answered = given.filter((vote) => vote.asked && vote.error === undefined);
      // Compared as a model learns them: a flag that is off and one left out are the same answer.
      const pick = agreedAnswer(
        answered.map(
          (vote) => tunedAnswer(vote.answer, { ...own, first: draft === undefined }) ?? vote.answer,
        ),
      );
      // No answer at all: the first says why.
      const kept = (pick === undefined ? undefined : answered[pick.index]) ?? first;
      if (kept.asked && kept.error !== undefined) {
        // Not written: the thread is asked again by the next run, so an outage costs no thread.
        failed += 1;
        return;
      }
      asked += kept.asked ? 1 : 0;
      apart += pick !== undefined && pick.agreed < answered.length ? 1 : 0;
      turns.push({
        ...(votes > 1 && pick !== undefined ? { agreed: pick.agreed } : {}),
        answer: kept.answer,
        draft,
        earlier: [...earlier],
        kind: kept.result.kind,
        text,
        ...(votes > 1 && pick !== undefined ? { votes: answered.map((vote) => vote.answer) } : {}),
      });
      if (!kept.asked) {
        break;
      }
      const { result } = kept;
      const outcome = await applyResult(draft, result, book);
      if (outcome.kind === 'draft') {
        // A copy of an entry Ask found: the app puts it on today until it is given a day of its own.
        draft =
          index === 0 && startsCopied(thread)
            ? askCopy(outcome.draft, referenceDate)
            : outcome.draft;
        // An entry saved before the thread: the words that made it are not said before the next.
        if (!(index === 0 && startsSaved(thread))) {
          earlier.push(text);
        }
      } else if (draft === undefined) {
        // Nothing was made: a follow-up has nothing to change.
        break;
      }
    }
    const { briefIndex: _brief, id, turns: _said, ...brief } = thread;
    appendFileSync(
      path,
      `${JSON.stringify({ ...brief, clock, id, referenceDate, turns } satisfies LabelledThread)}\n`,
    );
  });
  log(
    `label: ${String(todo.length - failed)} of ${String(todo.length)} threads with ${model}, ${String(votes)} answers a turn, ${String(apart)} of ${String(asked)} turns with answers apart, ${String(failed)} left for the next run after a turn no answer came back for, ${String(done.size)} were there already; ${usageLine(labeller.settle())}`,
  );
};

/** A first phrase's answer without the calendar and the list: what showing names must not change. */
const withoutContainers = (answer: Readonly<Record<string, unknown>> | undefined): string => {
  const { calendar: _calendar, list: _list, ...rest } = answer ?? {};
  return JSON.stringify(rest);
};

/**
 * Whether names drawn at export can stand beside labels made without
 * them: the teacher answers first phrases again with the names their
 * thread would be shown, once each. An answer that names a calendar or
 * a list for a phrase the draw kept apart from every name is a label the
 * export would get wrong, so the count should be about none. Answers
 * that differ in another part are the teacher's own run-to-run spread
 * (the label was the one of three the others agreed with most).
 */
const containerProbe = async (dir: string, log: (line: string) => void): Promise<void> => {
  const pools = readContainers(dir);
  const limit = numberOf('TRAIN_LIMIT', 300);
  const candidates = readLines<LabelledThread>(join(dir, 'labelled.jsonl')).flatMap((thread) => {
    const [first] = thread.turns;
    const shown = containersFor(thread, pools);
    return ownsContainers(thread) ||
      first === undefined ||
      first.error !== undefined ||
      (shown.calendars === undefined && shown.lists === undefined)
      ? []
      : [{ first, shown, thread }];
  });
  // Spread over the rounds: every so-many-th thread.
  const every = Math.max(1, Math.floor(candidates.length / limit));
  const todo = candidates.filter((_, index) => index % every === 0).slice(0, limit);
  const prober = trainingModel('teacher', dir, 'containerProbe');
  const rows: Array<string> = [];
  const count = { asked: 0, calendar: 0, failed: 0, list: 0, otherwise: 0 };
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async ({ first, shown, thread }) => {
    const recorded = recording(prober.model);
    const calls = recorded.begin();
    await plainTurn(recorded.model, {
      ...shown,
      draft: undefined,
      earlier: [],
      referenceDate: thread.referenceDate,
      text: first.text,
      timeZone: TIME_ZONE,
    });
    const call = calls[0];
    if (call === undefined || call.error !== undefined) {
      count.failed += 1;
      return;
    }
    const before = tunedAnswer(first.answer, { first: true });
    const now = tunedAnswer(call.answer, { ...shown, first: true });
    count.asked += 1;
    count.calendar += typeof now?.['calendar'] === 'string' ? 1 : 0;
    count.list += typeof now?.['list'] === 'string' ? 1 : 0;
    count.otherwise += withoutContainers(before) === withoutContainers(now) ? 0 : 1;
    rows.push(JSON.stringify({ before, id: thread.id, now, shown, text: first.text }));
  });
  writeFileSync(join(dir, 'containerProbe.jsonl'), `${rows.join('\n')}\n`);
  log(
    `containerProbe: ${String(count.asked)} first phrases with ${prober.name}, shown the names their thread is drawn: ${String(count.calendar)} answers name a calendar, ${String(count.list)} a list, ${String(count.otherwise)} differ in another part, ${String(count.failed)} failed; ${usageLine(prober.settle())}`,
  );
};

interface SaidThread {
  readonly id: number;
  /** The teacher's second answer to each turn as it came; null for a turn that was not asked. */
  readonly turns: ReadonlyArray<unknown>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A turn the second question is asked of: every one with a draft for an
 * answer. Whether a turn that kept the draft's day said no day at all,
 * or said the same one again, only the wording tells.
 */
const mayHaveSaid = (turn: LabelledTurn): boolean =>
  turn.error === undefined && isRecord(turn.answer) && turn.answer['nothingToSchedule'] !== true;

const said = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'said.jsonl');
  // The newest answers of each thread (a thread asked again has a later line).
  const onFile = new Map(readLines<SaidThread>(path).map((thread) => [thread.id, thread.turns]));
  /**
   * Answered by this question, every turn it is asked of. An answer to an
   * older one is asked again where it lacks what the export would read:
   * model v1's had two parts (none of `start`, `end`, `noAlert`), and
   * model v2's no `last`, which only a label with a last day needs, so
   * v2's answers stand for every other turn (the words are the same).
   * JSON mode holds the teacher to no list of required keys: an answer
   * that leaves `last` out is asked again by the next run, and read as a
   * last day said another way until then.
   */
  const answered = (thread: LabelledThread): boolean => {
    const turns = onFile.get(thread.id);
    return (
      turns !== undefined &&
      thread.turns.every((turn, index) => {
        const answer = turns[index];
        if (!mayHaveSaid(turn)) {
          return true;
        }
        const lastDay = isRecord(turn.answer) && turn.answer['endDate'] !== undefined;
        return (
          isRecord(answer) &&
          ['start', 'end', 'noAlert'].some((key) => key in answer) &&
          ('last' in answer || !lastDay)
        );
      })
    );
  };
  const asker = trainingModel('teacher', dir, 'said');
  const teacher = asker.model;
  const model = asker.name;
  const labelled = readLines<LabelledThread>(join(dir, 'labelled.jsonl'));
  const done = new Set(labelled.filter(answered).map((thread) => thread.id));
  const todo = labelled
    .filter((thread) => !done.has(thread.id))
    .slice(0, numberOf('TRAIN_LIMIT', Number.MAX_SAFE_INTEGER));
  let asked = 0;
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async (thread) => {
    const turns: Array<unknown> = [];
    for (const turn of thread.turns) {
      if (!mayHaveSaid(turn)) {
        turns.push(null);
        continue;
      }
      try {
        turns.push(
          await teacher.generateJson({
            jsonSchema: SAID_SCHEMA,
            prompt: buildSaidPrompt({
              earlier: turn.earlier,
              text: turn.text,
              toDraft: turn.draft !== undefined,
            }),
          }),
        );
        asked += 1;
      } catch {
        // Not written: the thread is asked again by the next run.
        failed += 1;
        return;
      }
    }
    appendFileSync(path, `${JSON.stringify({ id: thread.id, turns } satisfies SaidThread)}\n`);
  });
  log(
    `said: ${String(todo.length - failed)} of ${String(todo.length)} threads with ${model}, ${String(asked)} turns asked, ${String(done.size)} threads were there already; ${usageLine(asker.settle())}`,
  );
};

interface FinderSentence extends FinderBrief {
  readonly briefIndex: number;
  readonly text: string;
}

interface LabelledSentence {
  readonly answer?: unknown;
  readonly error?: string | undefined;
  readonly id: number;
  readonly language: FinderBrief['language'];
  readonly referenceDate: string;
  readonly text: string;
}

const finderGenerate = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'finder.jsonl');
  const done = new Set(readLines<FinderSentence>(path).map((sentence) => sentence.briefIndex));
  const writer = trainingModel('generator', dir, 'finderGenerate');
  const listed = readNames(dir);
  const perBrief = numberOf('TRAIN_FINDER_PER_BRIEF', 20);
  const todo = FINDER_BRIEFS.map((brief, briefIndex) => ({ brief, briefIndex }))
    .filter(({ briefIndex }) => !done.has(briefIndex))
    .slice(0, numberOf('TRAIN_LIMIT', FINDER_BRIEFS.length));
  let written = 0;
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async ({ brief, briefIndex }) => {
    let answer: unknown;
    try {
      answer = await writer.model.generateJson({
        jsonSchema: FINDER_GENERATOR_SCHEMA,
        prompt: buildFinderGeneratorPrompt(brief, briefIndex, perBrief, listed),
      });
    } catch (error) {
      failed += 1;
      log(
        `finderGenerate: brief ${String(briefIndex)} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const sentences = sentencesOf(answer);
    appendFileSync(
      path,
      sentences
        .map(
          (text) => `${JSON.stringify({ ...brief, briefIndex, text } satisfies FinderSentence)}\n`,
        )
        .join(''),
    );
    written += sentences.length;
  });
  log(
    `finderGenerate: ${String(todo.length - failed)} of ${String(todo.length)} briefs with ${writer.name}, ${String(written)} sentences written, ${String(done.size)} briefs were there already; ${usageLine(writer.settle())}`,
  );
};

/** A finder sentence's "today": apart from the threads', spread over the same two years. */
const finderDateOf = (id: number): string => referenceDateOf(50_000 + id);

/**
 * The finder sentences worth labelling: none twice, none that reads like
 * a case of either bench, none that repeats an example its own brief quotes.
 */
const sentencesToLabel = (
  dir: string,
  log: (line: string) => void,
  step = 'finderLabel',
): ReadonlyArray<FinderSentence & { readonly id: number }> => {
  const benchPhrases = [
    ...loadFinderCases(FINDER_CASES).map((finderCase) => finderCase.text),
    ...benchTurns(),
  ];
  const seen = new Set<string>();
  let twice = 0;
  let near = 0;
  let echo = 0;
  const kept = readLines<FinderSentence>(join(dir, 'finder.jsonl')).flatMap((sentence, id) => {
    const folded = wordsKey(sentence.text);
    if (seen.has(folded)) {
      twice += 1;
      return [];
    }
    seen.add(folded);
    if (nearBench(sentence.text, benchPhrases)) {
      near += 1;
      return [];
    }
    if (repeatsExample(sentence.text, finderBriefExamples(sentence))) {
      echo += 1;
      return [];
    }
    return [{ ...sentence, id }];
  });
  log(
    `${step}: ${String(kept.length)} sentences kept (${String(twice)} said twice, ${String(near)} read like a bench case, ${String(echo)} repeat an example of their brief)`,
  );
  return kept;
};

const finderLabel = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'finderLabelled.jsonl');
  const done = new Set(readLines<LabelledSentence>(path).map((sentence) => sentence.id));
  const labeller = trainingModel('teacher', dir, 'finderLabel');
  const todo = sentencesToLabel(dir, log)
    .filter((sentence) => !done.has(sentence.id))
    .slice(0, numberOf('TRAIN_LIMIT', Number.MAX_SAFE_INTEGER));
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async (sentence) => {
    const referenceDate = finderDateOf(sentence.id);
    let answer: unknown;
    let error: string | undefined;
    try {
      answer = await labeller.model.generateJson({
        jsonSchema: FINDER_LABEL_SCHEMA,
        prompt: buildFinderLabelPrompt({
          phrase: sentence.text,
          referenceDate,
          timeZone: TIME_ZONE,
        }),
      });
    } catch (error_) {
      failed += 1;
      error = error_ instanceof Error ? error_.message : String(error_);
    }
    appendFileSync(
      path,
      `${JSON.stringify({
        ...(answer === undefined ? {} : { answer }),
        ...(error === undefined ? {} : { error }),
        id: sentence.id,
        language: sentence.language,
        referenceDate,
        text: sentence.text,
      } satisfies LabelledSentence)}\n`,
    );
  });
  log(
    `finderLabel: ${String(todo.length)} sentences with ${labeller.name}, ${String(failed)} failed, ${String(done.size)} were there already; ${usageLine(labeller.settle())}`,
  );
};

/** A finder sentence and its answer as a training example, on the finder's own prompt. */
const finderExample = (sentence: LabelledSentence): TunedExample | undefined => {
  const answer = sentence.error === undefined ? tunedFinderAnswer(sentence.answer) : undefined;
  return answer === undefined
    ? undefined
    : {
        messages: [
          {
            content: buildTunedFinderPrompt({
              phrase: sentence.text,
              referenceDate: sentence.referenceDate,
            }),
            role: 'user',
          },
          { content: JSON.stringify(answer), role: 'assistant' },
        ],
      };
};

interface AskThread extends AskBrief {
  readonly briefIndex: number;
  readonly turns: ReadonlyArray<string>;
}

interface AskLabelledTurn {
  /** How many of the teacher's answers are the one kept, whole; absent where it was asked once. */
  readonly agreed?: number | undefined;
  /** The plan the teacher wrote, in the short form: of several, the one the others agree with most. */
  readonly answer: Readonly<Record<string, unknown>>;
  readonly text: string;
  /** Every answer the teacher gave in the short form, where it was asked more than once. */
  readonly votes?: ReadonlyArray<unknown> | undefined;
}

interface AskLabelledThread extends AskBrief {
  readonly id: number;
  readonly referenceDate: string;
  readonly turns: ReadonlyArray<AskLabelledTurn>;
}

const ASK_CASES = fileURLToPath(new URL('../ask.json', import.meta.url));

/** Every question of the ask bench, and the question before each follow-up. */
const askBenchQuestions = (): ReadonlyArray<string> =>
  loadAskCases(ASK_CASES).flatMap((askCase) => [
    askCase.text,
    ...(askCase.before === undefined ? [] : [askCase.before.question]),
  ]);

/** A question's "today", which reads the days its plan says: apart from the others' days. */
const askDateOf = (id: number): string => referenceDateOf(70_000 + id);

const askGenerate = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'askThreads.jsonl');
  const done = new Set(readLines<AskThread>(path).map((thread) => thread.briefIndex));
  const writer = trainingModel('generator', dir, 'askGenerate');
  const listed = readNames(dir);
  const perBrief = numberOf('TRAIN_ASK_PER_BRIEF', 20);
  const todo = ASK_BRIEFS.map((brief, briefIndex) => ({ brief, briefIndex }))
    .filter(({ briefIndex }) => !done.has(briefIndex))
    .slice(0, numberOf('TRAIN_LIMIT', ASK_BRIEFS.length));
  let written = 0;
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async ({ brief, briefIndex }) => {
    let answer: unknown;
    try {
      answer = await writer.model.generateJson({
        jsonSchema: GENERATOR_SCHEMA,
        prompt: buildAskGeneratorPrompt(brief, briefIndex, perBrief, listed),
      });
    } catch (error) {
      failed += 1;
      log(
        `askGenerate: brief ${String(briefIndex)} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const threads = threadsOf(answer);
    appendFileSync(
      path,
      threads
        .map((turns) => `${JSON.stringify({ ...brief, briefIndex, turns } satisfies AskThread)}\n`)
        .join(''),
    );
    written += threads.length;
  });
  log(
    `askGenerate: ${String(todo.length - failed)} of ${String(todo.length)} briefs with ${writer.name}, ${String(written)} threads written, ${String(done.size)} briefs were there already; ${usageLine(writer.settle())}`,
  );
};

/** The question threads worth labelling, as for the Assistant's threads, held against the ask bench. */
const askThreadsToLabel = (dir: string, log: (line: string) => void, step: string) =>
  threadsToLabel(readLines<AskThread>(join(dir, 'askThreads.jsonl')), askBenchQuestions(), log, {
    examplesOf: askBriefExamples,
    step,
  });

/**
 * What a plan is read with: no calendars but the one it names, taken as
 * one the person has. The question was written for nobody's calendar.
 */
const askContextFor = (plan: Readonly<Record<string, unknown>>, today: string): AskContext => {
  const name = typeof plan['calendar'] === 'string' ? plan['calendar'] : undefined;
  return {
    calendars:
      name === undefined
        ? []
        : [
            CalendarInfo.make({
              accessRole: 'owner',
              accountId: 'training',
              colorHex: '#4285f4',
              id: 'named',
              isPrimary: false,
              isVisible: true,
              provider: 'google',
              summary: name,
              timeZone: TIME_ZONE,
            }),
          ],
    taskLists: [],
    today,
  };
};

/** The turn a question after `turn` reads, its plan held to the words as the app holds it. */
const turnAfter = (
  before: AskTurn | undefined,
  turn: Pick<AskLabelledTurn, 'answer' | 'text'>,
  today: string,
): AskTurn | undefined =>
  askTurnAfter(
    before,
    askReadingOf(
      turn.answer,
      askSaid({ before, question: turn.text }),
      askContextFor(turn.answer, today),
    ),
    turn.text,
  );

const askLabel = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'askLabelled.jsonl');
  const votes = numberOf('TRAIN_VOTES', 1);
  const done = new Set(readLines<AskLabelledThread>(path).map((thread) => thread.id));
  const labeller = trainingModel('teacher', dir, 'askLabel');
  const todo = askThreadsToLabel(dir, log, 'askLabel')
    .filter((thread) => !done.has(thread.id))
    .slice(0, numberOf('TRAIN_LIMIT', Number.MAX_SAFE_INTEGER));
  let failed = 0;
  let asked = 0;
  let apart = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async (thread) => {
    const referenceDate = askDateOf(thread.id);
    const turns: Array<AskLabelledTurn> = [];
    let before: AskTurn | undefined;
    for (const text of thread.turns) {
      const prompt = buildAskLabelPrompt({ before, question: text });
      const answerOnce = async (): Promise<Readonly<Record<string, unknown>> | undefined> => {
        try {
          return tunedAskAnswer(
            await labeller.model.generateJson({ jsonSchema: undefined, prompt }),
          );
        } catch {
          return undefined;
        }
      };
      // The first alone, so the others read the prompt from the provider's cache.
      const first = await answerOnce();
      const answered = [
        first,
        ...(await Promise.all(Array.from({ length: votes - 1 }, answerOnce))),
      ].filter((answer) => answer !== undefined);
      const pick = agreedAnswer(answered);
      const answer = pick === undefined ? undefined : answered[pick.index];
      if (pick === undefined || answer === undefined) {
        // Not written: the thread is asked again by the next run, so an outage costs no thread.
        failed += 1;
        return;
      }
      asked += 1;
      apart += pick.agreed < answered.length ? 1 : 0;
      const turn = { answer, text };
      turns.push({ ...(votes > 1 ? { agreed: pick.agreed, votes: answered } : {}), ...turn });
      before = turnAfter(before, turn, referenceDate);
    }
    const { briefIndex: _brief, id, turns: _said, ...brief } = thread;
    appendFileSync(
      path,
      `${JSON.stringify({ ...brief, id, referenceDate, turns } satisfies AskLabelledThread)}\n`,
    );
  });
  log(
    `askLabel: ${String(todo.length - failed)} of ${String(todo.length)} threads with ${labeller.name}, ${String(votes)} answers a question, ${String(apart)} of ${String(asked)} questions with answers apart, ${String(failed)} left for the next run, ${String(done.size)} were there already; ${usageLine(labeller.settle())}`,
  );
};

/** Each labelled question as a training example on the ask job's own prompt. */
const askExamples = (
  dir: string,
  log: (line: string) => void,
): {
  readonly count: Readonly<Record<'acts' | 'followUps' | 'left' | 'nothing' | 'questions', number>>;
  readonly examples: ReadonlyArray<{
    readonly example: TunedExample;
    readonly id: number;
    readonly language: AskBrief['language'];
  }>;
} => {
  const kept = new Map(
    askThreadsToLabel(dir, log, 'export').map((thread) => [thread.id, thread.turns.length]),
  );
  const count = { acts: 0, followUps: 0, left: 0, nothing: 0, questions: 0 };
  const examples = readLines<AskLabelledThread>(join(dir, 'askLabelled.jsonl')).flatMap(
    (thread) => {
      const turns = kept.get(thread.id);
      if (turns === undefined) {
        count.left += 1;
        return [];
      }
      let before: AskTurn | undefined;
      return thread.turns.slice(0, turns).map((turn, index) => {
        const example: TunedExample = {
          messages: [
            { content: buildTunedAskPrompt({ before, question: turn.text }), role: 'user' },
            { content: JSON.stringify(turn.answer), role: 'assistant' },
          ],
        };
        before = turnAfter(before, turn, thread.referenceDate);
        count[index === 0 ? 'questions' : 'followUps'] += 1;
        count.nothing += turn.answer['nothingToFind'] === true ? 1 : 0;
        count.acts += typeof turn.answer['act'] === 'string' ? 1 : 0;
        return { example, id: thread.id, language: thread.language };
      });
    },
  );
  return { count, examples };
};

/** A text the generator wrote for a capture brief. */
interface CaptureText extends CaptureBrief {
  readonly briefIndex: number;
  readonly text: string;
}

/**
 * A capture text with the teacher's answer: the text as the prompt holds
 * it. Since v7 one row a piece (`capturePieces`), `piece` its index; a
 * row without one is a text labelled whole before, kept as it was.
 */
interface CaptureLabelled extends CaptureBrief {
  readonly agreed?: number;
  readonly answer: unknown;
  readonly briefIndex: number;
  readonly id: number;
  readonly piece?: number;
  readonly referenceDate: string;
  readonly text: string;
  readonly votes?: ReadonlyArray<unknown>;
}

const CAPTURE_CASES = fileURLToPath(new URL('../capture', import.meta.url));

const captureGenerate = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'captureTexts.jsonl');
  const done = new Set(readLines<CaptureText>(path).map((text) => text.briefIndex));
  const writer = trainingModel('generator', dir, 'captureGenerate');
  const listed = readNames(dir);
  const todo = CAPTURE_BRIEFS.map((brief, briefIndex) => ({ brief, briefIndex }))
    .filter(({ briefIndex }) => !done.has(briefIndex))
    .slice(0, numberOf('TRAIN_LIMIT', CAPTURE_BRIEFS.length));
  let written = 0;
  let failed = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async ({ brief, briefIndex }) => {
    let answer: unknown;
    try {
      answer = await writer.model.generateJson({
        jsonSchema: CAPTURE_GENERATOR_SCHEMA,
        prompt: buildCaptureGeneratorPrompt(brief, briefIndex, listed),
      });
    } catch (error) {
      failed += 1;
      log(
        `captureGenerate: brief ${String(briefIndex)} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const texts = captureTextsOf(answer);
    appendFileSync(
      path,
      texts
        .map((text) => `${JSON.stringify({ ...brief, briefIndex, text } satisfies CaptureText)}\n`)
        .join(''),
    );
    written += texts.length;
  });
  log(
    `captureGenerate: ${String(todo.length - failed)} of ${String(todo.length)} briefs with ${writer.name}, ${String(written)} texts written, ${String(done.size)} briefs were there already; ${usageLine(writer.settle())}`,
  );
};

/**
 * The generated texts worth labelling, each with its line as its id:
 * none that reads like a case of the capture bench, the blind ones
 * included, as the phrases are held against the Assistant's.
 */
const captureTextsToLabel = (
  dir: string,
  log: (line: string) => void,
  step: string,
): ReadonlyArray<CaptureText & { readonly id: number }> => {
  const bench = loadCaptureCases(CAPTURE_CASES).map((benchCase) => benchCase.text);
  const all = readLines<CaptureText>(join(dir, 'captureTexts.jsonl')).map((text, id) => ({
    ...text,
    id,
  }));
  const kept = all.filter((text) => !nearBench(text.text, bench));
  log(
    `${step}: ${String(kept.length)} of ${String(all.length)} capture texts, ${String(all.length - kept.length)} left out as near the capture bench`,
  );
  return kept;
};

/** What the app's prompts would hold of a capture text, one a piece: the labels are made on those. */
const piecesOfText = (text: string): ReadonlyArray<string> =>
  capturePieces(prepareCaptureText(text, MAX_CAPTURE_CHARS).text);

const captureLabel = async (dir: string, log: (line: string) => void): Promise<void> => {
  const path = join(dir, 'captureLabelled.jsonl');
  const votes = numberOf('TRAIN_VOTES', 1);
  const texts = captureTextsToLabel(dir, log, 'captureLabel');
  const piecesOf = new Map(texts.map((written) => [written.id, piecesOfText(written.text)]));
  // A label of a prompt the app no longer asks (the cut changed) goes, and its text is asked
  // again; a text labelled whole that the app still reads whole stays as it was.
  const stored = readLines<CaptureLabelled>(path);
  const labelled = stored.filter((each) => {
    const pieces = piecesOf.get(each.id);
    return pieces === undefined || isCurrentLabel(each, pieces);
  });
  if (labelled.length < stored.length) {
    writeFileSync(path, labelled.map((each) => `${JSON.stringify(each)}\n`).join(''));
  }
  const whole = new Set(labelled.filter((each) => each.piece === undefined).map((each) => each.id));
  const done = new Set(labelled.map((each) => `${String(each.id)}:${String(each.piece)}`));
  const labeller = trainingModel('teacher', dir, 'captureLabel');
  const todo = texts
    .filter((written) => !whole.has(written.id))
    .flatMap((written) =>
      (piecesOf.get(written.id) ?? []).map((text, piece) => ({ ...written, piece, text })),
    )
    .filter((each) => !done.has(`${String(each.id)}:${String(each.piece)}`))
    .slice(0, numberOf('TRAIN_LIMIT', Number.MAX_SAFE_INTEGER));
  let failed = 0;
  let apart = 0;
  await pooled(todo, numberOf('TRAIN_CONCURRENCY', 8), async (written) => {
    const { briefIndex, id, piece, text, ...brief } = written;
    const referenceDate = captureDateOf(briefIndex);
    const prompt = buildCaptureLabelPrompt({ referenceDate, text });
    const answerOnce = async (): Promise<unknown> => {
      try {
        const answer = await labeller.model.generateJson({ jsonSchema: undefined, prompt });
        return tunedCaptureAnswer(answer) === undefined ? undefined : answer;
      } catch {
        return undefined;
      }
    };
    // The first alone, so the others read the prompt from the provider's cache.
    const first = await answerOnce();
    const answered = [
      first,
      ...(await Promise.all(Array.from({ length: votes - 1 }, answerOnce))),
    ].filter((answer) => answer !== undefined);
    const pick = agreedAnswer(
      answered.map((answer) => captureVoteKey(answer, { referenceDate, text })),
    );
    const answer = pick === undefined ? undefined : answered[pick.index];
    if (pick === undefined || answer === undefined) {
      // Not written: the text is asked again by the next run, so an outage costs no text.
      failed += 1;
      return;
    }
    apart += pick.agreed < answered.length ? 1 : 0;
    appendFileSync(
      path,
      `${JSON.stringify({
        ...brief,
        ...(votes > 1 ? { agreed: pick.agreed } : {}),
        answer,
        briefIndex,
        id,
        piece,
        referenceDate,
        text,
        ...(votes > 1 ? { votes: answered } : {}),
      } satisfies CaptureLabelled)}\n`,
    );
  });
  log(
    `captureLabel: ${String(todo.length - failed)} of ${String(todo.length)} texts or pieces with ${labeller.name}, ${String(votes)} answers each, ${String(apart)} with answers apart, ${String(failed)} left for the next run, ${String(done.size)} were there already, ${String(stored.length - labelled.length)} left behind by a change to the cut; ${usageLine(labeller.settle())}`,
  );
};

/** Each labelled capture text as a training row on the capture job's own prompt. */
const captureExamples = (
  dir: string,
  log: (line: string) => void,
): {
  readonly count: Readonly<
    Record<'events' | 'left' | 'none' | 'stale' | 'texts' | 'unlabelled', number>
  >;
  readonly examples: ReadonlyArray<{
    readonly example: TunedExample;
    readonly id: number;
    readonly language: Language;
  }>;
} => {
  const piecesOf = new Map(
    captureTextsToLabel(dir, log, 'export').map((text) => [text.id, piecesOfText(text.text)]),
  );
  const count = { events: 0, left: 0, none: 0, stale: 0, texts: 0, unlabelled: 0 };
  const examples = readLines<CaptureLabelled>(join(dir, 'captureLabelled.jsonl')).flatMap(
    (labelled) => {
      const pieces = piecesOf.get(labelled.id);
      if (pieces === undefined) {
        count.left += 1;
        return [];
      }
      // A prompt the app no longer asks teaches nothing it will meet: captureLabel asks again.
      if (!isCurrentLabel(labelled, pieces)) {
        count.stale += 1;
        return [];
      }
      const example = captureExample(labelled);
      if (example === undefined) {
        count.unlabelled += 1;
        return [];
      }
      const { events } = JSON.parse(example.messages[1].content) as {
        readonly events: ReadonlyArray<unknown>;
      };
      count.texts += 1;
      count.events += events.length;
      count.none += events.length === 0 ? 1 : 0;
      return [{ example, id: labelled.id, language: labelled.language }];
    },
  );
  return { count, examples };
};

/** One thread (or finder sentence) in twenty is held back to watch the training by. */
const isValidation = (id: number): boolean => id % 20 === 7;

/**
 * The labelled threads as the bench is now: a thread whose first phrase
 * reads like a case added since it was labelled is left out, and one
 * with such a follow-up ends before it, as the label step would do today.
 */
const threadsToExport = (
  dir: string,
  log: (line: string) => void,
): { readonly left: number; readonly threads: ReadonlyArray<LabelledThread> } => {
  const kept = new Map(
    threadsToLabel(readLines<GeneratedThread>(join(dir, 'threads.jsonl')), benchTurns(), log, {
      examplesOf: briefExamples,
      step: 'export',
    }).map((thread) => [thread.id, thread.turns.length]),
  );
  const labelled = readLines<LabelledThread>(join(dir, 'labelled.jsonl'));
  const threads = labelled.flatMap((thread) => {
    const turns = kept.get(thread.id);
    return turns === undefined ? [] : [{ ...thread, turns: thread.turns.slice(0, turns) }];
  });
  return { left: labelled.length - threads.length, threads };
};

/** How many labels came from answers that were not all the same, of the turns asked more than once. */
const voteCount = (
  threads: ReadonlyArray<LabelledThread>,
): { readonly apart: number; readonly asked: number } => {
  const voted = threads.flatMap((thread) =>
    thread.turns.filter((turn) => turn.votes !== undefined && turn.agreed !== undefined),
  );
  return {
    apart: voted.filter((turn) => (turn.agreed ?? 0) < (turn.votes?.length ?? 0)).length,
    asked: voted.length,
  };
};

/**
 * The calendars and lists a thread's prompts list: its person's own
 * where its generator wrote them, else some drawn from its language's
 * pool, or none (`drawnContainers`).
 */
const containersFor = (thread: LabelledThread, pools: ContainerPools): TunedContainers =>
  ownsContainers(thread)
    ? { calendars: thread.calendars, lists: thread.lists }
    : drawnContainers(
        pools[thread.language],
        thread.id,
        thread.turns.map((turn) => turn.text),
      );

/** A labelled turn as a training example, its answer written as said, and what was rewritten. */
const turnExample = (
  thread: LabelledThread,
  turn: LabelledTurn,
  what: Said | undefined,
  shown: TunedContainers,
): {
  readonly example: TunedExample | undefined;
  readonly forms: ReadonlyArray<SaidForm>;
  /** A later turn's label the app would hold (`worksOutDay`): left out. */
  readonly held: boolean;
  /** A label filing the draft under a name nobody said, in an `unlisted` thread (`leftOutForItsName`). */
  readonly unsaid: boolean;
} => {
  const state = turn.draft === undefined ? undefined : plainState(turn.draft);
  const written = isRecord(turn.answer)
    ? asSaid(turn.answer, what, {
        clock: thread.clock,
        draftDate: state?.date,
        draftTimes:
          state?.startTime === undefined || state.endTime === undefined
            ? undefined
            : { endTime: state.endTime, startTime: state.startTime },
        entryDate: turn.draft === undefined ? undefined : turnDraftOf(turn.draft)?.entryDate,
        referenceDate: thread.referenceDate,
      })
    : undefined;
  const held =
    state !== undefined &&
    worksOutDay(written?.answer ?? turn.answer, {
      draftDate: state.date,
      referenceDate: thread.referenceDate,
      utterance: turn.text,
    });
  const unsaid = leftOutForItsName(thread.focus, written?.answer ?? turn.answer, [
    ...turn.earlier,
    turn.text,
  ]);
  const example =
    turn.error === undefined && !held && !unsaid
      ? tunedExample(
          {
            ...shown,
            clock: thread.clock,
            draft: turn.draft,
            earlier: turn.earlier,
            referenceDate: thread.referenceDate,
            text: turn.text,
          },
          written?.answer ?? turn.answer,
        )
      : undefined;
  return { example, forms: written?.forms ?? [], held, unsaid };
};

/** What the export counts of the calendars and lists in the draft job's rows. */
interface ContainerCount {
  /** Rows by the lines their prompt lists. */
  readonly lines: Record<'both' | 'calendars' | 'lists' | 'none', number>;
  /**
   * Rows whose answer names a calendar or a list, and `lost`: the teacher
   * named one the row does not hold (a list on an event, a calendar on a
   * to-do, a name that was not listed).
   */
  readonly named: Record<'calendar' | 'list' | 'lost', number>;
  /** Later turns asked with nothing said before: an entry saved before the thread. */
  savedTurns: number;
}

const countContainers = (
  count: ContainerCount,
  turn: LabelledTurn,
  index: number,
  example: TunedExample,
): void => {
  const [asked, answered] = example.messages;
  const calendars = asked.content.includes('\nCalendars: ');
  const lists = asked.content.includes('\nLists: ');
  count.lines[calendars && lists ? 'both' : calendars ? 'calendars' : lists ? 'lists' : 'none'] +=
    1;
  const written = JSON.parse(answered.content) as Record<string, unknown>;
  const taught = isRecord(turn.answer) ? turn.answer : {};
  const kept = typeof written['calendar'] === 'string' || typeof written['list'] === 'string';
  count.named.calendar += typeof written['calendar'] === 'string' ? 1 : 0;
  count.named.list += typeof written['list'] === 'string' ? 1 : 0;
  const said = typeof taught['calendar'] === 'string' || typeof taught['list'] === 'string';
  count.named.lost += said && !kept ? 1 : 0;
  count.savedTurns += index > 0 && turn.earlier.length === 0 ? 1 : 0;
};

type Unfit = 'lastUnfit' | 'timeUnfit' | 'unfit';

/** What the second answer said that the first did not fit: a day, a time or a last day left as the teacher wrote it. */
const unfitOf = (what: Said | undefined, forms: ReadonlyArray<SaidForm>): ReadonlyArray<Unfit> => {
  if (what === undefined) {
    return [];
  }
  const wrote = (...names: ReadonlyArray<SaidForm>): boolean =>
    forms.some((form) => names.includes(form));
  const timeSaid = what.start?.how === 'shift' || (what.end?.how ?? 'other') !== 'other';
  const lastSaid = what.last?.how === 'number' || what.last?.how === 'length';
  const unfit: Array<Unfit> = [];
  // A weekday stays a whole date unless it is today's: the prompt lists its day.
  if (
    what.day.how !== 'other' &&
    what.day.how !== 'weekday' &&
    !wrote('day', 'monthDay', 'noDay', 'offset', 'stretch')
  ) {
    unfit.push('unfit');
  }
  if (timeSaid && !wrote('shift', 'length')) {
    unfit.push('timeUnfit');
  }
  if (lastSaid && !wrote('lastDay', 'lastLength', 'lastMonthDay')) {
    unfit.push('lastUnfit');
  }
  return unfit;
};

const exportData = (dir: string, log: (line: string) => void): void => {
  const { left, threads } = threadsToExport(dir, log);
  const second = new Map(
    readLines<SaidThread>(join(dir, 'said.jsonl')).map((thread) => [thread.id, thread.turns]),
  );
  const pools = readContainers(dir);
  const train: Array<string> = [];
  const valid: Array<string> = [];
  const count = { first: 0, held: 0, later: 0, nothing: 0, skipped: 0, unsaid: 0 };
  const containerCount: ContainerCount = {
    lines: { both: 0, calendars: 0, lists: 0, none: 0 },
    named: { calendar: 0, list: 0, lost: 0 },
    savedTurns: 0,
  };
  const byFocus: Record<string, number> = {};
  const byJob: Record<'ask' | 'capture' | 'draft' | 'finder', Record<string, number>> = {
    ask: {},
    capture: {},
    draft: {},
    finder: {},
  };
  const counted = (job: keyof typeof byJob, language: string): void => {
    byJob[job][language] = (byJob[job][language] ?? 0) + 1;
    byLanguage[language] = (byLanguage[language] ?? 0) + 1;
  };
  // How many answers are written as said, and how many a second answer did not fit.
  const asSaidCount: Record<SaidForm | Unfit, number> = {
    day: 0,
    except: 0,
    lastDay: 0,
    lastLength: 0,
    lastMonthDay: 0,
    lastUnfit: 0,
    length: 0,
    monthDay: 0,
    noAlert: 0,
    noDay: 0,
    offset: 0,
    shift: 0,
    stretch: 0,
    timeUnfit: 0,
    unfit: 0,
    weekday: 0,
  };
  const byLanguage: Record<string, number> = {};
  for (const thread of threads) {
    const shown = containersFor(thread, pools);
    for (const [index, turn] of thread.turns.entries()) {
      const what = saidOf(second.get(thread.id)?.[index]);
      const { example, forms, held, unsaid } = turnExample(thread, turn, what, shown);
      if (example === undefined) {
        count[held ? 'held' : unsaid ? 'unsaid' : 'skipped'] += 1;
        continue;
      }
      (isValidation(thread.id) ? valid : train).push(JSON.stringify(example));
      for (const form of [...forms, ...unfitOf(what, forms)]) {
        asSaidCount[form] += 1;
      }
      count[index === 0 ? 'first' : 'later'] += 1;
      count.nothing += example.messages[1].content === '{"nothingToSchedule":true}' ? 1 : 0;
      countContainers(containerCount, turn, index, example);
      byFocus[thread.focus] = (byFocus[thread.focus] ?? 0) + 1;
      counted('draft', thread.language);
    }
  }
  const finder = { left: 0, lengthLeftOut: 0, sentences: 0, skipped: 0, untitled: 0 };
  const sentences = new Set(sentencesToLabel(dir, log, 'export').map((sentence) => sentence.id));
  for (const sentence of readLines<LabelledSentence>(join(dir, 'finderLabelled.jsonl'))) {
    if (!sentences.has(sentence.id)) {
      finder.left += 1;
      continue;
    }
    const example = finderExample(sentence);
    if (example === undefined) {
      finder.skipped += 1;
      continue;
    }
    (isValidation(sentence.id) ? valid : train).push(JSON.stringify(example));
    finder.sentences += 1;
    finder.lengthLeftOut += example.messages[1].content.includes('"durationMinutes"') ? 0 : 1;
    finder.untitled += example.messages[1].content.includes('"title"') ? 0 : 1;
    counted('finder', sentence.language);
  }
  const ask = askExamples(dir, log);
  for (const { example, id, language } of ask.examples) {
    (isValidation(id) ? valid : train).push(JSON.stringify(example));
    counted('ask', language);
  }
  const capture = captureExamples(dir, log);
  for (const { example, id, language } of capture.examples) {
    (isValidation(id) ? valid : train).push(JSON.stringify(example));
    counted('capture', language);
  }
  // Files written before the answers' addresses were rewritten (v6's capture texts) still hold
  // some: no row is trained on one.
  const addresses = [...train, ...valid].reduce((sum, row) => sum + realAddresses(row), 0);
  writeFileSync(join(dir, 'train.jsonl'), `${train.map(exampleAddresses).join('\n')}\n`);
  writeFileSync(join(dir, 'valid.jsonl'), `${valid.map(exampleAddresses).join('\n')}\n`);
  const stats = {
    addresses,
    ask: ask.count,
    asSaid: asSaidCount,
    byFocus,
    byJob,
    byLanguage,
    capture: capture.count,
    containers: containerCount,
    ...count,
    finder,
    left,
    threads: threads.length,
    train: train.length,
    valid: valid.length,
    votes: voteCount(threads),
  };
  writeFileSync(join(dir, 'stats.json'), `${JSON.stringify(stats, null, 2)}\n`);
  log(`export: ${JSON.stringify(stats)}`);
};

/**
 * The files calendar-models keeps of a version (`data/<version>/`): not the
 * logs, the token counts (`usage.jsonl`) or the container probe.
 */
const PUBLISHED_FILES = [
  'askLabelled.jsonl',
  'askThreads.jsonl',
  'captureLabelled.jsonl',
  'captureTexts.jsonl',
  'containers.json',
  'finder.jsonl',
  'finderLabelled.jsonl',
  'labelled.jsonl',
  'names.json',
  'said.jsonl',
  'stats.json',
  'threads.jsonl',
  'train.jsonl',
  'valid.jsonl',
] as const;

/** A bench report with its blind cases cut to their verdicts (`publishedReport`); other text as it is. */
const publishedText = (
  file: string,
  text: string,
): { readonly blind: number; readonly text: string } => {
  if (!file.endsWith('.json')) {
    return { blind: 0, text };
  }
  const parsed: unknown = JSON.parse(text);
  const published = publishedReport(parsed);
  if (published === parsed) {
    return { blind: 0, text };
  }
  const { cases } = published as { readonly cases: ReadonlyArray<{ readonly blind?: unknown }> };
  return {
    blind: cases.filter((each) => each.blind === true).length,
    text: `${JSON.stringify(published, null, 2)}\n`,
  };
};

/**
 * Files copied from one folder to another, each address outside the
 * example domains moved under example.com and a bench report's blind
 * cases cut to whether they passed.
 */
const copyPublished = (
  from: string,
  to: string,
  files: ReadonlyArray<string>,
  log: (line: string) => void,
): void => {
  mkdirSync(to, { recursive: true });
  for (const file of files) {
    const path = join(from, file);
    if (!existsSync(path)) {
      log(`publish: ${file} is not there`);
      continue;
    }
    const { blind, text } = publishedText(file, readFileSync(path, 'utf8'));
    const moved = realAddresses(text);
    writeFileSync(join(to, file), exampleAddresses(text));
    log(
      `publish: ${file}, ${String(moved)} addresses moved under example.com${blind > 0 ? `, ${String(blind)} blind cases cut to their verdict` : ''}`,
    );
  }
};

/**
 * The round's files as they are published, each address outside the
 * example domains moved under example.com. The rows of a round made
 * before the generator's answers were rewritten (v6) then differ from
 * what its model was trained on in those domains alone. The reports a
 * round publishes (the benches' and the held-back answers, which hold
 * held-back texts) go the same way: every file of TRAIN_PUBLISH_REPORTS,
 * named as published, to TRAIN_PUBLISH_REPORTS_DIR.
 */
const publish = (dir: string, log: (line: string) => void): void => {
  const to = process.env['TRAIN_PUBLISH_DIR'];
  if (to === undefined || to.trim() === '') {
    throw new Error('publish: TRAIN_PUBLISH_DIR names the folder, calendar-models/data/<version>');
  }
  copyPublished(dir, to, PUBLISHED_FILES, log);
  const reports = process.env['TRAIN_PUBLISH_REPORTS'];
  const reportsTo = process.env['TRAIN_PUBLISH_REPORTS_DIR'];
  if (reports !== undefined && reportsTo !== undefined && existsSync(reports)) {
    copyPublished(reports, reportsTo, readdirSync(reports).toSorted(), log);
  }
};

describe.skipIf(!process.env['TRAIN_DATA'])('training data for the tuned arm', () => {
  it('runs the steps TRAIN_DATA names', { timeout: 240 * 60_000 }, async () => {
    const steps = (process.env['TRAIN_DATA'] ?? '').split(',').map((step) => step.trim());
    const unknown = steps.filter(
      (step) =>
        ![
          'names',
          'containers',
          'generate',
          'label',
          'containerProbe',
          'said',
          'finderGenerate',
          'finderLabel',
          'askGenerate',
          'askLabel',
          'captureGenerate',
          'captureLabel',
          'export',
          'publish',
        ].includes(step),
    );
    expect(unknown).toEqual([]);
    const dir = process.env['TRAIN_DIR'] ?? join(ROOT, 'output', 'bench', 'finetune', 'data');
    mkdirSync(dir, { recursive: true });
    const lines: Array<string> = [`\nTRAINING DATA — ${dir}`];
    const log = (line: string) => {
      lines.push(line);
    };
    try {
      if (steps.includes('names')) {
        await names(dir, log);
      }
      if (steps.includes('containers')) {
        await containers(dir, log);
      }
      if (steps.includes('generate')) {
        await generate(dir, log);
      }
      if (steps.includes('label')) {
        await label(dir, log);
      }
      if (steps.includes('containerProbe')) {
        await containerProbe(dir, log);
      }
      if (steps.includes('said')) {
        await said(dir, log);
      }
      if (steps.includes('finderGenerate')) {
        await finderGenerate(dir, log);
      }
      if (steps.includes('finderLabel')) {
        await finderLabel(dir, log);
      }
      if (steps.includes('askGenerate')) {
        await askGenerate(dir, log);
      }
      if (steps.includes('askLabel')) {
        await askLabel(dir, log);
      }
      if (steps.includes('captureGenerate')) {
        await captureGenerate(dir, log);
      }
      if (steps.includes('captureLabel')) {
        await captureLabel(dir, log);
      }
      if (steps.includes('export')) {
        exportData(dir, log);
      }
      if (steps.includes('publish')) {
        publish(dir, log);
      }
    } finally {
      process.stdout.write(`${lines.join('\n')}\n`);
    }
  });
});
