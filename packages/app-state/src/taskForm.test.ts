import type { TaskConvertValues } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { seedRepeatFields } from './repeatState.ts';
import type { ReminderFields } from './taskEditorModel.ts';
import { openTaskForm, taskFormReducer } from './taskForm.ts';
import { reminder, task, taskEditor, taskLists, weekly } from './testing/taskEditor.ts';

/** A to-do's fields as an event leaves them. */
const carried: TaskConvertValues = {
  alarms: [-10, -60],
  completed: false,
  dueDate: '2027-03-15',
  dueTime: '18:00',
  notes: 'From the event',
  priority: undefined,
  recurrence: weekly,
  title: 'Dinner',
  url: 'https://example.com/menu',
};
/** What a thread kept of a reminder's own fields. */
const kept: ReminderFields = {
  alarms: [-15, -30],
  priority: 'high',
  repeat: { ...seedRepeatFields(weekly), interval: 'x' },
  url: 'https://example.com/a',
};

/** The list a new to-do opens in. */
const openedIn = (seed: Parameters<typeof taskEditor>[0], lastUsedKey: string | null = null) =>
  taskEditor(seed, { lastUsedKey }).read().listKey;

/** Whether the form lets its task be moved. */
const canMove = (...world: Parameters<typeof taskEditor>) =>
  taskEditor(...world).read().canMoveList;

/** The lists the picker offers. */
const keys = (editor: ReturnType<typeof taskEditor>) =>
  editor.read().taskLists.map((list) => list.id);

/** A new reminder with all its own fields typed. */
const typed = () => {
  const editor = taskEditor({ kind: 'reminder' });
  editor.edit(
    { kind: 'timed', timed: true },
    { kind: 'due-time', time: '08:15' },
    { alarm: -5, kind: 'alarm' },
    { kind: 'priority', priority: 'high' },
    { kind: 'url', url: ' https://example.com/a ' },
    { edit: { kind: 'set', to: { interval: '2', repeat: 'weekly' } }, kind: 'repeat' },
  );
  return editor;
};

describe('the list a new to-do opens in', () => {
  it('is the one the seed names, else the last one used, of its kind', () => {
    expect(openedIn({ kind: 'task' })).toBe('ada:inbox');
    expect(openedIn({ kind: 'reminder' })).toBe('mac:home');
    expect(openedIn({ kind: 'task' }, 'work:team')).toBe('work:team');
    expect(openedIn({ kind: 'task', listKey: 'ada:errands' }, 'work:team')).toBe('ada:errands');
    expect(openedIn({ kind: 'reminder', listKey: 'mac:shared' })).toBe('mac:home');
  });

  it('is none without a list to write to', () => {
    const editor = taskEditor({}, { facts: { taskLists: [] } });
    expect(editor.read()).toMatchObject({ listKey: '', provider: 'google', taskLists: [] });
  });
});

describe('the form as it opens', () => {
  it('has the day it was opened on, and a time only where one was drawn', () => {
    expect(taskEditor({ title: 'Tea' }).read()).toMatchObject({
      dated: true,
      dueDate: '2027-03-10',
      dueTime: '09:00',
      timed: false,
      title: 'Tea',
    });
    expect(taskEditor({ initialTime: '14:30' }).read()).toMatchObject({
      dueTime: '14:30',
      timed: true,
    });
    expect(taskEditor({ dated: false }).read().dated).toBe(false);
  });

  it('has a stored to-do’s own day and time', () => {
    const later = reminder({ dueDate: '2027-03-22', dueTime: '17:00' });
    expect(taskEditor({ existing: later }).read()).toMatchObject({
      dated: true,
      dueDate: '2027-03-22',
      dueTime: '17:00',
      recurrenceUnsupported: false,
      timed: true,
    });
    const ruled = reminder({ recurrenceUnsupported: true });
    expect(taskEditor({ existing: ruled }).read()).toMatchObject({
      recurrenceUnsupported: true,
      values: { recurrenceUnsupported: true },
    });
  });

  it('shows a stored task without a day as one, though it is given today’s', () => {
    const editor = taskEditor({ existing: task({ dueDate: undefined }) });
    expect(editor.read()).toMatchObject({ dated: false, dueDate: '2027-03-10' });
  });

  it('shows a stored reminder’s first alert and keeps the rest', () => {
    const existing = reminder({
      alarms: [-5, -60],
      notes: 'Twice',
      priority: 'low',
      recurrence: weekly,
      url: 'https://example.com/a',
    });
    expect(taskEditor({ existing }).read()).toMatchObject({
      alarm: -5,
      dueTime: '17:00',
      listKey: 'mac:home',
      notes: 'Twice',
      priority: 'low',
      provider: 'apple',
      reminderFields: { alarms: [-5, -60] },
      timed: true,
      url: 'https://example.com/a',
      values: { recurrence: weekly },
    });
  });
});

