import {
  Account,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

// A double click in the calendar acts once. The first click can put
// something else under the pointer (the panel narrows the days, a ticked
// to-do moves down, a day of the month opens), and the second one must
// not press that. 1100 px, where the panel leaves the days half as wide.
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
/** This week's Thursday: with the panel open another day is where it was. */
const thursday = today.add({ days: 4 - today.dayOfWeek });
const at = (day: Temporal.PlainDate, hour: number): number =>
  day.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ }).epochMilliseconds;

const task = (id: string, title: string, dueDate?: Temporal.PlainDate) =>
  TaskRecord.make({
    accountId: 'acc-e2e',
    ...(dueDate ? { dueDate: dueDate.toString() } : {}),
    id,
    listId: 'list-e2e',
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
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#4285f4',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: TZ,
    }),
  ],
  // One on each day, so whichever day comes under the pointer has one there.
  events: Array.from({ length: 7 }, (_, index) => {
    const day = thursday.add({ days: index - 3 });
    return EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: at(day, 11),
      etag: '"1"',
      id: `evt-${String(index)}`,
      isAllDay: false,
      startTimeZone: TZ,
      startUtc: at(day, 10),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: `Meeting ${day.toString()}`,
      updatedAt: 1,
    });
  }),
  taskLists: [
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-e2e',
      isVisible: true,
      provider: 'google',
      title: 'My Tasks',
    }),
  ],
  tasks: [
    // One late and one undated: each a chip of its own, above today's.
    task('task-late', 'Late', today.subtract({ days: 1 })),
    task('task-undated', 'Undated'),
    task('task-water', 'Water plants', today),
  ],
};
const MEETING = `[data-testid="week-grid"] [title^="Meeting ${thursday.toString()}"]`;

