import {
  Account,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents, readTasks } from './harness.ts';

// What a drag shows is what letting go does: an event over midnight is
// resized where it ends, and a to-do held where nothing takes it lies on
// its own day.
const TZ = 'Europe/Vienna';
const HOUR_HEIGHT = 48;
const today = Temporal.Now.plainDateISO(TZ);
// The week on screen starts on Monday: the event runs from Tuesday into Wednesday.
const tuesday = today.subtract({ days: today.dayOfWeek - 2 });
const at = (day: Temporal.PlainDate, hour: number): number =>
  day.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ }).epochMilliseconds;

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
      id: 'cal-work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: TZ,
    }),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-work',
      endUtc: at(tuesday.add({ days: 1 }), 2),
      etag: '"1"',
      id: 'evt-night',
      isAllDay: false,
      startTimeZone: TZ,
      startUtc: at(tuesday, 22),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Night train',
      updatedAt: 1,
    }),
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
    TaskRecord.make({
      accountId: 'acc-e2e',
      dueDate: today.toString(),
      id: 'task-water',
      listId: 'list-e2e',
      provider: 'google',
      status: 'needsAction',
      title: 'Water plants',
      updatedAt: 1,
    }),
  ],
};

const NIGHT = '[data-testid="timed-event-evt-night"]';
const CHIP = '[data-testid="all-day-task-task-water"]';

describe('What a drag shows', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
      // Lets go of an item a failed attempt left held.
      await app.cdp.pressEscape();
      await app.cdp.mouse('mouseReleased', 1, 1);
    }
  });

  /** The event's blocks in sight, Tuesday's first: the day and the height of each. */
  const blocks = () =>
    app.cdp.evaluate(
      ($, night: string) =>
        $.all(night)
          .filter((block) => getComputedStyle(block).opacity !== '0')
          .map((block) => ({
            day: block.closest<HTMLElement>('[data-day]')!.dataset.day,
            height: Math.round(block.getBoundingClientRect().height),
          })),
      NIGHT,
    );
  /** When the stored event starts and ends, in hours from Tuesday's midnight. */
  const hours = async () => {
    const night = (await readEvents(app.userDataDir)).find(({ id }) => id === 'evt-night')!;
    return [night.startUtc, night.endUtc].map((utc) => (utc - at(tuesday, 0)) / 3_600_000);
  };

  /** The middle of a block's bottom edge, scrolled into view: 0 is Tuesday's, 1 Wednesday's. */
  const bottomOf = async (index: number) => {
    await app.cdp.waitUntil(($, selector: string) => $.count(selector) === 2, NIGHT);
    return app.cdp.evaluate(
      ($, selector: string, index: number) => {
        $.el('[data-testid="week-scroller"]')!.scrollTop = index === 0 ? 24 * 60 : 0;
        const box = $.all(selector)[index]!.getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.bottom - 4) };
      },
      NIGHT,
      index,
    );
  };

  it('resizes an event over midnight where it ends, and leaves its first day as it is', async () => {
    const { cdp } = app;
    const [start, end] = await hours();
    const edge = await bottomOf(1);
    const before = await blocks();
    await cdp.mouse('mousePressed', edge.x, edge.y);
    await cdp.mouse('mouseMoved', edge.x, edge.y + 20);
    await cdp.mouse('mouseMoved', edge.x, edge.y + HOUR_HEIGHT);
    await cdp.waitUntil(
      ($, selector: string, height: number) =>
        $.all(selector)[1]!.getBoundingClientRect().height > height,
      NIGHT,
      before[1]!.height + HOUR_HEIGHT / 2,
    );
    const held = await blocks();
    await cdp.mouse('mouseReleased', edge.x, edge.y + HOUR_HEIGHT);
    expect(held).toEqual([
      before[0],
      { day: before[1]!.day, height: before[1]!.height + HOUR_HEIGHT },
    ]);
    await expect.poll(hours, { timeout: 5000 }).toEqual([start, end! + 1]);
  });

  it('has no end to pull at midnight: the block there moves the event', async () => {
    const { cdp } = app;
    const [start, end] = await hours();
    const edge = await bottomOf(0);
    await cdp.drag(edge, { x: edge.x, y: edge.y - HOUR_HEIGHT });
    await expect.poll(hours, { timeout: 5000 }).toEqual([start! - 1, end! - 1]);
  });

  it('takes the event off the next day while its end is held before midnight', async () => {
    const { cdp } = app;
    const [start, end] = await hours();
    const edge = await bottomOf(1);
    const before = await blocks();
    // An hour before midnight: from Wednesday's column, above the grid.
    const y = edge.y - (end! - 23) * HOUR_HEIGHT;
    await cdp.mouse('mousePressed', edge.x, edge.y);
    await cdp.mouse('mouseMoved', edge.x, edge.y - 20);
    await cdp.mouse('mouseMoved', edge.x, y);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Checked while held: a failure lets go of it unchanged, still over midnight for the retry.
    expect(await blocks()).toEqual([
      { day: before[0]!.day, height: before[0]!.height - HOUR_HEIGHT },
    ]);
    await cdp.mouse('mouseReleased', edge.x, y);
    await expect.poll(hours, { timeout: 5000 }).toEqual([start, 23]);
  });

  it('shows a to-do on its own day while it is held over the day headers, where it cannot land', async () => {
    const { cdp } = app;
    const left = () =>
      cdp.evaluate(($, chip: string) => Math.round($.el(chip)!.getBoundingClientRect().left), CHIP);
    const from = await cdp.locate(CHIP, { avoid: 'button' });
    const { headers, width } = await cdp.evaluate(($) => {
      const grid = $.el('[data-testid="week-grid"]')!;
      return {
        headers: Math.round($.el('[data-testid="all-day-lane"]')!.getBoundingClientRect().top - 8),
        width: grid.getBoundingClientRect().width / grid.children.length,
      };
    });
    const home = await left();
    // The day beside today that is on screen.
    const x = Math.round(from.x + (today.dayOfWeek === 7 ? -width : width));
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', (from.x + x) / 2, from.y);
    await cdp.mouse('mouseMoved', x, from.y);
    // Over the lane it goes along: it would land there.
    await cdp.waitUntil(
      ($, chip: string, home: number) =>
        Math.abs($.el(chip)!.getBoundingClientRect().left - home) > 20,
      CHIP,
      home,
    );
    await cdp.mouse('mouseMoved', x, headers);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const held = await left();
    await cdp.mouse('mouseReleased', x, headers);
    expect(held).toBe(home);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await left()).toBe(home);
    expect((await readTasks(app.userDataDir)).find(({ id }) => id === 'task-water')?.dueDate).toBe(
      today.toString(),
    );
  });
});
