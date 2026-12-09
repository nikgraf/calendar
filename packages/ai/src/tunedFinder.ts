import { type FindTimeParse, type FindTimeResult, normalizeFindTime } from './findTime.ts';
import { type LanguageModel, ModelUnavailableError } from './model.ts';
import { upcomingDays } from './shared.ts';
import { TUNED_PHRASE_MARKER } from './tuned.ts';

/**
 * Find a time on the Assistant's own model: the same model as the
 * Assistant (`tuned.ts`), told the job by the prompt's first line. The
 * prompt is that line, the days and the sentence; the answer is the
 * finder's fields the words state, written short, the window's days
 * looked up in the days shown. No word rule reads the sentence: what the
 * answer leaves out is the code's default (the coming week, the finder's
 * own length). The prompt's bytes are the ones the model was trained on:
 * a change here needs a model trained again.
 */

export const TUNED_FINDER_LINE = 'Free time as JSON.';

/** What a finder asks for: one sentence, and the length to search for when it says none. */
export interface FinderInput {
  /** The finder's current length, searched for when the sentence does not say how long. */
  readonly fallbackDurationMinutes?: number | undefined;
  readonly phrase: string;
  readonly referenceDate: string;
  readonly timeZone: string;
}

/** How find a time reads a sentence: on the Assistant's model, or on a general one (`generalFinder.ts`). */
export type FinderReader = (input: FinderInput) => Promise<FindTimeResult>;

export const buildTunedFinderPrompt = ({
  phrase,
  referenceDate,
}: {
  readonly phrase: string;
  readonly referenceDate: string;
}): string =>
  [
    TUNED_FINDER_LINE,
    `Days: ${upcomingDays(referenceDate)}`,
    `${TUNED_PHRASE_MARKER}${phrase}`,
  ].join('\n');

/** The order the finder's answer is written in. */
const FINDER_ORDER = [
  'durationMinutes',
  'windowStartDate',
  'windowEndDate',
  'daysOfWeek',
  'earliestTime',
  'latestTime',
  'title',
] as const;

const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** A length that is none: not a number above zero. */
const noLength = (value: unknown): boolean => typeof value !== 'number' || !(value > 0);

/**
 * A finder answer as the tuned model is trained to write it: the fields
 * it has, in one order, empty ones left out. Undefined for an answer that
 * is no object.
 */
export const tunedFinderAnswer = (answer: unknown): Record<string, unknown> | undefined => {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    return undefined;
  }
  const record = answer as Record<string, unknown>;
  return Object.fromEntries(
    FINDER_ORDER.flatMap((key) =>
      isBlank(record[key]) || (key === 'durationMinutes' && noLength(record[key]))
        ? []
        : [[key, record[key]]],
    ),
  );
};

const REFUSED = "That couldn't be read — try rephrasing.";

const isText = (value: unknown): value is string => typeof value === 'string';

/**
 * The tuned model's finder answer as the finder reads it: without a
 * schema over it, each field only where it has its type (a time as text,
 * the weekdays as numbers), and a length of nothing as none, so the
 * finder searches its own. Undefined for an answer that is no object.
 */
export const tunedFinderParse = (answer: unknown): FindTimeParse | undefined => {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    return undefined;
  }
  const record = answer as Record<string, unknown>;
  const days = record['daysOfWeek'];
  const daysOfWeek = Array.isArray(days)
    ? days.filter((day): day is number => typeof day === 'number')
    : undefined;
  return {
    ...(daysOfWeek === undefined ? {} : { daysOfWeek }),
    ...(noLength(record['durationMinutes'])
      ? {}
      : { durationMinutes: record['durationMinutes'] as number }),
    ...(isText(record['earliestTime']) ? { earliestTime: record['earliestTime'] } : {}),
    ...(isText(record['latestTime']) ? { latestTime: record['latestTime'] } : {}),
    ...(isText(record['title']) ? { title: record['title'] } : {}),
    ...(isText(record['windowEndDate']) ? { windowEndDate: record['windowEndDate'] } : {}),
    ...(isText(record['windowStartDate']) ? { windowStartDate: record['windowStartDate'] } : {}),
  };
};

/** How a finder asks its model: the prompt, the schema over the answer, and whether it may think. */
type FinderRequest = (input: FinderInput) => {
  readonly jsonSchema: unknown;
  readonly prompt: string;
  readonly think?: boolean | undefined;
};

/**
 * A finder on a model, asked as `request` says: the sentence's answer
 * read without word rules, what it leaves out the code's default (the
 * coming week, the finder's own length).
 */
export const finderOn =
  (model: LanguageModel, request: FinderRequest): FinderReader =>
  async (input) => {
    if (!input.phrase.trim()) {
      return { kind: 'rejected', reason: 'Describe the time you need.' };
    }
    if ((await model.status()) !== 'ready') {
      throw ModelUnavailableError.make({ message: "The Assistant's model is not ready." });
    }
    let answer: unknown;
    try {
      answer = await model.generateJson(request(input));
    } catch {
      return { kind: 'rejected', reason: REFUSED };
    }
    const parse = tunedFinderParse(answer);
    return parse === undefined
      ? { kind: 'rejected', reason: REFUSED }
      : normalizeFindTime(parse, {
          fallbackDurationMinutes: input.fallbackDurationMinutes,
          referenceDate: input.referenceDate,
        });
  };

/** Find a time on the Assistant's own model: no schema, as for the Assistant, since it learnt the short form. */
export const tunedFinder = (model: LanguageModel): FinderReader =>
  finderOn(model, ({ phrase, referenceDate }) => ({
    jsonSchema: undefined,
    prompt: buildTunedFinderPrompt({ phrase, referenceDate }),
  }));
