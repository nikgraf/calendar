import { Account, CalendarInfo, EventRecord, searchDateLabel } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, DICTATION_LOOP_MS, launchApp } from './harness.ts';
import type { PageKit } from './page.ts';

// Ask your calendar on the fixture model, which reads a question in its
// grammar — `words | when | answer | calendar`, each part copied into the
// plan; a follow-up keeps the plan before it but for the parts it gives —
// so the code's own part is what is tested: the days read from the words,
// the lookup, and the sentence written from what was found. The app runs
// in UTC (TZ) and every day here is a UTC day, so one basis holds at any hour.
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const dayAt = (days: number, hour: number): number => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour) + days * DAY_MS;
};
/** The UTC day `days` from today, as `YYYY-MM-DD`. */
const utcDay = (days: number): string => new Date(dayAt(days, 12)).toISOString().slice(0, 10);

const event = (id: string, title: string, start: number, overrides: Partial<EventRecord> = {}) =>
  new EventRecord({
    accountId: 'acc-e2e',
    calendarId: 'cal-work',
    endUtc: start + HOUR_MS,
    etag: `"${id}"`,
    id,
    isAllDay: false,
    startTimeZone: 'UTC',
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
    ...overrides,
  });

const seed = {
  accounts: [
    new Account({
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
    new CalendarInfo({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#3b82f6',
      id: 'cal-work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'UTC',
    }),
  ],
  events: [
    // Weekly from three weeks back: tomorrow is the next one.
    event('evt-standup', 'Harbour standup', dayAt(-20, 9), { recurrence: ['RRULE:FREQ=WEEKLY'] }),
    event('evt-lunch-anna', 'Lunch with Anna', dayAt(-9, 12), {
      attendees: [
        { displayName: 'Anna Example', email: 'anna@example.com', responseStatus: 'accepted' },
      ],
    }),
    event('evt-lunch-pier', 'Lunch at the pier', dayAt(5, 12)),
  ],
};

const SEARCH_INPUT = '[data-testid="search-input"]';
const ASK_INPUT = '[data-testid="ask-input"]';
const panelKind = ($: PageKit) => $.el('[data-testid="panel"]')?.dataset.panelKind;
/** Every turn answered, none on its way. */
const answered = ($: PageKit, count: number) =>
  $.count('[data-testid="ask-turn"]') === count && !$.has('[data-testid="ask-pending"]');
/** The latest answer's sentence. */
const sentence = ($: PageKit) => $.all('[data-testid="ask-sentence"]').at(-1)?.textContent ?? '';
/** The titles of the rows the latest answer stands on. */
const rowTitles = ($: PageKit) =>
  [
    ...($.all('[data-testid="ask-answer"]')
      .at(-1)
      ?.querySelectorAll('[data-testid="search-title"]') ?? []),
  ].map((title) => title.textContent);

describe('Ask your calendar', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, {
      env: { TZ: 'UTC' },
      // The fixture microphone asks this when dictation is on.
      microphone: { phrases: ['standup | | count'], readMs: 500 },
      model: 'fixture',
      // CI's screen: the Today rail yields to a narrow window.
      window: { height: 682, width: 1024 },
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  /** A key with ⌘, to whatever has the focus. */
  const pressCommandEnter = () =>
    app.cdp.send('Input.dispatchKeyEvent', {
      code: 'Enter',
      key: 'Enter',
      modifiers: 4,
      type: 'rawKeyDown',
      windowsVirtualKeyCode: 13,
    });

  it('heads the offers with an Ask row, which answers in a sentence and the rows it stands on', async () => {
    const { cdp } = app;
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), SEARCH_INPUT);
    // Nothing typed, nothing to ask.
    expect(await cdp.evaluate(($) => $.has('[data-testid="search-ask"]'))).toBe(false);
    await cdp.type(SEARCH_INPUT, 'lunch | | latest');
    await cdp.waitUntil(($) => $.has('[data-testid="search-ask"]'));
    expect(await cdp.evaluate(($) => $.all('[role="option"]')[0]?.dataset.testid ?? 'none')).toBe(
      'search-ask',
    );
    expect(await cdp.evaluate(($) => $.text('[data-testid="search-ask"]'))).toContain(
      'Ask “lunch | | latest”',
    );

    await cdp.clickTestId('search-ask');
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    expect(await cdp.evaluate(panelKind)).toBe('search');
    await cdp.waitUntil(answered, 1);
    // The latest lunch before today, how far back counted by the code.
    const last = await cdp.evaluate(sentence);
    expect(last.startsWith('Last: Lunch with Anna, ')).toBe(true);
    expect(last.endsWith(' (9 days ago).')).toBe(true);
    expect(await cdp.evaluate(rowTitles)).toEqual(['Lunch with Anna']);
    // The word looked for is marked, as in Search.
    expect(
      await cdp.evaluate(($) =>
        $.all('[data-testid="ask-answer"] mark').map((mark) => mark.textContent),
      ),
    ).toEqual(['Lunch']);
    expect(await cdp.evaluate(($) => $.text('[data-testid="ask-looked-for"]'))).toBe('“lunch”');
    // The field below takes the next question.
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), ASK_INPUT);
  });

  it('reads a follow-up with the plan before it: the same words, counted over the days it names', async () => {
    const { cdp } = app;
    await cdp.type(ASK_INPUT, '| past 30 days | count');
    await cdp.pressEnter();
    await cdp.waitUntil(answered, 2);
    const days = searchDateLabel(utcDay(-29), utcDay(0), utcDay(0))!;
    // The lunch nine days ago; the one ahead is outside the days.
    expect(await cdp.evaluate(sentence)).toBe(`1 match (${days}).`);
    expect(await cdp.evaluate(rowTitles)).toEqual(['Lunch with Anna']);
    expect(
      await cdp.evaluate(($) => $.all('[data-testid="ask-looked-for"]').at(-1)?.textContent ?? ''),
    ).toBe(`“lunch” · ${days}`);
    // The first answer stays above it.
    expect(
      await cdp.evaluate(($) => $.all('[data-testid="ask-sentence"]')[0]?.textContent ?? ''),
    ).toContain('Last: Lunch with Anna');
  });

  it('opens an answer’s row as a search result, and comes back to the thread', async () => {
    const { cdp } = app;
    const row = await cdp.evaluate(($) =>
      $.count('[data-testid="ask-answer"] [data-search-result]'),
    );
    // The latest answer's row: the last one listed.
    const target = await cdp.locate('[data-testid="ask-answer"] [data-search-result]', {
      index: row - 1,
    });
    await cdp.click(target.x, target.y);
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Lunch with Anna');
    expect(await cdp.evaluate(panelKind)).toBe('inspector');
    await cdp.waitUntil(($) => $.has('[data-selected][title^="Lunch with Anna"]'));
    await cdp.clickTestId('inspector-back');
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 2);
  });

  it('opens what was looked for in Search, as words and tokens', async () => {
    const { cdp } = app;
    const looked = await cdp.evaluate(($) => $.count('[data-testid="ask-looked-for"]'));
    const target = await cdp.locate('[data-testid="ask-looked-for"]', { index: looked - 1 });
    await cdp.click(target.x, target.y);
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
    await cdp.waitUntil(
      ($, input: string) => $.value(input) === 'lunch' && document.activeElement === $.el(input),
      SEARCH_INPUT,
    );
    expect(
      await cdp.evaluate(($) =>
        $.all('[data-testid="search-token"]').map((token) => token.firstElementChild!.textContent),
      ),
    ).toEqual([searchDateLabel(utcDay(-29), utcDay(0), utcDay(0))]);
    await cdp.waitUntil(
      ($) =>
        $.el('[data-testid="search-results"]')?.getAttribute('aria-busy') === 'false' &&
        $.has('[data-testid="search-group-past"]'),
    );
    expect(
      await cdp.evaluate(($) =>
        $.all('[data-testid="search-group-past"] [data-testid="search-title"]').map(
          (title) => title.textContent,
        ),
      ),
    ).toEqual(['Lunch with Anna']);
    expect(await cdp.evaluate(($) => $.has('[data-testid="search-group-upcoming"]'))).toBe(false);
  });

  it('asks on ⌘↩ as a new thread, and Escape goes back to the search', async () => {
    const { cdp } = app;
    await cdp.clickTestId('search-clear');
    await cdp.waitUntil(($) => $.has('[data-testid="search-hint"]'));
    await cdp.type(SEARCH_INPUT, 'standup | | next');
    await cdp.waitUntil(($, input: string) => $.value(input) === 'standup | | next', SEARCH_INPUT);
    await pressCommandEnter();
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    // A new thread: the earlier questions are gone.
    await cdp.waitUntil(answered, 1);
    const next = await cdp.evaluate(sentence);
    expect(next.startsWith('Next: Harbour standup, ')).toBe(true);
    expect(next.endsWith(' (tomorrow).')).toBe(true);
    expect(await cdp.evaluate(rowTitles)).toEqual(['Harbour standup']);
    // A long answer (a weekly series counted to the end of the search
    // window) comes into view from its sentence, not from its last row.
    await cdp.type(ASK_INPUT, '| | count');
    await cdp.pressEnter();
    await cdp.waitUntil(answered, 2);
    expect(
      await cdp.evaluate(($) => {
        const list = $.el('[data-testid="ask-thread"]')!.getBoundingClientRect();
        const said = $.all('[data-testid="ask-sentence"]').at(-1)!.getBoundingClientRect();
        const rows = $.all('[data-testid="ask-answer"]').at(-1)!.getBoundingClientRect();
        return {
          overflows: rows.bottom > list.bottom,
          sentenceInView: said.top >= list.top && said.bottom <= list.bottom,
        };
      }),
    ).toEqual({ overflows: true, sentenceInView: true });

    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
    expect(await cdp.evaluate(panelKind)).toBe('search');
    // The words are still in the field, which has the focus.
    await cdp.waitUntil(
      ($, input: string) =>
        $.value(input) === 'standup | | next' && document.activeElement === $.el(input),
      SEARCH_INPUT,
    );
    // A second Escape closes the search, back to the Today rail, which this
    // narrow window hides: no panel at all.
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
  });

  it('goes back to the search on Escape with the focus off the panel, and on ⌘F', async () => {
    const { cdp } = app;
    const askAgain = async () => {
      await cdp.waitUntil(
        ($, input: string) => document.activeElement === $.el(input),
        SEARCH_INPUT,
      );
      if (await cdp.evaluate(($) => $.has('[data-testid="search-clear"]'))) {
        await cdp.clickTestId('search-clear');
      }
      await cdp.type(SEARCH_INPUT, 'standup | | next');
      await cdp.waitUntil(
        ($, input: string) => $.value(input) === 'standup | | next',
        SEARCH_INPUT,
      );
      await pressCommandEnter();
      await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
      await cdp.waitUntil(answered, 1);
    };
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await askAgain();
    // The focus off the panel, on the page itself: Escape still steps back to the search.
    await cdp.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
    expect(await cdp.evaluate(panelKind)).toBe('search');
    // ⌘F from Ask is the search again, its field focused.
    await askAgain();
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), SEARCH_INPUT);
    expect(await cdp.evaluate(($) => $.has('[data-testid="ask-panel"]'))).toBe(false);
  });

  it('ends dictation when a question is typed, and sends nothing it heard', async () => {
    const { cdp } = app;
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), SEARCH_INPUT);
    if (await cdp.evaluate(($) => $.has('[data-testid="search-clear"]'))) {
      await cdp.clickTestId('search-clear');
    }
    await cdp.type(SEARCH_INPUT, 'lunch | | latest');
    await cdp.waitUntil(($, input: string) => $.value(input) === 'lunch | | latest', SEARCH_INPUT);
    await pressCommandEnter();
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 1);

    await cdp.clickTestId('ask-mic');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="ask-mic"]')?.getAttribute('aria-pressed') === 'true',
    );
    await cdp.type(ASK_INPUT, 'gym');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="ask-mic"]')?.getAttribute('aria-pressed') !== 'true',
    );
    // Long enough for the microphone to say its phrase and pause after it.
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        DICTATION_LOOP_MS.quietBefore +
          DICTATION_LOOP_MS.phrase +
          DICTATION_LOOP_MS.quietAfter +
          1000,
      ),
    );
    expect(await cdp.evaluate(answered, 1)).toBe(true);
    expect(await cdp.evaluate(($, input: string) => $.value(input), ASK_INPUT)).toBe('gym');
  });
});
