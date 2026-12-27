import {
  Account,
  Attendee,
  CalendarInfo,
  EventRecord,
  searchDateLabel,
  TaskListInfo,
  TaskRecord,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';
import type { PageKit } from './page.ts';

// Search filters as tokens in the field: the rows that offer to turn typed
// words into one (a person or place the events hold, a calendar or list by
// name, the days a date in the words names), a token edited in its
// popover, and the filters only "+ Filter" sets (events or tasks, all-day
// or timed). The app runs in UTC (TZ) and every day here is a UTC day —
// the seeds, the due dates and the dates typed into the filter — so one
// basis holds at any hour.
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const dayAt = (days: number, hour: number): number => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour) + days * DAY_MS;
};
/** The UTC day `days` from today, as `YYYY-MM-DD`. */
const utcDay = (days: number): string => new Date(dayAt(days, 12)).toISOString().slice(0, 10);

const calendar = (overrides: Partial<CalendarInfo>) =>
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
    ...overrides,
  });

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

const list = (id: string, title: string) =>
  TaskListInfo.make({ accountId: 'acc-e2e', id, isVisible: true, provider: 'google', title });

const task = (id: string, title: string, listId: string, due: number) =>
  TaskRecord.make({
    accountId: 'acc-e2e',
    dueDate: utcDay(due),
    id,
    listId,
    provider: 'google',
    status: 'needsAction',
    title,
    updatedAt: 1,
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
  ],
  calendars: [calendar({}), calendar({ id: 'cal-family', isPrimary: false, summary: 'Family' })],
  events: [
    // Weekly from three weeks back: tomorrow ahead, six days ago behind.
    event('evt-standup', 'Harbour standup', dayAt(-20, 9), { recurrence: ['RRULE:FREQ=WEEKLY'] }),
    event('evt-planning', 'Harbour planning', dayAt(2, 17), { location: 'Café Hafen\nKai 5' }),
    event('evt-retro', 'Harbour retro', dayAt(-10, 10)),
    event('evt-walk', 'Harbour walk', dayAt(3, 12), {
      attendees: [
        Attendee.make({
          displayName: 'Anna Example',
          email: 'anna@example.com',
          responseStatus: 'accepted',
        }),
      ],
      calendarId: 'cal-family',
    }),
    event('evt-festival', 'Harbour festival', dayAt(4, 0), {
      endDate: utcDay(5),
      endUtc: dayAt(5, 0),
      isAllDay: true,
      startDate: utcDay(4),
      startTimeZone: undefined,
    }),
  ],
  taskLists: [list('list-errands', 'Errands'), list('list-groceries', 'Groceries')],
  tasks: [
    task('task-checklist', 'Harbour checklist', 'list-errands', 1),
    task('task-fish', 'Harbour fish', 'list-groceries', 2),
  ],
};

const INPUT = '[data-testid="search-input"]';
const settled = ($: PageKit) =>
  $.el('[data-testid="search-results"]')?.getAttribute('aria-busy') === 'false';
const fieldIs = ($: PageKit, input: string, text: string) => $.value(input) === text;
/** The tokens in the field, by their labels. */
const tokens = ($: PageKit) =>
  $.all('[data-testid="search-token"]').map((token) => token.firstElementChild!.textContent);
/** The offers under the field: kind, then the row's text. */
const offers = ($: PageKit) =>
  $.all('[data-testid="search-suggestion"]').map(
    (row) => `${row.dataset.kind ?? ''}: ${row.textContent}`,
  );
const groupShown = ($: PageKit, group: string) => $.has(`[data-testid="search-group-${group}"]`);
const testIdFocused = () => (document.activeElement as HTMLElement | null)?.dataset.testid;

