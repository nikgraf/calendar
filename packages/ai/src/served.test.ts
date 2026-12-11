import { describe, expect, it, vi } from 'vite-plus/test';
import { GENERAL_FINDER_SCHEMA } from './generalFinder.ts';
import {
  askServed,
  type EndpointProbe,
  ollamaChatRequest,
  openAiChatRequest,
  probeServed,
  servedAnswer,
  servedStatusOf,
} from './served.ts';
import { strictSchema } from './strictSchema.ts';

const FIND_TIME_FIELDS = [
  'daysOfWeek',
  'durationMinutes',
  'earliestTime',
  'latestTime',
  'title',
  'windowEndDate',
  'windowStartDate',
];

describe('what a served model is asked', () => {
  it('on Ollama: the strict schema as format, thinking off, the context per call', () => {
    const request = ollamaChatRequest('gemma4', GENERAL_FINDER_SCHEMA, 'Phrase: 30 min Friday');
    expect(request).toEqual({
      format: strictSchema(GENERAL_FINDER_SCHEMA),
      keep_alive: '10m',
      messages: [{ content: 'Phrase: 30 min Friday', role: 'user' }],
      model: 'gemma4',
      options: { num_ctx: 16_384, temperature: 0 },
      stream: false,
      think: false,
    });
    // Every field is written, an optional one as null when the sentence has none.
    expect(request.format).toMatchObject({
      properties: { title: { type: ['string', 'null'] } },
      required: FIND_TIME_FIELDS,
    });
  });

  it('over an OpenAI-compatible endpoint: strict outputs, reasoning effort none', () => {
    expect(openAiChatRequest('gemma4', GENERAL_FINDER_SCHEMA, 'Phrase: 30 min Friday')).toEqual({
      messages: [{ content: 'Phrase: 30 min Friday', role: 'user' }],
      model: 'gemma4',
      reasoning_effort: 'none',
      response_format: {
        json_schema: { name: 'answer', schema: strictSchema(GENERAL_FINDER_SCHEMA), strict: true },
        type: 'json_schema',
      },
      temperature: 0,
    });
  });

  it('reads the answer without the nulls the strict schema asked for', () => {
    expect(
      servedAnswer(
        '{"daysOfWeek":[1,2],"durationMinutes":30,"earliestTime":null,"latestTime":null,"title":null,"windowEndDate":null,"windowStartDate":"2026-12-05"}',
      ),
    ).toEqual({ daysOfWeek: [1, 2], durationMinutes: 30, windowStartDate: '2026-12-05' });
  });

  it('without a schema, asks for any JSON object on either route', () => {
    expect(
      ollamaChatRequest('gemma4', undefined, 'Question: when did I last see Anna?'),
    ).toMatchObject({
      format: 'json',
      think: false,
    });
    expect(openAiChatRequest('gemma4', undefined, 'Text:\nDinner Friday')).toMatchObject({
      reasoning_effort: 'none',
      response_format: { type: 'json_object' },
    });
  });
});

const reachable = (models: ReadonlyArray<string>): EndpointProbe => ({ models, reachable: true });

/** A server that is not there. */
const down = async (): Promise<Response> => {
  throw new TypeError('fetch failed');
};

/** A server that refuses the key. */
const refusing = async (): Promise<Response> => Response.json({}, { status: 401 });

describe('whether a served model can answer', () => {
  it('needs the server, its model and the key it takes', () => {
    const ollama = { kind: 'ollama' as const, model: 'gemma3' };
    expect(servedStatusOf(ollama, reachable(['gemma3:latest']))).toEqual({ status: 'ready' });
    expect(servedStatusOf(ollama, reachable([]))).toEqual({
      problem: 'modelMissing',
      status: 'unavailable',
    });
    expect(servedStatusOf(ollama, { models: [], reachable: false })).toEqual({
      problem: 'endpointUnreachable',
      status: 'unavailable',
    });
    expect(servedStatusOf(ollama, { models: [], reachable: false, unauthorized: true })).toEqual({
      problem: 'authRejected',
      status: 'unavailable',
    });
    // An OpenAI-compatible server may list nothing: its model is taken at its word.
    expect(servedStatusOf({ kind: 'openai', model: 'qwen3' }, reachable([]))).toEqual({
      status: 'ready',
    });
    expect(servedStatusOf({ kind: 'openai', model: '' }, reachable([]))).toEqual({
      problem: 'modelMissing',
      status: 'unavailable',
    });
  });

  it('asks the server what it serves, with the key only where one is given', async () => {
    const asked: Array<{ readonly headers: unknown; readonly url: string }> = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      asked.push({ headers: init.headers, url });
      return url.endsWith('/api/tags')
        ? Response.json({ models: [{ name: 'gemma3:latest' }] })
        : Response.json({ data: [{ id: 'qwen3' }] });
    };
    expect(
      await probeServed({ baseUrl: 'http://localhost:11434/', kind: 'ollama' }, undefined, fetchFn),
    ).toEqual({ models: ['gemma3:latest'], reachable: true });
    expect(
      await probeServed({ baseUrl: 'https://api.example.com/v1', kind: 'openai' }, 'sk-1', fetchFn),
    ).toEqual({ models: ['qwen3'], reachable: true });
    expect(asked).toEqual([
      { headers: undefined, url: 'http://localhost:11434/api/tags' },
      {
        headers: { Authorization: 'Bearer sk-1', 'Content-Type': 'application/json' },
        url: 'https://api.example.com/v1/models',
      },
    ]);
  });

  it('counts a server that cannot be reached, or refuses the key, as unable', async () => {
    expect(
      await probeServed({ baseUrl: 'http://localhost:1', kind: 'ollama' }, undefined, down),
    ).toEqual({ error: 'fetch failed', models: [], reachable: false });
    expect(
      await probeServed({ baseUrl: 'https://api.example.com/v1', kind: 'openai' }, 'bad', refusing),
    ).toMatchObject({ reachable: false, unauthorized: true });
  });
});

