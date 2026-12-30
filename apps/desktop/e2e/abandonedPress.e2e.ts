import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  launchApp,
  readEvents,
  readPendingOps,
  readTasks,
  type RemindersFixture,
} from './harness.ts';

// A press on an item that ends some other way than by its own release:
// Escape, a page turned under the pointer, the item gone. It changes
// nothing, opens nothing and leaves nothing behind.
const TZ = 'Europe/Vienna';
const HOUR_HEIGHT = 48;
const today = Temporal.Now.plainDateISO(TZ);
const at = (hour: number): number =>
  today.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ }).toInstant()
    .epochMilliseconds;

const calendar = (id: string, summary: string, accessRole: 'owner' | 'reader') =>
  CalendarInfo.make({
    accessRole,
    accountId: 'acc-e2e',
    colorHex: '#4285f4',
    id,
    isPrimary: accessRole === 'owner',
    isVisible: true,
    provider: 'google',
    summary,
    timeZone: TZ,
  });
const event = (id: string, calendarId: string, title: string, hour: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId,
    endUtc: at(hour + 1),
    etag: '"1"',
    id,
    isAllDay: false,
    startTimeZone: TZ,
    startUtc: at(hour),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });
const task = (id: string, title: string, dueDate: Temporal.PlainDate) =>
  TaskRecord.make({
    accountId: 'acc-e2e',
    dueDate: dueDate.toString(),
    id,
    listId: 'list-e2e',
    provider: 'google',
    status: 'needsAction',
    title,
    updatedAt: 1,
  });

// Only a reminder can have a time: Google's to-dos have days.
const CALL = { dueDate: today.toString(), dueTime: '12:00', id: 'ek-call', title: 'Call the bank' };
const remindersFixture: RemindersFixture = {
  lists: [{ allowsModifications: true, colorHex: '#ff0000', id: 'ek-list', title: 'Reminders' }],
  reminders: [
    { ...CALL, alarms: [], completed: false, listId: 'ek-list', priority: 0, updatedAt: 1 },
  ],
};

