import { isRecord } from '@calendar/core';
import { strictSchema, withoutNulls } from './strictSchema.ts';

/**
 * A model served over HTTP, the one the user can pick over the
 * Assistant's own model: Ollama's own API, or any OpenAI-compatible
 * endpoint (LM Studio, llama-server, vLLM, a hosted API). What it is
 * asked, how its answer is read and whether it can answer now — pure but
 * for the `fetch` a caller passes, so the Mac's main process and the
 * iPhone ask the same way, and the model bench sends the same request
 * (`e2e/bench/providers.ts`).
 *
 * A question with a schema asks for the strict schema on both routes:
 * every property required, an optional one nullable (`strictSchema`).
 * The nulls come back out before a caller sees the answer, so it gets
 * what the schema it passed allows. A grammar that may leave a field out
 * lets a model stop at the title; one that has it write each field, null
 * or not, makes it consider each. A question without one (Ask your
 * calendar, capture: their prompts spell the answer out) asks for any
 * JSON object.
 *
 * Both ask with thinking off: the answer is a few short fields, and a
 * model that reasons first takes seconds where it otherwise takes under
 * one. Find a time is the exception (`think` on `generateJson`): asked
 * without the switch, as the model defaults, it reads nearly twice as
 * many sentences right. The measurement: `docs/decisions.md` → AI, "A
 * served model thinks only to find a time".
 */

export type ServedKind = 'ollama' | 'openai';

/** Where a served model is and which one it is. */
export interface ServedEndpoint {
  /** The server's base URL; for an OpenAI-compatible one, up to and including `/v1`. */
  readonly baseUrl: string;
  readonly kind: ServedKind;
  /** The model as the server names it ("gemma3:4b"). */
  readonly model: string;
}

/** What a new choice of server starts from. */
export const SERVED_DEFAULTS: Readonly<Record<ServedKind, ServedEndpoint>> = {
  ollama: { baseUrl: 'http://localhost:11434', kind: 'ollama', model: 'gemma3' },
  openai: { baseUrl: 'http://localhost:1234/v1', kind: 'openai', model: '' },
};

/** The longest server URL either app keeps. */
const MAX_SERVER_URL_CHARS = 512;

/** A server URL either app may call: http(s), bounded; anything else is refused. */
export const validServerUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > MAX_SERVER_URL_CHARS) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * A URL's origin, which an API key is bound to on both apps: a key is
 * sent to the origin it was entered for and nowhere else. Undefined for
 * a URL that does not parse.
 */
export const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/** What a probe of an endpoint found. */
export interface EndpointProbe {
  readonly error?: string | undefined;
  /** The models the server lists; empty when it does not say. */
  readonly models: ReadonlyArray<string>;
  readonly reachable: boolean;
  /** The server refused the API key (or wants one). */
  readonly unauthorized?: boolean | undefined;
}

/** Why a served model cannot answer now. */
export type ServedProblem = 'authRejected' | 'endpointUnreachable' | 'modelMissing';

/** Whether a served model can answer now, and if not, why. */
export type ServedStatus =
  | { readonly status: 'ready' }
  | { readonly problem: ServedProblem; readonly status: 'unavailable' };

/** The fetch a caller passes: the platform's own. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The context a served model is asked to keep (Ollama's `num_ctx`). */
export const SERVED_CONTEXT_TOKENS = 16_384;
/** Ollama keeps the model loaded this long after a call, so a thread's turns do not each reload it. */
const KEEP_ALIVE = '10m';

const PROBE_TIMEOUT_MS = 4000;
const GENERATE_TIMEOUT_MS = 120_000;
/**
 * How long a question that lets the model think may take before it is
 * asked as any other, where the endpoint takes the thinking switch: Gemma
 * 4 E2B's thinking answers to find a time took 24 s at most on Ollama's
 * API, and a small model may never stop thinking.
 */
const THINKING_TIMEOUT_MS = 45_000;

