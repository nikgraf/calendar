import { failureText } from '@calendar/core';
import { type LanguageModel, strictSchema, tunedAnswerShape, withoutNulls } from '@calendar/ai';

/**
 * An open model run inside the app (llama.cpp through llama.rn) as the
 * app's LanguageModel: the Assistant's own model (`assistantModel.ts`),
 * and any model the measuring page loads (Settings › Advanced › Model
 * Spike). The request follows the
 * model bench's runs of these models: the strict schema (every field
 * required, an optional one nullable, the nulls dropped on the way back),
 * or for the Assistant's model's own prompts the shape of its job's
 * answer (`tunedAnswerShape`), and temperature 0, with thinking off (the bench switched it off at the
 * server, `reasoning_effort: "none"`). The cap on the answer is this
 * file's own; the bench had none.
 */

/**
 * The most an answer may run to. A draft is under 200 tokens, a capture
 * answer of sixteen events (`MAX_ANSWER_EVENTS`) up to about 750 (v7's
 * longest training answer is 740); constrained output has no length limit
 * of its own, and a model that goes on writing inside a text field would
 * hold the phone for minutes. With the longest prompt (about 1,600 tokens)
 * it fits the context. The Mac's server and the bench's give the same.
 */
export const MAX_ANSWER_TOKENS = 1024;

/** Room for the app's longest prompt and its answer. */
const CONTEXT_TOKENS = 4096;

/**
 * What llama.rn reports about one completion. Its `cache_n` is not here on
 * purpose: it is every token in the context after the answer (prompt and
 * answer), not what was reused of the prompt.
 */
export interface RuntimeTimings {
  readonly predicted_ms?: number | undefined;
  readonly predicted_n?: number | undefined;
  readonly prompt_ms?: number | undefined;
  /** Prompt tokens read in this call; at least 1, the runtime's floor. */
  readonly prompt_n?: number | undefined;
}

/** One completion as llama.rn answers it. */
export interface RuntimeCompletion {
  readonly content?: string | undefined;
  readonly text?: string | undefined;
  readonly timings?: RuntimeTimings | undefined;
  /** The whole prompt in tokens, read or reused. */
  readonly tokens_evaluated?: number | undefined;
}

/** The part of a llama.rn context this file uses. */
export interface OpenModelContext {
  readonly completion: (params: Record<string, unknown>) => Promise<RuntimeCompletion>;
  readonly gpu: boolean;
  readonly model: { readonly desc: string; readonly nParams: number; readonly size: number };
  readonly reasonNoGPU: string;
  readonly release: () => Promise<void>;
  /**
   * Ends the completion under way; its call then fails or comes back
   * short. Typed as a promise by llama.rn, though on the simulator it
   * answered with nothing at all.
   */
  readonly stopCompletion: () => Promise<void> | undefined;
}

/** The part of llama.rn this file uses. */
export interface OpenModelRuntime {
  readonly initLlama: (
    params: Record<string, unknown>,
    onProgress?: (progress: number) => void,
  ) => Promise<OpenModelContext>;
}

/**
 * llama.rn, where this binary has it. Every binary from before the
 * dependency lacks the native module (an OTA update on an older
 * TestFlight build), and installing its bindings would fail on the first
 * call there, so the answer is "no runtime". Loaded lazily inside a try,
 * as every native package here is.
 */
export const loadOpenModelRuntime = (): OpenModelRuntime | undefined => {
  try {
    /* eslint-disable typescript/no-require-imports -- deliberate: see above */
    const { TurboModuleRegistry } = require('react-native');
    if (TurboModuleRegistry.get('RNLlama') === null) {
      return undefined;
    }
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- OpenModelRuntime passes its params as plain records, which llama.rn's own param types are narrower than; the runtime takes the same objects
    return require('llama.rn') as OpenModelRuntime;
    /* eslint-enable typescript/no-require-imports */
  } catch {
    return undefined;
  }
};

/**
 * One model call in numbers: how long the prompt was, how much of it had
 * to be read, how fast. A model that counts no tokens (Apple's) gives the
 * call's whole time as `answerMs` and 0 for every count.
 */
export interface OpenModelCall {
  readonly answerMs: number;
  readonly answerTokens: number;
  /** Why the call gave no answer: the pipeline turns it into "couldn't be read", which says nothing. */
  readonly error?: string | undefined;
  /** The time spent reading `readTokens`. */
  readonly promptMs: number;
  /** The whole prompt in tokens. */
  readonly promptTokens: number;
  /**
   * Prompt tokens read in this call. The rest of the prompt was a prefix
   * the runtime kept from the call before; a model whose state cannot be
   * rolled back to a shared prefix (a hybrid one, LFM3) reads all of it
   * every time.
   */
  readonly readTokens: number;
}