describe('what the form lets be done', () => {
  it('moves a stored task to another list, not a new one nor a read-only one', () => {
    expect(canMove({ existing: task() })).toBe(true);
    expect(canMove({ existing: reminder() })).toBe(true);
    expect(canMove()).toBe(false);
    const shared = { existing: reminder({ listId: 'shared' }) };
    expect(canMove(shared, { facts: { readOnly: true } })).toBe(false);
  });

  it('offers the picked provider’s lists, a read-only one only where the task lives in it', () => {
    const editor = taskEditor({ kind: 'reminder' });
    expect(keys(editor)).toEqual(['home', 'garden']);
    editor.edit({ kind: 'list', listKey: 'work:team' });
    expect(editor.read().provider).toBe('google');
    expect(keys(editor)).toEqual(['inbox', 'errands', 'team']);
    expect(keys(taskEditor({ existing: reminder({ listId: 'shared' }) }))).toEqual([
      'home',
      'garden',
      'shared',
    ]);
  });

  it('keeps a stored task’s kind while its list is not read yet', () => {
    const editor = taskEditor({ existing: reminder() }, { facts: { taskLists: [] } });
    expect(editor.read()).toMatchObject({ listKey: 'mac:home', provider: 'apple' });
  });

  it('acts on completion where the task is, not where it is to go', async () => {
    const editor = taskEditor({ existing: task() });
    editor.edit({ kind: 'list', listKey: 'ada:errands' });
    expect(await editor.complete()).toBe(false);
    editor.edit({ kind: 'list', listKey: 'ada:inbox' });
    expect(await editor.complete()).toBe(true);
    expect(await taskEditor().complete()).toBe(false);
    const readOnly = taskEditor({ existing: reminder() }, { facts: { readOnly: true } });
    expect(await readOnly.complete()).toBe(false);
  });
});

describe('the Reminders-only fields', () => {
  const values = {
    alarms: [-5],
    dueTime: '08:15',
    priority: 'high',
    recurrence: { freq: 'weekly', interval: 2 },
    url: 'https://example.com/a',
  };

  it('are kept over a Google list and back', () => {
    const editor = typed();
    editor.edit({ kind: 'list', listKey: 'ada:inbox' });
    expect(editor.read().values).toMatchObject(values);
    editor.edit({ kind: 'list', listKey: 'mac:garden' });
    expect(editor.read()).toMatchObject({ provider: 'apple', values });
  });

  it('do not say a repeat without a day', () => {
    const editor = typed();
    editor.edit({ dated: false, kind: 'dated' });
    expect(editor.read().values.recurrence).toBeUndefined();
    editor.edit({ dated: true, kind: 'dated' });
    expect(editor.read().values.recurrence).toEqual(values.recurrence);
  });

  it('hold an alert once, the form’s own first', () => {
    const editor = taskEditor({ existing: reminder({ alarms: [-5, -60, -15] }) });
    editor.edit({ alarm: -60, kind: 'alarm' });
    expect(editor.read().values.alarms).toEqual([-60, -15]);
    editor.edit({ alarm: undefined, kind: 'alarm' });
    expect(editor.read().values.alarms).toEqual([-60, -15]);
    editor.edit({ alarms: [-30, -45], kind: 'alarms' });
    expect(editor.read()).toMatchObject({ alarm: -30, values: { alarms: [-30, -45] } });
    editor.edit({ alarms: [], kind: 'alarms' });
    expect(editor.read()).toMatchObject({ alarm: undefined, values: { alarms: [] } });
  });
});

describe('a phrase', () => {
  it('takes over all a phrase can say, and nothing else', () => {
    const editor = taskEditor({ dated: false, kind: 'reminder', listKey: 'mac:garden' });
    editor.edit(
      { kind: 'notes', text: 'Mine' },
      { alarm: -5, kind: 'alarm' },
      { kind: 'error', message: 'Refused.' },
      {
        kind: 'phrase',
        prefill: { date: '2027-03-12', recurrence: weekly, time: '18:00', title: 'Bins' },
      },
    );
    expect(editor.read()).toMatchObject({
      alarm: -5,
      dated: true,
      error: null,
      listKey: 'mac:garden',
      notes: 'Mine',
      prefill: { date: '2027-03-12', recurrence: weekly, time: '18:00', title: 'Bins' },
    });
    editor.edit({ kind: 'phrase', prefill: { date: '2027-03-13', title: 'Bins' } });
    expect(editor.read()).toMatchObject({ dueTime: '09:00', timed: false });
    expect(editor.read().prefill).toEqual({ date: '2027-03-13', title: 'Bins' });
  });

  it('keeps a repeat typed as the rule it says, read from its own day', () => {
    const editor = taskEditor({ kind: 'reminder' });
    const byDay = { byDay: [{ weekday: 'FR' }], freq: 'weekly', interval: 1 } as const;
    editor.edit(
      { edit: { kind: 'set', to: { interval: '1.0', repeat: 'weekly' } }, kind: 'repeat' },
      { edit: { kind: 'weekday', weekday: 'FR' }, kind: 'repeat' },
      { edit: { kind: 'weekday', weekday: 'WE' }, kind: 'repeat' },
      { kind: 'phrase', prefill: { date: '2027-03-11', recurrence: byDay, title: 'Bins' } },
    );
    expect(editor.read().repeatFields.interval).toBe('1.0');
  });
});