/**
 * Ollama's own chat request: the schema as `format` (a grammar), any JSON
 * object without one, the context per call. `think: false` is refused by
 * no model: Ollama turns down only `true` for a model that cannot think,
 * and a model that can thinks unless told not to. A model that answers it
 * with no text (gpt-oss under a schema, on some releases) is asked
 * without it (`thinkingSwitch: false`): thinking as the model defaults.
 */
export const ollamaChatRequest = (
  model: string,
  schema: unknown,
  prompt: string,
  { thinkingSwitch = true }: { readonly thinkingSwitch?: boolean } = {},
) => ({
  format: schema === undefined ? 'json' : strictSchema(schema),
  keep_alive: KEEP_ALIVE,
  messages: [{ content: prompt, role: 'user' }],
  model,
  options: { num_ctx: SERVED_CONTEXT_TOKENS, temperature: 0 },
  stream: false,
  ...(thinkingSwitch ? { think: false } : {}),
});

/**
 * An OpenAI-compatible chat request: strict structured outputs, or any
 * JSON object without a schema (JSON mode). `reasoning_effort: "none"`
 * switches thinking off on Ollama's `/v1`, llama-server and vLLM. LM
 * Studio documents no such field; its users report that it takes it and
 * goes by its own setting. A server that refuses it (a hosted model that
 * cannot reason) or answers it with no text is asked without it
 * (`thinkingSwitch: false`). A server that refuses JSON mode (LM Studio,
 * by reports, takes only a schema) is asked without it (`jsonMode:
 * false`): the prompt spells the JSON out.
 */
export const openAiChatRequest = (
  model: string,
  schema: unknown,
  prompt: string,
  {
    jsonMode = true,
    thinkingSwitch = true,
  }: { readonly jsonMode?: boolean; readonly thinkingSwitch?: boolean } = {},
) => ({
  messages: [{ content: prompt, role: 'user' }],
  model,
  ...(thinkingSwitch ? { reasoning_effort: 'none' } : {}),
  ...(schema !== undefined
    ? {
        response_format: {
          json_schema: { name: 'answer', schema: strictSchema(schema), strict: true },
          type: 'json_schema',
        },
      }
    : jsonMode
      ? { response_format: { type: 'json_object' } }
      : {}),
  temperature: 0,
});

/**
 * The JSON an answer holds: all of it, or, where a model asked without
 * JSON mode wrapped it (a code fence, a line before it), the object in it.
 */
const jsonIn = (content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch (error) {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    if (start === -1 || end <= start) {
      throw error;
    }
    return JSON.parse(content.slice(start, end + 1));
  }
};

/** The answer as a caller reads it: the JSON without the nulls the strict schema had the model write. */
export const servedAnswer = (content: string): unknown => withoutNulls(jsonIn(content));

const trimmed = (url: string): string => url.replace(/\/+$/u, '');

const headers = (key: string | undefined): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(key ? { Authorization: `Bearer ${key}` } : {}),
});

/** The failure of a request that ran past its time, on every platform. */
const timeoutError = (ms: number): Error => {
  const error = new Error(`no answer within ${String(ms / 1000)} s`);
  error.name = 'TimeoutError';
  return error;
};

/**
 * A signal that aborts a request past its time: the platform's own where
 * it has one (`AbortSignal.timeout`, which fails the request with a
 * `TimeoutError`), else a timer of its own (the iPhone's runtime).
 */
const timeLimit = (ms: number): { readonly done: () => void; readonly signal: AbortSignal } => {
  if (typeof AbortSignal.timeout === 'function') {
    return { done: () => undefined, signal: AbortSignal.timeout(ms) };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(timeoutError(ms));
  }, ms);
  return { done: () => clearTimeout(timer), signal: controller.signal };
};

/** Whether a request failed for running past its time. */
const isTimeout = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { readonly name?: unknown }).name === 'TimeoutError';