describe('Search filters', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ: 'UTC' }, model: 'fixture' });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const titles = (group: 'past' | 'tasks' | 'upcoming') =>
    app.cdp.evaluate(
      ($, shown: string) =>
        $.all(`[data-testid="search-group-${shown}"] [data-testid="search-title"]`).map(
          (title) => title.textContent,
        ),
      group,
    );

  /** Waits until a group lists this many rows: the results of the latest query. */
  const groupCount = async (group: 'past' | 'tasks' | 'upcoming', count: number) => {
    await app.cdp.waitUntil(settled);
    await app.cdp.waitUntil(
      ($, shown: string, want: number) =>
        $.count(`[data-testid="search-group-${shown}"] [data-testid="search-title"]`) === want,
      group,
      count,
    );
  };

  /** Types over the field; waits for the words to be in it. */
  const typeOver = async (text: string) => {
    const { cdp } = app;
    await cdp.evaluate(($, input: string) => $.el<HTMLInputElement>(input)!.select(), INPUT);
    await cdp.type(INPUT, text);
    await cdp.waitUntil(fieldIs, INPUT, text);
  };

  /** Clear: no words, no tokens. */
  const clear = async () => {
    const { cdp } = app;
    await cdp.clickTestId('search-clear');
    await cdp.waitUntil(
      ($) => $.has('[data-testid="search-hint"]') && $.count('[data-testid="search-token"]') === 0,
    );
  };

  it('offers the people and places the events hold, and takes one as a token', async () => {
    const { cdp } = app;
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($) => $.has('[data-testid="search-input"]'));
    await typeOver('harbour ann');
    // A guest the index found, with how many events hold them.
    await cdp.waitUntil(($) => $.has('[data-testid="search-suggestion"][data-kind="person"]'));
    expect(await cdp.evaluate(offers)).toEqual(['person: Anna ExamplePerson · 1 event⇥']);
    await cdp.clickTestId('search-suggestion');
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-people-anna@example.com"]'));
    // Its words leave the field; the rest stay, to type on.
    await cdp.waitUntil(fieldIs, INPUT, 'harbour ');
    expect(await cdp.evaluate(tokens)).toEqual(['with Anna Example']);
    await groupCount('upcoming', 1);
    expect(await titles('upcoming')).toEqual(['Harbour walk']);
    // A person leaves tasks out.
    expect(await cdp.evaluate(groupShown, 'tasks')).toBe(false);

    // × takes the token away; a place, taken with ⇥.
    await cdp.evaluate(($) =>
      $.el('[data-testid="search-chip-people-anna@example.com"]')!
        .parentElement!.querySelector<HTMLElement>('[data-testid="search-chip-remove"]')!
        .click(),
    );
    await cdp.waitUntil(($) => $.count('[data-testid="search-token"]') === 0);
    await typeOver('harbour caf');
    await cdp.waitUntil(($) => $.has('[data-testid="search-suggestion"][data-kind="place"]'));
    expect(await cdp.evaluate(offers)).toEqual(['place: Café HafenPlace · 1 event⇥']);
    await cdp.pressTab();
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-location"]'));
    await cdp.waitUntil(fieldIs, INPUT, 'harbour ');
    expect(await cdp.evaluate(tokens)).toEqual(['in Café Hafen']);
    await groupCount('upcoming', 1);
    expect(await titles('upcoming')).toEqual(['Harbour planning']);
    expect(await cdp.evaluate(groupShown, 'tasks')).toBe(false);

    // Its popover shows the place's two lines as one, and finds the event by a part of that.
    await cdp.clickTestId('search-chip-location');
    const PLACE = '[data-testid="search-filter-location"]';
    await cdp.waitUntil(fieldIs, PLACE, 'Café Hafen Kai 5');
    await cdp.evaluate(($, field: string) => $.setValue(field, 'Café Hafen Kai'), PLACE);
    await cdp.waitUntil(fieldIs, PLACE, 'Café Hafen Kai');
    expect(await cdp.evaluate(tokens)).toEqual(['in Café Hafen Kai']);
    await groupCount('upcoming', 1);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[aria-label="Edit filter"]'));
    await clear();
  });

  it('offers calendars and lists by name; a token’s popover edits it', async () => {
    const { cdp } = app;
    await typeOver('harbour fam');
    await cdp.waitUntil(($) => $.has('[data-testid="search-suggestion"]'));
    expect(await cdp.evaluate(offers)).toEqual(['calendar: FamilyCalendar⇥']);
    await cdp.clickTestId('search-suggestion');
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-calendar-acc-e2e:cal-family"]'));
    await groupCount('upcoming', 1);
    expect(await titles('upcoming')).toEqual(['Harbour walk']);
    // A calendar leaves tasks out.
    expect(await cdp.evaluate(groupShown, 'tasks')).toBe(false);

    // The token opens its popover: Work beside Family.
    await cdp.clickTestId('search-chip-calendar-acc-e2e:cal-family');
    await cdp.clickTestId('search-filter-calendar-acc-e2e:cal-work');
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-calendar-acc-e2e:cal-work"]'));
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[aria-label="Edit filter"]'));
    expect(await cdp.evaluate(($) => $.el('[data-testid="panel"]')?.dataset.panelKind)).toBe(
      'search',
    );
    expect(await cdp.evaluate(tokens)).toEqual(['Family', 'Work']);
    await groupCount('upcoming', 4);
    expect(await titles('upcoming')).toEqual([
      'Harbour standup',
      'Harbour planning',
      'Harbour walk',
      'Harbour festival',
    ]);
    expect(await titles('past')).toEqual(['Harbour retro']);
    await clear();

    // A list: its tasks only.
    await typeOver('harbour groc');
    await cdp.waitUntil(($) => $.has('[data-testid="search-suggestion"]'));
    expect(await cdp.evaluate(offers)).toEqual(['list: GroceriesList⇥']);
    await cdp.clickTestId('search-suggestion');
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-list-acc-e2e:list-groceries"]'));
    await groupCount('tasks', 1);
    expect(await titles('tasks')).toEqual(['Harbour fish']);
    expect(await cdp.evaluate(groupShown, 'upcoming')).toBe(false);
    expect(await cdp.evaluate(groupShown, 'past')).toBe(false);
    await clear();
  });

  it('sets events or tasks and all-day or timed by hand, under "+ Filter"', async () => {
    const { cdp } = app;
    await typeOver('harbour');
    await cdp.clickTestId('search-add-filter');
    await cdp.clickTestId('search-add-kind');
    await cdp.clickTestId('search-filter-kind-task');
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-kind"]'));
    expect(await cdp.evaluate(tokens)).toEqual(['Tasks only']);
    await groupCount('tasks', 2);
    expect(await titles('tasks')).toEqual(['Harbour checklist', 'Harbour fish']);
    expect(await cdp.evaluate(groupShown, 'upcoming')).toBe(false);

    // Its token edits it: events instead.
    await cdp.clickTestId('search-chip-kind');
    await cdp.clickTestId('search-filter-kind-event');
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.text('[data-testid="search-chip-kind"]') === 'Events only');
    await groupCount('upcoming', 4);
    expect(await cdp.evaluate(groupShown, 'tasks')).toBe(false);

    // All-day events only.
    await cdp.clickTestId('search-add-filter');
    await cdp.clickTestId('search-add-allDay');
    await cdp.clickTestId('search-filter-allday-allDay');
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-allDay"]'));
    expect(await cdp.evaluate(tokens)).toEqual(['Events only', 'All-day']);
    await groupCount('upcoming', 1);
    expect(await titles('upcoming')).toEqual(['Harbour festival']);
    expect(await cdp.evaluate(groupShown, 'past')).toBe(false);
    await clear();
  });

  it('reads the days typed words name as a date token, and edits them in its popover', async () => {
    const { cdp } = app;
    const typed = searchDateLabel(utcDay(-14), utcDay(0), utcDay(0))!;
    await typeOver('harbour past 15 days');
    await cdp.waitUntil(($) => $.has('[data-testid="search-suggestion"][data-kind="dates"]'));
    expect(await cdp.evaluate(offers)).toEqual([`dates: ${typed}Dates⇥`]);
    await cdp.pressTab();
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-dates"]'));
    await cdp.waitUntil(fieldIs, INPUT, 'harbour ');
    expect(await cdp.evaluate(tokens)).toEqual([typed]);
    // Six days ago's standup and the retro; nothing ahead, no task due in the days.
    await groupCount('past', 2);
    expect(await titles('past')).toEqual(['Harbour standup', 'Harbour retro']);
    expect(await cdp.evaluate(groupShown, 'upcoming')).toBe(false);
    expect(await cdp.evaluate(groupShown, 'tasks')).toBe(false);

    // The token's popover: From takes the focus, as Place and People focus their field.
    await cdp.clickTestId('search-chip-dates');
    await cdp.waitUntil(
      () =>
        (document.activeElement?.closest('[role="dialog"]')
          ? (document.activeElement as HTMLElement).dataset.testid
          : 'outside') === 'search-filter-from',
    );
    const setDate = (testId: string, value: string) =>
      cdp.evaluate(
        ($, id: string, date: string) => $.setValue(`[data-testid="${id}"]`, date),
        testId,
        value,
      );
    await setDate('search-filter-to', utcDay(2));
    await setDate('search-filter-from', utcDay(1));

    // Tab steps through each date field's segments as Chromium does, and
    // wraps from To's last one to From — never out to the page behind.
    const focused = () =>
      document.activeElement?.closest('[role="dialog"]')
        ? (document.activeElement as HTMLElement).dataset.testid
        : 'outside';
    const press = async (shift: boolean) => {
      const seen: Array<string | undefined> = [];
      for (let count = 0; count < 16; count += 1) {
        await cdp.pressTab(shift);
        seen.push(await cdp.evaluate(focused));
      }
      expect(
        seen.filter((field) => field !== 'search-filter-from' && field !== 'search-filter-to'),
      ).toEqual([]);
      // How many presses in a row each field kept, the partial first and last runs left out.
      const runs: Array<{ field: string | undefined; length: number }> = [];
      for (const field of seen) {
        if (runs.at(-1)?.field === field) {
          runs.at(-1)!.length += 1;
        } else {
          runs.push({ field, length: 1 });
        }
      }
      return runs.slice(1, -1);
    };
    const forward = await press(false);
    // Month, day, year, and the picker button: the same count in each field.
    expect(forward.length).toBeGreaterThanOrEqual(2);
    const stops = forward[0]!.length;
    expect(stops).toBeGreaterThanOrEqual(3);
    expect(forward.map((run) => run.length)).toEqual(forward.map(() => stops));
    // Back through From's segments too. Shift+Tab wraps onto To's first
    // segment, not its last (script focus cannot pick one), so To's runs
    // are short.
    const backFrom = (await press(true)).filter((run) => run.field === 'search-filter-from');
    expect(backFrom.length).toBeGreaterThanOrEqual(1);
    expect(backFrom.map((run) => run.length)).toEqual(backFrom.map(() => stops));

    await cdp.pressEscape();
    // Focus is back on the token, which opened the popover.
    await cdp.waitUntil(($) => !$.has('[aria-label="Edit filter"]'));
    expect(await cdp.evaluate(testIdFocused)).toBe('search-chip-dates');
    // Tomorrow's standup and the day after's planning; the tasks due on those days.
    await groupCount('upcoming', 2);
    expect(await titles('upcoming')).toEqual(['Harbour standup', 'Harbour planning']);
    expect(await titles('tasks')).toEqual(['Harbour checklist', 'Harbour fish']);
    expect(await cdp.evaluate(tokens)).toEqual([searchDateLabel(utcDay(1), utcDay(2), utcDay(0))]);
  });

  it('takes a place of two words, a name typed twice and a year of four digits by hand', async () => {
    const { cdp } = app;
    const add = async (field: 'dates' | 'location' | 'people') => {
      await cdp.clickTestId('search-add-filter');
      await cdp.clickTestId(`search-add-${field}`);
    };
    /** Closes the popover and takes its one token away. */
    const drop = async () => {
      await cdp.pressEscape();
      await cdp.waitUntil(($) => !$.has('[aria-label="Edit filter"]'));
      await clear();
    };
    /** Typed key by key, as the field takes it: each one is drawn back before the next. */
    const typeKeys = async (testId: string, text: string) => {
      const field = `[data-testid="${testId}"]`;
      await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), field);
      for (const key of text) {
        await cdp.send('Input.insertText', { text: key });
      }
      await cdp.waitUntil(fieldIs, field, text);
    };

    // Whatever an earlier test or try left open or set goes first.
    if (await cdp.evaluate(($) => $.has('[aria-label="Edit filter"]'))) {
      await cdp.pressEscape();
      await cdp.waitUntil(($) => !$.has('[aria-label="Edit filter"]'));
    }
    if (await cdp.evaluate(($) => $.has('[data-testid="search-clear"]'))) {
      await clear();
    }
    await add('location');
    await typeKeys('search-filter-location', 'Café Hafen');
    await groupCount('upcoming', 1);
    expect(await cdp.evaluate(tokens)).toEqual(['in Café Hafen']);
    await drop();

    // Anna named twice is one token.
    await add('people');
    await typeKeys('search-filter-people', 'Anna, Anna');
    expect(await cdp.evaluate(tokens)).toEqual(['with Anna']);
    await drop();

    // The year stops at four digits; a fifth made a date nothing here could read.
    await add('dates');
    await cdp.waitUntil(
      ($) => document.activeElement === $.el('[data-testid="search-filter-from"]'),
    );
    for (const digit of '010120267') {
      const code = 48 + Number(digit);
      for (const type of ['keyDown', 'keyUp'] as const) {
        await cdp.send('Input.dispatchKeyEvent', {
          code: `Digit${digit}`,
          key: digit,
          type,
          windowsVirtualKeyCode: code,
          ...(type === 'keyDown' ? { text: digit } : {}),
        });
      }
    }
    await cdp.waitUntil(($) => $.has('[data-testid="search-chip-dates"]'));
    expect(
      await cdp.evaluate(
        ($) => $.el<HTMLInputElement>('[data-testid="search-filter-from"]')!.value,
      ),
    ).toMatch(/^\d{4}-01-01$/);
    await drop();
  });
});
