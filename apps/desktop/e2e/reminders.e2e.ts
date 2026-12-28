import { Account, APPLE_REMINDERS_ACCOUNT_ID, TaskListInfo, TaskRecord } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  cancelOrDiscard,
  type RemindersFixture,
  launchApp,
  localIsoDaysAgo,
  readEvents,
  readTasks,
} from './harness.ts';
import type { PageKit } from './page.ts';

// Seeded straight into SQLite: the harness launches the app with
// CALENDAR_REMINDERS=off, so no EventKit sync can replace these rows and
// no TCC prompt can fire on a developer's Mac. This covers the UI half of
// the Reminders integration — chips, the provider-specific form, the
// sidebar section — without a real Reminders database.
const isoToday = localIsoDaysAgo(0);
const isoTomorrow = localIsoDaysAgo(-1);
const isoYesterday = localIsoDaysAgo(1);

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
  ],
  calendars: [],
  events: [],
  taskLists: [
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#ff0000',
      id: 'ek-list-1',
      isVisible: true,
      provider: 'apple',
      title: 'Reminders',
    }),
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#0000ff',
      id: 'ek-list-ro',
      isVisible: true,
      provider: 'apple',
      readOnly: true,
      title: 'Subscribed',
    }),
  ],
  tasks: [
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      alarms: [-15],
      dueDate: isoToday,
      dueTime: '14:00',
      id: 'ek-rem-1',
      listId: 'ek-list-1',
      priority: 'high',
      provider: 'apple',
      recurrence: { freq: 'weekly', interval: 1 },
      status: 'needsAction',
      title: 'Call mom',
      updatedAt: 1,
    }),
    // Yesterday is always inside the rendered strip (two buffer days precede
    // the week), so a stale timed block on its own day would be in the DOM.
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoYesterday,
      dueTime: '09:00',
      id: 'ek-rem-overdue',
      listId: 'ek-list-1',
      provider: 'apple',
      status: 'needsAction',
      title: 'Overdue call',
      updatedAt: 1,
    }),
    // EventKit's "Weekends": a weekly rule on Saturday and Sunday.
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-weekends',
      listId: 'ek-list-1',
      provider: 'apple',
      recurrence: { byDay: [{ weekday: 'SA' }, { weekday: 'SU' }], freq: 'weekly', interval: 1 },
      status: 'needsAction',
      title: 'Theo reading',
      updatedAt: 1,
    }),
    // A yearly positional rule the app cannot express: mirrored as
    // recurrenceUnsupported, it must still read as repeating.
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-yearly',
      listId: 'ek-list-1',
      provider: 'apple',
      recurrenceUnsupported: true,
      status: 'needsAction',
      title: 'Tax return',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-allday',
      listId: 'ek-list-1',
      provider: 'apple',
      status: 'needsAction',
      title: 'Water plants',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-milk',
      listId: 'ek-list-1',
      provider: 'apple',
      status: 'needsAction',
      title: 'Buy milk',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-ro',
      listId: 'ek-list-ro',
      provider: 'apple',
      status: 'needsAction',
      title: 'Bin day',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      dueTime: '11:00',
      id: 'ek-rem-ro-timed',
      listId: 'ek-list-ro',
      provider: 'apple',
      status: 'needsAction',
      title: 'Read-only timed',
      updatedAt: 1,
    }),
  ],
};

const remindersFixture: RemindersFixture = {
  lists: [
    {
      allowsModifications: true,
      colorHex: '#ff0000',
      id: 'ek-list-1',
      title: 'Reminders',
    },
    {
      allowsModifications: false,
      colorHex: '#0000ff',
      id: 'ek-list-ro',
      title: 'Subscribed',
    },
  ],
  reminders: [
    {
      alarms: [-15],
      completed: false,
      dueDate: isoToday,
      dueTime: '14:00',
      id: 'ek-rem-1',
      listId: 'ek-list-1',
      priority: 1,
      recurrence: { freq: 'weekly', interval: 1 },
      title: 'Call mom',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoYesterday,
      dueTime: '09:00',
      id: 'ek-rem-overdue',
      listId: 'ek-list-1',
      priority: 0,
      title: 'Overdue call',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-weekends',
      listId: 'ek-list-1',
      priority: 0,
      recurrence: { byDay: [{ weekday: 'SA' }, { weekday: 'SU' }], freq: 'weekly', interval: 1 },
      title: 'Theo reading',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-yearly',
      listId: 'ek-list-1',
      priority: 0,
      recurrence: { unsupported: true },
      title: 'Tax return',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-allday',
      listId: 'ek-list-1',
      priority: 0,
      title: 'Water plants',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-milk',
      listId: 'ek-list-1',
      priority: 0,
      title: 'Buy milk',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-ro',
      listId: 'ek-list-ro',
      priority: 0,
      title: 'Bin day',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      dueTime: '11:00',
      id: 'ek-rem-ro-timed',
      listId: 'ek-list-ro',
      priority: 0,
      title: 'Read-only timed',
      updatedAt: 1,
    },
  ],
};

