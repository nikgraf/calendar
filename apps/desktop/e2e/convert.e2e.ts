import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  launchApp,
  localDayAt,
  localIsoDaysAgo,
  localIsoOf,
  readEvents,
  readPendingOps,
  readTasks,
  type RemindersFixture,
} from './harness.ts';
import type { PageKit } from './page.ts';

// A Google account (no token: writes stay queued) next to the Reminders
// fixture. The editor's Event | Task toggle carries a new draft across
// and converts an existing item on Save; it asks only when a filled
// field has no home on the other side. A series converts whole or one
// occurrence at a time.
const isoToday = localIsoDaysAgo(0);
/** Today at the given local hour. */
const todayAt = (hour: number): number => localDayAt(0, hour);
const HOUR_MS = 60 * 60 * 1000;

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
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#3b82f6',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'Europe/Vienna',
    }),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: todayAt(11) + HOUR_MS,
      etag: '"e2e"',
      id: 'evt-plain',
      isAllDay: false,
      startTimeZone: 'Europe/Vienna',
      startUtc: todayAt(11),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Plain event',
      updatedAt: 1,
    }),
    // All day, so only what is typed on the reminder it was to become can be lost.
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: Date.parse(`${localIsoDaysAgo(-1)}T00:00:00Z`),
      etag: '"e2e-allday"',
      id: 'evt-allday',
      isAllDay: true,
      startUtc: Date.parse(`${isoToday}T00:00:00Z`),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Spring clean',
      updatedAt: 1,
    }),
    // A daily series around today, in UTC so its slots are whole days
    // apart whatever DST does in between: the week always shows several.
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: localDayAt(-3, 16) + HOUR_MS / 2,
      etag: '"e2e-daily"',
      id: 'evt-daily',
      isAllDay: false,
      recurrence: ['RRULE:FREQ=DAILY;COUNT=14'],
      startTimeZone: 'UTC',
      startUtc: localDayAt(-3, 16),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Daily review',
      updatedAt: 1,
    }),
  ],
  // A Reminders list and a Google one: a new to-do defaults to Reminders,
  // so a timed draft switches to it without a question, and Task is on
  // offer for the switch that drops the time.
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
      accountId: 'acc-e2e',
      id: 'list-e2e',
      isVisible: true,
      provider: 'google',
      title: 'Errands',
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
      status: 'needsAction',
      title: 'Call mom',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      id: 'ek-rem-2',
      listId: 'ek-list-1',
      provider: 'apple',
      status: 'needsAction',
      title: 'Buy milk',
      updatedAt: 1,
    }),
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: isoToday,
      dueTime: '17:30',
      id: 'ek-rem-3',
      listId: 'ek-list-1',
      provider: 'apple',
      status: 'needsAction',
      title: 'Book tickets',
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
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      id: 'ek-rem-2',
      listId: 'ek-list-1',
      priority: 0,
      title: 'Buy milk',
      updatedAt: 1,
    },
    {
      alarms: [],
      completed: false,
      dueDate: isoToday,
      dueTime: '17:30',
      id: 'ek-rem-3',
      listId: 'ek-list-1',
      priority: 0,
      title: 'Book tickets',
      updatedAt: 1,
    },
  ],
};

const TITLE = 'input[placeholder="Title"]';
const LIST_SELECT = 'select[aria-label="Task list"]';
const heading = (_: PageKit, text: string) => document.body.textContent.includes(text);