describe('A double click in the calendar', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ }, window: { height: 900, width: 1100 } });
    // The days jump to their new width: the second click finds them there.
    await app.cdp.reducedMotion('reduce');
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app?.dump(context.task.name);
    }
    if (await app.cdp.evaluate(($) => $.has('[data-testid="panel"]'))) {
      await app.cdp.pressEscape();
      await app.cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
    }
  });

  const press = async (x: number, y: number, count: number) => {
    await app.cdp.mouse('mousePressed', x, y, count);
    await app.cdp.mouse('mouseReleased', x, y, count);
  };
  /** The day under a point, by its column in the grid or its cell in the month. */
  const dayAt = (point: { readonly x: number; readonly y: number }) =>
    app.cdp.evaluate(
      (_$, { x, y }: { x: number; y: number }) =>
        document
          .elementsFromPoint(x, y)
          .map((element) => element.closest('[data-day]')?.getAttribute('data-day'))
          .find(Boolean) ?? null,
      { x: point.x, y: point.y },
    );
  const panelKind = () =>
    app.cdp.evaluate(($) => $.el('[data-testid="panel"]')?.getAttribute('data-panel-kind') ?? null);
  const formDate = () => app.cdp.evaluate(($) => $.value('input[aria-label="Date"]'));
  /** Clicks once, waits for the panel to take its place, and clicks again where the pointer is. */
  const doubleClickPastPanel = async (point: { readonly x: number; readonly y: number }) => {
    await press(point.x, point.y, 1);
    await app.cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    await expect.poll(() => dayAt(point)).not.toBe(thursday.toString());
    await press(point.x, point.y, 2);
    await app.cdp.waitUntilRendered(() => true);
  };

  /**
   * The middle and foot of what is on screen, left where it is. `locate`
   * scrolls to the middle, and the month then settles back onto a week,
   * out from under the pointer.
   */
  const place = async (selector: string) => {
    await app.cdp.waitUntil(($, wanted: string) => $.has(wanted), selector);
    return app.cdp.evaluate(($, wanted: string) => {
      const { bottom, height, left, width } = $.el(wanted)!.getBoundingClientRect();
      return { foot: bottom - 6, x: left + width / 2, y: bottom - height / 2 };
    }, selector);
  };

  it('opens the event that was clicked, not the one that comes up there', async () => {
    const { cdp } = app;
    await doubleClickPastPanel(await cdp.locate(MEETING));
    expect(await panelKind()).toBe('inspector');
    expect(await cdp.evaluate(($) => $.text('[data-testid="inspector-title"]'))).toBe(
      `Meeting ${thursday.toString()}`,
    );
  });

  it('makes the new event on the day that was clicked, in the hours and in the all-day row', async () => {
    const { cdp } = app;
    const meeting = await cdp.locate(MEETING);
    await doubleClickPastPanel({ x: meeting.x, y: meeting.y + 100 });
    expect(await formDate()).toBe(thursday.toString());
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));

    const lane = await cdp.evaluate(($) => {
      const box = $.el('[data-testid="all-day-space"]')!.getBoundingClientRect();
      return box.bottom - 4;
    });
    const again = await cdp.locate(MEETING);
    await press(again.x, lane, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    await expect.poll(() => dayAt(again)).not.toBe(thursday.toString());
    await press(again.x, lane, 2);
    await cdp.waitUntilRendered(() => true);
    expect(await formDate()).toBe(thursday.toString());
  });

  it('makes an all-day event of a press let go below the all-day row', async () => {
    const { cdp } = app;
    const { x, y } = await cdp.locate(MEETING);
    const foot = await cdp.evaluate(
      ($) => $.el('[data-testid="all-day-space"]')!.getBoundingClientRect().bottom - 4,
    );
    await cdp.mouse('mousePressed', x, foot, 1);
    await cdp.mouse('mouseMoved', x + 1, y + 100, 1);
    await cdp.mouse('mouseReleased', x + 1, y + 100, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    expect(await formDate()).toBe(thursday.toString());
  });

  // Behind another app, macOS spends the first click on the window: the page hears the second alone.
  it('counts the second click when the first only brought the window forward', async () => {
    const { cdp } = app;
    const forward = () => cdp.evaluate(() => void window.dispatchEvent(new Event('blur')));
    const { x, y } = await cdp.locate(MEETING);
    await forward();
    await press(x, y, 2);
    await cdp.waitUntil(($) => $.has('[data-testid="inspector-title"]'));
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
    await forward();
    await press(x, y + 100, 2);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    expect(await formDate()).toBe(thursday.toString());
  });

  it('makes nothing of a press that slides off a checkbox after a double click in the row', async () => {
    const { cdp } = app;
    const { x } = await cdp.locate(MEETING);
    const foot = await cdp.evaluate(
      ($) => $.el('[data-testid="all-day-space"]')!.getBoundingClientRect().bottom - 4,
    );
    await press(x, foot, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    await press(x, foot, 2);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
    const box = await cdp.locate('[data-testid="all-day-lane"] [aria-label="Complete task Late"]');
    await cdp.mouse('mousePressed', box.x, box.y, 1);
    await cdp.mouse('mouseMoved', box.x, foot, 1);
    await cdp.mouse('mouseReleased', box.x, foot, 1);
    await cdp.waitUntilRendered(() => true);
    expect(await panelKind()).toBeNull();
  });

  it('still drags what its second press holds', async () => {
    const { cdp } = app;
    const title = () =>
      cdp.evaluate(($, block: string) => $.el(block)?.getAttribute('title'), MEETING);
    const before = await title();
    const { x, y } = await cdp.locate(MEETING);
    await press(x, y, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="inspector-title"]'));
    const block = await cdp.locate(MEETING);
    await cdp.mouse('mousePressed', block.x, block.y, 2);
    await cdp.mouse('mouseMoved', block.x, block.y + 48, 2);
    await cdp.mouse('mouseReleased', block.x, block.y + 48, 2);
    await expect.poll(title).not.toBe(before);
  });

  // VoiceOver clicks without a press. The click before it, on a to-do, never reached a day.
  it('makes a new event for a click without a press, after one on a to-do', async () => {
    const { cdp } = app;
    await cdp.clickTestId('all-day-task-task-water');
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
    await cdp.evaluate(($, day: string) => {
      $.el(day)!.click();
    }, `[data-testid="week-grid"] [role="button"][data-day="${thursday.toString()}"]`);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
    expect(await formDate()).toBe(thursday.toString());
  });

  it('opens a day of the month and nothing on it', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-month');
    // The foot of the cell, below its event: in the day view the same point is in the hours.
    const { foot: y, x } = await place(
      `[data-testid="month-grid"] [data-day="${thursday.toString()}"]`,
    );
    await press(x, y, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="week-grid"]'));
    await press(x, y, 2);
    await cdp.waitUntilRendered(() => true);
    expect(await panelKind()).toBeNull();
    // A click of its own opens what is there.
    await press(x, y, 1);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
  });

  it.each([
    ['all-day row', 'view-week', '[data-testid="all-day-lane"]'],
    ['month', 'view-month', '[data-testid="month-grid"]'],
  ])('ticks one to-do in the %s, not the one that comes up there', async (_, view, root) => {
    const { cdp } = app;
    await cdp.clickTestId(view);
    const box = (label: string) => `${root} [aria-label="${label}"]`;
    const { x, y } = await place(box('Complete task Late'));
    await press(x, y, 1);
    await cdp.waitUntil(
      (_$, point: { x: number; y: number }) =>
        document
          .elementFromPoint(point.x, point.y)
          ?.closest('button')
          ?.getAttribute('aria-label') === 'Complete task Undated',
      { x, y },
    );
    await press(x, y, 2);
    // Late is opened again, wherever it is now: by then the second click has shown what it did.
    await cdp.evaluate(($, done: string) => {
      $.el(done)!.click();
    }, box('Reopen task Late'));
    await cdp.waitUntil(($, open: string) => $.has(open), box('Complete task Late'));
    expect(await cdp.evaluate(($, open: string) => $.has(open), box('Complete task Undated'))).toBe(
      true,
    );
  });
});

