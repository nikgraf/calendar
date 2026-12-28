import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GENERAL_FINDER_SCHEMA } from '@calendar/ai';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

// The keychain: "encrypts" by prefixing, and can be held (a prompt is up)
// or refuse (the prompt was denied).
const keychain = { held: null as Promise<void> | null, refuses: false };
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    decryptStringAsync: async (blob: Buffer) => ({
      result: blob.toString('utf8').slice(3),
      shouldReEncrypt: false,
    }),
    encryptStringAsync: async (text: string) => {
      await keychain.held;
      if (keychain.refuses) {
        throw new Error(
          'Error while encrypting the text provided to safeStorage.encryptStringAsync.',
        );
      }
      return Buffer.from(`v10${text}`, 'utf8');
    },
    isAsyncEncryptionAvailable: async () => true,
  },
}));

/** The module with its own settings file, as on a fresh launch (`stored`: the file found). */
const launch = async (stored?: Record<string, unknown>) => {
  vi.resetModules();
  keychain.held = null;
  keychain.refuses = false;
  const provider = await import('./modelProvider.ts');
  const dir = mkdtempSync(join(tmpdir(), 'maytide-model-provider-'));
  if (stored !== undefined) {
    writeFileSync(join(dir, 'model-provider.json'), JSON.stringify(stored));
  }
  provider.initModelProvider(dir);
  const file = () =>
    JSON.parse(readFileSync(join(dir, 'model-provider.json'), 'utf8')) as Record<string, unknown>;
  return { dir, file, provider };
};

describe('model provider settings', () => {
  it('asks the Assistant’s own model on a fresh Mac, and on one that had Apple’s model', async () => {
    for (const stored of [undefined, { baseUrl: '', kind: 'apple', model: '' }]) {
      const { provider } = await launch(stored);
      expect(provider.getModelProvider()).toEqual({
        ...provider.PROVIDER_DEFAULTS.own,
        hasApiKey: false,
      });
      // No server to check or ask.
      await expect(provider.providerStatus()).resolves.toEqual({
        provider: 'own',
        status: 'unavailable',
      });
      await expect(provider.providerGenerate(undefined, 'Hi')).rejects.toThrow('no model server');
    }
  });

  it('keeps a server chosen for all four jobs', async () => {
    const { provider } = await launch({
      baseUrl: 'http://studio.local:11434',
      jobs: 'all',
      kind: 'ollama',
      model: 'gemma4:e2b',
    });
    expect(provider.getModelProvider()).toEqual({
      baseUrl: 'http://studio.local:11434',
      hasApiKey: false,
      kind: 'ollama',
      model: 'gemma4:e2b',
    });
  });

  it('asks its own model where a server was chosen only to find a time, before every job could go there', async () => {
    const { provider } = await launch({
      baseUrl: 'http://studio.local:11434',
      kind: 'ollama',
      model: 'gemma4:e2b',
    });
    expect(provider.getModelProvider()).toEqual({
      ...provider.PROVIDER_DEFAULTS.own,
      hasApiKey: false,
    });
    await expect(provider.providerGenerate(undefined, 'Hi')).rejects.toThrow('no model server');
  });

  it('a kind switch made while a save encrypts its key applies after the save', async () => {
    const { file, provider } = await launch();
    await provider.setModelProvider({ kind: 'openai' });
    let answer: (() => void) | undefined;
    keychain.held = new Promise((resolve) => {
      answer = resolve;
    });
    const saved = provider.setModelProvider({
      apiKey: 'sk-test',
      baseUrl: 'http://localhost:1234/v1',
      model: 'qwen3',
    });
    const switched = provider.setModelProvider({ kind: 'ollama' });
    answer?.();
    expect((await saved).hasApiKey).toBe(true);
    await switched;
    expect(provider.getModelProvider()).toEqual({
      ...provider.PROVIDER_DEFAULTS.ollama,
      hasApiKey: false,
    });
    expect(file()).toEqual({ ...provider.PROVIDER_DEFAULTS.ollama, jobs: 'all' });
  });

  it('a key the keychain will not keep is refused and the settings stay as they were', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ baseUrl: 'http://localhost:1234/v1', kind: 'openai' });
    const before = provider.getModelProvider();
    keychain.refuses = true;
    await expect(provider.setModelProvider({ apiKey: 'sk-test', model: 'qwen3' })).rejects.toThrow(
      'the keychain is not available',
    );
    expect(provider.getModelProvider()).toEqual(before);
    // The refusal does not hold up the next change.
    expect((await provider.setModelProvider({ model: 'qwen3' })).model).toBe('qwen3');
  });

  it('the kind chosen already, chosen again, tells no window: fields being typed in stay', async () => {
    const { provider } = await launch();
    const told = vi.spyOn(provider.providerChanges, 'publish');
    await provider.setModelProvider({ kind: 'ollama' });
    await provider.setModelProvider({ baseUrl: 'http://studio.local:11434', model: 'gemma4:e2b' });
    expect(told).toHaveBeenCalledTimes(2);
    const again = await provider.setModelProvider({ kind: 'ollama' });
    expect(again).toMatchObject({ baseUrl: 'http://studio.local:11434', model: 'gemma4:e2b' });
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('a change that cannot be written leaves the settings as they were, and can be made again', async () => {
    const { dir, file, provider } = await launch();
    // A file where the settings' folder was: nothing can be written there.
    rmSync(dir, { recursive: true });
    writeFileSync(dir, '');
    await expect(provider.setModelProvider({ kind: 'ollama' })).rejects.toThrow();
    expect(provider.getModelProvider().kind).toBe('own');
    rmSync(dir);
    await provider.setModelProvider({ kind: 'ollama' });
    expect(provider.getModelProvider().kind).toBe('ollama');
    expect(file()).toMatchObject({ kind: 'ollama' });
  });
});

