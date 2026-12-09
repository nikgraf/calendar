import { Account, APPLE_REMINDERS_ACCOUNT_ID, TaskListInfo, TaskRecord } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  launchApp,
  localIsoDaysAgo,
  readPendingOps,
  readTasks,
  type RemindersFixture,
} from './harness.ts';

// A Google account and the Reminders account side by side: the task
// editor's list picker spans both, and picking a list elsewhere moves the
// task on Save. Reminders come from the in-memory EventKit fixture, Google
// writes land in the op queue (no token, so they stay there).
const isoToday = localIsoDaysAgo(0);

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
      displayName: 'Apple Reminders',
      email: '',
      id: APPLE_REMINDERS_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: true,
    }),
  ],
  calendars: [],
  events: [],
  taskLists: [
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-e2e',
      isVisible: true,
      provider: 'google',
      title: 'My Tasks',
    }),
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-errands',
      isVisible: true,
      provider: 'google',
      title: 'Errands',
    }),
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#ff0000',
      id: 'ek-list-1',
      isVisible: true,
      provider: 'apple',
      title: 'Reminders',
    }),
  ],
  tasks: [
    TaskRecord.make({
      accountId: 'acc-e2e',
      dueDate: isoToday,
      id: 'task-rent',
      listId: 'list-e2e',
      provider: 'google',
      status: 'needsAction',
      title: 'Pay rent',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: 'acc-e2e',
      dueDate: isoToday,
      id: 'task-groceries',
      listId: 'list-e2e',
      provider: 'google',
      status: 'needsAction',
      title: 'Buy groceries',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      alarms: [-15],
      dueDate: isoToday,
      dueTime: '14:00',
      id: 'ek-rem-1',
      listId: 'ek-list-1',
      priority: 'high',
      provider: 'apple',
      status: 'needsAction',
      title: 'Call mom',
      updatedAt: 1,
    }),
  ],
};

const remindersFixture: RemindersFixture = {
  lists: [{ allowsModifications: true, colorHex: '#ff0000', id: 'ek-list-1', title: 'Reminders' }],
  reminders: [
    {
      alarms: [-15],
      completed: false,
      dueDate: isoToday,
      dueTime: '14:00',
      id: 'ek-rem-1',
      listId: 'ek-list-1',
      priority: 1,
      title: 'Call mom',
      updatedAt: 1,
    },
  ],
};

const LIST_SELECT = 'select[aria-label="Task list"]';