export const callOf = (result: RuntimeCompletion | undefined): OpenModelCall => {
  const readTokens = result?.timings?.prompt_n ?? 0;
  return {
    answerMs: result?.timings?.predicted_ms ?? 0,
    answerTokens: result?.timings?.predicted_n ?? 0,
    promptMs: result?.timings?.prompt_ms ?? 0,
    // A runtime that does not say how long the prompt was read at least what it read.
    promptTokens: Math.max(result?.tokens_evaluated ?? 0, readTokens),
    readTokens,
  };
};

/** The model file loaded with every layer on the GPU where the device has one (the simulator has none). */
export const loadOpenModel = (
  runtime: OpenModelRuntime,
  { onProgress, path }: { readonly onProgress?: (percent: number) => void; readonly path: string },
): Promise<OpenModelContext> =>
  runtime.initLlama({ model: path, n_ctx: CONTEXT_TOKENS, n_gpu_layers: 99 }, onProgress);

/**
 * What the model wrote. The runtime's `content` is the answer, when its
 * chat parser gives one; `text` is everything. Neither is the object
 * alone: on the simulator `text` began with the chat template's own
 * opening of the assistant's turn (`<|im_start|>assistant`), and with
 * thinking off `content` begins with the empty thinking block the
 * template closes it with (`<think></think>`), which a grammar hid and
 * an answer without one shows. The answer is one object, so it starts at
 * the first brace.
 */
const answerText = (result: {
  readonly content?: string | undefined;
  readonly text?: string | undefined;
}): string => {
  const written = (result.content ?? '').trim() || (result.text ?? '').trim();
  const start = written.indexOf('{');
  return start > 0 ? written.slice(start) : written;
};

/**
 * What the answer is held to: the strict schema where the caller gives
 * one; with none (the Assistant's model, which learnt a short form of its
 * own), the shape of its job's answer (`tunedAnswerShape`), and nothing
 * for a prompt that is none of its jobs.
 */
const responseFormat = (jsonSchema: unknown, prompt: string): Record<string, unknown> => {
  if (jsonSchema !== undefined) {
    return {
      response_format: {
        json_schema: { schema: strictSchema(jsonSchema), strict: true },
        type: 'json_schema',
      },
    };
  }
  const shape = tunedAnswerShape(prompt);
  return shape === undefined ? {} : { response_format: { schema: shape, type: 'json_object' } };
};

/** How much of an answer that is no JSON the error keeps: enough to see what the model wrote instead. */
const SHOWN = 160;

/** The answer as JSON, or an error that shows how the answer began. */
const parseAnswer = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(
      `The answer is not JSON (${String(text.length)} characters): ${text.slice(0, SHOWN)}`,
    );
  }
};

/**
 * The loaded model as a LanguageModel. `onCall` gets each call's numbers,
 * or why it failed: a quick-add turn can ask the model more than once.
 * One context answers one call at a time, and the pipeline asks its
 * questions side by side (who is invited, beside the extraction), so the
 * calls wait for each other here. Once `cancelled` says so no call
 * reaches the runtime any more, the ones already waiting included: after
 * a run is cut short because the app left the screen, the question
 * queued behind the one that was stopped would be new work for the GPU.
 */
export const openLanguageModel = (
  context: OpenModelContext,
  onCall?: (call: OpenModelCall) => void,
  cancelled?: () => boolean,
): LanguageModel => {
  let last: Promise<unknown> = Promise.resolve();
  const generate = async (jsonSchema: unknown, prompt: string): Promise<unknown> => {
    let answered: RuntimeCompletion | undefined;
    try {
      if (cancelled?.() === true) {
        throw new Error('The run was cut short.');
      }
      const result = await context.completion({
        enable_thinking: false,
        messages: [{ content: prompt, role: 'user' }],
        n_predict: MAX_ANSWER_TOKENS,
        ...responseFormat(jsonSchema, prompt),
        temperature: 0,
      });
      answered = result;
      const text = answerText(result);
      if (!text) {
        throw new Error('The model returned an empty response.');
      }
      const answer = withoutNulls(parseAnswer(text));
      onCall?.(callOf(result));
      return answer;
    } catch (error) {
      onCall?.({
        ...callOf(answered),
        error: error instanceof Error ? error.message : failureText(error),
      });
      throw error;
    }
  };
  return {
    generateJson: ({ jsonSchema, prompt }) => {
      const next = last.then(
        () => generate(jsonSchema, prompt),
        () => generate(jsonSchema, prompt),
      );
      last = next.catch(() => undefined);
      return next;
    },
    status: async () => 'ready',
  };
};
