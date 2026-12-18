import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type LanguageModel,
  ollamaChatRequest,
  servedAnswer,
  strictSchema,
  tunedAnswerShape,
  withoutNulls,
} from '@calendar/ai';
import { Temporal } from '@calendar/core';

/**
 * The models the bench runs on, behind the app's own `LanguageModel`
 * seam: a served one over Ollama's API (the request the app's model provider sends) or an
 * OpenAI-compatible endpoint (its shape, with what the run joins to it:
 * the app also sends `reasoning_effort: "none"`). The helper also hears the recorded turns
 * (`listening.ts`) and answers the place lookup (`placeLookup.ts`).
 */

/** One model call as the report keeps it: the prompt, what came back, how long it took. */
export interface ModelCall {
  readonly answer: unknown;
  readonly error?: string | undefined;
  readonly ms: number;
  readonly prompt: string;
}

/**
 * The model with its calls recorded per turn: `begin` opens a turn's list
 * and returns it; a call lands in the list that was open when it started,
 * however late it finishes — a people question still running when the
 * extraction failed belongs to its own turn, not the next.
 */
export const recording = (
  model: LanguageModel,
): { readonly begin: () => Array<ModelCall>; readonly model: LanguageModel } => {
  let current: Array<ModelCall> = [];
  return {
    begin: () => {
      current = [];
      return current;
    },
    model: {
      ...model,
      generateJson: async (request) => {
        const sink = current;
        const started = Date.now();
        try {
          const answer = await model.generateJson(request);
          sink.push({ answer, ms: Date.now() - started, prompt: request.prompt });
          return answer;
        } catch (error) {
          sink.push({
            answer: undefined,
            error: error instanceof Error ? error.message : String(error),
            ms: Date.now() - started,
            prompt: request.prompt,
          });
          throw error;
        }
      },
    },
  };
};

const REQUEST_TIMEOUT_MS = 180_000;

/** The helper process: newline-delimited JSON requests over stdio, as Electron main speaks to it. */
export interface HelperClient {
  readonly close: () => void;
  readonly request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
}

export const connectHelper = (binary: string): HelperClient => {
  const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<
    number,
    { readonly reject: (error: Error) => void; readonly resolve: (value: unknown) => void }
  >();
  let id = 0;
  let buffer = '';
  let gone: Error | undefined;
  const fail = (error: Error) => {
    gone = error;
    for (const waiting of pending.values()) {
      waiting.reject(error);
    }
    pending.clear();
  };
  // A write after the helper died (EPIPE) must not throw; `gone` answers it.
  child.stdin.on('error', () => undefined);
  child.on('error', (error) => {
    fail(new Error(`helper failed: ${error.message}`));
  });
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line.trim()) {
        continue;
      }
      let message: { error?: string; id?: number; result?: unknown };
      try {
        message = JSON.parse(line) as typeof message;
      } catch {
        // Not one of the helper's lines; nothing waits on it.
        continue;
      }
      // Unsolicited `{event}` lines carry no id.
      if (message.id === undefined) {
        continue;
      }
      const waiting = pending.get(message.id);
      if (waiting === undefined) {
        continue;
      }
      pending.delete(message.id);
      if (message.error !== undefined) {
        waiting.reject(new Error(message.error));
      } else {
        waiting.resolve(message.result);
      }
    }
  });
  child.on('exit', (code) => {
    fail(new Error(`helper exited (${String(code)})`));
  });
  return {
    close: () => {
      child.kill();
    },
    request: (method, params) =>
      new Promise((resolve, reject) => {
        if (gone !== undefined) {
          reject(gone);
          return;
        }
        const mine = ++id;
        const timer = setTimeout(() => {
          pending.delete(mine);
          reject(new Error(`${method}: no answer in ${String(REQUEST_TIMEOUT_MS)} ms`));
        }, REQUEST_TIMEOUT_MS);
        pending.set(mine, {
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
        });
        child.stdin.write(`${JSON.stringify({ id: mine, method, params })}\n`);
      }),
  };
};

/** The helper binary: MODEL_BENCH_HELPER, else the desktop package's own build. */
export const findHelper = (): string | undefined => {
  const candidates = [
    process.env['MODEL_BENCH_HELPER'],
    fileURLToPath(new URL('../../helper/.build/release/solunivo-model-helper', import.meta.url)),
    fileURLToPath(
      new URL(
        '../../helper/.build/arm64-apple-macosx/release/solunivo-model-helper',
        import.meta.url,
      ),
    ),
  ];
  return candidates.find((candidate) => candidate !== undefined && existsSync(candidate));
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const GENERATE_TIMEOUT_MS = 120_000;

const headers = (apiKey: string | undefined): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
});

const contentOf = (content: unknown): string =>
  typeof content === 'string' ? content : JSON.stringify(content ?? {});

