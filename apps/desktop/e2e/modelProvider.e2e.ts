import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { makeFixtureLanguageModel } from '@calendar/ai';
import { Account, CalendarInfo, EventRecord, TaskListInfo } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// A model server: the Assistant asks it instead of its own model, for all
// four jobs, and the app's main process talks Ollama's API to it. The
// server here is a fake that answers like Ollama (`/api/tags`,
// `/api/chat` with `format`, a schema or "json") with the deterministic
// fixture model from @calendar/ai behind it, which answers the general
// prompts too. So the whole path — Settings, main-process HTTP, a phrase,
// find a time's sentence, a question and a paste — runs without Ollama,
// and nothing depends on the date. The own model is off (the harness's
// CALENDAR_ASSISTANT_MODEL=off): only the server can answer here, but in
// the last describe, where the own model answers for a server that is down.
const DAY_MS = 24 * 60 * 60 * 1000;
/** Today at noon, on the week the app opens on. */
const NOON = new Date().setHours(12, 0, 0, 0);
const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#3b82f6',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'Europe/Vienna',
    }),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: NOON + 60 * 60 * 1000,
      etag: '"evt-review"',
      id: 'evt-review',
      isAllDay: false,
      startTimeZone: 'UTC',
      startUtc: NOON,
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Harbour review',
      updatedAt: 1,
    }),
    // Last week: the week the app opens on shows only the review.
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: NOON - 7 * DAY_MS + 60 * 60 * 1000,
      etag: '"evt-clinic"',
      id: 'evt-clinic',
      isAllDay: false,
      startTimeZone: 'UTC',
      startUtc: NOON - 7 * DAY_MS,
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Clinic visit',
      updatedAt: 1,
      visibility: 'private',
    }),
  ],
  taskLists: [
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-errands',
      isVisible: true,
      provider: 'google',
      title: 'Errands',
    }),
  ],
};

const MODEL = 'fixture-model';
/** The key the fake's /v1 routes want. */
const SECRET = 'e2e-secret';
/** A find-a-time sentence the fixture reads: its title after the bar. */
const SENTENCE = 'find 30 min tomorrow | Focus';
const TITLE = 'input[placeholder="Title"]';
const titleIs = ($: PageKit, title: string, want: string) => $.value(title) === want;

/** A paste on the calendar, as the OS delivers a text (capture.e2e.ts has the image half). */
const paste = (_: PageKit, text: string) => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  window.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
  );
};

/** The window comes to the front: the Assistant checks the server again. */
const focusWindow = () => window.dispatchEvent(new Event('focus'));

/** Types a URL over the one in Settings' field. */
const typeUrl = async (settings: App['cdp'], url: string) => {
  await settings.evaluate(($) => $.el('[data-testid="model-url"]')!.focus());
  await settings.evaluate(($) => $.el<HTMLInputElement>('[data-testid="model-url"]')!.select());
  await settings.type('[data-testid="model-url"]', url);
};

/** A new event's form with find a time open: its sentence field once the model is ready. */
const openFindTime = async (app: App) => {
  const { cdp } = app;
  const add = await cdp.locate('button[aria-label="New event"]');
  await cdp.click(add.x, add.y);
  await cdp.waitUntil(() => document.body.textContent.includes('New event'));
  await cdp.showEditorView('form');
  await cdp.clickTestId('find-time');
  await cdp.waitUntil(($) => $.has('[data-testid="find-time-fields"]'));
};

/** Types the sentence into find a time and waits until the server was asked. */
const askFindTime = async (app: App, asked: () => number) => {
  const { cdp } = app;
  await cdp.waitUntil(($) => $.has('[data-testid="find-time-phrase"]'));
  const before = asked();
  await cdp.type('[data-testid="find-time-phrase"]', SENTENCE);
  await cdp.pressEnter();
  await expect.poll(asked).toBeGreaterThan(before);
};

interface ChatRequest {
  readonly format: unknown;
  readonly messages: Array<{ readonly content: string; readonly role: string }>;
  readonly model: string;
  readonly options: { readonly num_ctx?: number; readonly temperature?: number };
  readonly think?: boolean;
}

interface Completion {
  readonly messages: Array<{ readonly content: string }>;
  readonly reasoning_effort?: string;
  readonly response_format:
    | { readonly json_schema: { readonly schema: unknown; readonly strict: boolean } }
    | { readonly type: 'json_object' };
}