describe('A double click on a list of to-dos', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(
      {
        ...seed,
        events: [],
        tasks: [1, 2, 3].map((n) =>
          task(`late-${String(n)}`, `Late ${String(n)}`, today.subtract({ days: n })),
        ),
      },
      { env: { TZ }, window: { height: 900, width: 1440 } },
    );
    await app.cdp.reducedMotion('reduce');
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app?.dump(context.task.name);
    }
  });

  const again = async (selector: string) => {
    const { x, y } = await app.cdp.locate(selector);
    await app.cdp.mouse('mousePressed', x, y, 2);
    await app.cdp.mouse('mouseReleased', x, y, 2);
  };

  it('leaves the folded list open when the second click lands on a row', async () => {
    const { cdp } = app;
    const list = '[data-testid="all-day-fold-list-overdue"]';
    await cdp.clickTestId('all-day-fold-overdue');
    await cdp.waitUntil(($, open: string) => $.has(open), list);
    const box = await cdp.locate(`${list} [aria-label="Mark done: Late 1"]`);
    await cdp.click(box.x, box.y);
    await cdp.waitUntil(($, done: string) => $.has(done), `${list} [aria-label="Reopen: Late 1"]`);
    await again(`${list} [data-testid="fold-task-late-1"] [data-row-title]`);
    await cdp.waitUntilRendered(() => true);
    expect(
      await cdp.evaluate(($, open: string) => [$.has(open), $.has('[data-testid="editor"]')], list),
    ).toEqual([true, false]);
    await cdp.pressEscape();
    await cdp.waitUntil(($, open: string) => !$.has(open), list);
  });

  it('counts the second click in the task list when the first only brought the window forward', async () => {
    const { cdp } = app;
    await cdp.showRail();
    const row = await cdp.locate('[data-testid="panel-task-late-2"] [data-row-title]');
    await cdp.evaluate(() => void window.dispatchEvent(new Event('blur')));
    await cdp.mouse('mousePressed', row.x, row.y, 2);
    await cdp.mouse('mouseReleased', row.x, row.y, 2);
    await cdp.waitUntil(($) => $.has('[data-testid="panel"]'));
  });
});