describe('what the form hands on', () => {
  it('is all of a reminder’s, to a thread and to an event', () => {
    expect(typed().read()).toMatchObject({
      prefill: { date: '2027-03-10', recurrence: { freq: 'weekly', interval: 2 }, time: '08:15' },
      values: { dueTime: '08:15', recurrenceUnsupported: false, url: 'https://example.com/a' },
    });
  });

  it('has no time, link or repeat where there is none', () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    // Typed before the time was switched off.
    editor.edit({ kind: 'due-time', time: '08:15' }, { kind: 'url', url: ' ' });
    const { prefill, values } = editor.read();
    expect(prefill).toStrictEqual({ date: '2027-03-10', title: 'Tea' });
    expect(Object.keys(values)).not.toContain('dueTime');
    expect(Object.keys(values)).not.toContain('url');
    // A time field emptied: still timed, with no time to say.
    editor.edit({ kind: 'timed', timed: true }, { kind: 'due-time', time: '' });
    expect(editor.read().prefill).toStrictEqual({ date: '2027-03-10', title: 'Tea' });
  });
});

describe('another draft in the form', () => {
  it('brings its fields, the repeat only where it is still the item’s', () => {
    const editor = taskEditor({ kind: 'reminder' });
    editor.edit({ fields: kept, item: { date: '2027-03-10' }, kind: 'reminder' });
    expect(editor.read()).toMatchObject({
      alarm: -15,
      priority: 'high',
      reminderFields: { alarms: [-15, -30], url: 'https://example.com/a' },
      repeatFields: { repeat: 'none' },
    });
    const own = { ...kept, repeat: { ...seedRepeatFields(weekly), interval: '1.0' } };
    editor.edit({
      fields: own,
      item: { date: '2027-03-10', recurrence: weekly },
      kind: 'reminder',
    });
    expect(editor.read().repeatFields.interval).toBe('1.0');
  });

  it('starts clean when the form never held it as a to-do', () => {
    const editor = taskEditor({ existing: reminder({ alarms: [-5], priority: 'low' }) });
    editor.edit({ fields: undefined, item: { date: '2027-03-10' }, kind: 'reminder' });
    expect(editor.read()).toMatchObject({
      alarm: undefined,
      priority: undefined,
      url: '',
      values: { alarms: [] },
    });
  });
});

describe('an event’s fields in the form', () => {
  it('checks the rule carried by the current scope without overwriting the edited title', () => {
    const editor = taskEditor({ kind: 'reminder' });
    editor.edit(
      { keepDue: false, kind: 'adopted', values: carried },
      { kind: 'title', title: 'Edited' },
      { kind: 'convert-scope', recurrence: undefined, scope: 'series' },
    );
    expect(editor.read().unsupportedSeries).toBe(true);
    editor.edit({ kind: 'convert-scope', recurrence: undefined, scope: 'instance' });
    expect(editor.read()).toMatchObject({ convertScope: 'instance', unsupportedSeries: false });
    editor.edit({ kind: 'convert-scope', recurrence: weekly, scope: 'series' });
    expect(editor.read()).toMatchObject({
      convertScope: 'series',
      title: 'Edited',
      unsupportedSeries: false,
    });
  });

  it('replace its own, whatever list is picked', () => {
    const editor = taskEditor({ dated: false, kind: 'task' });
    editor.edit({ keepDue: false, kind: 'adopted', values: carried });
    expect(editor.read()).toMatchObject({
      dated: true,
      dueDate: '2027-03-15',
      provider: 'google',
      title: 'Dinner',
      values: carried,
    });
  });

  it('leave the day and time, or their absence, where they came from here', () => {
    const editor = taskEditor({ dated: false });
    editor.edit({ keepDue: true, kind: 'adopted', values: carried });
    expect(editor.read()).toMatchObject({
      dated: false,
      dueDate: '2027-03-10',
      notes: 'From the event',
      timed: false,
    });
  });
});

describe('an edit that changes nothing', () => {
  it('is no new form, so React has nothing to render', () => {
    const facts = { existing: undefined, readOnly: false, taskLists };
    const form = openTaskForm({ initialDate: '2027-03-10' }, facts, null);
    expect(taskFormReducer(form, { kind: 'title', title: '' })).toBe(form);
    expect(taskFormReducer(form, { kind: 'error', message: null })).toBe(form);
    expect(taskFormReducer(form, { kind: 'title', title: 'Tea' })).toEqual({
      ...form,
      title: 'Tea',
    });
  });
});