/**
 * One request with a time limit, on any platform's fetch, its answer read
 * (`read`) within the same limit: a server may send its headers at once
 * and its body only once the model is done. Each fetch fails an aborted
 * request its own way (Node's with the signal's reason, React Native's
 * with an AbortError, Expo's with a FetchError or a cancelled read): only
 * the limit aborts this signal, so an aborted one is a request past its
 * time.
 */
const fetchWithin = async <T>(
  fetchFn: Fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
): Promise<T> => {
  const limit = timeLimit(timeoutMs);
  try {
    return await read(await fetchFn(url, { ...init, signal: limit.signal }));
  } catch (error) {
    throw limit.signal.aborted ? timeoutError(timeoutMs) : error;
  } finally {
    limit.done();
  }
};

/** Ollama lists "gemma3:4b"; a configured "gemma3" means its ":latest". */
const sameModel = (listed: string, wanted: string): boolean =>
  listed === wanted || listed === `${wanted}:latest`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : 'failed';

/**
 * Asks a server what it serves. Ollama: its tag list; OpenAI-compatible:
 * `/models`, which some servers do not implement — then the server counts
 * as reachable with nothing to list.
 */
export const probeServed = async (
  endpoint: Pick<ServedEndpoint, 'baseUrl' | 'kind'>,
  key: string | undefined,
  fetchFn: Fetch,
): Promise<EndpointProbe> => {
  const base = trimmed(endpoint.baseUrl);
  try {
    if (endpoint.kind === 'ollama') {
      return await fetchWithin(fetchFn, `${base}/api/tags`, {}, PROBE_TIMEOUT_MS, readOllamaTags);
    }
    return await fetchWithin(
      fetchFn,
      `${base}/models`,
      { headers: headers(key) },
      PROBE_TIMEOUT_MS,
      readOpenAiModels,
    );
  } catch (error) {
    return { error: messageOf(error), models: [], reachable: false };
  }
};

/** The non-empty `field` of each entry a server listed. */
const namesIn = (list: unknown, field: string): Array<string> =>
  Array.isArray(list)
    ? list.flatMap((entry) => {
        const name = isRecord(entry) ? entry[field] : undefined;
        return typeof name === 'string' && name ? [name] : [];
      })
    : [];

/** Ollama's tag list, as a probe reads it. */
const readOllamaTags = async (response: Response): Promise<EndpointProbe> => {
  if (!response.ok) {
    return { error: `HTTP ${String(response.status)}`, models: [], reachable: false };
  }
  const body: unknown = await response.json();
  return { models: namesIn(isRecord(body) ? body['models'] : undefined, 'name'), reachable: true };
};

/** An OpenAI-compatible server's model list, as a probe reads it. */
const readOpenAiModels = async (response: Response): Promise<EndpointProbe> => {
  if (response.status === 401 || response.status === 403) {
    return {
      error: `HTTP ${String(response.status)} — the API key was refused`,
      models: [],
      reachable: false,
      unauthorized: true,
    };
  }
  if (!response.ok) {
    // A server without the route (404, 405, 501) is up with nothing to
    // list; any other failure is the server's.
    const noRoute = response.status < 500 || response.status === 501;
    return {
      ...(noRoute ? {} : { error: `HTTP ${String(response.status)}` }),
      models: [],
      reachable: noRoute,
    };
  }
  const body: unknown = await response.json();
  return { models: namesIn(isRecord(body) ? body['data'] : undefined, 'id'), reachable: true };
};