describe('Converting between events and tasks', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { reminders: { fixture: remindersFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const clickTestId = async (testId: string) => {
    const point = await app.cdp.locate(`[data-testid="${testId}"]`);
    await app.cdp.click(point.x, point.y);
  };

  it('switches a new draft between the kinds, asking only when a filled field would be lost', async () => {
    const { cdp } = app;
    // The lists (and the reminder) are loaded once its chip renders: the
    // task form's default list is read when the editor opens.
    await cdp.locate('[data-testid="timed-task-ek-rem-1"]');
    const button = await cdp.locate('[aria-label="New event"]');
    await cdp.click(button.x, button.y);
    await cdp.waitUntil(heading, 'New event');
    // "+ New" opens on the Assistant where a model answers; the fields are the form's.
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Water plants'), TITLE);
    // A chosen time (the untouched 09:00 default is not one) follows the draft.
    await cdp.evaluate(($) => $.setValue('input[type="time"]', '10:30'));
    // Title, day and time all fit a reminder: no question.
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Water plants');
    expect(
      await cdp.evaluate(
        ($) => $.el('[data-testid="task-due-time"]')!.getAttribute('aria-checked') === 'true',
      ),
    ).toBe(true);
    expect(
      await cdp.evaluate(($) => $.el<HTMLInputElement>('input[aria-label="Due time"]')!.value),
    ).toBe('10:30');
    // Back to the event, and a location makes the next switch lossy.
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'New event');
    await cdp.evaluate(($) => $.setValue('input[aria-label="Location"]', 'Room 4B'));
    await clickTestId('mode-reminder');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('Switching to a reminder drops the location.');
    await cdp.clickButtonWithText('Keep as event');
    expect(await cdp.evaluate(heading, 'New event')).toBe(true);
    await clickTestId('mode-reminder');
    await cdp.waitUntil(($) => $.has('[data-testid="move-confirm"]'));
    await cdp.clickButtonWithText('Switch');
    await cdp.waitUntil(heading, 'New reminder');
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Water plants');
    // Reminder → Task keeps the fields; the time has no home on a Google
    // list, so it asks — and the Task form is date-only once switched.
    await clickTestId('mode-task');
    const dropped = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(dropped).toContain('Switching to a task drops the due time.');
    await cdp.clickButtonWithText('Keep as reminder');
    expect(await cdp.evaluate(heading, 'New reminder')).toBe(true);
    await clickTestId('mode-task');
    await cdp.waitUntil(($) => $.has('[data-testid="move-confirm"]'));
    await cdp.clickButtonWithText('Switch');
    await cdp.waitUntil(heading, 'New task');
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Water plants');
    expect(await cdp.evaluate(($) => $.has('input[aria-label="Due time"]'))).toBe(false);
    // The title typed is unsaved: Cancel asks first.
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'New task',
    );
  });

  it('refuses a day the calendar does not have, and a repeat whose end day was emptied', async () => {
    const { cdp } = app;
    const refusal = ($: PageKit) => $.text('[data-testid="form-error"]');
    const button = await cdp.locate('[aria-label="New event"]');
    await cdp.click(button.x, button.y);
    await cdp.waitUntil(heading, 'New event');
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Impossible day'), TITLE);
    await cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
    await cdp.evaluate(($) => $.setValue('select[aria-label="Repeat ends"]', 'on'));
    await cdp.evaluate(($) => $.setValue('input[aria-label="Repeat until"]', ''));
    // The fields sit far down the form: the reason, at its top, comes into view.
    await cdp.evaluate(($) => {
      const form = $.el('[data-testid="editor-form"]')!;
      form.scrollTop = form.scrollHeight;
    });
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="editor-form"]')!.scrollTop),
    ).toBeGreaterThan(0);
    await cdp.clickButtonWithText('Save');
    expect(await cdp.waitForValue(refusal)).toBe('Choose the day the repeat ends.');
    await cdp.waitUntil(($) => $.el('[data-testid="editor-form"]')!.scrollTop === 0);
    await cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'none'));
    await clickTestId('mode-task');
    await cdp.waitUntil(heading, 'New task');
    const novemberEnd = `${isoToday.slice(0, 4)}-11-31`;
    await cdp.evaluate(
      ($, day: string) => $.setValue('input[aria-label="Due date"]', day),
      novemberEnd,
    );
    await cdp.clickButtonWithText('Save');
    expect(await cdp.waitForValue(refusal)).toBe('That due date is not valid.');
    expect((await readTasks(app.userDataDir)).some((task) => task.title === 'Impossible day')).toBe(
      false,
    );
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'New task',
    );
  });

  it('keeps what one kind cannot hold through a look at the other', async () => {
    const { cdp } = app;
    const times = ($: PageKit) =>
      [...document.querySelectorAll<HTMLInputElement>('input[type="time"]')]
        .map((input) => input.value)
        .concat($.has('[data-testid="move-confirm"]') ? ['asked'] : []);
    const button = await cdp.locate('[aria-label="New event"]');
    await cdp.click(button.x, button.y);
    await cdp.waitUntil(heading, 'New event');
    await cdp.showEditorView('form');
    await cdp.evaluate(($) => $.setValue('input[type="time"]', '10:00'));
    await cdp.evaluate(($) => $.setValue('input[aria-label="End time"]', '12:30'));
    expect(await cdp.evaluate(times)).toEqual(['10:00', '12:30']);
    // A reminder has no end; the event still has its own.
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Workshop'), TITLE);
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'New event');
    expect(await cdp.evaluate(times)).toEqual(['10:00', '12:30']);
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Workshop');
    // A time changed on the reminder does move the event.
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    await cdp.evaluate(($) => $.setValue('input[aria-label="Due time"]', '15:00'));
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'New event');
    expect((await cdp.evaluate(times))[0]).toBe('15:00');
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'New event',
    );
  });

  it('leaves a to-do without a due date so through a look at the event, until that repeats', async () => {
    const { cdp } = app;
    const REPEAT = 'select[aria-label="Repeat"]';
    const undated = ($: PageKit) => $.has('[data-testid="task-no-due-date"]');
    const repeatWeekly = async () => {
      await cdp.evaluate(($, repeat: string) => {
        const select = $.el<HTMLSelectElement>(repeat)!;
        select.value = 'weekly';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, REPEAT);
      await cdp.waitUntil(($, repeat: string) => $.value(repeat) === 'weekly', REPEAT);
    };
    const button = await cdp.locate('[aria-label="New event"]');
    await cdp.click(button.x, button.y);
    await cdp.waitUntil(heading, 'New event');
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Someday'), TITLE);
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    // A repeat goes with the due date, and does not come back on the event.
    await repeatWeekly();
    await clickTestId('task-due-none');
    await cdp.waitUntil(undated);
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'New event');
    expect(await cdp.evaluate(($, repeat: string) => $.value(repeat), REPEAT)).toBe('none');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    expect(await cdp.evaluate(undated)).toBe(true);
    // Only a dated reminder repeats: the rule brings the event's day with it.
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'New event');
    await repeatWeekly();
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'New reminder');
    expect(await cdp.evaluate(undated)).toBe(false);
    expect(await cdp.evaluate(($, repeat: string) => $.value(repeat), REPEAT)).toBe('weekly');
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'New reminder',
    );
  });

  it('keeps what was typed on a converted event through a look at the event', async () => {
    const { cdp } = app;
    const NOTES = 'textarea[placeholder="Add notes"]';
    await cdp.openEditor('[title^="Plain event"]');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    await cdp.evaluate(($, notes: string) => $.setValue(notes, 'Bring the plans'), NOTES);
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'Edit event');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    expect(
      await cdp.evaluate(($, notes: string) => $.el<HTMLTextAreaElement>(notes)!.value, NOTES),
    ).toBe('Bring the plans');
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'Convert to reminder',
    );
  });

  it('converts an event into a reminder without asking when nothing is lost', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Plain event"]');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Plain event');
    expect(
      await cdp.evaluate(
        ($) => $.el('[data-testid="task-due-time"]')!.getAttribute('aria-checked') === 'true',
      ),
    ).toBe(true);
    expect(
      await cdp.evaluate(($, list: string) => $.el<HTMLSelectElement>(list)!.value, LIST_SELECT),
    ).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-list-1`);
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const converted = tasks.find((task) => task.title === 'Plain event');
        const events = await readEvents(app.userDataDir);
        return {
          eventGone: !events.some((event) => event.id === 'evt-plain'),
          listId: converted?.listId,
          provider: converted?.provider,
          timed: converted?.dueTime !== undefined,
        };
      })
      .toEqual({ eventGone: true, listId: 'ek-list-1', provider: 'apple', timed: true });
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
    const ops = await readPendingOps(app.userDataDir);
    expect(ops.some((op) => op.kind === 'delete' && op.eventId === 'evt-plain')).toBe(true);
    await cdp.locate('[data-testid^="timed-task-"][title^="Plain event"]');
  });

  it('converts a reminder into an event after confirming what it drops', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="timed-task-ek-rem-1"]');
    await cdp.waitUntil(heading, 'Edit reminder');
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'Convert to event');
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Call mom');
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('Converting this task to an event drops the priority.');
    await cdp.clickButtonWithText('Keep as task');
    expect(await cdp.evaluate(heading, 'Convert to event')).toBe(true);
    expect((await readTasks(app.userDataDir)).some((task) => task.id === 'ek-rem-1')).toBe(true);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => $.has('[data-testid="move-confirm"]'));
    await cdp.clickButtonWithText('Convert anyway');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const ops = await readPendingOps(app.userDataDir);
        return {
          created: ops.some((op) => op.kind === 'create' && op.payload?.title === 'Call mom'),
          reminderGone: !tasks.some((task) => task.id === 'ek-rem-1'),
        };
      })
      .toEqual({ created: true, reminderGone: true });
    await cdp.locate('[title^="Call mom"]');
  });

  it('carries a repeat changed for all events into the reminder, and back again', async () => {
    const { cdp } = app;
    const repeat = 'select[aria-label="Repeat"]';
    const shows = ($: PageKit, select: string, value: string) =>
      $.el<HTMLSelectElement>(select)?.value === value;
    await cdp.openEditor('[title^="Daily review"]');
    await cdp.waitUntil(shows, repeat, 'daily');
    await cdp.evaluate(($, select: string) => $.setValue(select, 'weekly'), repeat);
    await cdp.waitUntil(shows, repeat, 'weekly');
    // One occurrence cannot take it along: the event stays, and says why.
    await clickTestId('mode-reminder');
    const why = 'Choose the entire series to convert it with this repeat, or set the repeat back.';
    await cdp.waitUntil(heading, why);
    expect(await cdp.evaluate(heading, 'Edit event')).toBe(true);
    await cdp.clickButtonWithText('All events');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    await cdp.waitUntil(shows, repeat, 'weekly');
    // Taken off, it is another rule again, not the stored one.
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'Edit event');
    await cdp.evaluate(($, select: string) => $.setValue(select, 'none'), repeat);
    await cdp.waitUntil(shows, repeat, 'none');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    await cdp.waitUntil(shows, repeat, 'none');
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'Convert to reminder',
    );
  });

  it('converts one occurrence of a series and leaves the rest of it', async () => {
    const { cdp } = app;
    // The series' own event blocks, excluding the reminder one becomes.
    const series = '[data-testid^="timed-event-evt-daily"]';
    const blocks = ($: PageKit, selector: string) => $.count(selector);
    await cdp.waitUntil(($, selector: string) => $.count(selector) > 1, series);
    const before = await cdp.evaluate(blocks, series);
    await cdp.openInspector(series);
    // "This event" converts as it opens; "This and following" never does.
    const disabled = ($: PageKit) =>
      $.el<HTMLButtonElement>('[data-testid="inspector-convert"]')!.disabled;
    expect(await cdp.evaluate(disabled)).toBe(false);
    await cdp.clickButtonWithText('This and following');
    await cdp.waitUntil(disabled);
    expect(await cdp.evaluate(($) => $.el('[data-testid="inspector-convert"]')!.title)).toBe(
      'Choose "This event" or "All events" to convert',
    );
    await cdp.clickButtonWithText('This event');
    await cdp.waitUntil(
      ($) => !$.el<HTMLButtonElement>('[data-testid="inspector-convert"]')!.disabled,
    );
    await clickTestId('inspector-convert');
    await cdp.waitUntil(heading, 'Convert to reminder');
    expect(
      await cdp.evaluate(($, title: string) => $.el<HTMLInputElement>(title)!.value, TITLE),
    ).toBe('Daily review');
    // One occurrence becomes one reminder: the rule stays with the series.
    expect(
      await cdp.evaluate(($) => $.el<HTMLSelectElement>('select[aria-label="Repeat"]')!.value),
    ).toBe('none');
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const converted = tasks.find((task) => task.title === 'Daily review');
        const events = await readEvents(app.userDataDir);
        const ops = await readPendingOps(app.userDataDir);
        // The series' only queued change: the delete of the occurrence it skips now.
        const skips = ops.filter((op) => op.eventId.startsWith('evt-daily'));
        const slot = skips[0]?.payload?.originalStartUtc;
        return {
          dueOnItsDay: slot !== undefined && converted?.dueDate === localIsoOf(slot),
          provider: converted?.provider,
          repeats: converted?.recurrence !== undefined,
          rule: events.find((event) => event.id === 'evt-daily')?.recurrence,
          skips: skips.map((op) => `${op.kind} ${op.payload?.status ?? ''}`),
        };
      })
      .toEqual({
        dueOnItsDay: true,
        provider: 'apple',
        repeats: false,
        rule: ['RRULE:FREQ=DAILY;COUNT=14'],
        skips: ['delete cancelled'],
      });
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
    // That day's block is gone, the others stay, and the reminder shows: at
    // its time, or in today's lane when the occurrence was a past one.
    await cdp.waitUntil(
      ($, selector: string, count: number) => $.count(selector) === count,
      series,
      before - 1,
    );
    await cdp.locate('[data-testid*="task-"][title^="Daily review"]');
  });

  it('asks about fields typed on a saved reminder before it moves to a Google list', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="all-day-task-ek-rem-2"]');
    await cdp.waitUntil(heading, 'Edit reminder');
    // None of this is saved: the stored reminder has nothing to lose.
    await cdp.clickButtonWithText('High');
    await clickTestId('task-due-time');
    await clickTestId('mode-task');
    await cdp.waitUntil(heading, 'Move to task');
    await cdp.evaluate(($, title: string) => $.setValue(title, ''), TITLE);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(heading, 'A title and task list are required.');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Buy oat milk'), TITLE);
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain(
      'Moving this task to Google Tasks drops the due time and the priority.',
    );
    // The refusal before belongs to a Save that is over.
    expect(await cdp.evaluate(heading, 'A title and task list are required.')).toBe(false);
    await cdp.clickButtonWithText('Keep here');
    expect((await readTasks(app.userDataDir)).some((task) => task.id === 'ek-rem-2')).toBe(true);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => $.has('[data-testid="move-confirm"]'));
    await cdp.clickButtonWithText('Move anyway');
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        return {
          provider: tasks.find((task) => task.title === 'Buy oat milk')?.provider,
          reminderGone: !tasks.some((task) => task.id === 'ek-rem-2'),
        };
      })
      .toEqual({ provider: 'google', reminderGone: true });
  });

  it('asks about a priority typed on the reminder an event was to become', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Spring clean"]');
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    await cdp.clickButtonWithText('High');
    await clickTestId('mode-task');
    await cdp.waitUntil(heading, 'Convert to task');
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('Converting this event to a task drops the priority.');
    await cdp.clickButtonWithText('Keep as event');
    expect((await readEvents(app.userDataDir)).some((event) => event.id === 'evt-allday')).toBe(
      true,
    );
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(
      (_: PageKit, text: string) => !document.body.textContent.includes(text),
      'Convert to task',
    );
  });

  it('asks about a place typed on a saved event before it becomes a to-do', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Spring clean"]');
    await cdp.evaluate(($) => $.setValue('input[aria-label="Location"]', 'Room 4B'));
    await clickTestId('mode-reminder');
    await cdp.waitUntil(heading, 'Convert to reminder');
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('Converting this event to a reminder drops the location.');
    await cdp.clickButtonWithText('Convert anyway');
    await expect
      .poll(async () =>
        (await readTasks(app.userDataDir)).some((task) => task.title === 'Spring clean'),
      )
      .toBe(true);
  });

  it('asks about a priority typed on a saved to-do before it becomes an event', async () => {
    const { cdp } = app;
    await cdp.clickTaskChip('[data-testid="timed-task-ek-rem-3"]');
    await cdp.waitUntil(heading, 'Edit reminder');
    await cdp.clickButtonWithText('High');
    await clickTestId('mode-event');
    await cdp.waitUntil(heading, 'Convert to event');
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('Converting this task to an event drops the priority.');
    await cdp.clickButtonWithText('Keep as task');
  });
});