/**
 * An OpenAI-compatible server that refuses some requests with `status`:
 * one with `reasoning_effort` (a hosted model that cannot reason), or any.
 */
const refusing = (status: number, refuses: (body: Record<string, unknown>) => boolean) => {
  const sent: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push(body);
    return refuses(body)
      ? Response.json(
          { error: { message: "Unsupported parameter: 'reasoning_effort'" } },
          { status },
        )
      : Response.json({ choices: [{ message: { content: '{"durationMinutes":30}' } }] });
  });
  return sent;
};

/**
 * Ollama answering a request with `think` in it with no text (gpt-oss
 * under a schema on some releases), or every request.
 */
const blankOllama = (blank: (body: Record<string, unknown>) => boolean) => {
  const sent: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push(body);
    return Response.json({ message: { content: blank(body) ? '' : '{"durationMinutes":30}' } });
  });
  return sent;
};

/** The time each request is given, as `AbortSignal.timeout` is asked for it. */
const timeouts = (): Array<number> => {
  const given: Array<number> = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
    given.push(ms);
    return timeout(ms);
  });
  return given;
};

const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

describe('a served model answering', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['ollama', 'openai'] as const)(
    'over %s: thinking off, and a field written as null reaches the caller as left out',
    async (kind) => {
      const { provider } = await launch();
      await provider.setModelProvider({ kind, model: 'gemma4' });
      const sent: Array<Record<string, unknown>> = [];
      const content =
        '{"daysOfWeek":null,"durationMinutes":30,"earliestTime":null,"latestTime":null,"title":"Focus","windowEndDate":null,"windowStartDate":"2026-12-05"}';
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        sent.push(JSON.parse(init.body) as Record<string, unknown>);
        return Response.json(
          kind === 'ollama' ? { message: { content } } : { choices: [{ message: { content } }] },
        );
      });
      const answer = await provider.providerGenerate(
        GENERAL_FINDER_SCHEMA,
        'Phrase: 30 min Friday',
      );
      expect(JSON.parse(answer.json)).toEqual({
        durationMinutes: 30,
        title: 'Focus',
        windowStartDate: '2026-12-05',
      });
      expect(sent).toEqual([
        expect.objectContaining(
          kind === 'ollama' ? { think: false } : { reasoning_effort: 'none' },
        ),
      ]);
    },
  );

  it.each([400, 422])(
    'an endpoint that refuses the thinking switch (HTTP %i) is asked again without it, and from then on',
    async (status) => {
      const { provider } = await launch();
      await provider.setModelProvider({ kind: 'openai', model: 'gpt-4.1-mini' });
      const sent = refusing(status, (body) => 'reasoning_effort' in body);
      const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A');
      expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
      await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B');
      expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([true, false, false]);
    },
  );

  it('a request refused for another reason fails, and the next one still asks without thinking', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'openai', model: 'qwen3' });
    const sent = refusing(400, () => true);
    await expect(provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A')).rejects.toThrow(
      'HTTP 400',
    );
    await expect(provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B')).rejects.toThrow(
      'HTTP 400',
    );
    expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([true, false, true, false]);
  });

  it.each([401, 429, 500, 503])(
    'HTTP %i is no answer to the thinking switch: asked once, the switch kept',
    async (status) => {
      const { provider } = await launch();
      await provider.setModelProvider({ kind: 'openai', model: 'qwen3' });
      let failures = 1;
      const sent = refusing(status, () => failures-- > 0);
      await expect(provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A')).rejects.toThrow(
        `HTTP ${String(status)}`,
      );
      await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B');
      expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([true, true]);
    },
  );

  it('a model that answers no thinking with no text is asked again as it defaults, and from then on', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'ollama', model: 'gpt-oss:20b' });
    const sent = blankOllama((body) => 'think' in body);
    const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A');
    expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
    await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B');
    expect(sent.map((body) => 'think' in body)).toEqual([true, false, false]);
  });

  it('a model that answers no text either way fails, and the next question still asks without thinking', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'ollama', model: 'gemma4' });
    const sent = blankOllama(() => true);
    await expect(provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A')).rejects.toThrow();
    await expect(provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B')).rejects.toThrow();
    expect(sent.map((body) => 'think' in body)).toEqual([true, false, true, false]);
  });

  it('an endpoint that answers no thinking with no text over the OpenAI shape is asked again without it', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ baseUrl: 'http://localhost:11434/v1', kind: 'openai' });
    await provider.setModelProvider({ model: 'gpt-oss:20b' });
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      const content = 'reasoning_effort' in body ? '' : '{"durationMinutes":30}';
      return Response.json({ choices: [{ message: { content } }] });
    });
    const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A');
    expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
    await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B');
    expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([true, false, false]);
  });

  it.each(['ollama', 'openai'] as const)(
    'over %s: a question that lets the model think goes without the switch, and the next one has it again',
    async (kind) => {
      const { provider } = await launch();
      await provider.setModelProvider({ kind, model: 'gemma4' });
      const sent: Array<Record<string, unknown>> = [];
      const content = '{"durationMinutes":30}';
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        sent.push(JSON.parse(init.body) as Record<string, unknown>);
        return Response.json(
          kind === 'ollama' ? { message: { content } } : { choices: [{ message: { content } }] },
        );
      });
      await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A', { think: true });
      await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B');
      const field = kind === 'ollama' ? 'think' : 'reasoning_effort';
      expect(sent.map((body) => field in body)).toEqual([false, true]);
    },
  );

  it('a thinking question that comes back empty is asked again without thinking, and nothing is remembered', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'ollama', model: 'gemma4' });
    const sent = blankOllama((body) => !('think' in body));
    const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A', {
      think: true,
    });
    expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
    await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B', { think: true });
    expect(sent.map((body) => 'think' in body)).toEqual([false, true, false, true]);
  });

  it('a thinking question gets 45 s, and with no answer by then is asked with the switch', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'openai', model: 'qwen3.5' });
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      if (!('reasoning_effort' in body)) {
        throw timedOut();
      }
      return Response.json({ choices: [{ message: { content: '{"durationMinutes":30}' } }] });
    });
    const given = timeouts();
    const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A', {
      think: true,
    });
    expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
    expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([false, true]);
    expect(given).toEqual([45_000, 120_000]);
  });

  it('a slow thinker that answers the switch with no text gets the full time without it, and from then on', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'ollama', model: 'gpt-oss:20b' });
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      if (sent.length === 1) {
        throw timedOut();
      }
      return Response.json({
        message: { content: 'think' in body ? '' : '{"durationMinutes":30}' },
      });
    });
    const given = timeouts();
    await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A', { think: true });
    await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: B', { think: true });
    expect(sent.map((body) => 'think' in body)).toEqual([false, true, false, false]);
    expect(given).toEqual([45_000, 120_000, 120_000, 120_000]);
  });

  it('a thinking question that fails for another reason is not asked again', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'openai', model: 'qwen3.5' });
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body) as Record<string, unknown>);
      throw new TypeError('fetch failed');
    });
    await expect(
      provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A', { think: true }),
    ).rejects.toThrow('fetch failed');
    expect(sent).toHaveLength(1);
  });

  it('an answer with null for its text is an answer with no text', async () => {
    const { provider } = await launch();
    await provider.setModelProvider({ kind: 'openai', model: 'qwen3' });
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      const content = 'reasoning_effort' in body ? null : '{"durationMinutes":30}';
      return Response.json({ choices: [{ message: { content, reasoning_content: '…' } }] });
    });
    const answer = await provider.providerGenerate(GENERAL_FINDER_SCHEMA, 'Phrase: A');
    expect(JSON.parse(answer.json)).toEqual({ durationMinutes: 30 });
    expect(sent.map((body) => 'reasoning_effort' in body)).toEqual([true, false]);
  });
});