/** The schema a request carried: none for JSON mode, as a general question or capture asks. */
const schemaOf = (format: unknown): unknown => (format === 'json' ? undefined : format);

/**
 * Ollama as the app sees it, with the fixture model answering; `tags` is
 * what it lists. The same server speaks the OpenAI shape under /v1,
 * behind a key, so the custom-endpoint path runs here too.
 */
const fakeOllama = async (): Promise<{
  readonly chats: Array<ChatRequest>;
  readonly completions: Array<Completion>;
  /** While set, an answer on /api/chat waits for it. */
  held: Promise<void> | undefined;
  readonly port: number;
  readonly server: Server;
  /** How often the app asked for the list, as each status check does. */
  tagReads: number;
  tags: Array<string>;
}> => {
  const model = makeFixtureLanguageModel();
  const chats: Array<ChatRequest> = [];
  const completions: Array<Completion> = [];
  const fake = {
    chats,
    completions,
    held: undefined as Promise<void> | undefined,
    port: 0,
    server: null as unknown as Server,
    tagReads: 0,
    tags: [`${MODEL}:latest`],
  };
  const server = createServer((request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/api/tags') {
      fake.tagReads += 1;
      send(200, { models: fake.tags.map((name) => ({ model: name, name })) });
      return;
    }
    if (request.method === 'POST' && request.url === '/api/chat') {
      let raw = '';
      request.on('data', (chunk: Buffer) => {
        raw += chunk.toString();
      });
      request.on('end', () => {
        const chat = JSON.parse(raw) as ChatRequest;
        chats.push(chat);
        void model
          .generateJson({
            jsonSchema: schemaOf(chat.format),
            prompt: chat.messages[0]?.content ?? '',
          })
          .then(async (answer) => {
            await fake.held;
            return answer;
          })
          .then(
            (answer) =>
              send(200, { message: { content: JSON.stringify(answer), role: 'assistant' } }),
            (error: unknown) => send(500, { error: String(error) }),
          );
      });
      return;
    }
    if (request.url?.startsWith('/v1/')) {
      if (request.headers.authorization !== `Bearer ${SECRET}`) {
        send(401, { error: { message: 'bad key' } });
        return;
      }
      if (request.method === 'GET' && request.url === '/v1/models') {
        send(200, { data: [{ id: MODEL, object: 'model' }] });
        return;
      }
      if (request.method === 'POST' && request.url === '/v1/chat/completions') {
        let raw = '';
        request.on('data', (chunk: Buffer) => {
          raw += chunk.toString();
        });
        request.on('end', () => {
          const completion = JSON.parse(raw) as Completion;
          completions.push(completion);
          const format = completion.response_format;
          const schema = 'json_schema' in format ? format.json_schema.schema : undefined;
          void model
            .generateJson({ jsonSchema: schema, prompt: completion.messages[0]?.content ?? '' })
            .then(
              (answer) =>
                send(200, {
                  choices: [
                    {
                      message: {
                        // Strict structured outputs: the answer carries null for what is not said.
                        content: JSON.stringify(
                          schema === undefined
                            ? answer
                            : { earliestTime: null, ...(answer as object) },
                        ),
                        role: 'assistant',
                      },
                    },
                  ],
                }),
              (error: unknown) => send(500, { error: String(error) }),
            );
        });
        return;
      }
    }
    send(404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  fake.port = typeof address === 'object' && address ? address.port : 0;
  fake.server = server;
  return fake;
};

describe('A model server', () => {
  let app: App;
  let ollama: Awaited<ReturnType<typeof fakeOllama>>;
  beforeAll(async () => {
    ollama = await fakeOllama();
    app = await launchApp(seed, {
      modelProvider: {
        baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
        kind: 'ollama',
        model: MODEL,
      },
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
    ollama.server.close();
  });
  afterEach(async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  /** Says the words, and holds their answer back until `meanwhile` is done. */
  const whileRead = async (words: string, meanwhile: () => Promise<void>) => {
    const before = ollama.chats.length;
    let answerNow = () => {};
    ollama.held = new Promise((resolve) => {
      answerNow = resolve;
    });
    try {
      await app.cdp.say(words);
      await expect.poll(() => ollama.chats.length).toBeGreaterThan(before);
      await meanwhile();
    } finally {
      ollama.held = undefined;
      answerNow();
    }
  };
  const sendAgain = ($: PageKit) =>
    $.text('[data-testid="quick-add-status"]') === 'Answer the question first, then send it again.';

  it('reads a phrase to the Assistant on the general prompt, under its schema, without thinking', async () => {
    const { cdp } = app;
    const add = await cdp.locate('button[aria-label="New event"]');
    await cdp.click(add.x, add.y);
    await cdp.waitUntil(($) => $.has('[data-testid="quick-add-input"]'));
    const before = ollama.chats.length;
    await cdp.say('Dinner | +2 | 19:00-20:00');
    await cdp.waitUntil(titleIs, TITLE, 'Dinner');
    const chat = ollama.chats.slice(before).at(-1)!;
    expect(chat.model).toBe(MODEL);
    expect(chat.format).toMatchObject({ properties: { nothingToSchedule: {} }, type: 'object' });
    expect(chat.think).toBe(false);
    expect(chat.messages[0]?.content).toContain('Dinner | +2 | 19:00-20:00');
  });

  it('lets go of a phrase still being read when the editor asks before a write, and keeps its words', async () => {
    const { cdp } = app;
    const words = '| | 21:00-22:00';
    const atNine = ($: PageKit) => $.has('[data-testid="draft-block"][data-draft-start="21:00"]');
    // A draft two days out, as the test before makes, leaves the week on a weekend.
    await cdp.clickButtonWithText('Today');
    await cdp.openEditor('[data-testid="timed-event-evt-review"]');
    await cdp.showEditorView('assistant');
    await whileRead(words, async () => {
      // Any question before a write does: its answer is about what the form showed as it was asked.
      await cdp.clickTestId('editor-delete');
      await cdp.waitUntil(($) => $.has('[data-testid="delete-confirm"]'));
    });
    await cdp.waitUntil(sendAgain);
    expect(await cdp.evaluate(atNine)).toBe(false);
    // Answered, the same words land.
    await cdp.clickTestId('delete-confirm-no');
    await cdp.waitUntil(($) => !$.has('[data-testid="delete-confirm"]'));
    expect(await cdp.evaluate(($) => $.value('[data-testid="quick-add-input"]'))).toBe(words);
    await cdp.evaluate(($) => $.el('[data-testid="quick-add-input"]')!.focus());
    await cdp.pressEnter();
    await cdp.waitUntil(atNine);
  });

  it('lands a phrase still being read when a switch of kind asks, on a private copy that stays private', async () => {
    const { cdp } = app;
    const question = ($: PageKit) => $.text('[data-testid="move-confirm"] p');
    const headingIs = ($: PageKit, text: string) => $.text('[data-testid="editor-title"]') === text;
    /** The day the draft on show is on, as days from today. */
    const draftIsOn = ($: PageKit, days: number) => {
      const day = new Date();
      day.setDate(day.getDate() + days);
      const [year, month, date] = [day.getFullYear(), day.getMonth() + 1, day.getDate()];
      const want = [year, month, date].map((part) => String(part).padStart(2, '0')).join('-');
      return $.has(`[data-day="${want}"] [data-testid="draft-block"]`);
    };
    const visits = async () =>
      (await readEvents(app.userDataDir)).filter((row) => row.title === 'Clinic visit');
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => document.activeElement === $.el('[data-testid="search-input"]'));
    await cdp.type('[data-testid="search-input"]', 'clinic | | latest');
    await cdp.waitUntil(($) => $.has('[data-testid="search-ask"]'));
    await cdp.clickTestId('search-ask');
    await cdp.waitUntil(($) => $.has('[data-testid="ask-sentence"]'));
    await cdp.type('[data-testid="ask-input"]', 'new: | +7');
    await cdp.pressEnter();
    await cdp.waitUntil(draftIsOn, 7);

    const asks = 'Switching to a task drops the time and the “Private” mark.';
    await whileRead('| +9', async () => {
      await cdp.showEditorView('form');
      await cdp.clickTestId('mode-task');
      expect(await cdp.waitForValue(question)).toBe(asks);
    });
    // The switch writes nothing and reads the form again: the day lands under its question.
    await cdp.waitUntil(draftIsOn, 9);
    expect(await cdp.evaluate(question)).toBe(asks);
    // New words are not taken while it asks.
    await cdp.showEditorView('assistant');
    await cdp.say('| +11');
    await cdp.waitUntil(sendAgain);
    expect(await cdp.evaluate(draftIsOn, 9)).toBe(true);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New task');
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);

    // The to-do on the new day; the same words, read as it is one, still leave the mark for the event.
    await cdp.evaluate(($) => $.el('[data-testid="quick-add-input"]')!.focus());
    await cdp.pressEnter();
    await cdp.waitUntil(($) => $.value('[data-testid="quick-add-input"]') === '');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.waitUntil(draftIsOn, 11);
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => (await visits()).filter((row) => row.id !== 'evt-clinic'))
      .toMatchObject([{ calendarId: 'cal-e2e', visibility: 'private' }]);
    await cdp.pressEscape();
  });

  it('plans a question to Ask your calendar on the server, in JSON mode', async () => {
    const { cdp } = app;
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => document.activeElement === $.el('[data-testid="search-input"]'));
    await cdp.type('[data-testid="search-input"]', 'lunch | | latest');
    await cdp.waitUntil(($) => $.has('[data-testid="search-ask"]'));
    const before = ollama.chats.length;
    await cdp.clickTestId('search-ask');
    await cdp.waitUntil(($) => $.has('[data-testid="ask-sentence"]'));
    const chat = ollama.chats.slice(before).at(-1)!;
    expect(chat.format).toBe('json');
    expect(chat.think).toBe(false);
    expect(chat.messages[0]?.content).toContain('lunch | | latest');
    await cdp.pressEscape();
  });

  it('reads a pasted text into a draft on the server, in JSON mode', async () => {
    const { cdp } = app;
    const before = ollama.chats.length;
    await cdp.evaluate(paste, 'Dentist | +3 | 14:30');
    await cdp.waitUntil(titleIs, TITLE, 'Dentist');
    const chat = ollama.chats.slice(before).at(-1)!;
    expect(chat.format).toBe('json');
    expect(chat.think).toBe(false);
    expect(chat.messages[0]?.content).toContain('Dentist | +3 | 14:30');
  });

  it("reads find a time's sentence over HTTP with a guided generation, thinking as the model defaults", async () => {
    await openFindTime(app);
    await askFindTime(app, () => ollama.chats.length);
    const chat = ollama.chats.at(-1)!;
    expect(chat.model).toBe(MODEL);
    expect(chat.options.temperature).toBe(0);
    expect(chat.options.num_ctx).toBe(16_384);
    // The strict schema travels as Ollama's `format`: grammar-constrained, like the helper,
    // every field written (null where the sentence has none).
    expect(chat.format).toMatchObject({ properties: { windowStartDate: {} }, type: 'object' });
    expect(JSON.stringify(chat.format)).toContain('"title":{"type":["string","null"]}');
    // Find a time thinks: its sentence goes without Ollama's switch.
    expect('think' in chat).toBe(false);
    expect(chat.messages[0]?.content).toContain(SENTENCE);
  });

  it('is set up in Settings › AI Model: the kind, a test of the server, the saved endpoint', async () => {
    const settings = await app.openSettings('model');
    await settings.waitUntil(($) => $.has('[data-testid="model-section"]'));
    expect(
      await settings.evaluate(($) =>
        $.el('[data-testid="model-kind-ollama"]')?.getAttribute('aria-checked'),
      ),
    ).toBe('true');
    expect(
      await settings.evaluate(($) => $.el<HTMLInputElement>('[data-testid="model-url"]')!.value),
    ).toBe(`http://127.0.0.1:${String(ollama.port)}`);

    // Test: the fake lists its one model, and the select offers it.
    await settings.clickTestId('model-test');
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'Reachable · 1 model',
    );
    expect(
      await settings.evaluate(($) =>
        $.all<HTMLOptionElement>('[data-testid="model-name"] option')
          .map((o) => o.value)
          .join(','),
      ),
    ).toBe(`,${MODEL}:latest`);

    // The Assistant's own model: the kind applies at once and lands in the file.
    await settings.clickTestId('model-kind-own');
    await settings.waitUntil(
      ($) => $.el('[data-testid="model-kind-own"]')?.getAttribute('aria-checked') === 'true',
    );
    await expect
      .poll(
        () =>
          JSON.parse(readFileSync(join(app.userDataDir, 'model-provider.json'), 'utf8')) as {
            kind: string;
          },
      )
      .toMatchObject({ kind: 'own' });
    expect(await settings.evaluate(($) => $.has('[data-testid="model-url"]'))).toBe(false);

    // Back to Ollama: the kind's defaults, then the fake's address saved over them.
    await settings.clickTestId('model-kind-ollama');
    await settings.waitUntil(
      ($) => $.value('[data-testid="model-url"]') === 'http://localhost:11434',
    );
    await settings.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-url"]')!;
      field.focus();
      field.select();
    });
    await settings.type('[data-testid="model-url"]', `http://127.0.0.1:${String(ollama.port)}`);
    await settings.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-name"]')!;
      field.focus();
      field.select();
    });
    await settings.type('[data-testid="model-name"]', MODEL);
    await settings.clickTestId('model-save');
    await settings.waitUntil(($) => $.has('[data-testid="model-saved"]'));
    expect(
      JSON.parse(readFileSync(join(app.userDataDir, 'model-provider.json'), 'utf8')) as object,
    ).toMatchObject({
      baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
      kind: 'ollama',
      model: MODEL,
    });
    // A server on this Mac: no notice about text leaving it.
    expect(await settings.evaluate(($) => $.has('[data-testid="model-remote-notice"]'))).toBe(
      false,
    );
    await app.closeSettings();
  });

  it('speaks the OpenAI shape to a custom endpoint, strictly, with the key bound to its origin', async () => {
    const settings = await app.openSettings('model');
    await settings.waitUntil(($) => $.has('[data-testid="model-section"]'));
    await settings.clickTestId('model-kind-openai');
    await settings.waitUntil(($) => $.has('[data-testid="model-key"]'));
    const base = `http://127.0.0.1:${String(ollama.port)}/v1`;
    await settings.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-url"]')!;
      field.focus();
      field.select();
    });
    await settings.type('[data-testid="model-url"]', base);
    // Without the key the server refuses; with it, it lists its model.
    await settings.clickTestId('model-test');
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'The server refused the API key',
    );
    await settings.type('[data-testid="model-key"]', SECRET);
    await settings.clickTestId('model-test');
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'Reachable · 1 model',
    );
    await settings.waitUntil(
      ($, model: string) => $.value('[data-testid="model-name"]') === model,
      MODEL,
    );
    // The result and the server's list describe the endpoint as tested: an
    // edited URL drops both, and the model field is free text again.
    await settings.evaluate(($) => $.el('[data-testid="model-url"]')!.focus());
    await settings.type('[data-testid="model-url"]', '/');
    await settings.waitUntil(
      ($) =>
        !$.has('[data-testid="model-test-result"]') &&
        $.el('[data-testid="model-name"]')?.tagName === 'INPUT',
    );
    await settings.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-url"]')!;
      field.focus();
      field.select();
    });
    await settings.type('[data-testid="model-url"]', base);
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'Reachable · 1 model',
    );
    await settings.clickTestId('model-save');
    await settings.waitUntil(($) => $.has('[data-testid="model-saved"]'));
    // The file holds the key only as ciphertext, bound to this origin.
    const stored = JSON.parse(
      readFileSync(join(app.userDataDir, 'model-provider.json'), 'utf8'),
    ) as { apiKey?: string; apiKeyOrigin?: string; kind: string };
    expect(stored.kind).toBe('openai');
    expect(stored.apiKeyOrigin).toBe(`http://127.0.0.1:${String(ollama.port)}`);
    expect(stored.apiKey).toBeDefined();
    expect(stored.apiKey).not.toContain(SECRET);

    // Review: the stored key must not follow a Test of another origin.
    await settings.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-url"]')!;
      field.focus();
      field.select();
    });
    await settings.type('[data-testid="model-url"]', `http://localhost:${String(ollama.port)}/v1`);
    await settings.clickTestId('model-test');
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'The server refused the API key',
    );
    await app.closeSettings();

    // Find a time over the OpenAI shape: strict schema out, nulls stripped on the way back.
    const { cdp } = app;
    await openFindTime(app);
    await askFindTime(app, () => ollama.completions.length);
    const completion = ollama.completions.at(-1)!;
    const format = completion.response_format;
    expect('json_schema' in format && format.json_schema.strict).toBe(true);
    expect(JSON.stringify(format)).toContain('"title":{"type":["string","null"]}');
    // Thinking as the model defaults, as on Ollama.
    expect('reasoning_effort' in completion).toBe(false);
    await cdp.discardEditor();

    // Back to Ollama for the tests below.
    const again = await app.openSettings('model');
    await again.clickTestId('model-kind-ollama');
    await again.waitUntil(($) => $.value('[data-testid="model-url"]') === 'http://localhost:11434');
    await again.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-url"]')!;
      field.focus();
      field.select();
    });
    await again.type('[data-testid="model-url"]', `http://127.0.0.1:${String(ollama.port)}`);
    await again.evaluate(($) => {
      const field = $.el<HTMLInputElement>('[data-testid="model-name"]')!;
      field.focus();
      field.select();
    });
    await again.type('[data-testid="model-name"]', MODEL);
    await again.clickTestId('model-save');
    await again.waitUntil(($) => $.has('[data-testid="model-saved"]'));
    await app.closeSettings();
  });

  it('keeps what is typed when the chosen kind is pressed again, and says Saved only of what was saved', async () => {
    const settings = await app.openSettings('model');
    await settings.waitUntil(($) => $.has('[data-testid="model-section"]'));
    const typed = `http://localhost:${String(ollama.port)}`;
    await typeUrl(settings, typed);
    await settings.clickTestId('model-kind-ollama');
    // The server has answered a test by the time the field is read: longer than the press takes to land.
    await settings.clickTestId('model-test');
    await settings.waitUntil(
      ($) => $.text('[data-testid="model-test-result"]') === 'Reachable · 1 model',
    );
    expect(await settings.evaluate(($) => $.value('[data-testid="model-url"]'))).toBe(typed);
    await settings.clickTestId('model-save');
    await settings.waitUntil(($) => $.has('[data-testid="model-saved"]'));

    // Another kind starts from its defaults, which nobody saved.
    await settings.clickTestId('model-kind-openai');
    await settings.waitUntil(
      ($) => $.value('[data-testid="model-url"]') === 'http://localhost:1234/v1',
    );
    expect(await settings.evaluate(($) => $.has('[data-testid="model-saved"]'))).toBe(false);

    // Back to Ollama for the tests below.
    await settings.clickTestId('model-kind-ollama');
    await settings.waitUntil(
      ($) => $.value('[data-testid="model-url"]') === 'http://localhost:11434',
    );
    await typeUrl(settings, `http://127.0.0.1:${String(ollama.port)}`);
    await settings.evaluate(($) => $.el<HTMLInputElement>('[data-testid="model-name"]')!.select());
    await settings.type('[data-testid="model-name"]', MODEL);
    await settings.clickTestId('model-save');
    await settings.waitUntil(($) => $.has('[data-testid="model-saved"]'));
    await app.closeSettings();
  });

  it("offers find a time's sentence only while the server has the model", async () => {
    // Review: a fresh Ollama lists no models at all, which used to read as ready.
    ollama.tags = [];
    const { cdp } = app;
    const reads = ollama.tagReads;
    // The window comes to the front: the server is checked again.
    await cdp.evaluate(focusWindow);
    await expect.poll(() => ollama.tagReads).toBeGreaterThan(reads);
    await openFindTime(app);
    await cdp.waitUntil(
      ($) => $.el('[data-testid="find-time-fields"]')?.dataset.modelStatus === 'not-ready',
    );
    // The notice names the model missing on the server, never the download.
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="assistant-model-notice"]')?.dataset.kind),
    ).toBe('served');
    expect(
      await cdp.evaluate(($) => $.text('[data-testid="assistant-model-notice-text"]')),
    ).toContain(MODEL);
    expect(await cdp.evaluate(($) => $.has('[data-testid="find-time-phrase"]'))).toBe(false);
    // Pulled meanwhile: the next check finds it, and the sentence is offered.
    ollama.tags = [`${MODEL}:latest`];
    await cdp.evaluate(focusWindow);
    await cdp.waitUntil(($) => $.has('[data-testid="find-time-phrase"]'));
  });

  it('says when the server does not answer, and goes back to its own model', async () => {
    const { cdp } = app;
    // Nothing listens on port 1: the server does not answer.
    const settings = await app.openSettings('model');
    await settings.waitUntil(($) => $.has('[data-testid="model-section"]'));
    await typeUrl(settings, 'http://127.0.0.1:1');
    await settings.clickTestId('model-save');
    await settings.waitUntil(($) => $.has('[data-testid="model-saved"]'));
    await app.closeSettings();
    await openFindTime(app);
    await cdp.waitUntil(
      ($) => $.el('[data-testid="find-time-fields"]')?.dataset.modelStatus === 'unavailable',
    );
    expect(
      await cdp.evaluate(($) => $.text('[data-testid="assistant-model-notice-text"]')),
    ).toContain('does not answer');
    await cdp.discardEditor();

    // The own model again: the server is asked nothing more. Off in this
    // run (the harness), so find a time has no sentence.
    const again = await app.openSettings('model');
    await again.clickTestId('model-kind-own');
    await again.waitUntil(
      ($) => $.el('[data-testid="model-kind-own"]')?.getAttribute('aria-checked') === 'true',
    );
    await app.closeSettings();
    const reads = ollama.tagReads;
    const chats = ollama.chats.length;
    await openFindTime(app);
    await cdp.waitUntil(
      ($) => $.el('[data-testid="find-time-fields"]')?.dataset.modelStatus === 'unsupported',
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="find-time-phrase"]'))).toBe(false);
    expect(ollama.tagReads).toBe(reads);
    expect(ollama.chats.length).toBe(chats);
  });
});

