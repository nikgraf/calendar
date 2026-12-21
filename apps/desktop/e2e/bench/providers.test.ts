import { buildTunedPrompt, GENERAL_FINDER_SCHEMA, strictSchema } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import { benchToday, openAiExtra, openAiJsonMode, openAiRequest, recording } from './providers.ts';

const noop = (): void => undefined;

describe('benchToday', () => {
  it('is the day a run names, else the clock’s', () => {
    expect(benchToday('Europe/Vienna', '2026-11-18')).toBe('2026-11-18');
    expect(benchToday('Europe/Vienna', ' 2026-11-18 ')).toBe('2026-11-18');
    expect(benchToday('Europe/Vienna', '')).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(benchToday('Europe/Vienna', undefined)).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  });

  it('refuses what is no day', () => {
    expect(() => benchToday('Europe/Vienna', 'Wednesday')).toThrow(/MODEL_BENCH_TODAY is no day/u);
    expect(() => benchToday('Europe/Vienna', '2026-02-30')).toThrow(/MODEL_BENCH_TODAY is no day/u);
  });
});

describe('recording', () => {
  it('lands a call in the turn it started in, however late it finishes', async () => {
    let release: (value: unknown) => void = noop;
    const slow = new Promise((resolve) => {
      release = resolve;
    });
    const model = recording({
      generateJson: async ({ prompt }) => (prompt === 'slow' ? slow : { fast: true }),
      status: async () => 'ready',
    });
    const first = model.begin();
    const late = model.model.generateJson({ jsonSchema: {}, prompt: 'slow' });
    await model.model.generateJson({ jsonSchema: {}, prompt: 'fast' });
    const second = model.begin();
    await model.model.generateJson({ jsonSchema: {}, prompt: 'fast' });
    release({ slow: true });
    await late;
    expect(first.map((call) => call.prompt)).toEqual(['fast', 'slow']);
    expect(first[1]?.answer).toEqual({ slow: true });
    expect(second.map((call) => call.prompt)).toEqual(['fast']);
  });

  it('records a failed call with its error and rethrows', async () => {
    const model = recording({
      generateJson: async () => {
        throw new Error('generation failed');
      },
      status: async () => 'ready',
    });
    const calls = model.begin();
    await expect(model.model.generateJson({ jsonSchema: {}, prompt: 'x' })).rejects.toThrow(
      'generation failed',
    );
    expect(calls).toEqual([
      expect.objectContaining({ answer: undefined, error: 'generation failed', prompt: 'x' }),
    ]);
    // The rest of the seam passes through.
    expect(await model.model.status()).toBe('ready');
  });
});

describe('openAiExtra', () => {
  it('is the object the variable holds, and nothing when it is unset', () => {
    expect(openAiExtra(undefined)).toEqual({});
    expect(openAiExtra('  ')).toEqual({});
    expect(openAiExtra('{"reasoning_effort":"none","temperature":0.2}')).toEqual({
      reasoning_effort: 'none',
      temperature: 0.2,
    });
  });

  it('refuses what is no JSON object, and what would replace the request the bench makes', () => {
    expect(() => openAiExtra('think')).toThrow('MODEL_BENCH_OPENAI_EXTRA is not JSON');
    expect(() => openAiExtra('[1]')).toThrow('MODEL_BENCH_OPENAI_EXTRA must be a JSON object');
    // The strict schema gone, under a report that says it was sent.
    expect(() =>
      openAiExtra('{"response_format":{"type":"json_object"},"model":"another"}'),
    ).toThrow('MODEL_BENCH_OPENAI_EXTRA may not set model, response_format');
  });
});

describe('openAiRequest', () => {
  const asked = { extra: { reasoning_effort: 'none' }, model: 'served', prompt: 'Lunch at 1' };

  it('holds the strict schema over the answer, and joins the extra', () => {
    const request = openAiRequest({ ...asked, jsonSchema: GENERAL_FINDER_SCHEMA });
    expect(request).toMatchObject({
      messages: [{ content: 'Lunch at 1', role: 'user' }],
      model: 'served',
      reasoning_effort: 'none',
      response_format: {
        json_schema: { schema: strictSchema(GENERAL_FINDER_SCHEMA), strict: true },
        type: 'json_schema',
      },
      temperature: 0,
    });
  });

  it('holds nothing over the answer of a caller that asks with no schema', () => {
    const request = openAiRequest({ ...asked, jsonSchema: undefined });
    expect(Object.keys(request).toSorted()).toEqual([
      'messages',
      'model',
      'reasoning_effort',
      'temperature',
    ]);
  });

  it('holds the Assistant model’s prompt to its job’s shape, as the apps do, but not on a JSON-mode server', () => {
    const prompt = buildTunedPrompt({ phrase: 'Lunch at 1', referenceDate: '2026-11-25' });
    expect(openAiRequest({ ...asked, jsonSchema: undefined, prompt })['response_format']).toEqual({
      schema: { type: 'object' },
      type: 'json_object',
    });
    expect(
      openAiRequest({ ...asked, jsonMode: 'object', jsonSchema: undefined, prompt }),
    ).not.toHaveProperty('response_format');
  });

  it('asks a JSON-mode server for JSON, with the schema in the question', () => {
    const request = openAiRequest({
      ...asked,
      jsonMode: 'object',
      jsonSchema: GENERAL_FINDER_SCHEMA,
    });
    expect(request['response_format']).toEqual({ type: 'json_object' });
    const [message] = request['messages'] as ReadonlyArray<{ readonly content: string }>;
    expect(message?.content.startsWith('Lunch at 1\n\nAnswer with one JSON object')).toBe(true);
    expect(message?.content.endsWith(JSON.stringify(GENERAL_FINDER_SCHEMA))).toBe(true);
  });

  it('reads the mode from its variable: object, or the strict default', () => {
    expect(openAiJsonMode('object')).toBe('object');
    expect(openAiJsonMode(' object ')).toBe('object');
    expect(openAiJsonMode(undefined)).toBe('schema');
    expect(openAiJsonMode('json_schema')).toBe('schema');
  });
});
