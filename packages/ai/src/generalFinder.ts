import { buildFindTimePrompt, FIND_TIME_JSON_SCHEMA } from './findTime.ts';

/**
 * Find a time as a general model is asked it: the teacher of the
 * training data, and a model server the user picked over the Assistant's
 * own model. It is the finder prompt (`buildFindTimePrompt`) with one
 * line changed: a length only where the words give one, so what the
 * answer leaves out is the finder's own length (`normalizeFindTime`), as
 * the Assistant's model is trained to leave it out too.
 */
const LENGTH_REQUIRED = 'durationMinutes is required: "90 min" is 90';
const LENGTH_WHEN_SAID = 'durationMinutes only when the phrase says how long: "90 min" is 90';

export const buildGeneralFinderPrompt = (input: {
  readonly phrase: string;
  readonly referenceDate: string;
  readonly timeZone: string;
}): string => {
  const prompt = buildFindTimePrompt(input);
  if (!prompt.includes(LENGTH_REQUIRED)) {
    throw new Error("the app's finder prompt changed: update buildGeneralFinderPrompt");
  }
  return prompt.replace(LENGTH_REQUIRED, LENGTH_WHEN_SAID);
};

/** The finder schema without its required length. */
export const GENERAL_FINDER_SCHEMA = { ...FIND_TIME_JSON_SCHEMA, required: [] };