describe('Converting tasks between Google Tasks and Reminders', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  /** Opens a task chip's editor by its body, away from the leading checkbox. */
  const open = async (testId: string, heading: string) => {
    await app.cdp.clickTaskChip(`[data-testid="${testId}"]`);
    await app.cdp.waitUntil((_, want: string) => document.body.textContent.includes(want), heading);
  };
  const clickTestId = async (testId: string) => {
    const point = await app.cdp.locate(`[data-testid="${testId}"]`);
    await app.cdp.click(point.x, point.y);
  };

  it('offers the Google lists in the picker and Reminders as its own kind', async () => {
    const { cdp } = app;
    await open('all-day-task-task-rent', 'Edit task');
    try {
      const groups = await cdp.waitForValue(($, select: string) => {
        const found = $.all<HTMLOptGroupElement>(`${select} optgroup`).map((g) => [
          g.label,
          [...g.querySelectorAll('option')].map((o) => o.value),
        ]);
        return found.length > 0 ? JSON.stringify(found) : null;
      }, LIST_SELECT);
      // Lists come back sorted by title; the Reminders list is behind the
      // Reminder kind, never in a Google task's picker.
      expect(JSON.parse(groups)).toEqual([
        ['e2e@example.com', ['acc-e2e:list-errands', 'acc-e2e:list-e2e']],
      ]);
      expect(
        await cdp.evaluate(
          ($, select: string) => $.el<HTMLSelectElement>(select)!.disabled,
          LIST_SELECT,
        ),
      ).toBe(false);
      expect(await cdp.evaluate(($) => $.has('[data-testid="mode-reminder"]'))).toBe(true);
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it('moves a reminder to a Google list after confirming what is dropped', async () => {
    const { cdp } = app;
    await open('timed-task-ek-rem-1', 'Edit reminder');
    await clickTestId('mode-task');
    // The form follows the kind: the Google one has no time field, and
    // the first Google list is picked.
    await cdp.waitUntil(() => document.body.textContent.includes('Move to task'));
    expect(await cdp.evaluate(($) => $.has('input[aria-label="Due time"]'))).toBe(false);
    await cdp.evaluate(($, select: string) => $.setValue(select, 'acc-e2e:list-e2e'), LIST_SELECT);
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('the due time');
    expect(summary).toContain('1 alert');
    expect(summary).toContain('the priority');
    await cdp.clickButtonWithText('Move anyway');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const moved = tasks.find((task) => task.title === 'Call mom');
        return {
          dueTime: moved?.dueTime,
          gone: !tasks.some((task) => task.id === 'ek-rem-1'),
          listId: moved?.listId,
          local: moved?.id.startsWith('local-'),
          provider: moved?.provider,
        };
      })
      .toEqual({
        dueTime: undefined,
        gone: true,
        listId: 'list-e2e',
        local: true,
        provider: 'google',
      });
    const ops = await readPendingOps(app.userDataDir);
    expect(ops.some((op) => op.kind === 'createTask' && op.taskTitle === 'Call mom')).toBe(true);
    // Date-only now: an all-day chip, no timed block.
    expect(await cdp.locate('[title="Call mom"]')).toBeTruthy();
    expect(await cdp.evaluate(($) => $.has('[data-testid="timed-task-ek-rem-1"]'))).toBe(false);
  });

  it('moves a Google task into Reminders with a due time, no confirmation needed', async () => {
    const { cdp } = app;
    await open('all-day-task-task-rent', 'Edit task');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(() => document.body.textContent.includes('Move to reminder'));
    expect(
      await cdp.evaluate(
        ($, select: string) => $.el<HTMLSelectElement>(select)!.value,
        LIST_SELECT,
      ),
    ).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-list-1`);
    await cdp.evaluate(($) => {
      $.el<HTMLButtonElement>('[data-testid="task-due-time"]')!.click();
    });
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const moved = tasks.find((task) => task.title === 'Pay rent');
        return {
          gone: !tasks.some((task) => task.id === 'task-rent'),
          listId: moved?.listId,
          provider: moved?.provider,
          timed: moved?.dueTime !== undefined,
        };
      })
      .toEqual({ gone: true, listId: 'ek-list-1', provider: 'apple', timed: true });
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
    const ops = await readPendingOps(app.userDataDir);
    expect(ops.some((op) => op.kind === 'deleteTask' && op.eventId === 'task-rent')).toBe(true);
    expect(await cdp.locate('[data-testid^="timed-task-"][title^="Pay rent"]')).toBeTruthy();
  });

  it('moves a Google task to another Google list through the queue, keeping its id', async () => {
    const { cdp } = app;
    await open('all-day-task-task-groceries', 'Edit task');
    await cdp.evaluate(
      ($, select: string) => $.setValue(select, 'acc-e2e:list-errands'),
      LIST_SELECT,
    );
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const moved = tasks.find((task) => task.title === 'Buy groceries');
        return { id: moved?.id, listId: moved?.listId };
      })
      .toEqual({ id: 'task-groceries', listId: 'list-errands' });
    // One server move inside the account (Google's tasks.move), no copy.
    const ops = await readPendingOps(app.userDataDir);
    expect(
      ops.some(
        (op) =>
          op.kind === 'moveTask' &&
          op.eventId === 'task-groceries' &&
          op.targetTaskListId === 'list-errands',
      ),
    ).toBe(true);
    expect(
      ops.some(
        (op) =>
          (op.kind === 'createTask' && op.taskTitle === 'Buy groceries') ||
          (op.kind === 'deleteTask' && op.eventId === 'task-groceries'),
      ),
    ).toBe(false);
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
  });
});
