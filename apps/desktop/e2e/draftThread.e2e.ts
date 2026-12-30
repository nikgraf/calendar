import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  TaskListInfo,
  Temporal,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  launchApp,
  readDeviceSetting,
  readEvents,
  readTasks,
  refuseNewEvents,
} from './harness.ts';
import type { PageKit } from './page.ts';

// The draft thread: a phrase to the editor's Assistant makes drafts the grid
// draws hatched, every later phrase changes them, Undo shows the step
// before (kept with "Use this"), Save writes. The form is the same draft's
// other view: mounted behind the Assistant, so its fields are read here
// wherever the draft is, and brought forward (`showEditorView`) before one
// is clicked. The model is the deterministic fixture, so phrases are in its grammar —
// `Title | +N | HH:MM-HH:MM | Location`, empty parts in a change meaning
// "unchanged" — and nothing here depends on the date or on Apple
// Intelligence. Two calendars (Work sorts first: the default), two
// Google task lists and a Reminders list (the fixture's), so drafts can go
// to different places as different kinds.
const WORK = '#3b82f6';
const YOGA = '#16a34a';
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
      colorHex: WORK,
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'Europe/Vienna',
    }),
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: YOGA,
      id: 'cal-yoga',
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      summary: 'Yoga',
      timeZone: 'Europe/Vienna',
    }),
  ],
  events: [],
  taskLists: [
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#ff9500',
      id: 'ek-groceries',
      isVisible: true,
      provider: 'apple',
      title: 'Groceries',
    }),
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-errands',
      isVisible: true,
      provider: 'google',
      title: 'Errands',
    }),
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-house',
      isVisible: true,
      provider: 'google',
      title: 'House',
    }),
  ],
};
const reminders = {
  fixture: {
    lists: [
      { allowsModifications: true, colorHex: '#ff9500', id: 'ek-groceries', title: 'Groceries' },
    ],
  },
};

const INPUT = '[data-testid="quick-add-input"]';
const TITLE = 'input[placeholder="Title"]';
const START = 'input[aria-label="Start time"]';
// CDP key events don't carry macOS meta reliably: dispatch ⌘N to the app's own window listener.
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};
const blocks = ($: PageKit) => $.count('[data-testid="draft-block"]');
const blockAt = ($: PageKit, start: string) =>
  $.has(`[data-testid="draft-block"][data-draft-start="${start}"]`);
// The conversation: what was said, a row per step not on show, the card of the one that is.
const said = ($: PageKit) => $.count('[data-testid="assistant-said"]');
const versions = ($: PageKit) => $.count('[data-testid="assistant-version"]');
const card = ($: PageKit, part: string) => $.text(`[data-testid="assistant-card-${part}"]`);
const changed = ($: PageKit) => $.text('[data-testid="assistant-changed"]');
const stepPosition = ($: PageKit) => $.text('[data-testid="step-position"]');
const saveIsOff = ($: PageKit) => $.button('Save')?.disabled === true;
const marked = ($: PageKit, selector: string) => $.el(selector)?.dataset.marked === '';
const position = ($: PageKit) => $.text('[data-testid="draft-position"]');
const titleIs = ($: PageKit, title: string, want: string) => $.value(title) === want;
const retitle = ($: PageKit, title: string) => $.setValue('input[placeholder="Title"]', title);
const headingIs = ($: PageKit, text: string) => $.text('[data-testid="editor-title"]') === text;
const valueOf = ($: PageKit, selector: string) => $.value(selector);
const CALENDAR = 'select[aria-label="Calendar"]';
const LIST = 'select[aria-label="Task list"]';
const setSelect = ($: PageKit, selector: string, value: string) => {
  const element = $.el<HTMLSelectElement>(selector)!;
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(
    element,
    value,
  );
  element.dispatchEvent(new Event('change', { bubbles: true }));
};
const priority = ($: PageKit) =>
  $.text('[aria-label="Priority"] [role="radio"][aria-checked="true"]');
const pickPriority = ($: PageKit, label: string) => {
  $.all('[aria-label="Priority"] [role="radio"]')
    .find((option) => option.textContent === label)!
    .click();
};
const asked = ($: PageKit) => $.has('[data-testid="move-confirm"]');
const ALERT = '[data-testid="reminder-alarm"]';
const NOTES = 'textarea[placeholder="Add notes"]';
const EVENT_NOTES = '[data-testid="editor-notes"]';
const URL_FIELD = 'input[placeholder="https://"]';
const REPEAT = 'select[aria-label="Repeat"]';
const alertLabel = ($: PageKit, alert: string) => $.text(`${alert} option:checked`);
const disabled = ($: PageKit, testId: string) =>
  $.el<HTMLButtonElement>(`[data-testid="${testId}"]`)?.disabled === true;
/** Not to be typed into, by itself or by the fieldset around it. */
const isOff = ($: PageKit, selector: string) => $.el(selector)?.matches(':disabled') === true;
const colorAt = ($: PageKit, start: string) =>
  $.el(`[data-testid="draft-block"][data-draft-start="${start}"]`)?.dataset.color ?? '';

const GROCERIES = '#ff9500';
// A new item's form, drawn as a draft while no phrase has made one.
const FORM_DRAFT = '[data-testid="draft-block"][data-draft="form"]';
const LANE = '[data-testid="all-day-lane"]';
const laneDraftOn = ($: PageKit, lane: string, day: string) =>
  $.has(`${lane} [data-testid="draft-chip"][data-draft-day="${day}"]`);
/**
 * A point on a day's column of the week grid at a minute of the day, the
 * grid scrolled to bring it to the middle.
 */
const gridPoint = ($: PageKit, day: string, minute: number) => {
  const column = $.el(`[data-testid="week-grid"] [role="button"][data-day="${day}"]`)!;
  let scroller = column.parentElement;
  while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  const offset = (column.getBoundingClientRect().height * minute) / (24 * 60);
  scroller!.scrollTop = offset - scroller!.clientHeight / 2;
  const rect = column.getBoundingClientRect();
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + offset) };
};

/** Closes the editor: Escape out of a field and then the editor, Discard Changes if it asks. */
const leaveEditor = async (cdp: App['cdp']) => {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!(await cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
      return;
    }
    await cdp.escapeOrDiscard();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
};

/** A paste as the OS would deliver it, on the window: the text as text/plain. */
const paste = (_: PageKit, text: string) => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  window.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
  );
};

