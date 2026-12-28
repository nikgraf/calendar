import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
  searchDateLabel,
  TaskListInfo,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, DICTATION_LOOP_MS, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// Ask your calendar on the fixture model, which reads a question in its
// grammar — `words | when | answer | calendar`, each part copied into the
// plan; a follow-up keeps the plan before it but for the parts it gives —
// so the code's own part is what is tested: the days read from the words,
// the lookup, and the sentence written from what was found. `new:` or
// `change:` in front of a follow-up is an act on what the answer before
// found: the editor opens on a copy or on the entry, and its Assistant
// reads the rest of the words as a turn (`| +7 | 13:00-14:00`). The app runs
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
  EventRecord.make({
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
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      displayName: 'Apple Calendar',
      email: '',
      id: APPLE_CALENDAR_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: [
    CalendarInfo.make({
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
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      colorHex: '#34c759',
      id: 'ek-home',
      isPrimary: true,
      isVisible: true,
      provider: 'apple',
      sourceTitle: 'iCloud',
      summary: 'Home',
      timeZone: 'UTC',
    }),
  ],
  events: [
    // Weekly from three weeks back: tomorrow is the next one.
    event('evt-standup', 'Harbour standup', dayAt(-20, 9), { recurrence: ['RRULE:FREQ=WEEKLY'] }),
    event('evt-lunch-anna', 'Lunch with Anna', dayAt(-9, 12), {
      attendees: [
        Attendee.make({
          displayName: 'Anna Example',
          email: 'anna@example.com',
          responseStatus: 'accepted',
        }),
      ],
    }),
    event('evt-lunch-pier', 'Lunch at the pier', dayAt(5, 12)),
    event('evt-clinic', 'Clinic visit', dayAt(-6, 16), { visibility: 'private' }),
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

/** How long the fixture microphone's words are read once it closed: long enough to leave meanwhile. */
const READ_MS = 1500;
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
/** The latest act's turn: which act, what the thread says of it, the entry it was about. */
const acted = ($: PageKit) => {
  const turn = $.all('[data-testid="ask-acted"]').at(-1);
  return {
    act: turn?.dataset.act,
    entry: turn?.querySelector('[data-testid="search-title"]')?.textContent,
    sentence: turn?.querySelector('[data-testid="ask-sentence"]')?.textContent,
  };
};
/** What was said in the editor's Assistant, oldest first. */
const saidInEditor = ($: PageKit) =>
  $.all('[data-testid="assistant-said"]').map((line) => line.textContent);
/** Where the editor's step control stands ("2 of 2"); empty without an editor. */
const stepIs = ($: PageKit, want: string) => $.text('[data-testid="step-position"]') === want;

describe('Ask your calendar', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, {
      // In memory: the Mac's own calendars are never read.
      appleCalendar: {
        fixture: {
          calendars: [
            {
              allowsModifications: true,
              colorHex: '#34c759',
              id: 'ek-home',
              isDefault: true,
              sourceTitle: 'iCloud',
              sourceType: 'calDAV',
              title: 'Home',
              type: 'calDAV',
            },
          ],
        },
      },
      env: { TZ: 'UTC' },
      // The fixture microphone asks this when dictation is on: once more for a retry, which finds the first one used up.
      microphone: { phrases: ['change: | +1', 'change: | +1'], readMs: READ_MS },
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
    // A second Escape closes the search: the panel closes, and Today stays
    // as it was beside it.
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

  /** ⌘F, then the question on ⌘↩: a new thread with its answer in. */
  const askAfresh = async (question: string) => {
    const { cdp } = app;
    // A test that stopped in an editor is tried again from here.
    await expect
      .poll(
        async () => {
          const open = await cdp.evaluate(($) => $.has('[data-testid="editor"]'));
          if (open) {
            await cdp.escapeOrDiscard();
          }
          return open;
        },
        { interval: 300 },
      )
      .toBe(false);
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), SEARCH_INPUT);
    if (await cdp.evaluate(($) => $.has('[data-testid="search-clear"]'))) {
      await cdp.clickTestId('search-clear');
    }
    await cdp.type(SEARCH_INPUT, question);
    await cdp.waitUntil(
      ($, input: string, want: string) => $.value(input) === want,
      SEARCH_INPUT,
      question,
    );
    await pressCommandEnter();
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 1);
  };
  /** The event written as another lunch: the one that is not the seeded row. */
  const anotherLunch = async () =>
    (await readEvents(app.userDataDir)).find(
      (row) => row.title === 'Lunch with Anna' && row.id !== 'evt-lunch-anna',
    );

  it('plans another one like what an answer found: a copy as a draft, the words said to it', async () => {
    const { cdp } = app;
    await askAfresh('lunch | | latest');
    expect(await cdp.evaluate(rowTitles)).toEqual(['Lunch with Anna']);
    await cdp.type(ASK_INPUT, 'new: | +7 | 13:00-14:00');
    await cdp.pressEnter();

    // The editor, on the Assistant: the lunch as a draft under the question
    // that found it, and the words said to that draft as its first turn.
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    expect(await cdp.evaluate(panelKind)).toBe('editEvent');
    await cdp.waitUntil(stepIs, '2 of 2');
    expect(await cdp.evaluate(saidInEditor)).toEqual([
      'lunch | | latest',
      'new: | +7 | 13:00-14:00',
    ]);
    expect(await cdp.evaluate(($) => $.text('[data-testid="assistant-card-title"]'))).toBe(
      'Lunch with Anna',
    );
    // The field sent its words itself and is free for the next ones.
    expect(await cdp.evaluate(($) => $.value('[data-testid="quick-add-input"]'))).toBe('');
    // One step back is the copy as it came, at the lunch's hours; forward again, the turn's.
    await cdp.clickTestId('step-back');
    await cdp.waitUntil(stepIs, '1 of 2');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-block"][data-draft-start="12:00"]'));
    await cdp.clickTestId('step-forward');
    await cdp.waitUntil(stepIs, '2 of 2');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-block"][data-draft-start="13:00"]'));

    await cdp.clickButtonWithText('Save');
    // Written as its own event a week from today, in the lunch's calendar, with nobody invited.
    await expect
      .poll(anotherLunch)
      .toMatchObject({ calendarId: 'cal-work', endUtc: dayAt(7, 14), startUtc: dayAt(7, 13) });
    expect((await anotherLunch())?.attendees ?? []).toEqual([]);

    // Closed, the thread is back, the act answered with what it opened.
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 2);
    expect(await cdp.evaluate(acted)).toEqual({
      act: 'new',
      entry: 'Lunch with Anna',
      sentence: 'Opened a draft like “Lunch with Anna”.',
    });
  });

  it('changes what an answer found from words, and says why when no one entry was found', async () => {
    const { cdp } = app;
    // The thread of the test before: the act left its question the one to follow up on.
    await cdp.type(ASK_INPUT, 'change: | | 15:00-16:00');
    await cdp.pressEnter();
    // The lunch itself, on the Assistant, which says the words to it.
    await cdp.waitUntil(stepIs, '1 of 1');
    expect(await cdp.evaluate(panelKind)).toBe('editEvent');
    expect(await cdp.evaluate(saidInEditor)).toEqual(['change: | | 15:00-16:00']);
    expect(await cdp.evaluate(($) => $.text('[data-testid="assistant-changed"]'))).toBe(
      'Changed: time',
    );
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((row) => row.id === 'evt-lunch-anna'),
      )
      .toMatchObject({ endUtc: dayAt(-9, 16), startUtc: dayAt(-9, 15) });
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 3);
    expect(await cdp.evaluate(acted)).toEqual({
      act: 'change',
      entry: 'Lunch with Anna',
      sentence: 'Opened “Lunch with Anna” to change it.',
    });

    // Said again of the same answer, the words are about the lunch as it
    // is stored now, not as the question found it: the day moves and the
    // hours just saved stay.
    await cdp.type(ASK_INPUT, 'change: | +1');
    await cdp.pressEnter();
    await cdp.waitUntil(stepIs, '1 of 1');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-changed"]') === 'Changed: day');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-block"][data-draft-start="15:00"]'));
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((row) => row.id === 'evt-lunch-anna'),
      )
      .toMatchObject({ endUtc: dayAt(1, 16), startUtc: dayAt(1, 15) });
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await cdp.waitUntil(answered, 4);

    // An answer that lists several is no one entry to act on: the thread says so, nothing opens.
    await cdp.type(ASK_INPUT, '| | list');
    await cdp.pressEnter();
    await cdp.waitUntil(answered, 5);
    expect((await cdp.evaluate(rowTitles)).length).toBeGreaterThan(1);
    await cdp.type(ASK_INPUT, 'new: | +1');
    await cdp.pressEnter();
    await cdp.waitUntil(answered, 6);
    expect(
      await cdp.evaluate(($) => $.all('[data-testid="ask-failed"]').at(-1)?.textContent ?? ''),
    ).toBe('Several were found. Ask for the last or the next one, then say what to do with it.');
    expect(await cdp.evaluate(panelKind)).toBe('search');
    // The search again, for the next test.
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
  });

  it('keeps the copy of a private event private, and asks before an Apple calendar drops the mark', async () => {
    const { cdp } = app;
    /** The clinic visits stored: the seeded one and what its copies wrote on Google. */
    const visits = async () =>
      (await readEvents(app.userDataDir)).filter((row) => row.title === 'Clinic visit');
    const question = ($: PageKit) => $.text('[data-testid="move-confirm"] p');
    /** The visits on a day of the grid that only the Apple calendar has: its events are never stored. */
    const onlyOnApple = ($: PageKit, day: string, stored: ReadonlyArray<string>) =>
      $.all(`[data-day="${day}"] [data-testid^="timed-event-"][title^="Clinic visit"]`).filter(
        (block) => !stored.includes((block.dataset.testid ?? '').replace('timed-event-', '')),
      ).length;
    const pickCalendar = (key: string) =>
      cdp.evaluate(($, wanted: string) => $.setValue('select[aria-label="Calendar"]', wanted), key);
    const calendarLocked = ($: PageKit) =>
      $.el('select[aria-label="Calendar"]')?.matches(':disabled') ?? false;
    /** Another visit `days` from now as a draft, sent to the Apple calendar by hand, Save pressed. */
    const planOnApple = async (days: number) => {
      const before = await visits();
      await cdp.type(ASK_INPUT, `new: | +${String(days)}`);
      await cdp.pressEnter();
      await cdp.waitUntil(stepIs, '2 of 2');
      await cdp.showEditorView('form');
      await pickCalendar(`${APPLE_CALENDAR_ACCOUNT_ID}:ek-home`);
      await cdp.clickButtonWithText('Save');
      expect(await cdp.waitForValue(question)).toBe(
        'Saving this event in an Apple calendar drops the “Private” mark it was copied with.',
      );
      expect(await visits()).toEqual(before);
      return before.map((row) => row.id);
    };

    await askAfresh('clinic | | latest');
    const seeded = await planOnApple(7);
    // Words said meanwhile stay in the field: their answer could land as the question is answered.
    await cdp.showEditorView('assistant');
    const position = await cdp.evaluate(($) => $.text('[data-testid="step-position"]'));
    await cdp.type('[data-testid="quick-add-input"]', '| +9');
    await cdp.pressEnter();
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'Answer the question first, then send it again.',
    );
    expect(await cdp.evaluate(($) => $.text('[data-testid="step-position"]'))).toBe(position);
    // Back in the form, a Google calendar still has the mark to keep.
    await cdp.showEditorView('form');
    await cdp.clickButtonWithText('Keep editing');
    await cdp.waitUntil(($) => !$.has('[data-testid="move-confirm"]'));
    // A to-do holds no mark either: the switch names it before it is gone.
    await cdp.clickTestId('mode-task');
    expect(await cdp.waitForValue(question)).toBe(
      'Switching to a task drops the time and the “Private” mark.',
    );
    expect(await cdp.evaluate(calendarLocked)).toBe(true);
    await cdp.clickTestId('move-confirm-no');
    await cdp.waitUntil(($) => !$.has('[data-testid="move-confirm"]'));
    // The calendar picked under Save's question is the one saved to, mark and all.
    await cdp.clickButtonWithText('Save');
    await cdp.waitForValue(question);
    expect(await cdp.evaluate(calendarLocked)).toBe(false);
    await pickCalendar('acc-e2e:cal-work');
    await cdp.clickButtonWithText('Save anyway');
    await expect
      .poll(async () => (await visits()).filter((row) => !seeded.includes(row.id)))
      .toMatchObject([{ calendarId: 'cal-work', startUtc: dayAt(7, 16), visibility: 'private' }]);
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    // Asked before anything was written: that day shows the Google copy, and none of Apple's.
    const google = (await visits()).map((row) => row.id);
    const [copied = ''] = google.filter((id) => !seeded.includes(id));
    await cdp.waitUntil(($, id: string) => $.has(`[data-testid="timed-event-${id}"]`), copied);
    expect(await cdp.evaluate(onlyOnApple, utcDay(7), google)).toBe(0);

    // Saved anyway, the next one is the Apple calendar's: on the grid, and not stored for Google.
    const stored = await planOnApple(8);
    const already = await cdp.evaluate(onlyOnApple, utcDay(8), stored);
    await cdp.clickButtonWithText('Save anyway');
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"]'));
    await expect.poll(() => cdp.evaluate(onlyOnApple, utcDay(8), stored)).toBe(already + 1);
    expect((await visits()).map((row) => row.id)).toEqual(stored);
    // The search again, for the next test.
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
  });

  it('keeps the thread when the search asked for over an editor is turned down', async () => {
    const { cdp } = app;
    await askAfresh('lunch | | next');
    const row = await cdp.locate('[data-testid="ask-answer"] [data-search-result]');
    await cdp.click(row.x, row.y);
    await cdp.clickTestId('inspector-edit');
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'Edit event');
    await cdp.evaluate(($) => $.setValue('input[placeholder="Title"]', 'Lunch, changed'));
    await cdp.clickTestId('search-toggle');
    await cdp.answerDiscard(false);
    // Closed on its own terms, the editor leads back to the thread it came from.
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(($) => $.has('[data-testid="ask-panel"], [data-testid="search-panel"]'));
    expect(await cdp.evaluate(($) => $.has('[data-testid="ask-panel"]'))).toBe(true);
    await cdp.waitUntil(answered, 1);
    // Back in the search's field, where the next test starts.
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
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

  it('sends nothing dictated once Escape left the thread while it was still read', async () => {
    const { cdp } = app;
    // A failed attempt leaves the editor open, which ⌘F does not take away.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!(await cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        break;
      }
      await cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await askAfresh('lunch | | next');
    // An entry to act on: without one, the words would open nothing anyway.
    expect(
      await cdp.evaluate(($) => $.count('[data-testid="ask-answer"] [data-search-result]')),
    ).toBe(1);
    await cdp.clickTestId('ask-mic');
    // An act on the lunch, said whole; the microphone is pressed before its pause ends.
    await cdp.waitUntil(($) => $.text('[data-testid="ask-pending"]').includes('change: | +1'));
    await cdp.clickTestId('ask-mic');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="ask-mic"]')?.getAttribute('aria-pressed') !== 'true',
    );
    // Off while the words are read: held then, it would look like listening and hear nothing.
    expect(await cdp.evaluate(($) => $.el('[data-testid="ask-mic"]')?.matches(':disabled'))).toBe(
      true,
    );
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-panel"]'));
    // Past the reading: its words opened the lunch in the editor, over the search.
    await new Promise((resolve) => setTimeout(resolve, READ_MS + 1000));
    expect(await cdp.evaluate(panelKind)).toBe('search');
    expect(await cdp.evaluate(($) => $.has('[data-testid="search-panel"]'))).toBe(true);
  });
});