/** Whether an endpoint can answer with its model, from what a probe of it found. */
export const servedStatusOf = (
  endpoint: Pick<ServedEndpoint, 'kind' | 'model'>,
  probe: EndpointProbe,
): ServedStatus => {
  if (probe.unauthorized) {
    return { problem: 'authRejected', status: 'unavailable' };
  }
  if (!probe.reachable) {
    return { problem: 'endpointUnreachable', status: 'unavailable' };
  }
  if (endpoint.model === '') {
    return { problem: 'modelMissing', status: 'unavailable' };
  }
  // Ollama's list is the whole truth (a fresh install lists nothing); an
  // OpenAI-compatible server may just not implement the route.
  const listed = endpoint.kind === 'ollama' || probe.models.length > 0;
  return listed && !probe.models.some((name) => sameModel(name, endpoint.model))
    ? { problem: 'modelMissing', status: 'unavailable' }
    : { status: 'ready' };
};

/** One question to a served model. */
export interface ServedQuestion {
  readonly endpoint: ServedEndpoint;
  readonly fetch: Fetch;
  /** The key, only for the origin it was entered for. */
  readonly key: string | undefined;
  readonly prompt: string;
  /** The answer's schema; none asks for any JSON object. */
  readonly schema: unknown;
  /** Asked without the thinking switch, so a model that can reason does. */
  readonly think?: boolean | undefined;
}

/**
 * The endpoints (URL and model) that answered only once asked without
 * the thinking switch, and are asked without it for as long as the app
 * runs: a hosted model that cannot reason refuses `reasoning_effort`
 * (OpenAI's API turns it down for one, an older vLLM turns down "none"),
 * and gpt-oss under a schema answers no thinking with no text (on some
 * Ollama releases, over either route).
 */
const withoutThinkingSwitch = new Set<string>();

/** The endpoints (URL and model) that refused JSON mode and answered without it: asked without it from then on. */
const withoutJsonMode = new Set<string>();

/** An endpoint as the two sets above name it. */
const endpointKey = (endpoint: ServedEndpoint): string =>
  `${trimmed(endpoint.baseUrl)} ${endpoint.model}`;

/**
 * What one ask came back with: the answer text, or the status of a
 * request the server refused (400, or 422 from one that validates it).
 */
type Reply = { readonly refused: number } | { readonly text: string };

const answered = (reply: Reply): boolean => 'text' in reply && reply.text.trim() !== '';

/** How one ask goes out: with the thinking switch or without it, and how long it may take. */
interface Ask {
  readonly thinkingSwitch: boolean;
  readonly timeoutMs: number;
}

/** An answer's text; `null` (a server that wrote only reasoning) is no text. */
const contentOf = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (value === null) {
    return '';
  }
  throw new Error('the server answered without content');
};

/**
 * A thinking ask, which may run past its time: a model that never stops
 * thinking, or a large one, answers nothing in time, and the question is
 * then asked as any other.
 */
const askThinking = async (ask: (how: Ask) => Promise<Reply>): Promise<Reply> => {
  try {
    return await ask({ thinkingSwitch: false, timeoutMs: THINKING_TIMEOUT_MS });
  } catch (error) {
    if (isTimeout(error)) {
      return { text: '' };
    }
    throw error;
  }
};

/**
 * One question asked with the thinking switch where the endpoint takes
 * it. A refusal or an answer with no text may be the switch alone: the
 * question is asked once more without it, and an endpoint that then
 * answers is asked without it from then on. No answer either way keeps
 * the switch for the next question. A question that lets the model think
 * (`think`) goes without the switch first, for `THINKING_TIMEOUT_MS`,
 * and with no answer by then is asked as any other; on an endpoint that
 * answers only without the switch it is asked as any other at once,
 * which is without it, for the full time.
 */
const askWithThinkingSwitch = async (
  question: ServedQuestion,
  ask: (how: Ask) => Promise<Reply>,
): Promise<unknown> => {
  const endpoint = endpointKey(question.endpoint);
  const takesSwitch = !withoutThinkingSwitch.has(endpoint);
  let reply = question.think === true && takesSwitch ? await askThinking(ask) : undefined;
  if (reply === undefined || !answered(reply)) {
    reply = await ask({ thinkingSwitch: takesSwitch, timeoutMs: GENERATE_TIMEOUT_MS });
    if (takesSwitch && !answered(reply)) {
      reply = await ask({ thinkingSwitch: false, timeoutMs: GENERATE_TIMEOUT_MS });
      if (answered(reply)) {
        withoutThinkingSwitch.add(endpoint);
      }
    }
  }
  if ('refused' in reply) {
    throw new Error(`the server answered HTTP ${String(reply.refused)}`);
  }
  return servedAnswer(reply.text);
};