describe('A model server that stops answering while dictation is on', () => {
  it('ends the microphone, whose stop button goes with the model', async () => {
    const ollama = await fakeOllama();
    const app = await launchApp(seed, {
      microphone: { phrases: ['Dinner | +2 | 19:00-20:00'], readMs: 1000 },
      modelProvider: {
        baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
        kind: 'ollama',
        model: MODEL,
      },
    });
    try {
      const { cdp } = app;
      const add = await cdp.locate('button[aria-label="New event"]');
      await cdp.click(add.x, add.y);
      await cdp.clickTestId('quick-add-mic');
      await cdp.waitUntil(
        ($) => $.el('[data-testid="quick-add-mic"]')?.dataset.listening !== undefined,
      );
      // The model goes from the server, and the window comes to the front: it is checked again.
      ollama.tags = [];
      await cdp.evaluate(focusWindow);
      await cdp.waitUntil(($) => $.has('[data-testid="assistant-model-notice"]'));
      expect(await cdp.evaluate(($) => $.has('[data-testid="quick-add-mic"]'))).toBe(false);
      // Whatever was being said as it went, the line soon says nothing of listening, and no more is heard.
      await cdp.waitUntil(($) => $.text('[data-testid="quick-add-status"]') === '');
      // Back again: a microphone to press, not one that listened on.
      ollama.tags = [`${MODEL}:latest`];
      await cdp.evaluate(focusWindow);
      await cdp.waitUntil(($) => $.has('[data-testid="quick-add-mic"]'));
      expect(
        await cdp.evaluate(($) =>
          $.el('[data-testid="quick-add-mic"]')?.getAttribute('aria-pressed'),
        ),
      ).toBe('false');
    } finally {
      await app.stop();
      ollama.server.close();
    }
  }, 90_000);

  it('ends the microphone in Ask your calendar too', async () => {
    const ollama = await fakeOllama();
    const app = await launchApp(seed, {
      microphone: { phrases: ['lunch | | latest'], readMs: 1000 },
      modelProvider: {
        baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
        kind: 'ollama',
        model: MODEL,
      },
    });
    try {
      const { cdp } = app;
      await cdp.clickTestId('search-toggle');
      await cdp.type('[data-testid="search-input"]', 'lunch | | latest');
      await cdp.clickTestId('search-ask');
      await cdp.waitUntil(
        ($) => $.has('[data-testid="ask-turn"]') && !$.has('[data-testid="ask-pending"]'),
      );
      await cdp.clickTestId('ask-mic');
      await cdp.waitUntil(($) => $.el('[data-testid="ask-mic"]')?.dataset.listening !== undefined);
      // The model goes from the server, and the window comes to the front: it is checked again.
      ollama.tags = [];
      await cdp.evaluate(focusWindow);
      await cdp.waitUntil(($) => $.has('[data-testid="assistant-model-notice"]'));
      expect(await cdp.evaluate(($) => $.has('[data-testid="ask-mic"]'))).toBe(false);
      // Back again: a microphone to press, not one that listened on.
      ollama.tags = [`${MODEL}:latest`];
      await cdp.evaluate(focusWindow);
      await cdp.waitUntil(($) => $.has('[data-testid="ask-mic"]'));
      expect(
        await cdp.evaluate(($) => $.el('[data-testid="ask-mic"]')?.getAttribute('aria-pressed')),
      ).toBe('false');
    } finally {
      await app.stop();
      ollama.server.close();
    }
  }, 90_000);

  it('does not answer words still being read as the Ask lesson’s demo would', async () => {
    const ollama = await fakeOllama();
    const app = await launchApp(seed, {
      microphone: { phrases: ['lunch | | latest'], readMs: 4000 },
      modelProvider: {
        baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
        kind: 'ollama',
        model: MODEL,
      },
    });
    try {
      const { cdp } = app;
      await cdp.clickTestId('search-toggle');
      await cdp.type('[data-testid="search-input"]', 'lunch | | latest');
      await cdp.clickTestId('search-ask');
      await cdp.waitUntil(
        ($) => $.has('[data-testid="ask-turn"]') && !$.has('[data-testid="ask-pending"]'),
      );
      await cdp.clickTestId('ask-mic');
      await cdp.waitUntil(($) =>
        $.text('[data-testid="ask-pending"]').includes('lunch | | latest'),
      );
      // Stopped, the words are read for a while, and the model goes meanwhile.
      await cdp.clickTestId('ask-mic');
      ollama.tags = [];
      await cdp.evaluate(focusWindow);
      await cdp.waitUntil(($) => $.has('[data-testid="assistant-model-notice"]'));
      expect(await cdp.evaluate(($) => $.count('[data-testid="ask-turn"]'))).toBe(1);
      await cdp.waitUntil(($) => $.count('[data-testid="ask-turn"]') === 2);
      expect(
        await cdp.evaluate(($) => $.all('[data-testid="ask-turn"]').at(-1)?.textContent ?? ''),
      ).not.toContain('try rephrasing');
    } finally {
      await app.stop();
      ollama.server.close();
    }
  }, 90_000);
});