/** A model Ollama serves, asked as the app's model provider asks it: the same request, read the same way. */
export const ollamaModel = (baseUrl: string, model: string): LanguageModel => ({
  generateJson: async ({ jsonSchema, prompt, think }) => {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
      body: JSON.stringify(
        ollamaChatRequest(model, jsonSchema, prompt, { thinkingSwitch: think !== true }),
      ),
      headers: headers(undefined),
      method: 'POST',
      signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Ollama answered HTTP ${String(response.status)}`);
    }
    const body = (await response.json()) as { message?: { content?: unknown } };
    return servedAnswer(contentOf(body.message?.content));
  },
  status: async () => 'ready',
});

/** What a chat request is to the bench: the extra may add to it, never replace these. */
const OWN_KEYS = ['messages', 'model', 'response_format'];

/**
 * MODEL_BENCH_OPENAI_EXTRA as the object it must be; anything else stops
 * the run with its name. It may not name the model, the messages or the
 * response format: a report would say the strict schema was sent to the
 * named model when it was not.
 */
export const openAiExtra = (value: string | undefined): Readonly<Record<string, unknown>> => {
  if (value === undefined || value.trim() === '') {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(`MODEL_BENCH_OPENAI_EXTRA is not JSON: ${value}`);
  }
  if (!isObject(parsed)) {
    throw new Error(`MODEL_BENCH_OPENAI_EXTRA must be a JSON object: ${value}`);
  }
  const taken = OWN_KEYS.filter((key) => key in parsed);
  if (taken.length > 0) {
    throw new Error(
      `MODEL_BENCH_OPENAI_EXTRA may not set ${taken.join(', ')}: the bench's own, which a report takes as sent`,
    );
  }
  return parsed;
};

/**
 * The chat request for one question. A caller that asks with no schema
 * (the tuned arm, whose model learnt to write a draft short) gets no
 * schema of the fields: the strict one would make the server write every
 * field, a form the model was never trained on. Its prompt is held to
 * its job's shape instead (`tunedAnswerShape`), as both apps hold it;
 * other prompts, and a JSON-mode server, get no response format.
 */
export const openAiRequest = ({
  extra,
  jsonMode = 'schema',
  jsonSchema,
  model,
  prompt,
}: {
  readonly extra: Readonly<Record<string, unknown>>;
  readonly jsonMode?: OpenAiJsonMode | undefined;
  readonly jsonSchema: unknown;
  readonly model: string;
  readonly prompt: string;
}): Record<string, unknown> => {
  if (jsonSchema === undefined) {
    // The Assistant's model's prompts, held to their answer's shape as both apps hold them; never a JSON-mode server's (the labeller's).
    const shape = jsonMode === 'schema' ? tunedAnswerShape(prompt) : undefined;
    return {
      messages: [{ content: prompt, role: 'user' }],
      model,
      ...(shape === undefined ? {} : { response_format: { schema: shape, type: 'json_object' } }),
      temperature: 0,
      ...extra,
    };
  }
  if (jsonMode === 'object') {
    return {
      messages: [{ content: withSchemaInPrompt(prompt, jsonSchema), role: 'user' }],
      model,
      response_format: { type: 'json_object' },
      temperature: 0,
      ...extra,
    };
  }
  return {
    messages: [{ content: prompt, role: 'user' }],
    model,
    response_format: {
      json_schema: { name: 'answer', schema: strictSchema(jsonSchema), strict: true },
      type: 'json_schema',
    },
    temperature: 0,
    ...extra,
  };
};

/**
 * How a server holds an answer to the schema: `schema`, strict structured
 * outputs (llama-server, LM Studio, vLLM); `object`, JSON mode only, the
 * schema written into the prompt (DeepSeek's API takes no schema).
 */
export type OpenAiJsonMode = 'object' | 'schema';

/** The question with the schema it is to be answered in, for a server that holds only to JSON. */
export const withSchemaInPrompt = (prompt: string, jsonSchema: unknown): string =>
  `${prompt}\n\nAnswer with one JSON object that follows this JSON Schema:\n${JSON.stringify(jsonSchema)}`;

/** MODEL_BENCH_OPENAI_JSON (or TRAIN_OPENAI_JSON) as a mode: `object`, or the strict default. */
export const openAiJsonMode = (value: string | undefined): OpenAiJsonMode =>
  value?.trim() === 'object' ? 'object' : 'schema';

/** A server that is busy (429) or failing (5xx) is asked again; any other status is the answer. */
const isRetryable = (status: number): boolean => status === 429 || status >= 500;

const RETRIES = 4;
const RETRY_BASE_MS = 2000;

/**
 * A model behind an OpenAI-compatible endpoint (LM Studio, llama-server,
 * vLLM, Ollama's `/v1`), strict structured outputs. `extra` joins the
 * request body: what a server takes beyond the standard, such as the
 * switch that stops a reasoning model thinking aloud (`{"think": false}`,
 * `{"reasoning_effort": "none"}`, `{"chat_template_kwargs": …}`), or
 * another temperature. The run's report names it (`settings`).
 */