const postJson = <T>(
  question: ServedQuestion,
  url: string,
  body: object,
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
): Promise<T> =>
  fetchWithin(
    question.fetch,
    url,
    { body: JSON.stringify(body), headers: headers(question.key), method: 'POST' },
    timeoutMs,
    read,
  );

/** A question over Ollama's own API. */
const askOllama = (question: ServedQuestion): Promise<unknown> =>
  askWithThinkingSwitch(question, ({ thinkingSwitch, timeoutMs }) => {
    const { endpoint, prompt, schema } = question;
    return postJson(
      question,
      `${trimmed(endpoint.baseUrl)}/api/chat`,
      ollamaChatRequest(endpoint.model, schema, prompt, { thinkingSwitch }),
      timeoutMs,
      async (response): Promise<Reply> => {
        if (!response.ok) {
          throw new Error(`Ollama answered HTTP ${String(response.status)}`);
        }
        const body: unknown = await response.json();
        const message = isRecord(body) ? body['message'] : undefined;
        return { text: contentOf(isRecord(message) ? message['content'] : undefined) };
      },
    );
  });

/** One ask over the OpenAI shape, with JSON mode or without it. */
const askOpenAiOnce = (
  question: ServedQuestion,
  { jsonMode, thinkingSwitch, timeoutMs }: Ask & { readonly jsonMode: boolean },
): Promise<Reply> => {
  const { endpoint, prompt, schema } = question;
  return postJson(
    question,
    `${trimmed(endpoint.baseUrl)}/chat/completions`,
    openAiChatRequest(endpoint.model, schema, prompt, { jsonMode, thinkingSwitch }),
    timeoutMs,
    readOpenAiReply,
  );
};

/** An OpenAI-compatible server's answer: its text, or the status of a refusal. */
const readOpenAiReply = async (response: Response): Promise<Reply> => {
  if (response.status === 400 || response.status === 422) {
    await response.body?.cancel();
    return { refused: response.status };
  }
  if (!response.ok) {
    throw new Error(`the server answered HTTP ${String(response.status)}`);
  }
  const body: unknown = await response.json();
  const choices = isRecord(body) ? body['choices'] : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(first) ? first['message'] : undefined;
  return { text: contentOf(isRecord(message) ? message['content'] : undefined) };
};

/**
 * A question over the OpenAI shape. One without a schema goes in JSON
 * mode; refused, it is asked once more without it, and an endpoint that
 * then answers is asked without it from then on.
 */
const askOpenAi = (question: ServedQuestion): Promise<unknown> => {
  const endpoint = endpointKey(question.endpoint);
  return askWithThinkingSwitch(question, async (how) => {
    const jsonMode = question.schema === undefined && !withoutJsonMode.has(endpoint);
    const reply = await askOpenAiOnce(question, { ...how, jsonMode });
    if (!jsonMode || !('refused' in reply)) {
      return reply;
    }
    const without = await askOpenAiOnce(question, { ...how, jsonMode: false });
    if (answered(without)) {
      withoutJsonMode.add(endpoint);
    }
    return without;
  });
};

/**
 * One question to a served model, its answer as JSON without the nulls
 * the strict schema asked for. Ollama's own API takes the schema as
 * `format` (grammar-constrained) and the context size per call; an
 * OpenAI-compatible server takes it as `response_format`.
 */
export const askServed = (question: ServedQuestion): Promise<unknown> =>
  question.endpoint.kind === 'ollama' ? askOllama(question) : askOpenAi(question);