// The server chosen does not answer (nothing listens on port 1), and the
// own model is here (the fixture, ready, `assistantModel: 'fixture'`):
// the own model answers in the server's place, and a note says so.
describe('A model server that does not answer, beside the own model', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, {
      assistantModel: 'fixture',
      modelProvider: { baseUrl: 'http://127.0.0.1:1', kind: 'ollama', model: MODEL },
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('has the own model read a phrase, and says the server does not answer', async () => {
    const { cdp } = app;
    const add = await cdp.locate('button[aria-label="New event"]');
    await cdp.click(add.x, add.y);
    await cdp.waitUntil(($) => $.has('[data-testid="quick-add-input"]'));
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-stand-in"]'));
    expect(await cdp.evaluate(($) => $.text('[data-testid="assistant-stand-in"]'))).toBe(
      'The model server at 127.0.0.1:1 does not answer. The Assistant’s own model answers on this Mac meanwhile.',
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="assistant-model-notice"]'))).toBe(false);
    await cdp.say('Dinner | +2 | 19:00-20:00');
    await cdp.waitUntil(titleIs, TITLE, 'Dinner');
    await cdp.discardEditor();
  });

  it("has the own model read find a time's sentence, with the same note", async () => {
    const { cdp } = app;
    await openFindTime(app);
    await cdp.waitUntil(
      ($) => $.el('[data-testid="find-time-fields"]')?.dataset.modelStatus === 'ready',
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="assistant-stand-in"]'))).toBe(true);
    await cdp.type('[data-testid="find-time-phrase"]', SENTENCE);
    await cdp.pressEnter();
    await cdp.waitUntil(titleIs, TITLE, 'Focus');
    await cdp.discardEditor();
  });
});
