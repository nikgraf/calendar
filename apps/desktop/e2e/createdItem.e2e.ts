import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  TaskListInfo,
  Temporal,
} from '@calendar/core';
import { titleFor } from '@calendar/app-state';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents, readTasks } from './harness.ts';

const ZONE = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(ZONE);
const titleForDay = (day: Temporal.PlainDate) =>
  day.toLocaleString('en-US', { day: 'numeric', month: 'long', weekday: 'long', year: 'numeric' });
const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'account',
      provider: 'google',
      status: 'ok',
      tasksEnabled: true,
    }),
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: '',
      id: APPLE_REMINDERS_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: true,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'account',
      colorHex: '#3b82f6',
      id: 'calendar',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: ZONE,
    }),
  ],
  events: [],
  taskLists: [
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      id: 'reminders',
      isVisible: true,
      provider: 'apple',
      title: 'Reminders',
    }),
    TaskListInfo.make({
      accountId: 'account',
      id: 'tasks',
      isVisible: true,
      provider: 'google',
      title: 'Tasks',
    }),
  ],
};

// Change dates only through the form: Assistant previews already navigate,
// which would hide a missing reveal after a successful create.
describe('the calendar after creating an item', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, {
      env: { TZ: ZONE },
      model: 'fixture',
      reminders: {
        fixture: { lists: [{ allowsModifications: true, id: 'reminders', title: 'Reminders' }] },
      },
    });
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app?.dump(context.task.name);
    }
    if (await app.cdp.evaluate(($) => $.has('[data-testid="editor"]'))) {
      await app.cdp.discardEditor();
    }
  });
  beforeEach(async () => {
    await app.cdp.clickTestId('today');
    await app.cdp.clickTestId('view-day');
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
  });

  const setEvent = async (title: string, date: Temporal.PlainDate) => {
    await app.cdp.evaluate(
      ($, text: string, day: string) => {
        $.setValue('input[placeholder="Title"]', text);
        $.setValue('input[aria-label="Date"]', day);
      },
      title,
      date.toString(),
    );
  };
  const save = async () => {
    await app.cdp.clickButtonWithText('Save');
    await app.cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
  };
  const expectDay = async (day: Temporal.PlainDate) => {
    await app.cdp.waitUntil(
      ($, title: string) => $.text('[data-testid="toolbar-title"]') === title,
      titleForDay(day),
    );
  };

  it('shows the saved date after a single event is created', async () => {
    const day = today.add({ days: 40 });
    await setEvent('Future appointment', day);
    await save();
    await expectDay(day);
    expect(
      (await readEvents(app.userDataDir)).some((event) => event.title === 'Future appointment'),
    ).toBe(true);
  });

  it('shows a new reminder on its due day', async () => {
    const day = today.add({ days: 45 });
    await app.cdp.clickTestId('mode-reminder');
    await app.cdp.evaluate(($, date: string) => {
      $.setValue('input[placeholder="Title"]', 'Future reminder');
      $.setValue('input[type="date"]', date);
    }, day.toString());
    await save();
    await expectDay(day);
    expect(
      (await readTasks(app.userDataDir)).find((task) => task.title === 'Future reminder')?.dueDate,
    ).toBe(day.toString());
  });

  it('shows a dated task and leaves the view alone for an undated task', async () => {
    const day = today.add({ days: 35 });
    await app.cdp.clickTestId('mode-task');
    await app.cdp.evaluate(($, date: string) => {
      $.setValue('input[placeholder="Title"]', 'Dated task');
      $.setValue('input[placeholder="YYYY-MM-DD"]', date);
    }, day.toString());
    await save();
    await expectDay(day);
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
    await app.cdp.clickTestId('mode-task');
    await app.cdp.evaluate(($) => $.setValue('input[placeholder="Title"]', 'Undated task'));
    await app.cdp.clickTestId('task-due-none');
    await save();
    await expectDay(day);
    expect(
      (await readTasks(app.userDataDir)).find((task) => task.title === 'Undated task')?.dueDate,
    ).toBeUndefined();
  });

  it('keeps a repeating event in the displayed month', async () => {
    await app.cdp.clickTestId('view-month');
    const month = await app.cdp.evaluate(($) => $.text('[data-testid="toolbar-title"]'));
    await setEvent('Monthly view series', today.subtract({ days: 72 }));
    await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
    await save();
    expect(await app.cdp.evaluate(($) => $.text('[data-testid="toolbar-title"]'))).toBe(month);
  });

  const monthTop = () =>
    app.cdp.evaluate(($) => {
      const top = $.el('[data-testid="month-scroller"]')?.scrollTop ?? 0;
      return (
        $.all('[data-testid="month-grid"] [data-week]').find(
          (row) => Math.abs(row.offsetTop - top) < 1,
        )?.dataset['week'] ?? null
      );
    });
  const toolbarTitle = () => app.cdp.evaluate(($) => $.text('[data-testid="toolbar-title"]'));
  /** This month in the month view, scrolled a week down: its first week off screen, its title kept. */
  const scrolledMonth = async () => {
    await app.cdp.clickTestId('view-month');
    const first = today.with({ day: 1 });
    const firstWeek = first.subtract({ days: first.dayOfWeek - 1 });
    await expect.poll(monthTop).toBe(firstWeek.toString());
    const rowHeight = await app.cdp.evaluate(
      ($) => $.el('[data-testid="month-grid"] [data-week]')?.getBoundingClientRect().height ?? 0,
    );
    const box = await app.cdp.locate('[data-testid="month-scroller"]');
    await app.cdp.wheel(box.x, box.y, 0, rowHeight);
    await expect.poll(monthTop).toBe(firstWeek.add({ days: 7 }).toString());
    const title = titleFor('month', first, first, 'long');
    expect(await toolbarTitle()).toBe(title);
    return { first, firstWeek, title };
  };

  it('brings a new event back on screen after a scroll within the month', async () => {
    const { first, firstWeek, title } = await scrolledMonth();
    await setEvent('First of the month', first);
    await save();
    await expect.poll(monthTop).toBe(firstWeek.toString());
    expect(await toolbarTitle()).toBe(title);
  });

  it('keeps a scrolled month where it is for a weekly series with days on screen', async () => {
    const { first, firstWeek, title } = await scrolledMonth();
    // Its first day is off screen, its next ones are not.
    await setEvent('Weekly from the first', first);
    await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
    await save();
    await expect.poll(monthTop).toBe(firstWeek.add({ days: 7 }).toString());
    expect(await toolbarTitle()).toBe(title);
  });

  it('goes to a new event off screen and keeps its day for the next one', async () => {
    await scrolledMonth();
    const day = today.add({ months: 3 }).with({ day: 20 });
    await setEvent('Three months on', day);
    await save();
    await expect.poll(toolbarTitle).toBe(titleFor('month', day, day, 'long'));
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
    expect(await app.cdp.evaluate(($) => $.value('input[aria-label="Date"]'))).toBe(day.toString());
  });

  it('goes to a new event in the far month it had just left', async () => {
    // Past the ten years the month list reaches: each way rebuilds it.
    const far = today.add({ years: 12 }).with({ day: 15 });
    const farTitle = titleFor('month', far, far, 'long');
    const farTop = far.with({ day: 1 });
    const farWeek = farTop.subtract({ days: farTop.dayOfWeek - 1 }).toString();
    await app.cdp.clickTestId('view-month');
    await setEvent('Far away', far);
    await save();
    await expect.poll(toolbarTitle).toBe(farTitle);
    // There and back, so the list has scrolled to the far month's weeks.
    await app.cdp.clickTestId('nav-next');
    await expect.poll(monthTop).not.toBe(farWeek);
    await app.cdp.clickTestId('nav-prev');
    await expect.poll(monthTop).toBe(farWeek);
    await app.cdp.clickTestId('today');
    await expect.poll(toolbarTitle).toBe(titleFor('month', today, today, 'long'));
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
    await setEvent('Far away again', far);
    await save();
    await expect.poll(toolbarTitle).toBe(farTitle);
  });

  it.each(['leading', 'trailing', 'repeat'])(
    'keeps the month when an occurrence is in its %s outer row',
    async (padding) => {
      const thisMonth = today.with({ day: 1 });
      let first = thisMonth;
      // Pick a nearby month with both outer rows, independent of today's weekday.
      while (first.dayOfWeek === 1 || first.with({ day: first.daysInMonth }).dayOfWeek === 7) {
        first = first.add({ months: 1 });
      }
      await app.cdp.clickTestId('view-month');
      const steps = thisMonth.until(first, { largestUnit: 'months' }).months;
      for (let index = 0; index < steps; index += 1) {
        await app.cdp.clickTestId('nav-next');
      }
      const title = titleFor('month', first, first, 'long');
      await app.cdp.waitUntil(
        ($, expected: string) => $.text('[data-testid="toolbar-title"]') === expected,
        title,
      );
      const day = padding === 'leading' ? first.subtract({ days: 1 }) : first.add({ months: 1 });
      // The title moves at the click; the list may still be gliding there.
      await app.cdp.waitUntil(
        ($, date: string) => $.has(`[data-testid="month-grid"] [data-day="${date}"]`),
        day.toString(),
      );
      await setEvent(
        `Outer row ${padding}`,
        padding === 'repeat' ? day.subtract({ years: 1 }) : day,
      );
      if (padding === 'repeat') {
        await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'yearly'));
      }
      await save();
      expect(await app.cdp.evaluate(($) => $.text('[data-testid="toolbar-title"]'))).toBe(title);
    },
  );

  it.each([false, true])(
    'keeps a rolled week in place when the saved occurrence is already visible (repeating: %s)',
    async (repeating) => {
      const first = today.subtract({ days: today.dayOfWeek - 1 }).add({ days: 2 });
      const day = first.add({ days: 5 });
      await app.cdp.clickTestId('view-week');
      await app.cdp.clickTestId(`mini-day-${first.toString()}`);
      const title = titleFor('week', first, first, 'long');
      await app.cdp.waitUntil(
        ($, expected: string) => $.text('[data-testid="toolbar-title"]') === expected,
        title,
      );
      await setEvent(
        repeating ? 'Visible repeating event' : 'Visible event',
        repeating ? day.subtract({ days: 70 }) : day,
      );
      if (repeating) {
        await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
      }
      await save();
      expect(await app.cdp.evaluate(($) => $.text('[data-testid="toolbar-title"]'))).toBe(title);
    },
  );

  it('picks the nearest occurrence before the current day instead of the series start', async () => {
    await setEvent('Weekly practice', today.subtract({ days: 72 }));
    await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
    await save();
    await expectDay(today.subtract({ days: 2 }));
  });

  it('picks the last occurrence when a new series already ended', async () => {
    const start = today.subtract({ days: 70 });
    await setEvent('Ended series', start);
    await app.cdp.evaluate(($) => {
      $.setValue('select[aria-label="Repeat"]', 'weekly');
      $.setValue('select[aria-label="Repeat ends"]', 'after');
    });
    await app.cdp.evaluate(($) => $.setValue('input[aria-label="Occurrence count"]', '3'));
    await save();
    await expectDay(start.add({ days: 14 }));
  });

  it.each([false, true])(
    'keeps a multi-day event already overlapping the view (repeating: %s)',
    async (repeating) => {
      await setEvent('Visible multi-day event', today.subtract({ days: 11 }));
      await app.cdp.evaluate(($, end: string) => {
        $.all<HTMLLabelElement>('label')
          .find((label) => label.textContent?.trim() === 'All-day')!
          .click();
        $.setValue('input[aria-label="End date"]', end);
      }, today.toString());
      if (repeating) {
        await app.cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
        await app.cdp.evaluate(($) => $.setValue('input[aria-label="Repeat interval"]', '2'));
      }
      await save();
      await expectDay(today);
    },
  );

  it('leaves the calendar in place when an unsaved event is discarded', async () => {
    await setEvent('Discarded appointment', today.add({ days: 50 }));
    await app.cdp.discardEditor();
    await expectDay(today);
    expect(
      (await readEvents(app.userDataDir)).some((event) => event.title === 'Discarded appointment'),
    ).toBe(false);
  });
});
