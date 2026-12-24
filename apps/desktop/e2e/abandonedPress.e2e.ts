import {
  Account,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents, readPendingOps, readTasks } from './harness.ts';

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
  calendars: [calendar('cal-work', 'Work', 'owner'), calendar('cal-team', 'Team', 'reader')],
  events: [
    event('evt-plan', 'cal-work', 'Plan the week', 10),
    event('evt-shared', 'cal-team', 'Their review', 14),
  ],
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
    app = await launchApp(seed, { env: { TZ } });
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
