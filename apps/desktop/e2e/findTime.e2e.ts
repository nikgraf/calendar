import { createServer, type Server } from 'node:http';
import { makeFixtureLanguageModel } from '@calendar/ai';
import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';
import type { PageKit } from './page.ts';

// What "Find a time" in the event form shows once something it asked for
// changes: "Apply to" while a sentence is being read, and the calendar's
// time zone under the slots on show. The model server is a fake that
// answers a sentence only when the test lets it, with the deterministic
// fixture model. The device zone is pinned, and neither zone has a
// daylight-saving change.
const TZ = 'UTC';
const MODEL = 'fixture-model';
const at = (daysFromToday: number, hour: number): number =>
  Temporal.Now.plainDateISO(TZ)
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ })
    .toInstant().epochMilliseconds;

const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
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
      timeZone: TZ,
    }),
  ],
  deviceSettings: { timeZones: { primary: 'device', zones: ['device', 'Asia/Tokyo'] } },
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: at(-7, 11),
      etag: '"1"',
      id: 'evt-daily',
      isAllDay: false,
      recurrence: ['RRULE:FREQ=DAILY;COUNT=28'],
      startTimeZone: TZ,
      startUtc: at(-7, 10),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Daily sync',
      updatedAt: 1,
    }),
  ],
};

/** An Ollama whose answers wait for `release`. */
const heldOllama = async () => {
  const model = makeFixtureLanguageModel();
  const waiting: Array<() => void> = [];
  const server: Server = createServer((request, response) => {
    const send = (body: unknown) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.url !== '/api/chat') {
      send({ models: [{ model: `${MODEL}:latest`, name: `${MODEL}:latest` }] });
      return;
    }
    let raw = '';
    request.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    request.on('end', () => {
      const chat = JSON.parse(raw) as {
        readonly format: unknown;
        readonly messages: ReadonlyArray<{ readonly content: string }>;
      };
      waiting.push(() => {
        void model
          .generateJson({ jsonSchema: chat.format, prompt: chat.messages[0]?.content ?? '' })
          .then((answer) =>
            send({ message: { content: JSON.stringify(answer), role: 'assistant' } }),
          );
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    port: typeof address === 'object' && address ? address.port : 0,
    release: () => waiting.splice(0).forEach((answer) => answer()),
    server,
    waiting,
  };
};

const PHRASE = '[data-testid="find-time-phrase"]';
const pressed = ($: PageKit, minutes: number) =>
  $.el(`[data-testid="find-time-duration-${String(minutes)}"]`)?.getAttribute('aria-pressed') ===
  'true';
/** The city of the primary zone, at the head of the hour gutter. */
const primaryCity = ($: PageKit) =>
  $.el('[data-testid="zone-cities"]')?.firstElementChild?.textContent ?? '';
const reading = ($: PageKit, phrase: string) => $.el<HTMLInputElement>(phrase)?.disabled === true;

describe('Find a time when what it asked for changes', () => {
  let app: App;
  let ollama: Awaited<ReturnType<typeof heldOllama>>;
  beforeAll(async () => {
    ollama = await heldOllama();
    app = await launchApp(seed, {
      env: { TZ },
      modelProvider: {
        baseUrl: `http://127.0.0.1:${String(ollama.port)}`,
        kind: 'ollama',
        model: MODEL,
      },
    });
  }, 60_000);
  afterAll(async () => {
    ollama.release();
    await app?.stop();
    ollama.server.close();
  });
  afterEach(async () => {
    ollama.release();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  /** An occurrence's form with next week's free slots on show. */
  const searchFromOccurrence = async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Daily sync"]');
    await cdp.clickTestId('find-time');
    await cdp.waitUntil(($) => $.has('[data-testid="find-time-fields"]'));
    await cdp.clickTestId('find-time-window-nextWeek');
    await cdp.clickTestId('find-time-search');
    await cdp.waitUntil(($) => $.has('[data-testid="find-time-slot-0"]'));
  };

  it('still takes the sentence being read when "Apply to" changes, and drops the old slots', async () => {
    const { cdp } = app;
    await searchFromOccurrence();
    // The form's hour is on show; the sentence asks for another length.
    expect(await cdp.evaluate(pressed, 60)).toBe(true);
    await cdp.type(PHRASE, 'find 45 min tomorrow');
    await cdp.pressEnter();
    await expect.poll(() => ollama.waiting.length).toBe(1);
    await cdp.clickButtonWithText('All events');
    await cdp.waitUntil(($) => !$.has('[data-testid="find-time-slots"]'));
    // Still being read: the field waits for the answer.
    expect(await cdp.evaluate(reading, PHRASE)).toBe(true);
    ollama.release();
    await cdp.waitUntil(pressed, 45);
    await cdp.waitUntil(($, phrase: string) => !$.el<HTMLInputElement>(phrase)!.disabled, PHRASE);
  });

  it('asks nothing on the Return that ends an input method’s composition', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Daily sync"]');
    await cdp.clickTestId('find-time');
    await cdp.waitUntil(($, phrase: string) => $.has(phrase), PHRASE);
    await cdp.evaluate(($, phrase: string) => $.el(phrase)!.focus(), PHRASE);
    await cdp.send('Input.imeSetComposition', { selectionEnd: 4, selectionStart: 4, text: 'find' });
    await cdp.pressEnter();
    // Asked, the field would wait for the answer the server holds back.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await cdp.evaluate(reading, PHRASE)).toBe(false);
    expect(ollama.waiting.length).toBe(0);
  });

  it('drops the slots on show when the time zone changes, and searches in the new one', async () => {
    const { cdp } = app;
    await searchFromOccurrence();
    const before = await cdp.waitForValue(primaryCity);
    const settings = await app.openSettings('timezones');
    // Whichever of the two zones is not the primary: a retry finds them swapped.
    const promote = 'button[aria-label^="Make "]';
    await settings.waitUntil(($, button: string) => $.has(button), promote);
    await settings.evaluate(($, button: string) => $.el(button)!.click(), promote);
    await cdp.waitUntil(($, city: string) => {
      const now = $.el('[data-testid="zone-cities"]')?.firstElementChild?.textContent;
      return now !== undefined && now !== city;
    }, before);
    await cdp.waitUntil(($) => !$.has('[data-testid="find-time-slots"]'));
    await app.closeSettings();
    await cdp.clickTestId('find-time-search');
    await cdp.waitUntil(($) => $.has('[data-testid="find-time-slot-0"]'));
  });
});