describe('The draft thread', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { model: 'fixture', reminders });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async () => {
    // A failure above must not strand an editor for the next test.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  /** Presses a draft's block and lets go an hour below, on the free grid: no new event may open. */
  const slideOff = async (from: { x: number; y: number }) => {
    const { cdp } = app;
    await cdp.mouse('mousePressed', from.x, from.y);
    await cdp.mouse('mouseMoved', from.x, from.y + 48);
    await cdp.mouse('mouseReleased', from.x, from.y + 48);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await cdp.evaluate(($) => $.has('[data-testid="discard-confirm"]'))).toBe(false);
  };

  it('draws a phrase as a draft, moves it on a second phrase, takes it back on Undo, and writes it on Save', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('Dinner | +2 | 19:00-20:00');
    // The draft is on the grid, hatched and outlined; the answer is its
    // card, and the form behind holds it.
    await cdp.waitUntil(blockAt, '19:00');
    expect(await cdp.evaluate(blocks)).toBe(1);
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Dinner');
    expect(await cdp.evaluate(titleIs, TITLE, 'Dinner')).toBe(true);
    expect(await cdp.evaluate(said)).toBe(1);
    expect(await cdp.evaluate(stepPosition)).toBe('1 of 1');
    // The step that made the draft changed nothing of it.
    expect(await cdp.evaluate(changed)).toBe('');
    // The field is free for the next phrase.
    expect(
      await cdp.evaluate(($, input: string) => $.el<HTMLInputElement>(input)!.value, INPUT),
    ).toBe('');

    // A change: the same field, the block moves, the form follows, and
    // the card marks the time with the old one beside it.
    await cdp.say('| | 20:00-21:00');
    await cdp.waitUntil(blockAt, '20:00');
    expect(await cdp.evaluate(blocks)).toBe(1);
    await cdp.waitUntil(($, start: string) => $.value(start) === '20:00', START);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    expect(await cdp.evaluate(said)).toBe(2);
    // The first step is a row above, with the way back to it.
    expect(await cdp.evaluate(versions)).toBe(1);
    expect(await cdp.evaluate(card, 'time')).toBe('20:00–21:0019:00–20:00');
    expect(await cdp.evaluate(changed)).toBe('Changed: time');

    // Undo shows the step before: the block and the form are back, and
    // nothing is written while it is only looked at.
    await cdp.clickTestId('assistant-undo');
    await cdp.waitUntil(blockAt, '19:00');
    await cdp.waitUntil(($, start: string) => $.value(start) === '19:00', START);
    expect(await cdp.evaluate(stepPosition)).toBe('1 of 2');
    expect(await cdp.evaluate(saveIsOff)).toBe(true);
    // "Use this" keeps it and lets the later step go.
    await cdp.clickTestId('step-use');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await cdp.evaluate(said)).toBe(1);
    expect(await cdp.evaluate(blockAt, '19:00')).toBe(true);

    // Save writes the draft; no draft is left on the grid, the event is.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 0);
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((event) => event.title === 'Dinner'),
      )
      .toMatchObject({ calendarId: 'cal-e2e', isAllDay: false });
    await cdp.locate('[title^="Dinner ·"]');
  });

  it('reads a note and a notification from the phrase into the form, and adds to them turn by turn', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // The fixture's extras: the model answers the note and the notification with the event.
    await cdp.say('Dentist | +2 | 10:00-11:00 | | remind 30, note: bring the card');
    await cdp.waitUntil(blockAt, '10:00');
    expect(await cdp.evaluate(titleIs, TITLE, 'Dentist')).toBe(true);
    await cdp.waitUntil(($) => $.value('[data-testid="editor-notes"]') === 'bring the card');
    expect(await cdp.evaluate(valueOf, '[data-testid="event-reminder-0"]')).toBe('30');
    // The card lists both.
    expect(await cdp.evaluate(card, 'reminders')).toBe('30 minutes before');
    expect(await cdp.evaluate(card, 'notes')).toBe('bring the card');

    // A notification alone: the row joins and is the one marked.
    await cdp.say('remind 60');
    await cdp.waitUntil(($) => $.value('[data-testid="event-reminder-1"]') === '60');
    expect(await cdp.evaluate(valueOf, '[data-testid="event-reminder-0"]')).toBe('30');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-changed"]') === 'Changed: notifications',
    );
    await cdp.waitUntil(marked, '[data-testid="event-reminders"]');
    expect(await cdp.evaluate(marked, '[data-testid="editor-notes"]')).toBe(false);
    // A note added by a step joins the notes on a line of its own.
    await cdp.say('note: ask about the fee');
    await cdp.waitUntil(
      ($) => $.value('[data-testid="editor-notes"]') === 'bring the card\nask about the fee',
    );
    expect(await cdp.evaluate(valueOf, '[data-testid="event-reminder-1"]')).toBe('60');
    await cdp.waitUntil(marked, '[data-testid="editor-notes"]');
    expect(await cdp.evaluate(marked, '[data-testid="event-reminders"]')).toBe(false);
    // Undo, kept: the note is back, the notifications with it untouched.
    await cdp.clickTestId('assistant-undo');
    await cdp.waitUntil(($) => $.value('[data-testid="editor-notes"]') === 'bring the card');
    await cdp.clickTestId('step-use');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    expect(await cdp.evaluate(valueOf, '[data-testid="editor-notes"]')).toBe('bring the card');
    expect(await cdp.evaluate(valueOf, '[data-testid="event-reminder-1"]')).toBe('60');
  });

  it('lists every step in the conversation, the newest as a card, and marks what it changed in the form', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('Gym | +3 | 07:00-08:00');
    await cdp.waitUntil(blockAt, '07:00');
    for (const [start, end] of [
      ['08:00', '09:00'],
      ['09:00', '10:00'],
      ['10:00', '11:00'],
    ] as const) {
      await cdp.say(`| | ${start}-${end}`);
      await cdp.waitUntil(blockAt, start);
    }
    // One phrase, one step: four said, three rows and the card of the fourth.
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '4 of 4');
    expect(await cdp.evaluate(said)).toBe(4);
    expect(await cdp.evaluate(versions)).toBe(3);
    expect(await cdp.evaluate(card, 'time')).toBe('10:00–11:0009:00–10:00');
    // The first row is the step that made it.
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="assistant-version"]')!.textContent),
    ).toContain('Gym');
    // The form marks the times the last step moved, and stays marked; the title it left alone.
    await cdp.showEditorView('form');
    expect(await cdp.evaluate(marked, START)).toBe(true);
    expect(await cdp.evaluate(marked, TITLE)).toBe(false);
    // An edit by hand is a step too, and the newest: nothing is marked under the hand.
    await cdp.type(TITLE, ' (legs)');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '5 of 5');
    await cdp.waitUntil(($, start: string) => !($.el(start)?.dataset.marked === ''), START);
    // Back in the conversation it is a row's worth: the card of version 5, by hand.
    await cdp.showEditorView('assistant');
    expect(await cdp.evaluate(versions)).toBe(4);
    expect(await cdp.evaluate(card, 'title')).toContain('(legs)');
  });

  it('opens a pasted mail as one thread of drafts: the pager and the blocks switch the form, Remove drops one, Add all writes the rest', async () => {
    const { cdp } = app;
    // All on today: a block is clicked on the grid, and a draft a day on
    // sits in next week on a Sunday, off the week on view.
    await cdp.evaluate(
      paste,
      [
        // All on today, so every block is on the grid together whatever the
        // weekday: on the week's last day "+1" is next week's first.
        'Standup | +0 | 09:00-09:30 | Room 4',
        'Planning | +0 | 14:00-15:00',
        'Review | +0 | 16:00-17:00',
      ].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 3');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 3);
    expect(await cdp.evaluate(titleIs, TITLE, 'Standup')).toBe(true);
    // The conversation: the focused draft as a card, the others a line each.
    expect(await cdp.evaluate(card, 'title')).toBe('Standup');
    expect(await cdp.evaluate(($) => $.count('[data-testid="assistant-draft"]'))).toBe(2);

    // A press that slides off another draft's block is given up: no new event.
    const planning = await cdp.locate('[data-testid="draft-block"][data-draft-start="14:00"]');
    await slideOff(planning);
    expect(await cdp.evaluate(($) => $.text('[data-testid="draft-position"]'))).toBe('1 of 3');

    // A click on it focuses it.
    await cdp.click(planning.x, planning.y);
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '2 of 3');
    await cdp.waitUntil(titleIs, TITLE, 'Planning');
    expect(
      await cdp.evaluate(($) =>
        $.has('[data-testid="draft-block"][data-draft-start="14:00"][data-focused]'),
      ),
    ).toBe(true);

    // The pager: next, then Remove drops the third.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '3 of 3');
    await cdp.waitUntil(titleIs, TITLE, 'Review');
    await cdp.clickTestId('draft-remove');
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '2 of 2');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 2);
    await cdp.waitUntil(titleIs, TITLE, 'Planning');

    // Add all: both written, the editor closed, no draft left.
    await cdp.clickTestId('draft-add-all');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 0);
    await expect
      .poll(async () => {
        const events = await readEvents(app.userDataDir);
        return ['Standup', 'Planning', 'Review'].map((title) =>
          events.some((event) => event.title === title),
        );
      })
      .toEqual([true, true, false]);
    expect(
      (await readEvents(app.userDataDir)).find((event) => event.title === 'Standup'),
    ).toMatchObject({ location: 'Room 4' });
  });

  it('keeps the kind, calendar or list picked for each draft, and Add all writes events and to-dos alike', async () => {
    const { cdp } = app;
    // The drafts come in date order, all-day first: Breakfast, Post office, Buy milk, Retro.
    await cdp.evaluate(
      paste,
      [
        'Breakfast | +0 | 08:00-08:30',
        'Buy milk | +1 | 07:00-07:30',
        'Post office | +1',
        'Retro | +1 | 16:00-17:00',
      ].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 4');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    // By hand from here: the form, with the pager above it as above the conversation.
    await cdp.showEditorView('form');

    // The first goes to Yoga: its block takes the color.
    await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-yoga');
    await cdp.waitUntil(
      ($, yoga: string) =>
        ($.el('[data-testid="draft-block"][data-draft-start="08:00"]')?.dataset.color ?? '') ===
        yoga,
      YOGA,
    );

    // The second becomes a task on the Google list.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Post office');
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(headingIs, 'New task');
    expect(await cdp.evaluate(valueOf, LIST)).toBe('acc-e2e:list-errands');

    // The third shows as the event it is — not a task, nothing asked —
    // and becomes a high-priority reminder.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Buy milk');
    expect(await cdp.evaluate(headingIs, 'New event')).toBe(true);
    expect(await cdp.evaluate(asked)).toBe(false);
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.evaluate(pickPriority, 'High');
    await cdp.waitUntil(
      ($) => $.text('[aria-label="Priority"] [role="radio"][aria-checked="true"]') === 'High',
    );

    // The fourth, never shown, starts in the calendar the form has (Yoga); it goes to Work.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Retro');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
    await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-e2e');

    // Back through them: each as it was left, and nothing asked.
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Buy milk');
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(priority)).toBe('High');
    expect(await cdp.evaluate(valueOf, LIST)).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Post office');
    await cdp.waitUntil(headingIs, 'New task');
    expect(await cdp.evaluate(valueOf, LIST)).toBe('acc-e2e:list-errands');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
    expect(await cdp.evaluate(asked)).toBe(false);
    // Each event draft drawn in its own calendar's color.
    await cdp.waitUntil(
      ($, work: string) =>
        ($.el('[data-testid="draft-block"][data-draft-start="16:00"]')?.dataset.color ?? '') ===
        work,
      WORK,
    );
    expect(await cdp.evaluate(colorAt, '08:00')).toBe(YOGA);

    // Add all: every draft where it was put, as what it was made.
    await cdp.clickTestId('draft-add-all');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const events = await readEvents(app.userDataDir);
        return ['Breakfast', 'Retro'].map(
          (title) => events.find((event) => event.title === title)?.calendarId,
        );
      })
      .toEqual(['cal-yoga', 'cal-e2e']);
    await expect
      .poll(async () => {
        const tasks = await readTasks(app.userDataDir);
        const milk = tasks.find((task) => task.title === 'Buy milk');
        const post = tasks.find((task) => task.title === 'Post office');
        return {
          milk: [milk?.provider, milk?.listId, milk?.priority, milk?.dueTime],
          post: [post?.provider, post?.listId],
        };
      })
      .toEqual({
        milk: ['apple', 'ek-groceries', 'high', '07:00'],
        post: ['google', 'list-errands'],
      });
  });

  it('gives a to-do draft made an event its own hour and place, not what another draft left in the form', async () => {
    const { cdp } = app;
    // Drafts at one start come in the order of their titles.
    await cdp.evaluate(
      paste,
      ['Call Anna | +0 | 10:00-10:20', 'Workshop | +0 | 10:00-12:30 | Room 4'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Call Anna');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    // The hidden event form now holds the other draft, at the same start.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Workshop');
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Call Anna');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(valueOf, START)).toBe('10:00');
    expect(await cdp.evaluate(valueOf, 'input[aria-label="End time"]')).toBe('11:00');
    expect(await cdp.evaluate(valueOf, 'input[aria-label="Location"]')).toBe('');
    await leaveEditor(cdp);
  });

  it('keeps why a draft was refused in Add all on the way to it, and lets it go once that is left', async () => {
    const { cdp } = app;
    const reason = ($: PageKit) => $.has('[data-testid="draft-batch-error"]');
    await cdp.evaluate(
      paste,
      ['Breakfast | +0 | 08:00-08:30', 'Refused lunch | +0 | 12:00-13:00'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.showEditorView('form');
    const allow = await refuseNewEvents(app.userDataDir, 'Refused lunch');
    try {
      await cdp.clickTestId('draft-add-all');
      await cdp.waitUntil(reason);
      // The first is still on show: the reason is about the one behind it.
      expect(await cdp.evaluate(position)).toBe('1 of 2');
      await cdp.clickTestId('draft-next');
      await cdp.waitUntil(titleIs, TITLE, 'Refused lunch');
      expect(await cdp.evaluate(reason)).toBe(true);
      await cdp.clickTestId('draft-prev');
      await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
      expect(await cdp.evaluate(reason)).toBe(false);
    } finally {
      await allow();
    }
    await leaveEditor(cdp);
  });

  it('gives a draft its own place, calendar and list back when it is of its first kind again', async () => {
    const { cdp } = app;
    const LOCATION = 'input[aria-label="Location"]';
    const GROCERIES = `${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`;
    await cdp.evaluate(
      paste,
      ['Call Anna | +0 | 10:00-10:20', 'Workshop | +0 | 10:00-12:30 | Room 4'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Call Anna');
    await cdp.showEditorView('form');
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Workshop');
    // The second goes to Yoga and is made a reminder, its place given up as asked.
    await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-yoga');
    await cdp.waitUntil(($, field: string) => $.value(field) === 'acc-e2e:cal-yoga', CALENDAR);
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(asked);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(valueOf, LIST)).toBe(GROCERIES);

    // The first goes to Work, is a task on the House list for a moment, and an event again.
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Call Anna');
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-e2e');
    await cdp.waitUntil(($, field: string) => $.value(field) === 'acc-e2e:cal-e2e', CALENDAR);
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(asked);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New task');
    await cdp.evaluate(setSelect, LIST, 'acc-e2e:list-house');
    await cdp.waitUntil(($, field: string) => $.value(field) === 'acc-e2e:list-house', LIST);
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');

    // The second is an event again: in Yoga and Room 4, not in the first one's.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Workshop');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
    expect(await cdp.evaluate(valueOf, LOCATION)).toBe('Room 4');

    // The first, made a task again, is on House, not on the second one's list.
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Call Anna');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-e2e');
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(asked);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New task');
    expect(await cdp.evaluate(valueOf, LIST)).toBe('acc-e2e:list-house');
    await leaveEditor(cdp);
  });

  it('says why Add all stopped only while the draft it stopped at is there and not left since', async () => {
    const { cdp } = app;
    const nextIsOn = ($: PageKit) =>
      $.el<HTMLButtonElement>('[data-testid="draft-next"]')?.disabled === false;
    await cdp.evaluate(
      paste,
      ['Breakfast | +0 | 08:00-08:30', 'Lunch | +0 | 12:00-13:00'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.showEditorView('form');
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Lunch');
    await cdp.evaluate(retitle, '');
    await cdp.waitUntil(titleIs, TITLE, '');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');

    // The second has no title: it takes the form, with the reason.
    await cdp.clickTestId('draft-add-all');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-batch-error"]'));
    expect(await cdp.evaluate(position)).toBe('2 of 2');
    // Named, and left for the other: nothing is wrong any more.
    await cdp.evaluate(retitle, 'Brunch');
    await cdp.waitUntil(titleIs, TITLE, 'Brunch');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    expect(await cdp.evaluate(($) => $.has('[data-testid="draft-batch-error"]'))).toBe(false);

    // Removed instead of named, the reason goes with it.
    await cdp.waitUntil(nextIsOn);
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Brunch');
    await cdp.evaluate(retitle, '');
    await cdp.waitUntil(titleIs, TITLE, '');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    await cdp.clickTestId('draft-add-all');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-batch-error"]'));
    await cdp.clickTestId('draft-remove');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    expect(await cdp.evaluate(($) => $.has('[data-testid="draft-batch-error"]'))).toBe(false);
    await leaveEditor(cdp);
  });

  it('keeps an emptied repeat end with its event draft, and Add all asks for the day', async () => {
    const { cdp } = app;
    const ENDS = 'select[aria-label="Repeat ends"]';
    const UNTIL = 'input[aria-label="Repeat until"]';
    await cdp.evaluate(
      paste,
      ['Breakfast | +0 | 08:00-08:30', 'Sport | +0 | 12:00-13:00'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.showEditorView('form');
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Sport');
    await cdp.evaluate(setSelect, REPEAT, 'weekly');
    await cdp.waitUntil(($, field: string) => $.has(field), ENDS);
    await cdp.evaluate(setSelect, ENDS, 'on');
    await cdp.waitUntil(($, field: string) => $.has(field), UNTIL);
    await cdp.evaluate(($, field: string) => $.setValue(field, ''), UNTIL);
    await cdp.waitUntil(($, field: string) => $.value(field) === '', UNTIL);
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Breakfast');
    // The other draft has none of it.
    expect(await cdp.evaluate(valueOf, REPEAT)).toBe('none');

    await cdp.clickTestId('draft-add-all');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="draft-batch-error"]')?.includes('Choose the day the repeat ends.') ===
        true,
    );
    await cdp.waitUntil(titleIs, TITLE, 'Sport');
    expect(await cdp.evaluate(valueOf, ENDS)).toBe('on');
    expect(await cdp.evaluate(valueOf, UNTIL)).toBe('');

    // A turn that leaves the repeat alone leaves the emptied day too.
    await cdp.showEditorView('assistant');
    await cdp.say('| | 14:00-15:00');
    await cdp.waitUntil(blockAt, '14:00');
    await cdp.showEditorView('form');
    await cdp.waitUntil(($, field: string) => $.value(field) === '14:00', START);
    expect(await cdp.evaluate(valueOf, ENDS)).toBe('on');
    expect(await cdp.evaluate(valueOf, UNTIL)).toBe('');
    await leaveEditor(cdp);
  });

  it('keeps the drafts where they are while a kind switch asks its question', async () => {
    const { cdp } = app;
    await cdp.evaluate(
      paste,
      ['Dinner | +0 | 19:00-20:00 | Room 4', 'Retro | +1 | 16:00-17:00'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Dinner');
    await cdp.showEditorView('form');
    // A to-do has no place: the switch asks before it lets go of one.
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(asked);
    // The answer is this draft's. Until it is given the form is between
    // two kinds, and the pager and Remove wait: moved on, the answer would
    // land on the draft focused by then.
    expect(await cdp.evaluate(disabled, 'draft-next')).toBe(true);
    expect(await cdp.evaluate(disabled, 'draft-remove')).toBe(true);
    // Nor is the form typed into meanwhile: a place added now would go unasked.
    expect(await cdp.evaluate(isOff, TITLE)).toBe(true);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New task');
    expect(await cdp.evaluate(titleIs, TITLE, 'Dinner')).toBe(true);
    expect(await cdp.evaluate(position)).toBe('1 of 2');
    // The other draft is as it came.
    await cdp.waitUntil(
      ($) => !($.el<HTMLButtonElement>('[data-testid="draft-next"]')?.disabled === true),
    );
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Retro');
    await cdp.waitUntil(headingIs, 'New event');
  });

  it('keeps notes typed before the first phrase when it is read as the other kind', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.showEditorView('form');
    await cdp.type(EVENT_NOTES, 'door code 4711');
    await cdp.showEditorView('assistant');
    await cdp.say('todo: Let the plumber in | +1');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.waitUntil(titleIs, TITLE, 'Let the plumber in');
    expect(await cdp.evaluate(valueOf, NOTES)).toBe('door code 4711');
    expect(await cdp.evaluate(card, 'notes')).toBe('door code 4711');
  });

  it('keeps the title, place and repeat typed before a first phrase that gives none', async () => {
    const { cdp } = app;
    const place = 'input[aria-label="Location"]';
    const fill = async () => {
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.showEditorView('form');
      await cdp.type(TITLE, 'Dentist');
      await cdp.type(place, 'Room 4');
      await cdp.evaluate(setSelect, REPEAT, 'weekly');
      await cdp.waitUntil(($, repeat: string) => $.value(repeat) === 'weekly', REPEAT);
      await cdp.showEditorView('assistant');
    };
    const held = ($: PageKit, where: string, repeat: string) =>
      $.value(where) === 'Room 4' && $.value(repeat) === 'weekly';
    // Words that only ask for free time name nothing.
    await fill();
    await cdp.say('find a free hour tomorrow');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-card-time"]'));
    await cdp.waitUntil(titleIs, TITLE, 'Dentist');
    await cdp.waitUntil(held, place, REPEAT);
    await leaveEditor(cdp);
    // An event's words always name it; the place and the repeat stay.
    await fill();
    await cdp.say('Checkup | +2 | 10:00-11:00');
    await cdp.waitUntil(titleIs, TITLE, 'Checkup');
    await cdp.waitUntil(held, place, REPEAT);
  });

  it('takes the note and notification a first phrase gives an event made of a new to-do', async () => {
    const { cdp } = app;
    const open = async () => {
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.showEditorView('form');
      await cdp.clickTestId('mode-reminder');
      await cdp.waitUntil(headingIs, 'New reminder');
      await cdp.type(NOTES, 'ring twice');
    };
    const saysDentist = async () => {
      await cdp.showEditorView('assistant');
      await cdp.say('Dentist | +2 | 10:00-11:00 | | remind 30, note: bring the card');
    };
    const holds = ($: PageKit) =>
      $.value('[data-testid="editor-notes"]') === 'ring twice\nbring the card' &&
      $.value('[data-testid="event-reminder-0"]') === '30';
    // Nothing is lost on the way: no question.
    await open();
    await saysDentist();
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.waitUntil(holds);
    await leaveEditor(cdp);
    // A priority is: the switch asks first.
    await open();
    await cdp.evaluate(pickPriority, 'High');
    await saysDentist();
    await cdp.waitUntil(asked);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.waitUntil(holds);
  });

  it('keeps a link a reminder brought into an event with that draft, not the next one', async () => {
    const { cdp } = app;
    const link = 'https://example.com/invoice/42';
    await cdp.evaluate(
      paste,
      ['Pay invoice | +0 | 09:00-09:30', 'Cinema | +0 | 20:00-22:00'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Pay invoice');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.type(URL_FIELD, link);
    await cdp.waitUntil(($, field: string, url: string) => $.value(field) === url, URL_FIELD, link);
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');
    // Past the other draft and back: the event still has its link.
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Cinema');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Pay invoice');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(titleIs, TITLE, 'Cinema');
    await cdp.waitUntil(($) => $.button('Save')?.disabled === false);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const events = await readEvents(app.userDataDir);
        return ['Pay invoice', 'Cinema'].map((title) => {
          const event = events.find((each) => each.title === title);
          return event === undefined ? 'missing' : (event.description?.includes(link) ?? false);
        });
      })
      .toEqual([true, false]);
  });

  it('writes the draft on show as it is once Add all comes to it, its kind held until then', async () => {
    const { cdp } = app;
    await cdp.evaluate(
      paste,
      ['Standing desk | +0 | 09:00-09:30', 'Return parcel | +0 | 11:00-11:30'].join('\n'),
    );
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.showEditorView('form');
    await cdp.clickTestId('draft-next');
    await cdp.waitUntil(titleIs, TITLE, 'Return parcel');
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.clickTestId('draft-prev');
    await cdp.waitUntil(titleIs, TITLE, 'Standing desk');
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(disabled, 'mode-task')).toBe(false);
    // The reminder is written first, and waits as on a slow EventKit.
    app.holdEventKitWrites(true);
    try {
      await cdp.clickTestId('draft-add-all');
      // A switch now would settle on the next draft.
      await cdp.waitUntil(disabled, 'mode-task');
      await cdp.type(TITLE, ' delivery');
      await cdp.waitUntil(titleIs, TITLE, 'Standing desk delivery');
    } finally {
      app.holdEventKitWrites(false);
    }
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir))
          .map((event) => event.title)
          .filter((title) => title.startsWith('Standing desk')),
      )
      .toEqual(['Standing desk delivery']);
  });

  it('gives a to-do the alert the phrase says, writes it on a Reminders list, and refuses one where the list keeps none', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // A repeat picked by hand before the phrase: the switch to a reminder
    // carries it over, and the phrase's alert must not take it away.
    await cdp.showEditorView('form');
    await cdp.evaluate(setSelect, REPEAT, 'weekly');
    await cdp.waitUntil(($, repeat: string) => $.value(repeat) === 'weekly', REPEAT);
    await cdp.showEditorView('assistant');
    // The fixture's extras: the model answers the to-do with an alert 10 minutes before.
    await cdp.say('todo: Call the bank | +1 | 09:00 | | remind 10');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-card-alert"]') === '10 minutes before',
    );
    // A later turn keeps the kind: the form holds all of the step — a
    // to-do's own notes too — from the moment the step control shows it.
    const notesAtStep = await cdp.noteWhen(
      ($) => $.text('[data-testid="step-position"]') === '2 of 2',
      ($, notes: string) => $.value(notes),
      NOTES,
    );
    await cdp.say('note: ask about the fees');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    expect(await notesAtStep()).toBe('ask about the fees');
    await cdp.showEditorView('form');
    // A to-do goes to the Reminders list (over the Google one): its alert is in the picker,
    // named though the presets lack it.
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(valueOf, ALERT)).toBe('-10');
    expect(await cdp.evaluate(alertLabel, ALERT)).toBe('10 minutes before');
    expect(await cdp.evaluate(valueOf, REPEAT)).toBe('weekly');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const call = (await readTasks(app.userDataDir)).find(
          (task) => task.title === 'Call the bank',
        );
        return [call?.listId, call?.dueTime, call?.alarms, call?.recurrence?.freq];
      })
      .toEqual(['ek-groceries', '09:00', [-10], 'weekly']);

    // On the Google list a to-do keeps no alert: a turn that adds one is
    // refused, and nothing of it lands.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Post the letter | +1');
    await cdp.waitUntil(titleIs, TITLE, 'Post the letter');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="editor-title"]') === 'New task' ||
        $.has('[data-testid="move-confirm"]'),
    );
    if (await cdp.evaluate(asked)) {
      await cdp.clickTestId('move-confirm-yes');
    }
    await cdp.waitUntil(headingIs, 'New task');
    await cdp.showEditorView('assistant');
    // The phrase and the switch by hand are the steps so far.
    const steps = await cdp.evaluate(stepPosition);
    await cdp.say('remind 10');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'This list keeps no alerts — an alert can’t be saved here.',
    );
    expect(await cdp.evaluate(stepPosition)).toBe(steps);
    expect(await cdp.evaluate(card, 'alert')).toBe('');
  });

  it('gives a to-do the repeat the phrase says, writes it on a Reminders list, and refuses one where the list keeps none', async () => {
    const { cdp } = app;
    const refused = ($: PageKit) =>
      $.text('[data-testid="quick-add-status"]') ===
      'This list keeps no repeat — a repeat can’t be saved here.';
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // The fixture's extras: the model answers the to-do with a weekly repeat,
    // on the Reminders list (named, so a retry after the Google save below
    // lands it there too).
    await cdp.say('todo: Water the plants | +1 | | | repeat weekly, list Groceries');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-card-repeat"]') === 'Repeats weekly',
    );
    // On the Reminders list its repeat is in the form.
    await cdp.showEditorView('form');
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(valueOf, REPEAT)).toBe('weekly');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const plants = (await readTasks(app.userDataDir)).find(
          (task) => task.title === 'Water the plants',
        );
        return [plants?.listId, plants?.recurrence?.freq];
      })
      .toEqual(['ek-groceries', 'weekly']);

    // On the Google list a to-do keeps no repeat: a first phrase that
    // gives one is refused, and so is a later turn; nothing of it lands.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-task');
    await cdp.waitUntil(headingIs, 'New task');
    await cdp.showEditorView('assistant');
    await cdp.say('todo: Water the ferns | +1 | | | repeat weekly');
    await cdp.waitUntil(refused);
    expect(await cdp.evaluate(said)).toBe(0);
    // A refused phrase stays in the field to send again: the next replaces it.
    await cdp.evaluate(($) => $.el<HTMLInputElement>('[data-testid="quick-add-input"]')!.select());
    await cdp.say('todo: Water the ferns | +1');
    await cdp.waitUntil(titleIs, TITLE, 'Water the ferns');
    const steps = await cdp.evaluate(stepPosition);
    await cdp.say('repeat weekly');
    await cdp.waitUntil(refused);
    expect(await cdp.evaluate(stepPosition)).toBe(steps);
    expect(await cdp.evaluate(card, 'repeat')).toBe('');

    // Review (Codex): from the event form a to-do lands where a new one
    // opens, the Google list it was last made on, though the form still
    // holds the Reminders list picked a moment ago. The repeat is asked of
    // where the to-do lands.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () =>
        (await readTasks(app.userDataDir)).some((task) => task.title === 'Water the ferns'),
      )
      .toBe(true);
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.clickTestId('mode-event');
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.showEditorView('assistant');
    await cdp.say('todo: Water the palms | +1 | | | repeat weekly');
    await cdp.waitUntil(refused);
    expect(await cdp.evaluate(said)).toBe(0);
    // Named, a Reminders list keeps the repeat, though a new to-do opens on
    // the Google list: the form follows the list to a reminder. Saved there,
    // it is the list new to-dos open in again, as the specs after this find it.
    await leaveEditor(cdp);
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Water the palms | +1 | | | repeat weekly, list Groceries');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.showEditorView('form');
    expect(await cdp.evaluate(valueOf, REPEAT)).toBe('weekly');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const palms = (await readTasks(app.userDataDir)).find(
          (task) => task.title === 'Water the palms',
        );
        return [palms?.listId, palms?.recurrence?.freq];
      })
      .toEqual(['ek-groceries', 'weekly']);
  });

  it('puts a to-do on the list a phrase names from the event form, though the form still holds that list', async () => {
    const { cdp } = app;
    // A to-do saved on the Google list: new to-dos open there.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Feed the cat | +1 | | | list errands');
    await cdp.waitUntil(headingIs, 'New task');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(
        async () =>
          (await readTasks(app.userDataDir)).find((task) => task.title === 'Feed the cat')?.listId,
      )
      .toBe('list-errands');

    // Reminder and back to Event: the task form holds the Reminders list.
    const roundTrip = async () => {
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.showEditorView('form');
      await cdp.clickTestId('mode-reminder');
      await cdp.waitUntil(headingIs, 'New reminder');
      await cdp.clickTestId('mode-event');
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.showEditorView('assistant');
    };
    await roundTrip();
    await cdp.say('todo: Water the orchids | +1 | | | list Groceries');
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(valueOf, LIST)).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    expect(await cdp.evaluate(card, 'container')).toBe('Groceries');
    await leaveEditor(cdp);

    // With a repeat: the named list keeps it, so it is neither refused nor lost.
    await roundTrip();
    await cdp.say('todo: Water the orchids | +1 | | | repeat weekly, list Groceries');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-card-repeat"]') === 'Repeats weekly',
    );
    await cdp.showEditorView('form');
    expect(await cdp.evaluate(valueOf, REPEAT)).toBe('weekly');
    // Saved there, it is the list new to-dos open in again, as the specs after this find it.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const orchids = (await readTasks(app.userDataDir)).find(
          (task) => task.title === 'Water the orchids',
        );
        return [orchids?.listId, orchids?.recurrence?.freq];
      })
      .toEqual(['ek-groceries', 'weekly']);
  });

  it('puts a draft in the calendar or on the list a phrase names, and moves it with a later one', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // The fixture's extras: the model answers the calendar with the event, as the prompt listed it.
    await cdp.say('Stretching | +2 | 18:00-19:00 | | calendar yoga');
    await cdp.waitUntil(blockAt, '18:00');
    await cdp.waitUntil(
      ($, calendar: string) => $.value(calendar) === 'acc-e2e:cal-yoga',
      CALENDAR,
    );
    expect(await cdp.evaluate(colorAt, '18:00')).toBe(YOGA);
    expect(await cdp.evaluate(card, 'container')).toBe('Yoga');

    // A later turn moves it: the picker follows and is what the step marks.
    await cdp.say('calendar Work');
    await cdp.waitUntil(($, calendar: string) => $.value(calendar) === 'acc-e2e:cal-e2e', CALENDAR);
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-changed"]') === 'Changed: calendar');
    await cdp.waitUntil(marked, CALENDAR);
    expect(await cdp.evaluate(colorAt, '18:00')).toBe(WORK);
    expect(await cdp.evaluate(card, 'container')).toBe('Work');
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    // A name no calendar carries is no move: the words are answered, the draft stays.
    await cdp.say('calendar Sport');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-no-change"]'));
    expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-e2e');
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((event) => event.title === 'Stretching'),
      )
      .toMatchObject({ calendarId: 'cal-e2e' });

    // A to-do goes on the list the phrase names (the Google one, over the
    // Reminders list a new to-do opens in), and a later turn moves it: the
    // list decides the kind.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Buy stamps | +1 | | | list errands');
    await cdp.waitUntil(headingIs, 'New task');
    await cdp.waitUntil(($, list: string) => $.value(list) === 'acc-e2e:list-errands', LIST);
    expect(await cdp.evaluate(card, 'container')).toBe('Errands');
    await cdp.say('list Groceries');
    await cdp.waitUntil(headingIs, 'New reminder');
    expect(await cdp.evaluate(valueOf, LIST)).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-changed"]') === 'Changed: list');
    await cdp.waitUntil(marked, LIST);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(
        async () =>
          (await readTasks(app.userDataDir)).find((task) => task.title === 'Buy stamps')?.listId,
      )
      .toBe('ek-groceries');

    // A new reminder that holds a time is not moved to the Google list by
    // words: the list keeps none, and by hand the Task | Reminder switch
    // asks first. The turn says so, and nothing of it lands.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Water the plants | +1 | 08:00');
    await cdp.waitUntil(headingIs, 'New reminder');
    const steps = await cdp.evaluate(stepPosition);
    await cdp.say('list errands');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'Moving it to Errands drops the due time. Choose “Task” to move it.',
    );
    expect(await cdp.evaluate(stepPosition)).toBe(steps);
    expect(await cdp.evaluate(valueOf, LIST)).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    expect(await cdp.evaluate(headingIs, 'New reminder')).toBe(true);

    // The same for a first phrase over a form filled by hand: a new
    // reminder given a priority is not put on the Google list by the words
    // that name it, or Save would write the task without the priority.
    await leaveEditor(cdp);
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.showEditorView('form');
    await cdp.clickTestId('mode-reminder');
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.evaluate(pickPriority, 'High');
    await cdp.waitUntil(
      ($) => $.text('[aria-label="Priority"] [role="radio"][aria-checked="true"]') === 'High',
    );
    await cdp.showEditorView('assistant');
    await cdp.say('todo: Buy stamps | +1 | | | list errands');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'Moving it to Errands drops the priority. Choose “Task” to move it.',
    );
    expect(await cdp.evaluate(blocks)).toBe(0);
    expect(await cdp.evaluate(headingIs, 'New reminder')).toBe(true);
    expect(await cdp.evaluate(valueOf, LIST)).toBe(`${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    expect(await cdp.evaluate(priority)).toBe('High');
  });

  it('offers examples on an empty new item, and a guide that lists the names it is told and puts an example in the field', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-empty"]'));
    // A phrase the reader turns down (the fixture's to-do with no title):
    // its line stays under the field, the conversation still empty.
    await cdp.say('todo:');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="quick-add-status"]') === 'Nothing to schedule was understood.',
    );
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-empty"]'));
    // Three examples, the first naming a calendar this Mac has (Work).
    const examples = () =>
      cdp.evaluate(($) =>
        $.all('[data-testid="assistant-example"]').map((each) => each.textContent),
      );
    expect(await examples()).toEqual([
      'Team offsite Thursday at 9 in my work calendar',
      'Dentist tomorrow at 9, remind me 15 minutes before',
      'Standup every weekday at 9:30',
    ]);
    // A click puts one in the field, sent by Return like typed words.
    await cdp.evaluate(($) => {
      $.all<HTMLButtonElement>('[data-testid="assistant-example"]')[2]!.click();
    });
    await cdp.waitUntil(
      ($, input: string) => $.value(input) === 'Standup every weekday at 9:30',
      INPUT,
    );
    // Picked, as typed words would be: the turned-down phrase's line goes.
    expect(await cdp.evaluate(($) => $.text('[data-testid="quick-add-status"]'))).toBe('');

    // The guide takes the conversation's place: the calendars and lists by name, then the sections.
    await cdp.clickButtonWithText('What can I say?');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-guide"]'));
    // The link is gone with the empty conversation: the focus goes to the guide's Back.
    const focused = () =>
      cdp.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? '');
    expect(await focused()).toBe('assistant-guide-back');
    expect(
      await cdp.evaluate(($) =>
        $.all('[data-testid="assistant-guide-name"]').map(
          (row) => `${row.dataset.kind ?? ''}:${row.textContent ?? ''}`,
        ),
      ),
    ).toEqual(['heard:Work', 'heard:Yoga', 'heard:Errands', 'heard:House', 'heard:Groceries']);
    // Back returns to the empty conversation; an example picked in the guide goes to the field and closes it.
    await cdp.evaluate(($) => {
      $.el<HTMLButtonElement>('[data-testid="assistant-guide-back"]')!.click();
    });
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-empty"]'));
    // Back goes back to the link it came from.
    expect(await focused()).toBe('assistant-guide-open');
    await cdp.clickButtonWithText('What can I say?');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-guide"]'));
    await cdp.evaluate(($) => {
      $.all<HTMLButtonElement>('[data-testid="assistant-guide-example"]')
        .find((button) => button.textContent?.startsWith('Find an hour for a walk today'))!
        .click();
    });
    await cdp.waitUntil(($) => !$.has('[data-testid="assistant-guide"]'));
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('Find an hour for a walk today');
    await leaveEditor(cdp);
  });

  it('closes the guide as a phrase is sent: one turned down leaves the focus with its words', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.clickButtonWithText('What can I say?');
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-guide"]'));
    // Typed with the guide open, and turned down (the fixture's to-do with no title).
    await cdp.say('todo:');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="quick-add-status"]') === 'Nothing to schedule was understood.',
    );
    // The next keys go on with the words, not to the guide's Back.
    expect(await cdp.evaluate(($) => $.has('[data-testid="assistant-guide"]'))).toBe(false);
    await cdp.send('Input.insertText', { text: ' Buy stamps' });
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('todo: Buy stamps');
    await leaveEditor(cdp);
  });

  it('keeps words typed and not sent through a look at the form: the next key adds to them', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.type(INPUT, 'Lunch with Sarah');
    await cdp.showEditorView('form');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), INPUT);
    await cdp.send('Input.insertText', { text: ' tomorrow' });
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('Lunch with Sarah tomorrow');
    await leaveEditor(cdp);
  });

  it('sends nothing on the Return that ends an input method’s composition', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.evaluate(($, input: string) => $.el(input)!.focus(), INPUT);
    await cdp.send('Input.imeSetComposition', { selectionEnd: 4, selectionStart: 4, text: 'todo' });
    await cdp.pressEnter();
    await cdp.send('Input.insertText', { text: 'todo:' });
    // Sent, the words would have left the field, or a line would say why not.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await cdp.evaluate(($) => $.count('[data-testid="assistant-said"]'))).toBe(0);
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('todo:');
    expect(await cdp.evaluate(($) => $.text('[data-testid="quick-add-status"]'))).toBe('');
    await leaveEditor(cdp);
  });

  it('starts new events and the Assistant’s drafts in the default calendar Settings › Calendar picks', async () => {
    const { cdp } = app;
    const PICKER = '[data-testid="default-calendar-select"]';
    const stored = () => readDeviceSetting(app.userDataDir, 'newEvents');
    const settings = await app.openSettings('calendar');
    try {
      // Nothing chosen yet: Last used.
      await settings.waitUntil(($, picker: string) => $.value(picker) === 'lastUsed', PICKER);
      await settings.evaluate(setSelect, PICKER, 'acc-e2e:cal-yoga');
      // Stored the portable way, as the settings file and the iPhone name it.
      await expect.poll(stored, { timeout: 10_000 }).toEqual({
        calendar: {
          calendarId: 'cal-yoga',
          email: 'e2e@example.com',
          kind: 'google',
          title: 'Yoga',
        },
      });

      // The Assistant's draft starts in Yoga, drawn in its color, and Save writes it there.
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
      await cdp.say('Stretch | +1 | 07:00-07:30');
      await cdp.waitUntil(blockAt, '07:00');
      expect(await cdp.evaluate(colorAt, '07:00')).toBe(YOGA);
      await cdp.clickButtonWithText('Save');
      await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
      await expect
        .poll(async () =>
          (await readEvents(app.userDataDir)).find((event) => event.title === 'Stretch'),
        )
        .toMatchObject({ calendarId: 'cal-yoga' });

      // One saved in Work by hand: the next new event still starts in Yoga.
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.say('Plank | +1 | 08:00-08:30');
      await cdp.waitUntil(titleIs, TITLE, 'Plank');
      await cdp.showEditorView('form');
      await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-e2e');
      await cdp.waitUntil(($, select: string) => $.value(select) === 'acc-e2e:cal-e2e', CALENDAR);
      await cdp.clickButtonWithText('Save');
      await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
      await expect
        .poll(async () =>
          (await readEvents(app.userDataDir)).find((event) => event.title === 'Plank'),
        )
        .toMatchObject({ calendarId: 'cal-e2e' });
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
      await cdp.escapeOrDiscard();
      await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));

      // Back to Last used: the default no longer holds, and the next new
      // event opens where Plank went (Work, not the default Yoga)…
      await settings.evaluate(setSelect, PICKER, 'lastUsed');
      await expect.poll(stored, { timeout: 10_000 }).toEqual({ calendar: 'lastUsed' });
      // The calendar window hears of the setting a moment after the store
      // has it (it is written from the Settings window): an editor opened
      // before that still starts in the old default, so it is opened
      // again until this window knows. On CI that moment was long enough
      // to fail the first open (#374).
      await expect
        .poll(
          async () => {
            await cdp.evaluate(commandN);
            await cdp.waitUntil(headingIs, 'New event');
            const calendar = await cdp.evaluate(valueOf, CALENDAR);
            if (calendar !== 'acc-e2e:cal-e2e') {
              await cdp.escapeOrDiscard();
              await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
            }
            return calendar;
          },
          { timeout: 10_000 },
        )
        .toBe('acc-e2e:cal-e2e');
      // …and after one saved in Yoga, the next starts in Yoga, though Work sorts first.
      await cdp.say('Lunge | +1 | 09:00-09:30');
      await cdp.waitUntil(titleIs, TITLE, 'Lunge');
      await cdp.showEditorView('form');
      await cdp.evaluate(setSelect, CALENDAR, 'acc-e2e:cal-yoga');
      await cdp.waitUntil(($, select: string) => $.value(select) === 'acc-e2e:cal-yoga', CALENDAR);
      await cdp.clickButtonWithText('Save');
      await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
      await expect
        .poll(async () =>
          (await readEvents(app.userDataDir)).find((event) => event.title === 'Lunge'),
        )
        .toMatchObject({ calendarId: 'cal-yoga' });
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      expect(await cdp.evaluate(valueOf, CALENDAR)).toBe('acc-e2e:cal-yoga');
    } finally {
      await settings.evaluate(setSelect, PICKER, 'lastUsed');
      await app.closeSettings();
    }
  });

  it('draws a new event’s form as a draft until a phrase makes one: opened with ⌘N or on an hour, and as it is typed', async () => {
    const { cdp } = app;
    // The test before may leave the calendar on another week (a +1 draft on a Sunday).
    await cdp.clickButtonWithText('Today');
    const today = Temporal.Now.plainDateISO().toString();
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // No phrase yet: the form is the draft, focused, and the only one.
    await cdp.waitUntil(($, form: string) => $.has(`${form}[data-focused]`), FORM_DRAFT);
    expect(await cdp.evaluate(blocks)).toBe(1);
    // What is typed into the form is on its block.
    await cdp.showEditorView('form');
    await cdp.type(TITLE, 'Haircut');
    await cdp.waitUntil(($) =>
      $.text('[data-testid="draft-block"][data-focused]').includes('Haircut'),
    );
    await leaveEditor(cdp);
    expect(await cdp.evaluate(blocks)).toBe(0);

    // Opened on a free hour of today: the form is drawn at it.
    const hour = await cdp.evaluate(gridPoint, today, 12 * 60 + 30);
    await cdp.click(hour.x, hour.y);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.waitUntil(
      ($, form: string) => $.has(`${form}[data-draft-start="12:00"]`),
      FORM_DRAFT,
    );
    // The first phrase makes the thread's draft: the form's own is gone.
    await cdp.showEditorView('assistant');
    await cdp.say('Tea | +0 | 17:00-18:00');
    await cdp.waitUntil(blockAt, '17:00');
    expect(await cdp.evaluate(blocks)).toBe(1);
    expect(await cdp.evaluate(($, form: string) => $.has(form), FORM_DRAFT)).toBe(false);
  });

  it('draws a to-do draft as the to-do it would be: at its time on a Reminders list, on its day on a Google list, nowhere without a day', async () => {
    const { cdp } = app;
    // The test before may leave the calendar on another week (a +1 draft on a Sunday).
    await cdp.clickButtonWithText('Today');
    const today = Temporal.Now.plainDateISO().toString();
    const TODO_BLOCK = '[data-testid="draft-block"][data-item="todo"]';
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Buy stamps | +0 | 11:30');
    await cdp.waitUntil(titleIs, TITLE, 'Buy stamps');
    await cdp.showEditorView('form');
    // A Reminders list keeps the time: a block at it, in the list's color.
    await cdp.evaluate(setSelect, LIST, `${APPLE_REMINDERS_ACCOUNT_ID}:ek-groceries`);
    await cdp.waitUntil(headingIs, 'New reminder');
    await cdp.waitUntil(
      ($, block: string) => $.has(`${block}[data-draft-start="11:30"]`),
      TODO_BLOCK,
    );
    expect(await cdp.evaluate(($, block: string) => $.el(block)?.dataset.color, TODO_BLOCK)).toBe(
      GROCERIES,
    );
    // A press that slides off it is given up: no new event.
    await slideOff(await cdp.locate(TODO_BLOCK));
    expect(await cdp.evaluate(headingIs, 'New reminder')).toBe(true);

    // A Google list keeps the day alone: a chip in the all-day lane, without a color of its own.
    await cdp.evaluate(setSelect, LIST, 'acc-e2e:list-errands');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="editor-title"]') === 'New task' ||
        $.has('[data-testid="move-confirm"]'),
    );
    if (await cdp.evaluate(asked)) {
      await cdp.clickTestId('move-confirm-yes');
    }
    await cdp.waitUntil(headingIs, 'New task');
    const CHIP = `${LANE} [data-testid="draft-chip"][data-item="todo"][data-draft-day="${today}"]`;
    await cdp.waitUntil(($, chip: string) => $.has(chip), CHIP);
    expect(
      await cdp.evaluate(($, chip: string) => $.el(chip)?.dataset.color, CHIP),
    ).toBeUndefined();
    expect(await cdp.evaluate(($, block: string) => $.has(block), TODO_BLOCK)).toBe(false);

    // Without a due day it has no place on the calendar.
    await cdp.clickTestId('task-due-none');
    await cdp.waitUntil(
      ($) => !$.has('[data-testid="draft-chip"]') && !$.has('[data-testid="draft-block"]'),
    );
  });

  it('marks the time a turn gives a reminder, though the field is drawn only once it has one', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('todo: Post the parcel | +1');
    await cdp.waitUntil(headingIs, 'New reminder');
    // A day alone: Date chosen, and no time field drawn.
    await cdp.waitUntil(
      ($) => $.text('[aria-label="Due"] [role="radio"][aria-checked="true"]') === 'Date',
    );
    expect(await cdp.evaluate(($) => $.has('input[aria-label="Due time"]'))).toBe(false);
    await cdp.say('| | 17:00');
    await cdp.waitUntil(($) => $.value('input[aria-label="Due time"]') === '17:00');
    await cdp.waitUntil(marked, 'input[aria-label="Due time"]');
    expect(await cdp.evaluate(marked, 'input[aria-label="Due date"]')).toBe(false);
    await leaveEditor(cdp);
  });

  it('marks the hours a turn gives an all-day event, though their fields are drawn only once it has them', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('Conference | +1');
    await cdp.waitUntil(titleIs, TITLE, 'Conference');
    await cdp.waitUntil(($, start: string) => !$.has(start), START);
    await cdp.say('| | 14:00-15:00');
    await cdp.waitUntil(($, start: string) => $.value(start) === '14:00', START);
    await cdp.waitUntil(marked, START);
    await cdp.waitUntil(marked, 'input[aria-label="End time"]');
    expect(await cdp.evaluate(marked, 'input[aria-label="Date"]')).toBe(false);
    // Back and forward again: the fields go and come, the mark with them.
    await cdp.clickTestId('step-back');
    await cdp.waitUntil(($, start: string) => !$.has(start), START);
    await cdp.clickTestId('step-forward');
    await cdp.waitUntil(marked, START);
    await leaveEditor(cdp);
  });

  it('outlines the day an all-day draft stood on when a turn moves it', async () => {
    const { cdp } = app;
    // The test before may leave the calendar on another week (a +1 draft on a Sunday).
    await cdp.clickButtonWithText('Today');
    // Two days of one week whatever today is: today and tomorrow, or on
    // the week's last day the next week's first two (a turn shows its day).
    const today = Temporal.Now.plainDateISO();
    const first = today.dayOfWeek === 7 ? 1 : 0;
    const from = today.add({ days: first }).toString();
    const to = today.add({ days: first + 1 }).toString();
    const was = ($: PageKit, lane: string, day: string) =>
      $.has(`${lane} [data-testid="draft-was"][data-draft-day="${day}"]`);
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say(`Conference | +${first}`);
    await cdp.waitUntil(laneDraftOn, LANE, from);
    // The step that made it changed nothing of it: no outline.
    expect(
      await cdp.evaluate(($, lane: string) => $.has(`${lane} [data-testid="draft-was"]`), LANE),
    ).toBe(false);

    await cdp.say(`due +${first + 1}`);
    await cdp.waitUntil(laneDraftOn, LANE, to);
    // Where it stood: an outline, not a second draft.
    await cdp.waitUntil(was, LANE, from);
    expect(await cdp.evaluate(laneDraftOn, LANE, from)).toBe(false);
    expect(
      await cdp.evaluate(($, lane: string) => $.count(`${lane} [data-testid="draft-chip"]`), LANE),
    ).toBe(1);

    // Undo shows the step before: back on its day, nothing outlined.
    await cdp.clickTestId('assistant-undo');
    await cdp.waitUntil(laneDraftOn, LANE, from);
    await cdp.waitUntil(($, lane: string) => !$.has(`${lane} [data-testid="draft-was"]`), LANE);
  });

  it('draws the drafts in the month first in their day: a click focuses one, a turn outlines where it was', async () => {
    const { cdp } = app;
    // The test before may leave the calendar on another week (a +1 draft on a Sunday).
    await cdp.clickButtonWithText('Today');
    const CELL = `[data-testid="month-grid"] [data-day="${Temporal.Now.plainDateISO().toString()}"]`;
    // A cell shows what its height holds: pin the viewport, so today's
    // two drafts and the outline fit beside what the day already has,
    // whatever the runner's screen allows the window.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 1,
      height: 900,
      mobile: false,
      width: 1440,
    });
    await cdp.clickTestId('view-month');
    await cdp.waitUntil(($) => $.has('[data-testid="month-grid"]'));
    try {
      // ⌘N: the new event's form is on its day before any phrase.
      await cdp.evaluate(commandN);
      await cdp.waitUntil(
        ($, cell: string) => $.has(`${cell} [data-testid="draft-chip"][data-draft="form"]`),
        CELL,
      );
      await leaveEditor(cdp);

      // Two drafts today lead the day's cell, ahead of what is saved on it.
      await cdp.evaluate(paste, ['Lunch | +0 | 12:00-13:00', 'Tea | +0 | 16:00-17:00'].join('\n'));
      await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
      await cdp.waitUntil(
        ($, cell: string) => $.count(`${cell} [data-testid="draft-chip"]`) === 2,
        CELL,
      );
      expect(
        await cdp.evaluate(($, cell: string) => {
          // The day's number, then the chips.
          const chips = [...$.el(cell)!.children].slice(1, 3);
          return chips.map((chip) => chip.getAttribute('data-testid'));
        }, CELL),
      ).toEqual(['draft-chip', 'draft-chip']);

      // A click on the second focuses it, and the month stays.
      const tea = await cdp.locate(`${CELL} [data-testid="draft-chip"]`, { index: 1 });
      await cdp.click(tea.x, tea.y);
      await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '2 of 2');
      await cdp.waitUntil(titleIs, TITLE, 'Tea');
      expect(await cdp.evaluate(($) => $.has('[data-testid="month-grid"]'))).toBe(true);

      // A turn that moves its hours: where it was is outlined on the day.
      await cdp.say('| | 17:00-18:00');
      await cdp.waitUntil(
        ($, cell: string) => $.has(`${cell} [data-testid="draft-was"][data-item="event"]`),
        CELL,
      );
      // After the drafts, though it stood between them in time (16:00).
      expect(
        await cdp.evaluate(($, cell: string) => {
          const chips = [...$.el(cell)!.children].slice(1, 4);
          return chips.map((chip) => chip.getAttribute('data-testid'));
        }, CELL),
      ).toEqual(['draft-chip', 'draft-chip', 'draft-was']);
      await leaveEditor(cdp);

      // A to-do draft is on its day too.
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.say('todo: Post the parcel | +0');
      await cdp.waitUntil(
        ($, cell: string) => $.has(`${cell} [data-testid="draft-chip"][data-item="todo"]`),
        CELL,
      );
    } finally {
      await cdp.clickTestId('view-week');
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
  });
});