describe('Apple Reminders UI', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('renders timed reminders in the grid and date-only reminders in the all-day lane', async () => {
    const { cdp } = app;
    const chip = await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    expect(chip).toBeTruthy();
    const label = await cdp.waitForValue(($) => $.text('[data-testid="timed-task-ek-rem-1"]'));
    expect(label).toContain('!!! Call mom');
    expect(label).not.toContain('14:00');
    // A weekly reminder carries the repeat marker; a one-off does not. So
    // do a weekend rule and a rule the app cannot express (yearly positional).
    expect(label).toContain('\u21bb');
    for (const id of ['ek-rem-weekends', 'ek-rem-yearly']) {
      expect(
        await cdp.evaluate(
          ($, chipId: string) => $.text(`[data-testid="all-day-task-${chipId}"]`),
          id,
        ),
      ).toContain('\u21bb');
    }
    expect(
      await cdp.evaluate(($) => $.text('[data-testid="timed-task-ek-rem-ro-timed"]')),
    ).not.toContain('\u21bb');
    const tooltip = await cdp.evaluate(
      ($) => $.el('[data-testid="timed-task-ek-rem-1"]')?.getAttribute('title') ?? '',
    );
    expect(tooltip).toMatch(/Call mom · 2:00 PM/i);
    expect(await cdp.evaluate(($) => $.has('[title="Call mom"]'))).toBe(false);
    await cdp.locate('[title="Bin day"]');
    const sidebar = await cdp.waitForValue(() => document.body.textContent ?? '');
    expect(sidebar).toContain('Apple Reminders');
  });

  it('draws an overdue timed reminder as a marked all-day chip on today only', async () => {
    const { cdp } = app;
    const chip = await cdp.locate('[data-overdue][title^="Overdue call"]');
    expect(chip).toBeTruthy();
    // Overdue chips join the all-day lane in today's column; the past day
    // keeps no timed block for it.
    expect(await cdp.evaluate(($) => $.has('[data-testid="timed-task-ek-rem-overdue"]'))).toBe(
      false,
    );
    expect(await cdp.evaluate(($) => $.count('[title^="Overdue call"]'))).toBe(1);
    const facts = await cdp.evaluate(($) => {
      const chip = $.el('[data-overdue][title^="Overdue call"]')!;
      const todayCell = $.el('[data-testid="today-header"]')!;
      const chipRect = chip.getBoundingClientRect();
      const cellRect = todayCell.getBoundingClientRect();
      return JSON.stringify({
        inTodayColumn: chipRect.left >= cellRect.left - 1 && chipRect.right <= cellRect.right + 1,
        label: chip.textContent,
        tooltip: chip.getAttribute('title'),
      });
    });
    const { inTodayColumn, label, tooltip } = JSON.parse(facts) as {
      inTodayColumn: boolean;
      label: string;
      tooltip: string;
    };
    expect(inTodayColumn).toBe(true);
    expect(label).toContain('\u26a0');
    expect(label).not.toContain('09:00');
    expect(tooltip).toMatch(/Overdue call · Overdue · due /);

    // Completing it from the chip clears the overdue state.
    const complete = await cdp.locate('button[aria-label="Complete task Overdue call"]');
    await cdp.click(complete.x, complete.y);
    await expect
      .poll(async () =>
        (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-overdue'),
      )
      .toMatchObject({ status: 'completed' });
    await cdp.waitUntil(($) => !$.has('[data-overdue][title^="Overdue call"]'));
    expect(await cdp.evaluate(() => document.body.textContent.includes('Edit reminder'))).toBe(
      false,
    );
  });

  it('completes a timed reminder from its checkbox without opening the editor', async () => {
    const { cdp } = app;
    const complete = await cdp.locate('button[aria-label="Complete reminder Call mom"]');
    await cdp.click(complete.x, complete.y);
    await expect
      .poll(async () => (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1'))
      .toMatchObject({ status: 'completed' });
    expect(await cdp.evaluate(() => document.body.textContent.includes('Edit reminder'))).toBe(
      false,
    );

    const reopen = await cdp.locate('button[aria-label="Reopen reminder Call mom"]');
    await cdp.click(reopen.x, reopen.y);
    await expect
      .poll(async () => (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1'))
      .toMatchObject({ status: 'needsAction' });
  });

  it.each([
    { code: 'Enter', key: 'Enter', text: '\r', windowsVirtualKeyCode: 13 },
    { code: 'Space', key: ' ', text: ' ', windowsVirtualKeyCode: 32 },
  ])(
    'completes and reopens a timed reminder with $code on its checkbox',
    async ({ text, ...key }) => {
      const { cdp } = app;
      const eventsBefore = await readEvents(app.userDataDir);
      try {
        for (const { action, status } of [
          { action: 'Complete', status: 'completed' },
          { action: 'Reopen', status: 'needsAction' },
        ]) {
          const selector = `button[aria-label="${action} reminder Call mom"]`;
          await cdp.locate(selector);
          await cdp.evaluate(($, button: string) => {
            $.el(button)?.focus();
          }, selector);
          expect(
            await cdp.evaluate(
              (_: PageKit, button: string) => document.activeElement?.matches(button),
              selector,
            ),
          ).toBe(true);
          // Include the character generated by the physical key: Chromium needs
          // Enter's carriage return to perform the button's native activation.
          await cdp.send('Input.dispatchKeyEvent', { ...key, text, type: 'keyDown' });
          await cdp.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
          await expect
            .poll(async () =>
              (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1'),
            )
            .toMatchObject({ status });
          expect(
            await cdp.evaluate(() => document.body.textContent.includes('Edit reminder')),
          ).toBe(false);
          expect(await cdp.evaluate(() => document.body.textContent.includes('New event'))).toBe(
            false,
          );
          expect(await cdp.evaluate(($) => $.has('[data-testid="slot-selection"]'))).toBe(false);
        }
        expect(await readEvents(app.userDataDir)).toEqual(eventsBefore);
      } finally {
        // Keep the shared fixture ready for the editor and drag tests, even if an
        // assertion fails between completing and reopening the reminder.
        if (await cdp.evaluate(() => document.body.textContent.includes('Edit reminder'))) {
          await cdp.clickButtonWithText('Cancel');
        }
        if (
          (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1')?.status ===
          'completed'
        ) {
          const reopen = await cdp.locate('button[aria-label="Reopen reminder Call mom"]');
          await cdp.click(reopen.x, reopen.y);
          await expect
            .poll(async () =>
              (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1'),
            )
            .toMatchObject({ status: 'needsAction' });
        }
      }
    },
  );

  it('opens the Reminders form (time, priority, movable list) instead of the Google one', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="timed-task-ek-rem-1"]');
    try {
      await cdp.waitUntil(() => document.body.textContent.includes('Edit reminder'));
      const facts = await cdp.waitForValue(($) =>
        JSON.stringify({
          listEnabled: !$.el<HTMLSelectElement>('select[aria-label="Task list"]')?.disabled,
          priorityHigh: $.el('[aria-label="Priority"] [role="radio"][aria-checked="true"]')
            ?.textContent,
          timed: $.el('[data-testid="task-due-time"]')?.getAttribute('aria-checked') === 'true',
          timeValue: $.el<HTMLInputElement>('input[aria-label="Due time"]')?.value,
        }),
      );
      expect(JSON.parse(facts)).toEqual({
        listEnabled: true,
        priorityHigh: 'High',
        timed: true,
        timeValue: '14:00',
      });
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it('switches the Due mode between None, Date and Date & time, drawing only its fields', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="timed-task-ek-rem-1"]');
    try {
      await cdp.waitUntil(() => document.body.textContent.includes('Edit reminder'));
      const due = async () =>
        JSON.parse(
          await cdp.evaluate(($) =>
            JSON.stringify({
              chosen: $.el('[aria-label="Due"] [role="radio"][aria-checked="true"]')?.textContent,
              date: $.has('input[aria-label="Due date"]'),
              none: $.has('[data-testid="task-no-due-date"]'),
              time: $.el<HTMLInputElement>('input[aria-label="Due time"]')?.value ?? null,
            }),
          ),
        ) as unknown;
      expect(await due()).toEqual({
        chosen: 'Date & time',
        date: true,
        none: false,
        time: '14:00',
      });
      // Date alone: the time field goes rather than sitting there disabled.
      await cdp.clickTestId('task-due-date');
      await cdp.waitUntil(($) => !$.has('input[aria-label="Due time"]'));
      expect(await due()).toEqual({ chosen: 'Date', date: true, none: false, time: null });
      // None: no fields, and where the reminder shows instead.
      await cdp.clickTestId('task-due-none');
      await cdp.waitUntil(($) => $.has('[data-testid="task-no-due-date"]'));
      expect(await due()).toEqual({ chosen: 'None', date: false, none: true, time: null });
      // Back to Date & time: the time the form held comes back with it.
      await cdp.clickTestId('task-due-time');
      await cdp.waitUntil(($) => $.has('input[aria-label="Due time"]'));
      expect(await due()).toEqual({
        chosen: 'Date & time',
        date: true,
        none: false,
        time: '14:00',
      });
    } finally {
      await cdp.discardEditor();
    }
  });

  it('cancels and persists timed-reminder drags without creating an event', async () => {
    const { cdp } = app;
    const original = await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    await cdp.mouse('mousePressed', original.x, original.y);
    await cdp.mouse('mouseMoved', original.x, original.y + 48);
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', original.x, original.y + 48);
    expect((await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1')).toMatchObject(
      {
        dueDate: isoToday,
        dueTime: '14:00',
      },
    );

    const beforeCancel = await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    const originalTop = await cdp.evaluate(
      ($) => $.el('[data-testid="timed-task-ek-rem-1"]')?.getBoundingClientRect().y ?? 0,
    );
    await cdp.evaluate(($) => {
      const probe = window as unknown as { __timedReminderPointerId: number | null };
      probe.__timedReminderPointerId = null;
      $.el('[data-testid="timed-task-ek-rem-1"]')?.addEventListener(
        'pointerdown',
        (event) => {
          probe.__timedReminderPointerId = event.pointerId;
        },
        { once: true },
      );
    });
    await cdp.mouse('mousePressed', beforeCancel.x, beforeCancel.y);
    await cdp.mouse('mouseMoved', beforeCancel.x, beforeCancel.y + 48);
    await expect
      .poll(() =>
        cdp.evaluate(
          ($) => $.el('[data-testid="timed-task-ek-rem-1"]')?.getBoundingClientRect().y ?? 0,
        ),
      )
      .not.toBe(originalTop);
    await cdp.evaluate(
      ($, clientX: number, clientY: number) => {
        const target = $.el('[data-testid="timed-task-ek-rem-1"]');
        target?.dispatchEvent(
          new PointerEvent('pointercancel', {
            bubbles: true,
            clientX,
            clientY,
            // Set by the pointerdown listener above.
            pointerId: (window as unknown as { __timedReminderPointerId: number })
              .__timedReminderPointerId,
          }),
        );
      },
      beforeCancel.x,
      beforeCancel.y + 48,
    );
    await expect
      .poll(() =>
        cdp.evaluate(
          ($) => $.el('[data-testid="timed-task-ek-rem-1"]')?.getBoundingClientRect().y ?? 0,
        ),
      )
      .toBe(originalTop);
    await cdp.mouse('mouseReleased', beforeCancel.x, beforeCancel.y + 48);
    expect((await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1')).toMatchObject(
      {
        dueDate: isoToday,
        dueTime: '14:00',
      },
    );

    const dayWidth = await cdp.evaluate(
      ($) =>
        $.el('[data-testid="timed-task-ek-rem-1"]')?.parentElement?.getBoundingClientRect().width ??
        0,
    );
    expect(dayWidth).toBeGreaterThan(0);
    const from = await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    await cdp.drag(from, { x: from.x + dayWidth, y: from.y + 48 });
    await expect
      .poll(async () => (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1'))
      .toMatchObject({
        dueDate: isoTomorrow,
        dueTime: '15:00',
        recurrence: { freq: 'weekly', interval: 1 },
      });
    expect(await cdp.evaluate(() => document.body.textContent.includes('New event'))).toBe(false);
  });

  it('does not drag a timed reminder from a read-only list', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="timed-task-ek-rem-ro-timed"]');
    await cdp.drag(from, { x: from.x, y: from.y + 48 });
    expect(
      (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-ro-timed'),
    ).toMatchObject({ dueDate: isoToday, dueTime: '11:00' });
  });

  it('a reminder in a read-only list opens as a viewer: note shown, no Save, no Delete', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[title="Bin day"]');
    try {
      await cdp.waitUntil(($) => $.has('[data-testid="task-read-only"]'));
      const facts = await cdp.waitForValue(($) =>
        JSON.stringify({
          buttons: $.all('button')
            .map((b) => b.textContent?.trim())
            .filter((t) => t === 'Save' || t === 'Delete'),
          listDisabled: $.el('select[aria-label="Task list"]')?.matches(':disabled'),
          note: $.el('[data-testid="task-read-only"]')?.textContent,
        }),
      );
      expect(JSON.parse(facts)).toEqual({
        buttons: [],
        listDisabled: true,
        note: 'This list is read-only in Reminders.',
      });
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });
});

describe('Reminder repeat rules with weekdays', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  const editorOpen = ($: PageKit) => $.has('[data-testid="panel"][data-panel-kind="editTask"]');
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
    // A failure above must not strand its editor: `openChip` waits for it
    // to close. A saved editor also closes by itself once the write's reply
    // is back, which can land just after the test saw the database, so
    // Cancel is found and clicked in one call: waiting for it hung the hook.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(editorOpen))) {
        return;
      }
      await app.cdp.evaluate(cancelOrDiscard);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  const POLL = { timeout: 5000 };
  const taskById = async (id: string) =>
    (await readTasks(app.userDataDir)).find((task) => task.id === id);
  /**
   * Opens a lane chip's editor by its body, past the leading checkbox. A
   * saved editor closes only once the write's reply is back, after the
   * database already shows it: until then its "Edit reminder" would pass
   * for the chip's.
   */
  const openChip = async (id: string) => {
    await app.cdp.waitUntil(($) => !$.has('[data-testid="panel"][data-panel-kind="editTask"]'));
    await app.cdp.clickTaskChip(`[data-testid="all-day-task-${id}"]`);
    await app.cdp.waitUntil(() => document.body.textContent.includes('Edit reminder'));
  };
  const repeatFacts = () =>
    app.cdp.evaluate(($) =>
      JSON.stringify({
        pressed: $.all('[data-testid^="repeat-weekday-"][aria-pressed="true"]').map((b) =>
          b.dataset.testid!.slice('repeat-weekday-'.length),
        ),
        repeat: $.el<HTMLSelectElement>('select[aria-label="Repeat"]')?.value ?? null,
        summary: $.el('[data-testid="repeat-summary"]')?.textContent ?? null,
      }),
    );
  const setSelect = (label: string, value: string) =>
    app.cdp.evaluate(
      ($, aria: string, picked: string) =>
        $.setValue(`select[aria-label=${JSON.stringify(aria)}]`, picked),
      label,
      value,
    );

  it('opens a weekend rule with Saturday and Sunday pressed', async () => {
    const { cdp } = app;
    await openChip('ek-rem-weekends');
    try {
      expect(JSON.parse(await repeatFacts())).toEqual({
        pressed: ['SA', 'SU'],
        repeat: 'weekly',
        summary: 'Weekly on weekends',
      });
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it('adds a weekday to the rule and saves it through EventKit', async () => {
    const { cdp } = app;
    await openChip('ek-rem-weekends');
    const monday = await cdp.locate('[data-testid="repeat-weekday-MO"]');
    await cdp.click(monday.x, monday.y);
    expect(JSON.parse(await repeatFacts())).toMatchObject({
      pressed: ['MO', 'SA', 'SU'],
      summary: 'Weekly on Monday, Saturday, Sunday',
    });
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(() => taskById('ek-rem-weekends'), POLL)
      .toMatchObject({
        recurrence: {
          byDay: [{ weekday: 'MO' }, { weekday: 'SA' }, { weekday: 'SU' }],
          freq: 'weekly',
          interval: 1,
        },
      });
    await openChip('ek-rem-weekends');
    try {
      expect(JSON.parse(await repeatFacts())).toMatchObject({ pressed: ['MO', 'SA', 'SU'] });
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it('asks for the end day of a repeat that ends on one, rather than saving it endless', async () => {
    const { cdp } = app;
    const until = localIsoDaysAgo(-60);
    const setUntil = (day: string) =>
      cdp.evaluate(
        ($, value: string) => $.setValue('input[aria-label="Repeat until"]', value),
        day,
      );
    await openChip('ek-rem-weekends');
    await setSelect('Repeat ends', 'on');
    await setUntil('');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(() =>
      document.body.textContent.includes('Choose the day the repeat ends.'),
    );
    await setUntil(until);
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(() => taskById('ek-rem-weekends'), POLL)
      .toMatchObject({ recurrence: { freq: 'weekly', untilDate: until } });
  });

  it('turns a one-off into "the 2nd Tuesday of the month"', async () => {
    const { cdp } = app;
    await openChip('ek-rem-milk');
    await setSelect('Repeat', 'monthly');
    await setSelect('Monthly on', 'weekday');
    await setSelect('Ordinal', '2');
    await setSelect('Ordinal weekday', 'TU');
    expect(JSON.parse(await repeatFacts())).toMatchObject({
      summary: 'Monthly on the 2nd Tuesday',
    });
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(() => taskById('ek-rem-milk'), POLL)
      .toMatchObject({
        recurrence: { byDay: [{ ordinal: 2, weekday: 'TU' }], freq: 'monthly', interval: 1 },
      });
    await openChip('ek-rem-milk');
    try {
      expect(JSON.parse(await repeatFacts())).toMatchObject({
        repeat: 'monthly',
        summary: 'Monthly on the 2nd Tuesday',
      });
      expect(
        await cdp.evaluate(($) => $.el<HTMLSelectElement>('select[aria-label="Ordinal"]')?.value),
      ).toBe('2');
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it("takes a repeating reminder's due day away, its rule with it", async () => {
    const { cdp } = app;
    // Monthly since the test above.
    await openChip('ek-rem-milk');
    await cdp.waitUntil(($) => $.has('select[aria-label="Repeat"]'));
    await cdp.clickTestId('task-due-none');
    await cdp.waitUntil(($) => $.has('[data-testid="task-no-due-date"]'));
    // Only a reminder with a due day repeats: the rule's row goes too.
    expect(await cdp.evaluate(($) => $.has('select[aria-label="Repeat"]'))).toBe(false);
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => {
        const task = await taskById('ek-rem-milk');
        return task && { dueDate: task.dueDate ?? null, recurrence: task.recurrence ?? null };
      }, POLL)
      .toEqual({ dueDate: null, recurrence: null });
  });

  it('keeps a rule it cannot express read-only', async () => {
    const { cdp } = app;
    await openChip('ek-rem-yearly');
    try {
      expect(await cdp.evaluate(() => document.body.textContent.includes('cannot edit'))).toBe(
        true,
      );
      expect(await cdp.evaluate(($) => $.has('select[aria-label="Repeat"]'))).toBe(false);
      // Nor can its day go: EventKit wants one for the rule, and the rule stays.
      expect(await cdp.evaluate(($) => $.has('[data-testid="task-due-none"]'))).toBe(false);
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });
});

describe('Reminder chips drag between the all-day lane and the grid', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const HOUR_HEIGHT = 48;
  /** Viewport y of a wall-clock hour inside the scrolled grid. */
  const gridY = (hour: number) =>
    app.cdp.evaluate(($, offset: number) => {
      const scroller = $.el('[data-testid="week-scroller"]')!;
      return scroller.getBoundingClientRect().top + offset - scroller.scrollTop;
    }, hour * HOUR_HEIGHT);
  const laneY = () =>
    app.cdp.evaluate(($) => {
      const rect = $.el('[data-testid="all-day-lane"]')!.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
  const dayWidth = () =>
    app.cdp.evaluate(
      ($) =>
        $.el('[data-testid="week-grid"]')!.getBoundingClientRect().width /
        $.el('[data-testid="week-grid"]')!.children.length,
    );
  const taskById = async (id: string) =>
    (await readTasks(app.userDataDir)).find((task) => task.id === id);
  // The first EventKit write after launch waits for the bridge to come up.
  const POLL = { timeout: 5000 };

  it('gives an all-day reminder a time when dropped into the grid', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="all-day-task-ek-rem-allday"]');
    await cdp.drag(from, { x: from.x, y: await gridY(10) });
    await expect
      .poll(() => taskById('ek-rem-allday'))
      .toMatchObject({
        dueDate: isoToday,
        dueTime: '10:00',
      });
    await cdp.locate('[data-testid="timed-task-ek-rem-allday"]');
    expect(await cdp.evaluate(($) => $.has('[data-testid="task-drop-grid"]'))).toBe(false);
    expect(await cdp.evaluate(() => document.body.textContent.includes('Edit reminder'))).toBe(
      false,
    );
  });

  it('clears the time of a timed reminder dropped into the lane on another day', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    // The neighbouring day on screen: tomorrow — or, when today is the
    // week's last column (a Sunday), today's own lane. Tomorrow is then the
    // clipped pan buffer, and every other day on screen is past: dropped
    // there, the reminder would turn overdue and fold with the seeded
    // overdue one into a "2 overdue" chip, taking the next test's chip too.
    const tomorrowShown = await cdp.evaluate(($, tomorrow: string) => {
      const view = $.el('[data-testid="week-grid"]')!.parentElement!.getBoundingClientRect();
      const header = $.el(`[data-date="${tomorrow}"]`)?.getBoundingClientRect();
      const center = header ? header.x + header.width / 2 : -1;
      return center > view.x && center < view.x + view.width;
    }, isoTomorrow);
    const step = tomorrowShown ? 1 : 0;
    await cdp.drag(from, { x: from.x + step * (await dayWidth()), y: await laneY() });
    await expect
      .poll(() => taskById('ek-rem-1'))
      .toMatchObject({
        dueDate: tomorrowShown ? isoTomorrow : isoToday,
        recurrence: { freq: 'weekly', interval: 1 },
      });
    expect((await taskById('ek-rem-1'))?.dueTime).toBeUndefined();
    expect(await cdp.evaluate(($) => $.has('[data-testid="task-drop-lane"]'))).toBe(false);
    // Drawn, not just stored: see the next test.
    await cdp.locate('[data-testid="all-day-task-ek-rem-1"]');
  });

  it('moves an all-day reminder to another day along the lane', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="all-day-task-ek-rem-milk"]');
    const width = await dayWidth();
    await cdp.drag(from, { x: from.x + width, y: from.y });
    await expect.poll(() => taskById('ek-rem-milk'), POLL).toMatchObject({ dueDate: isoTomorrow });
    expect((await taskById('ek-rem-milk'))?.dueTime).toBeUndefined();
    // SQLite has the move before the lane redraws it, and the lane's height
    // moves the grid below it. The next test measures the grid: on CI a row
    // collapsing under its drag dropped the reminder half an hour late.
    // Wait for the chip in tomorrow's column.
    await cdp.waitUntil(
      ($, middle: number) => {
        const chip = $.el('[data-testid="all-day-task-ek-rem-milk"]');
        const r = chip?.getBoundingClientRect();
        return r !== undefined && r.x + r.width / 2 > middle;
      },
      from.x + width / 2,
    );
  });

  it('re-dates an overdue reminder to today at the dropped time', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-overdue][title^="Overdue call"]');
    await cdp.drag(from, { x: from.x, y: await gridY(11) });
    await expect
      .poll(() => taskById('ek-rem-overdue'))
      .toMatchObject({
        dueDate: isoToday,
        dueTime: '11:00',
      });
    await cdp.waitUntil(($) => !$.has('[data-overdue][title^="Overdue call"]'));
    await cdp.locate('[data-testid="timed-task-ek-rem-overdue"]');
  });

  it('does not drag a chip from a read-only list', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="all-day-task-ek-rem-ro"]');
    await cdp.drag(from, { x: from.x, y: await gridY(10) });
    expect(await taskById('ek-rem-ro')).toMatchObject({ dueDate: isoToday });
    expect((await taskById('ek-rem-ro'))?.dueTime).toBeUndefined();
    expect(await cdp.evaluate(() => document.body.textContent.includes('Couldn'))).toBe(false);
  });
});

// Input from outside the gesture, landing in the middle of it: a key, or a
// mouse whose button-up never reaches the chip. Each used to leave the drag
// committing somewhere else, or lifted for good.
describe('A chip drag meets other input', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });

  const gridY = (hour: number) =>
    app.cdp.evaluate(($, offset: number) => {
      const scroller = $.el('[data-testid="week-scroller"]')!;
      return scroller.getBoundingClientRect().top + offset - scroller.scrollTop;
    }, hour * 48);
  const taskById = async (id: string) =>
    (await readTasks(app.userDataDir)).find((task) => task.id === id);
  const editorOpen = ($: PageKit) => $.has('[data-testid="panel"][data-panel-kind^="edit"]');

  it('ignores Space pressed mid-drag: no editor opens, and the chip lands where it is released', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="all-day-task-ek-rem-allday"]');
    const to = { x: from.x, y: await gridY(10) };
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 20);
    // The press focused the chip, so the key reaches the chip's own handler,
    // which opens the editor on Space — and its panel narrows the grid under
    // the pointer.
    await cdp.send('Input.dispatchKeyEvent', {
      code: 'Space',
      key: ' ',
      text: ' ',
      type: 'keyDown',
      windowsVirtualKeyCode: 32,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      code: 'Space',
      key: ' ',
      type: 'keyUp',
      windowsVirtualKeyCode: 32,
    });
    await cdp.mouse('mouseMoved', to.x, to.y);
    await cdp.mouse('mouseReleased', to.x, to.y);
    await expect
      .poll(() => taskById('ek-rem-allday'))
      .toMatchObject({ dueDate: isoToday, dueTime: '10:00' });
    expect(await cdp.evaluate(editorOpen)).toBe(false);
  });

  it('ends a drag whose pointer capture is lost without a release', async () => {
    const { cdp } = app;
    const from = await cdp.locate('[data-testid="all-day-task-ek-rem-milk"]');
    const to = { x: from.x, y: await gridY(11) };
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', to.x, to.y);
    await cdp.waitUntil(($) => $.has('[data-testid="task-drop-grid"]'));
    // A second pointing device moves with no button down — the browser takes
    // the button as released, drops the capture, and no pointerup reaches
    // the chip. A developer's own trackpad did exactly this to a local run.
    await cdp.send('Input.dispatchMouseEvent', {
      button: 'none',
      buttons: 0,
      pointerType: 'mouse',
      type: 'mouseMoved',
      x: to.x,
      y: to.y + 1,
    });
    // Ended, not left lifted over the grid with its drop slot drawn.
    await cdp.waitUntil({ timeoutMs: 3000 }, ($) => !$.has('[data-testid="task-drop-grid"]'));
    await cdp.mouse('mouseReleased', to.x, to.y);
    const task = await taskById('ek-rem-milk');
    expect(task).toMatchObject({ dueDate: isoToday });
    expect(task?.dueTime).toBeUndefined();
    expect(await cdp.evaluate(editorOpen)).toBe(false);
  });
});

describe('Apple Reminders mutation failures', () => {
  let app: App;
  beforeAll(async () => {
    // No bridge: the seeded row renders, while a drag write fails through the
    // same guarded mutation path used when EventKit becomes unavailable.
    app = await launchApp(seed);
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('keeps the stored due time when a drag cannot be saved', async () => {
    const from = await app.cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    await app.cdp.drag(from, { x: from.x, y: from.y + 48 });
    await app.cdp.waitUntil(() => document.body.textContent.includes('reschedule the reminder'));
    expect((await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-1')).toMatchObject(
      {
        dueDate: isoToday,
        dueTime: '14:00',
      },
    );
  });

  it('unticks Done in the editor when it cannot be saved', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-milk"]');
    await cdp.waitUntil(($) => $.has('[data-testid="task-done"]'));
    await cdp.clickTestId('task-done');
    await cdp.waitUntil(() => document.body.textContent.includes('update the task'));
    await cdp.waitUntil(
      ($) => $.el('[data-testid="task-done"]')?.getAttribute('aria-checked') === 'false',
    );
  });
});

// A save closes its editor once the write's reply is back. EventKit can
// take a while to answer, and meanwhile another chip opens its own editor:
// the late reply used to close that one instead.
describe('A late save reply meets the next editor', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    app.holdEventKitWrites(false);
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });

  const taskById = async (id: string) =>
    (await readTasks(app.userDataDir)).find((task) => task.id === id);
  /** The open reminder editor's title field, if a reminder editor is open. */
  const TITLE_FIELD =
    '[data-testid="panel"][data-panel-kind="editTask"] input[placeholder="Title"]';
  const editorTitle = () =>
    app.cdp.evaluate(
      ($, field: string) => $.el<HTMLInputElement>(field)?.value ?? null,
      TITLE_FIELD,
    );
  // A title of its own per attempt: a retry finds the first one's write.
  let attempt = 0;

  it("keeps the next reminder's editor open when the last one's save answers after it opened", async () => {
    const { cdp } = app;
    attempt += 1;
    const renamed = `Buy oat milk ${String(attempt)}`;
    await cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-milk"]');
    await cdp.waitUntil(
      ($, field: string) => $.el<HTMLInputElement>(field)?.value.startsWith('Buy') === true,
      TITLE_FIELD,
    );
    await cdp.evaluate(
      ($, field: string, value: string) => $.setValue(field, value),
      TITLE_FIELD,
      renamed,
    );
    app.holdEventKitWrites(true);
    await cdp.clickButtonWithText('Save');
    // Under way: Save dims while the write waits for EventKit.
    await cdp.waitUntil(($) =>
      $.all('button').some(
        (b) => b.textContent?.trim() === 'Save' && b.getAttribute('aria-busy') === 'true',
      ),
    );
    await cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-allday"]');
    await cdp.waitUntil(
      ($, field: string) => $.el<HTMLInputElement>(field)?.value === 'Water plants',
      TITLE_FIELD,
    );
    // Still held: the next editor opened before the save could answer.
    expect((await taskById('ek-rem-milk'))?.title).not.toBe(renamed);

    app.holdEventKitWrites(false);
    await expect
      .poll(() => taskById('ek-rem-milk'), { timeout: 5000 })
      .toMatchObject({ title: renamed });
    // The chip reads the new title only once the refresh the write's
    // invalidation asked for is back, and the main process answers that
    // after the save's own reply: the save has closed what it closes.
    await cdp.waitUntil(
      ($, title: string) =>
        $.el('[data-testid="all-day-task-ek-rem-milk"]')?.textContent?.includes(title) === true,
      renamed,
    );
    expect(await editorTitle()).toBe('Water plants');
    await cdp.clickButtonWithText('Cancel');
    await cdp.waitUntil(($, field: string) => !$.has(field), TITLE_FIELD);
  });

  it('keeps Done as last pressed while an earlier press is still being saved', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-allday"]');
    await cdp.waitUntil(($) => $.has('[data-testid="task-done"]'));
    app.holdEventKitWrites(true);
    await cdp.clickTestId('task-done');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="task-done"]')?.getAttribute('aria-checked') === 'true',
    );
    await cdp.clickTestId('task-done');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="task-done"]')?.getAttribute('aria-checked') === 'false',
    );
    // Every change from here on is one nobody asked for.
    await cdp.evaluate(($) => {
      delete document.documentElement.dataset['doneMoved'];
      const box = $.el('[data-testid="task-done"]');
      if (box) {
        new MutationObserver(() => {
          document.documentElement.dataset['doneMoved'] = 'true';
        }).observe(box, { attributeFilter: ['aria-checked'] });
      }
    });
    const before = (await taskById('ek-rem-allday'))?.updatedAt ?? 0;
    app.holdEventKitWrites(false);
    // Both writes are in: the last one leaves the reminder open again.
    await expect
      .poll(async () => {
        const task = await taskById('ek-rem-allday');
        return task?.status === 'needsAction' && task.updatedAt > before;
      })
      .toBe(true);
    await cdp.waitUntil(
      ($) => $.el('[data-testid="task-done"]')?.getAttribute('aria-checked') === 'false',
    );
    expect(await cdp.evaluate(() => document.documentElement.dataset['doneMoved'])).toBeUndefined();
  });
});