const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      displayName: 'Apple Reminders',
      email: '',
      id: APPLE_REMINDERS_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: true,
    }),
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
  calendars: [calendar('cal-work', 'Work', 'owner'), calendar('cal-team', 'Team', 'reader')],
  events: [
    event('evt-plan', 'cal-work', 'Plan the week', 10),
    event('evt-shared', 'cal-team', 'Their review', 14),
  ],
  taskLists: [
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#ff0000',
      id: 'ek-list',
      isVisible: true,
      provider: 'apple',
      title: 'Reminders',
    }),
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-e2e',
      isVisible: true,
      provider: 'google',
      title: 'My Tasks',
    }),
  ],
  tasks: [
    TaskRecord.make({
      ...CALL,
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      listId: 'ek-list',
      provider: 'apple',
      status: 'needsAction',
      updatedAt: 1,
    }),
    task('task-water', 'Water plants', today),
    // Two late ones fold into one chip on today.
    task('task-late-1', 'Late 1', today.subtract({ days: 2 })),
    task('task-late-2', 'Late 2', today.subtract({ days: 1 })),
  ],
};
const PLAN = '[title^="Plan the week"]';
const SHARED = '[title^="Their review"]';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('A press on an item that is given up', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ }, reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    const { cdp } = app;
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
      // Escape lets go of an item a failed attempt left held.
      await cdp.pressEscape();
      await cdp.mouse('mouseReleased', 1, 1);
    }
    if (await cdp.evaluate(($) => $.has('[data-testid="editor"]'))) {
      await cdp.escapeOrDiscard();
      await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    }
    await cdp.clickTestId('view-week');
    await cdp.clickButtonWithText('Today');
  });

  const editorOpen = () => app.cdp.evaluate(($) => $.has('[data-testid="editor"]'));
  const startOf = async (id: string) =>
    (await readEvents(app.userDataDir)).find((stored) => stored.id === id)?.startUtc;
  /** Turns the page to the next day by the arrow key, an item still held. */
  const nextDay = async () => {
    const before = await app.cdp.evaluate(($) => $.text('h1'));
    await app.cdp.send('Input.dispatchKeyEvent', {
      code: 'ArrowRight',
      key: 'ArrowRight',
      type: 'rawKeyDown',
      windowsVirtualKeyCode: 39,
    });
    await app.cdp.waitUntil(($, title: string) => $.text('h1') !== title, before);
    // The columns slide to the new day.
    await pause(500);
  };

  it('opens no new event when Escape comes before the mouse moved', async () => {
    const { cdp } = app;
    const from = await cdp.locate(PLAN);
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', from.x, from.y);
    await pause(500);
    expect(await editorOpen()).toBe(false);
  });

  it('opens no new event when Escape ends a drag that a read-only event refused', async () => {
    const { cdp } = app;
    const from = await cdp.locate(SHARED);
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    await cdp.mouse('mouseMoved', from.x, from.y + 2 * HOUR_HEIGHT);
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', from.x, from.y + 2 * HOUR_HEIGHT);
    await pause(500);
    expect(await editorOpen()).toBe(false);
  });

  it('opens no new event when Escape comes before a slot was drawn', async () => {
    const { cdp } = app;
    // Just above the event: the free hour of its column.
    const event = await cdp.locate(PLAN);
    const at = { x: event.x, y: event.y - HOUR_HEIGHT / 2 };
    await cdp.mouse('mousePressed', at.x, at.y);
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', at.x, at.y);
    await pause(500);
    expect(await editorOpen()).toBe(false);
    // The next click there is a click again.
    await cdp.click(at.x, at.y);
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
  });

  it('takes the click after a slot press whose day left the page', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const event = await cdp.locate(PLAN);
    const at = { x: event.x, y: event.y - HOUR_HEIGHT / 2 };
    await cdp.mouse('mousePressed', at.x, at.y);
    await cdp.pressEscape();
    // Past the two days drawn off screen: the pressed column is gone, and
    // its release clicks nothing.
    for (let page = 0; page < 3; page += 1) {
      await nextDay();
    }
    await cdp.mouse('mouseReleased', at.x, at.y);
    await pause(300);
    expect(await editorOpen()).toBe(false);
    await cdp.click(at.x, at.y);
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
  });

  /** Presses the free hour above the event and draws a slot down from it, the button still down. */
  const drawSlot = async () => {
    const { cdp } = app;
    const event = await cdp.locate(PLAN);
    const from = { x: event.x, y: event.y - 2 * HOUR_HEIGHT };
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    await cdp.mouse('mouseMoved', from.x, from.y + HOUR_HEIGHT);
    await cdp.waitUntil(($) => $.has('[data-testid="slot-selection"]'));
    return { x: from.x, y: from.y + HOUR_HEIGHT };
  };

  it('makes no new event on a day the arrow key took off the screen', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const to = await drawSlot();
    await nextDay();
    await cdp.mouse('mouseReleased', to.x, to.y);
    await pause(500);
    expect(await editorOpen()).toBe(false);
    // The next click is a click again.
    await cdp.click(to.x, to.y);
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
  });

  it('keeps the open event open when Escape ends a slot being drawn', async () => {
    const { cdp } = app;
    const event = await cdp.locate(PLAN);
    await cdp.click(event.x, event.y);
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Plan the week');
    const to = await drawSlot();
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="slot-selection"]'));
    await cdp.mouse('mouseReleased', to.x, to.y);
    await pause(500);
    expect(await cdp.evaluate(($) => $.text('[data-testid="inspector-title"]'))).toBe(
      'Plan the week',
    );
    expect(await editorOpen()).toBe(false);
    // Nothing is being drawn now: Escape closes the event.
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
  });

  it('gives up a slot whose pointer capture is lost', async () => {
    const { cdp } = app;
    const to = await drawSlot();
    // As a second mouse moving mid-drag does; reported with the next move.
    await cdp.evaluate(($) => {
      const column = $.el('[data-testid="slot-selection"]')!.closest('[data-day]')!;
      for (let id = 0; id < 100; id += 1) {
        if (column.hasPointerCapture(id)) {
          column.releasePointerCapture(id);
        }
      }
    });
    await cdp.mouse('mouseMoved', to.x, to.y + 10);
    await cdp.waitUntil(($) => !$.has('[data-testid="slot-selection"]'));
    await cdp.mouse('mouseReleased', to.x, to.y + 10);
    await pause(500);
    expect(await editorOpen()).toBe(false);
  });

  /** Swipes the day view sideways by `days`, and waits until the wheel has gone quiet. */
  const swipe = async (days: number) => {
    const width = await app.cdp.evaluate(
      ($) => $.el('[data-testid="week-scroller"]')!.getBoundingClientRect().width,
    );
    await app.cdp.wheelBurst('[data-testid="week-scroller"]', {
      count: 12,
      deltaX: Math.round((width * days) / 12),
    });
    await pause(500);
  };

  // Past half a day the grid turns to the next one when the swipe ends,
  // past a whole one while it is still going.
  it.each([0.6, 1.2])('opens the pressed event after a swipe of %d days under it', async (days) => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const from = await cdp.locate(PLAN);
    const before = await cdp.evaluate(($) => $.text('h1'));
    await cdp.mouse('mousePressed', from.x, from.y);
    await swipe(days);
    await cdp.mouse('mouseReleased', from.x, from.y);
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Plan the week');
    await cdp.waitUntil(($, title: string) => $.text('h1') !== title, before);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
  });

  it('goes back to its day after a short swipe, though the opened event narrows the days', async () => {
    const { cdp } = app;
    // So narrow that the panel opens for the event, and at once: the days
    // are half as wide by the time the swipe ends.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 0,
      height: 768,
      mobile: false,
      width: 1024,
    });
    await cdp.reducedMotion('reduce');
    try {
      await cdp.clickTestId('view-day');
      await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
      const from = await cdp.locate(PLAN);
      const before = await cdp.evaluate(($) => $.text('h1'));
      await cdp.mouse('mousePressed', from.x, from.y);
      await swipe(0.4);
      await cdp.mouse('mouseReleased', from.x, from.y);
      await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Plan the week');
      await pause(500);
      expect(await cdp.evaluate(($) => $.text('h1'))).toBe(before);
      await cdp.pressEscape();
      await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      await cdp.reducedMotion();
    }
  });

  it('drags nothing once the page was turned under a still press', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const from = await cdp.locate(PLAN);
    await cdp.mouse('mousePressed', from.x, from.y);
    await nextDay();
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    await cdp.mouse('mouseMoved', from.x, from.y + 2 * HOUR_HEIGHT);
    await cdp.mouse('mouseReleased', from.x, from.y + 2 * HOUR_HEIGHT);
    await pause(800);
    expect(await startOf('evt-plan')).toBe(at(10));
    expect(await readPendingOps(app.userDataDir)).toEqual([]);
    expect(await editorOpen()).toBe(false);
  });

  it('changes nothing on a day the arrow key took off the screen', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const from = await cdp.locate(PLAN);
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    await cdp.mouse('mouseMoved', from.x, from.y + HOUR_HEIGHT);
    await nextDay();
    await cdp.mouse('mouseMoved', from.x, from.y + 2 * HOUR_HEIGHT);
    await cdp.mouse('mouseReleased', from.x, from.y + 2 * HOUR_HEIGHT);
    await pause(800);
    expect(await startOf('evt-plan')).toBe(at(10));
    expect(await readPendingOps(app.userDataDir)).toEqual([]);
    expect(await editorOpen()).toBe(false);
  });

  it('changes no timed to-do on a day the arrow key took off the screen', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const from = await cdp.locate('[data-testid="timed-task-ek-call"]', { avoid: 'button' });
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    await cdp.mouse('mouseMoved', from.x, from.y + HOUR_HEIGHT);
    await nextDay();
    await cdp.mouse('mouseMoved', from.x, from.y + 2 * HOUR_HEIGHT);
    await cdp.mouse('mouseReleased', from.x, from.y + 2 * HOUR_HEIGHT);
    // The first EventKit write after launch waits for the bridge to come up.
    await pause(2000);
    expect((await readTasks(app.userDataDir)).find(({ id }) => id === 'ek-call')?.dueTime).toBe(
      '12:00',
    );
  });

  it('opens no new event when a press on a checkbox slides off it', async () => {
    const { cdp } = app;
    const block = '[data-testid="timed-task-ek-call"]';
    const from = await cdp.locate(`${block} button`);
    const title = await cdp.locate(block, { avoid: 'button' });
    // Onto the to-do's own title, and past it onto the free grid.
    for (const to of [title, { x: from.x, y: from.y - HOUR_HEIGHT }]) {
      await cdp.mouse('mousePressed', from.x, from.y);
      await cdp.mouse('mouseMoved', to.x, to.y);
      await cdp.mouse('mouseReleased', to.x, to.y);
      await pause(500);
      expect(await editorOpen()).toBe(false);
    }
    // Nothing was ticked, and the next click on the grid is a click again.
    // The first EventKit write after launch waits for the bridge to come up.
    await pause(2000);
    expect((await readTasks(app.userDataDir)).find(({ id }) => id === 'ek-call')?.status).toBe(
      'needsAction',
    );
    await cdp.click(from.x, from.y - HOUR_HEIGHT);
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
  });

  it('stays in the month when a press on a checkbox slides off it', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-month');
    const cell = `[data-testid="month-grid"] [data-day="${today.toString()}"]`;
    // Measured in one go: `locate` would scroll the weeks under the second point.
    const { free, from } = await cdp.waitForValue(($, day: string) => {
      const box = $.el(day)?.getBoundingClientRect();
      const check = $.el(`${day} button[aria-label^="Complete task"]`)?.getBoundingClientRect();
      return box && check
        ? {
            // The end of the line with the day's number.
            free: { x: Math.round(box.right - 10), y: Math.round(box.top + 12) },
            from: {
              x: Math.round(check.left + check.width / 2),
              y: Math.round(check.top + check.height / 2),
            },
          }
        : null;
    }, cell);
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', free.x, free.y);
    await cdp.mouse('mouseReleased', free.x, free.y);
    await pause(500);
    expect(await cdp.evaluate(($) => $.has('[data-testid="month-grid"]'))).toBe(true);
    // A click there opens the day.
    await cdp.click(free.x, free.y);
    await cdp.waitUntil(($) => !$.has('[data-testid="month-grid"]'));
  });

  // No retry: after a failed attempt the second one passes without the fix.
  it('still takes Return after the pressed row went away with its list', { retry: 0 }, async () => {
    const { cdp } = app;
    const LIST = '[data-testid="all-day-fold-list-overdue"]';
    await cdp.clickTestId('all-day-fold-overdue');
    await cdp.waitUntil(($, list: string) => $.has(list), LIST);
    const row = await cdp.locate('[data-testid="fold-task-task-late-1"] button + button');
    await cdp.mouse('mousePressed', row.x, row.y);
    await cdp.pressEscape();
    await cdp.waitUntil(($, list: string) => !$.has(list), LIST);
    await cdp.mouse('mouseReleased', row.x, row.y);
    // Return on the chip the list belongs to opens it again.
    await cdp.evaluate(($) => $.el('[data-testid="all-day-fold-overdue"]')!.focus());
    await cdp.pressReturn();
    await cdp.waitUntil(($, list: string) => $.has(list), LIST);
    await cdp.pressEscape();
    await cdp.waitUntil(($, list: string) => !$.has(list), LIST);
  });

  it('carries an all-day to-do on to the day the arrow key brought', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    const from = await cdp.locate('[data-testid="all-day-task-task-water"]', { avoid: 'button' });
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x + 10, from.y);
    await cdp.mouse('mouseMoved', from.x + 20, from.y);
    await nextDay();
    // The new day's lane is as high as its own rows.
    const y = await cdp.evaluate(($) => {
      const lane = $.el('[data-testid="all-day-lane"]')!.getBoundingClientRect();
      return Math.round(lane.top + lane.height / 2);
    });
    await cdp.mouse('mouseMoved', from.x + 10, y);
    await cdp.mouse('mouseReleased', from.x + 10, y);
    await expect
      .poll(
        async () =>
          (await readTasks(app.userDataDir)).find(({ id }) => id === 'task-water')?.dueDate,
        { timeout: 5000 },
      )
      .toBe(today.add({ days: 1 }).toString());
  });
});
