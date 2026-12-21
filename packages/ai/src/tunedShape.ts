import { MAX_ANSWER_EVENTS } from './capture.ts';
import { TUNED_ASK_LINE } from './tunedAsk.ts';
import { TUNED_CAPTURE_LINE } from './tunedCapture.ts';
import { TUNED_FINDER_LINE } from './tunedFinder.ts';

/** The draft job's two first lines (`tuned.ts`) both begin with this. */
const TUNED_DRAFT_START = 'Calendar entry as JSON';

/** One JSON object, any keys: the model writes the short form it learnt, and leaves out what is empty. */
const OBJECT = { type: 'object' } as const;

/** Capture's answer: a list of events, as many as an answer lists (`MAX_ANSWER_EVENTS`) at most. */
export const TUNED_CAPTURE_SHAPE = {
  additionalProperties: false,
  properties: { events: { items: OBJECT, maxItems: MAX_ANSWER_EVENTS, type: 'array' } },
  required: ['events'],
  type: 'object',
} as const;

/**
 * The shape llama.cpp holds the Assistant's model's answer to, by the job
 * the prompt's first line names; undefined for a prompt that is none of
 * its jobs. It is no schema of the fields: the model learnt to write a
 * draft short, and a schema that named them would have the runtime fill
 * every one. It keeps an answer JSON (a title copied with an unescaped
 * `"` ended the whole answer) and stops a capture answer at the events it
 * may list, where an answer that went on listing ran out of tokens
 * unclosed and lost every event of its piece. A grammar only rules out
 * tokens that would break the shape, so a valid answer comes out the
 * same: v7 gave every answer of the four benches unchanged, and 2 of its
 * 190 held-back capture pieces, lost before, whole.
 */
export const tunedAnswerShape = (prompt: string): Readonly<Record<string, unknown>> | undefined => {
  if (prompt.startsWith(`${TUNED_CAPTURE_LINE}\n`)) {
    return TUNED_CAPTURE_SHAPE;
  }
  return [TUNED_DRAFT_START, TUNED_FINDER_LINE, TUNED_ASK_LINE].some((line) =>
    prompt.startsWith(line),
  )
    ? OBJECT
    : undefined;
};