export const openAiModel = (
  baseUrl: string,
  model: string,
  apiKey: string | undefined,
  extra: Readonly<Record<string, unknown>> = {},
  {
    jsonMode = 'schema',
    onUsage,
    timeoutMs = GENERATE_TIMEOUT_MS,
  }: {
    readonly jsonMode?: OpenAiJsonMode | undefined;
    /** Each answer's token counts, as the server reports them. */
    readonly onUsage?: ((usage: OpenAiUsage) => void) | undefined;
    /** How long one request may take: longer for an answer of many thousand tokens. */
    readonly timeoutMs?: number | undefined;
  } = {},
): LanguageModel => ({
  generateJson: async ({ jsonSchema, prompt }) => {
    const body = JSON.stringify(openAiRequest({ extra, jsonMode, jsonSchema, model, prompt }));
    let failure = 'no answer';
    for (let attempt = 0; attempt < RETRIES; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_MS * 2 ** (attempt - 1)));
      }
      const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        body,
        headers: headers(apiKey),
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        failure = `the server answered HTTP ${String(response.status)}`;
        if (isRetryable(response.status)) {
          continue;
        }
        throw new Error(failure);
      }
      const answer = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: OpenAiUsage;
      };
      if (answer.usage !== undefined) {
        onUsage?.(answer.usage);
      }
      const content = answer.choices?.[0]?.message?.content;
      // JSON mode answers blank where the model wrote no JSON: asked again.
      if (typeof content === 'string' && content.trim() === '') {
        failure = 'the server answered with no text';
        continue;
      }
      return withoutNulls(JSON.parse(contentOf(content)));
    }
    throw new Error(failure);
  },
  status: async () => 'ready',
});

/** The token counts an OpenAI-compatible server reports for one answer. */
export interface OpenAiUsage {
  readonly completion_tokens?: number;
  readonly prompt_cache_hit_tokens?: number;
  readonly prompt_cache_miss_tokens?: number;
  readonly prompt_tokens?: number;
}

/**
 * The day a run reads its phrases on: the clock's, or the one
 * MODEL_BENCH_TODAY names (`YYYY-MM-DD`). What "this week" and "Friday"
 * mean moves with the day, so two runs stand beside each other only when
 * they read on the same one: a named day lets a later run do that.
 */
export const benchToday = (
  timeZone: string,
  named: string | undefined = process.env['MODEL_BENCH_TODAY'],
): string => {
  const asked = (named ?? '').trim();
  if (asked === '') {
    return Temporal.Now.plainDateISO(timeZone).toString();
  }
  try {
    return Temporal.PlainDate.from(asked, { overflow: 'reject' }).toString();
  } catch {
    throw new Error(`MODEL_BENCH_TODAY is no day: "${asked}" (YYYY-MM-DD)`);
  }
};

/** The commit the bench ran on; `-dirty` when the tree is not the commit. */
export const gitSha = (root: string): string => {
  try {
    // `-dirty` when the tree is not the commit: a report must not name code that did not make it.
    return execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=8'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
};

/** A model to bench, as the MODEL_BENCH_* variables name it. */
export interface BenchProvider {
  readonly model: LanguageModel;
  readonly name: string;
  /** What the run set that the name does not say; the report keeps it. */
  readonly settings?: string | undefined;
}

/**
 * The models the MODEL_BENCH_* variables name: Ollama's, and any behind
 * an OpenAI-compatible endpoint. Every bench asks the same ones.
 */
export const benchProviders = (): ReadonlyArray<BenchProvider> => {
  const list: Array<BenchProvider> = [];
  const ollamaUrl = process.env['MODEL_BENCH_OLLAMA_URL'] ?? 'http://localhost:11434';
  for (const name of (process.env['MODEL_BENCH_OLLAMA'] ?? '').split(',').filter(Boolean)) {
    list.push({ model: ollamaModel(ollamaUrl, name.trim()), name: `ollama:${name.trim()}` });
  }
  const openAi = (process.env['MODEL_BENCH_OPENAI'] ?? '').split(',').filter(Boolean);
  if (openAi.length > 0) {
    const openAiUrl = process.env['MODEL_BENCH_OPENAI_URL'] ?? 'http://localhost:1234/v1';
    const extra = openAiExtra(process.env['MODEL_BENCH_OPENAI_EXTRA']);
    const jsonMode = openAiJsonMode(process.env['MODEL_BENCH_OPENAI_JSON']);
    for (const name of openAi) {
      list.push({
        model: openAiModel(openAiUrl, name.trim(), process.env['MODEL_BENCH_OPENAI_KEY'], extra, {
          jsonMode,
        }),
        name: `openai:${name.trim()}`,
        // The endpoint and what joined each request: thinking on and thinking off are two results.
        settings: [
          openAiUrl,
          ...(Object.keys(extra).length === 0 ? [] : [JSON.stringify(extra)]),
          ...(jsonMode === 'object' ? ['json-object'] : []),
        ].join(' '),
      });
    }
  }
  return list;
};