describe('a question without a schema over the OpenAI shape', () => {
  it('goes without JSON mode to an endpoint that refuses it, from then on', async () => {
    const sent: Array<Record<string, unknown>> = [];
    // A server that takes a schema but turns down `json_object` (LM Studio, by reports);
    // the model then fences its JSON.
    const fetchFn = async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      sent.push(body);
      return 'response_format' in body
        ? Response.json({ error: 'response_format.type must be json_schema' }, { status: 400 })
        : Response.json({
            choices: [{ message: { content: '```json\n{"answer":"next","words":"lunch"}\n```' } }],
          });
    };
    const question = {
      endpoint: { baseUrl: 'http://lm-studio.local:1234/v1', kind: 'openai', model: 'qwen3' },
      fetch: fetchFn,
      key: undefined,
      prompt: 'Question: when is lunch?',
      schema: undefined,
    } as const;
    await expect(askServed(question)).resolves.toEqual({ answer: 'next', words: 'lunch' });
    expect(sent.map((body) => 'response_format' in body)).toEqual([true, false]);
    // Known now: the next question goes without it at once.
    await expect(askServed(question)).resolves.toEqual({ answer: 'next', words: 'lunch' });
    expect(sent.map((body) => 'response_format' in body)).toEqual([true, false, false]);
    expect(openAiChatRequest('qwen3', undefined, 'Text', { jsonMode: false })).not.toHaveProperty(
      'response_format',
    );
  });
});

describe('a question that lets the model think', () => {
  it('is asked again without thinking once its time ran out, whatever the fetch then throws', async () => {
    // The iPhone's runtime: no AbortSignal.timeout, and a fetch that fails an
    // aborted request with an error of its own (Expo's FetchError, React
    // Native's AbortError), never the signal's TimeoutError.
    const timeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
    Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined });
    vi.useFakeTimers();
    try {
      const thinking: Array<boolean> = [];
      const fetchFn = (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        thinking.push(!('think' in body));
        return 'think' in body
          ? Promise.resolve(Response.json({ message: { content: '{"title":"Focus"}' } }))
          : new Promise<Response>((_resolve, reject) => {
              init.signal?.addEventListener('abort', () => {
                reject(new Error('fetch failed: The operation was aborted.'));
              });
            });
      };
      const answer = askServed({
        endpoint: { baseUrl: 'http://think-timeout.local:11434', kind: 'ollama', model: 'gemma3' },
        fetch: fetchFn,
        key: undefined,
        prompt: 'find 30 min tomorrow',
        schema: undefined,
        think: true,
      });
      const settled = answer.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(await settled).toEqual({ title: 'Focus' });
      expect(thinking).toEqual([true, false]);
    } finally {
      vi.useRealTimers();
      if (timeout !== undefined) {
        Object.defineProperty(AbortSignal, 'timeout', timeout);
      }
    }
  });

  it('runs out of time while its answer is still coming, after the headers', async () => {
    // A server that sends its headers at once and its body only once the
    // model is done: the time limit holds until the body is read, and the
    // iPhone's fetch fails the read with an error of its own.
    const timeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
    Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined });
    vi.useFakeTimers();
    try {
      const thinking: Array<boolean> = [];
      const fetchFn = (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        thinking.push(!('think' in body));
        if ('think' in body) {
          return Promise.resolve(Response.json({ message: { content: '{"title":"Focus"}' } }));
        }
        const held = {
          json: () =>
            new Promise<unknown>((_resolve, reject) => {
              init.signal?.addEventListener('abort', () => {
                reject(new Error('The operation was cancelled.'));
              });
            }),
          ok: true,
          status: 200,
        };
        return Promise.resolve(held as unknown as Response);
      };
      const answer = askServed({
        endpoint: { baseUrl: 'http://think-body.local:11434', kind: 'ollama', model: 'gemma3' },
        fetch: fetchFn,
        key: undefined,
        prompt: 'find 30 min tomorrow',
        schema: undefined,
        think: true,
      });
      const settled = answer.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(await settled).toEqual({ title: 'Focus' });
      expect(thinking).toEqual([true, false]);
    } finally {
      vi.useRealTimers();
      if (timeout !== undefined) {
        Object.defineProperty(AbortSignal, 'timeout', timeout);
      }
    }
  });
});