// An alert on arriving at a place is not an alert at the due time: the
// form names it and keeps it through an alert change. EventKit's own read
// and write are the real-helper spec's (remindersReal.e2e.ts).
describe('A reminder that alerts at a place', () => {
  const home = { lat: 48.2, lng: 16.37, proximity: 'enter', radius: 150, title: 'Home' } as const;
  const placeTask = TaskRecord.make({
    accountId: APPLE_REMINDERS_ACCOUNT_ID,
    alarms: [-15],
    dueDate: isoToday,
    id: 'ek-rem-place',
    listId: 'ek-list-1',
    locationAlarms: [home],
    provider: 'apple',
    status: 'needsAction',
    title: 'Water the balcony',
    updatedAt: 1,
  });
  let app: App;
  beforeAll(async () => {
    app = await launchApp(
      { ...seed, tasks: [placeTask] },
      {
        reminders: {
          fixture: {
            lists: remindersFixture.lists ?? [],
            reminders: [
              {
                alarms: [-15],
                completed: false,
                dueDate: isoToday,
                id: 'ek-rem-place',
                listId: 'ek-list-1',
                locationAlarms: [home],
                priority: 0,
                title: 'Water the balcony',
                updatedAt: 1,
              },
            ],
          },
        },
      },
    );
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
    if (await app.cdp.evaluate(($) => $.has('[data-testid="editor"]'))) {
      await app.cdp.evaluate(cancelOrDiscard);
    }
  });

  const open = async () => {
    await app.cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await app.cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-place"]');
    await app.cdp.waitUntil(() => document.body.textContent.includes('Edit reminder'));
  };
  const alertFacts = () =>
    app.cdp.waitForValue(($) =>
      JSON.stringify({
        alert: $.el<HTMLSelectElement>('[data-testid="reminder-alarm"]')?.value ?? null,
        place: $.el('[data-testid="reminder-location-alarm"]')?.textContent ?? null,
      }),
    );

  it('names the place instead of an alert at the time, and keeps it through an alert change', async () => {
    const { cdp } = app;
    await open();
    expect(JSON.parse(await alertFacts())).toEqual({
      alert: '-15',
      place: 'This reminder alerts when arriving at Home — change it in Reminders.',
    });
    await cdp.evaluate(($) => $.setValue('[data-testid="reminder-alarm"]', '-60'));
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(
        async () => (await readTasks(app.userDataDir)).find((task) => task.id === 'ek-rem-place'),
        { timeout: 5000 },
      )
      .toMatchObject({ alarms: [-60], locationAlarms: [home] });
    await open();
    expect(JSON.parse(await alertFacts())).toMatchObject({ alert: '-60' });
    expect(JSON.parse(await alertFacts()).place).toContain('arriving at Home');
  });
});
