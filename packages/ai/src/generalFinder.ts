import { type Period, periodTimes } from './grounding.ts';
import type { LanguageModel } from './model.ts';
import { upcomingDays } from './shared.ts';
import { type FinderReader, finderOn } from './tunedFinder.ts';

/**
 * Find a time as a general model is asked it: the teacher of the
 * training data, and a model server the user picked over the Assistant's
 * own model. The prompt states the job in prose and asks for the finder's
 * fields under a schema, a length only where the words give one, so what
 * the answer leaves out is the finder's own length (`normalizeFindTime`),
 * as the Assistant's model is trained to leave it out too. No word rule
 * holds the answer to the sentence. Its bytes are the ones the training
 * data's finder labels were made with.
 */

/** The line the user's words follow in the prompt; the fixture model reads them there. */
export const FIND_TIME_PHRASE_MARKER = 'Phrase: ';

/** The bounds line's vocabulary comes from the one table the Assistant's slots read too. */
const bounds = (period: Period): string => {
  const { earliestTime, latestTime } = periodTimes(period);
  return `${earliestTime}–${latestTime}`;
};

export const buildGeneralFinderPrompt = ({
  phrase,
  referenceDate,
  timeZone,
}: {
  readonly phrase: string;
  readonly referenceDate: string;
  readonly timeZone: string;
}): string =>
  [
    'Extract scheduling constraints from the phrase — when to LOOK for free',
    'time, not an event itself.',
    `Today is ${referenceDate} in time zone ${timeZone}.`,
    'Resolve relative dates ("this week", "next week", "tomorrow") into a',
    'windowStartDate/windowEndDate pair by picking from this list, never by',
    `computing: ${upcomingDays(referenceDate)}.`,
    '"this week" ends on the coming Sunday; "next week" is Monday–Sunday',
    'after that.',
    `Daily bounds: "mornings" is ${bounds('morning')}, "afternoons" ${bounds('afternoon')},`,
    `"evenings" ${bounds('evening')}, "breakfast" ${bounds('breakfast')}, "lunch"`,
    `${bounds('lunch')}, "dinner" ${bounds('dinner')} (earliestTime/latestTime, 24-hour HH:MM).`,
    'durationMinutes only when the phrase says how long: "90 min" is 90, "2h" is 120, "half an',
    'hour" is 30 ("eineinhalb Stunden" is 90).',
    'daysOfWeek only when weekdays are named ("Tuesdays" → [2],',
    '"weekdays" → [1,2,3,4,5], "weekends" → [6,7]).',
    'title is what the time is FOR, if stated ("focus", "call with Anna"),',
    'in its original language. Omit fields the phrase does not state —',
    'never invent, never write placeholders like "unknown".',
    `${FIND_TIME_PHRASE_MARKER}${phrase}`,
  ].join('\n');

/** The finder's fields, each one optional: guided generation where the model has it. */
export const GENERAL_FINDER_SCHEMA = {
  additionalProperties: false,
  properties: {
    daysOfWeek: {
      description: 'ISO weekday numbers, 1=Monday … 7=Sunday',
      items: { type: 'number' },
      type: 'array',
    },
    durationMinutes: { type: 'number' },
    earliestTime: { description: 'HH:MM, 24-hour', type: 'string' },
    latestTime: { description: 'HH:MM, 24-hour', type: 'string' },
    title: { type: 'string' },
    windowEndDate: { description: 'YYYY-MM-DD', type: 'string' },
    windowStartDate: { description: 'YYYY-MM-DD', type: 'string' },
  },
  required: [],
  type: 'object',
} as const;

/**
 * Find a time on a general model: the prompt above under its schema, the
 * model let think first where it can (its sentences read far better so,
 * `docs/decisions.md` → AI), the answer read as the Assistant's is.
 */
export const generalFinder = (model: LanguageModel): FinderReader =>
  finderOn(model, ({ phrase, referenceDate, timeZone }) => ({
    jsonSchema: GENERAL_FINDER_SCHEMA,
    prompt: buildGeneralFinderPrompt({ phrase, referenceDate, timeZone }),
    think: true,
  }));
