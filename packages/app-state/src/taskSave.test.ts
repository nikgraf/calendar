import { EventRecord, TaskListInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import type { TaskFormEdit } from './taskForm.ts';
import {
  NO_CONVERT_LOSS,
  NO_LIST_LOSS,
  reminder,
  task,
  taskEditor,
  weekly,
} from './testing/taskEditor.ts';

const title = (text: string): TaskFormEdit => ({ kind: 'title', title: text });
const toList = (listKey: string): TaskFormEdit => ({ kind: 'list', listKey });
const undated: TaskFormEdit = { dated: false, kind: 'dated' };
const link: TaskFormEdit = { kind: 'url', url: ' https://example.com/menu ' };
const everyX: TaskFormEdit = {
  edit: { kind: 'set', to: { interval: 'x', repeat: 'weekly' } },
  kind: 'repeat',
};
const refused = () => Promise.reject(new Error('Reminders said no.'));

/** What a Save is refused with; nothing is asked or written then. */
const refusal = async (editor: ReturnType<typeof taskEditor>) => {
  await editor.save();
  expect(editor.calls).toEqual([]);
  expect(editor.asked).toEqual([]);
  expect(editor.ended).toEqual([]);
  return editor.read().error;
};
const twoGuests = async () => ({ loss: { ...NO_CONVERT_LOSS, attendees: 2 } });

/** What a Save sent under a name. */
const sent = (editor: ReturnType<typeof taskEditor>, name: string) =>
  editor.calls.find(([call]) => call === name)?.[1];

const scope = (to: 'following' | 'instance' | 'series'): TaskFormEdit => ({
  kind: 'convert-scope',
  recurrence: to === 'series' ? weekly : undefined,
  scope: to,
});

/** Why a reminder with those fields is refused, which its Google task is not. */
const wrong = async (...edits: ReadonlyArray<TaskFormEdit>) => {
  const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
  editor.edit(...edits);
  const error = await refusal(editor);
  // The same fields, hidden under a Google list.
  editor.edit(toList('ada:inbox'), { kind: 'url', url: '' });
  await editor.save();
  expect(sent(editor, 'createTask')).toEqual({
    accountId: 'ada',
    dueDate: '2027-03-10',
    taskListId: 'inbox',
    title: 'Tea',
  });
  return error;
};

/** What a new Google task with those fields is sent as: never with a link of its own. */
const createdWith = async (...edits: ReadonlyArray<TaskFormEdit>) => {
  const editor = taskEditor({ title: 'Tea' });
  editor.edit(...edits);
  await editor.save();
  const input = sent(editor, 'createTask');
  expect(input).not.toHaveProperty('url');
  return input;
};

describe('Save refuses', () => {
  it('a form without a title, a list or a day', async () => {
    expect(await refusal(taskEditor())).toBe('A title and task list are required.');
    const nowhere = taskEditor({ title: 'Tea' }, { facts: { taskLists: [] } });
    expect(await refusal(nowhere)).toBe('A title and task list are required.');
    const dayless = taskEditor({ title: 'Tea' });
    dayless.edit({ date: '', kind: 'due-date' });
    expect(await refusal(dayless)).toBe('A due date is required.');
    dayless.edit({ date: '2027-02-30', kind: 'due-date' });
    expect(await refusal(dayless)).toBe('That due date is not valid.');
  });

  it('a reminder in a list nobody may write to', async () => {
    const existing = reminder({ listId: 'shared' });
    const editor = taskEditor({ existing }, { facts: { readOnly: true } });
    expect(await refusal(editor)).toBe('This list is read-only in Reminders.');
  });

  it('a reminder’s time, link or repeat as typed, a Google task’s never', async () => {
    expect(await wrong({ kind: 'timed', timed: true }, { kind: 'due-time', time: '9' })).toBe(
      'The due time must be HH:MM.',
    );
    expect(await wrong({ kind: 'url', url: 'menu' })).toBe('The URL is not valid.');
    expect(await wrong(everyX)).toMatch(/repeat/i);
  });

  it('no time that goes with the day taken away, nor a day where there is none', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    editor.edit(
      { kind: 'timed', timed: true },
      { kind: 'due-time', time: '9' },
      { date: '', kind: 'due-date' },
      undated,
    );
    await editor.save();
    expect(editor.read().error).toBeNull();
    expect(editor.calls.map(([name]) => name)).toEqual(['createTask']);
  });

  it('a day that is none before a reminder’s time that is none', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    editor.edit(
      { date: '', kind: 'due-date' },
      { kind: 'timed', timed: true },
      { kind: 'due-time', time: '9' },
    );
    expect(await refusal(editor)).not.toBe('The due time must be HH:MM.');
  });

  it('no time that is switched off', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    editor.edit({ kind: 'timed', timed: true }, { kind: 'due-time', time: '9' });
    editor.edit({ kind: 'timed', timed: false });
    await editor.save();
    expect(editor.calls.map(([name]) => name)).toEqual(['createTask']);
  });

  it('no repeat that goes with the day taken away', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    editor.edit(everyX, { kind: 'timed', timed: true }, { kind: 'due-time', time: '' }, undated);
    await editor.save();
    expect(editor.read().error).toBeNull();
    expect(editor.calls).toEqual([
      ['createTask', { accountId: 'mac', taskListId: 'home', title: 'Tea' }],
    ]);
  });
});

describe('Save creates', () => {
  it('a Google task, and says so before it closes', async () => {
    const editor = taskEditor({ title: ' Tea ' });
    editor.edit({ kind: 'notes', text: ' Green ' });
    await editor.save();
    expect(editor.calls).toEqual([
      [
        'createTask',
        {
          accountId: 'ada',
          dueDate: '2027-03-10',
          notes: 'Green',
          taskListId: 'inbox',
          title: 'Tea',
        },
      ],
    ]);
    expect(editor.ended).toEqual([{ saved: { date: '2027-03-10', kind: 'task' } }, 'closed']);
    expect(editor.remembered).toEqual(['ada:inbox']);
  });

  it('a reminder with all a Reminders list can hold', async () => {
    const editor = taskEditor({ initialTime: '14:30', kind: 'reminder', title: 'Tea' });
    editor.edit(
      link,
      { alarms: [-5, -60], kind: 'alarms' },
      { kind: 'priority', priority: 'high' },
      { edit: { kind: 'rule', rule: weekly }, kind: 'repeat' },
    );
    await editor.save();
    expect(sent(editor, 'createTask')).toEqual({
      accountId: 'mac',
      alarms: [-5, -60],
      dueDate: '2027-03-10',
      dueTime: '14:30',
      priority: 'high',
      recurrence: weekly,
      taskListId: 'home',
      title: 'Tea',
      url: 'https://example.com/menu',
    });
  });

  it('a link in the notes of a Google task, which has no place of its own for one', async () => {
    expect(await createdWith(link)).toHaveProperty('notes', 'https://example.com/menu');
    expect(await createdWith(link, { kind: 'notes', text: 'Green' })).toHaveProperty(
      'notes',
      'Green\n\nhttps://example.com/menu',
    );
    expect(await createdWith({ kind: 'url', url: ' ' })).not.toHaveProperty('notes');
  });

  it('a link in a reminder’s own field, its notes left alone', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    editor.edit(link, { kind: 'notes', text: 'Green' });
    await editor.save();
    expect(sent(editor, 'createTask')).toMatchObject({
      notes: 'Green',
      url: 'https://example.com/menu',
    });
  });

  it('a plain reminder with nothing it does not have', async () => {
    const editor = taskEditor({ kind: 'reminder', title: 'Tea' });
    await editor.save();
    expect(sent(editor, 'createTask')).toStrictEqual({
      accountId: 'mac',
      dueDate: '2027-03-10',
      taskListId: 'home',
      title: 'Tea',
    });
  });

  it('one without a day, its time gone too', async () => {
    const editor = taskEditor({
      dated: false,
      initialTime: '14:30',
      kind: 'reminder',
      title: 'Tea',
    });
    editor.edit({ edit: { kind: 'rule', rule: weekly }, kind: 'repeat' });
    await editor.save();
    expect(sent(editor, 'createTask')).toEqual({
      accountId: 'mac',
      taskListId: 'home',
      title: 'Tea',
    });
    expect(editor.ended[0]).toEqual({ saved: { date: undefined, kind: 'task' } });
  });

  it('and keeps the form open with the reason when the backend refuses', async () => {
    const editor = taskEditor({ title: 'Tea' }, { backend: { createTask: refused } });
    await editor.save();
    expect(editor.read().error).toBe('Reminders said no.');
    expect(editor.ended).toEqual([]);
    expect(editor.remembered).toEqual([]);
  });
});

describe('Save updates a stored task', () => {
  it('with only what was changed', async () => {
    const editor = taskEditor({ existing: reminder({ notes: 'Twice' }) });
    editor.edit(title('Water all plants'), { kind: 'timed', timed: false });
    await editor.save();
    expect(editor.calls).toEqual([
      [
        'updateTask',
        {
          accountId: 'mac',
          changes: { dueTime: null, title: 'Water all plants' },
          taskId: 'plants',
          taskListId: 'home',
        },
      ],
    ]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
    expect(editor.remembered).toEqual([]);
  });

  it('with a reminder’s new time', async () => {
    const editor = taskEditor({ existing: reminder() });
    editor.edit({ kind: 'due-time', time: '18:30' });
    await editor.save();
    expect(sent(editor, 'updateTask')).toHaveProperty('changes', { dueTime: '18:30' });
  });

  it('with nothing when nothing was changed, or it was changed back', async () => {
    const editor = taskEditor({ existing: task() });
    editor.edit(title('Call'), title('Call the bank '));
    await editor.save();
    expect(editor.calls).toEqual([]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
  });

  it('against what it opened with, not the row as it is now', async () => {
    const editor = taskEditor({ existing: task() });
    editor.now({ existing: task({ notes: 'From another device', title: 'Renamed' }) });
    editor.edit({ date: '2027-03-11', kind: 'due-date' });
    await editor.save();
    expect(sent(editor, 'updateTask')).toHaveProperty('changes', { dueDate: '2027-03-11' });
  });

  it('that loses its day, and its repeat with it', async () => {
    const editor = taskEditor({ existing: reminder({ recurrence: weekly }) });
    editor.edit(undated);
    await editor.save();
    expect(sent(editor, 'updateTask')).toHaveProperty('changes', {
      dueDate: null,
      recurrence: null,
    });
  });

  it('in place for another Reminders list of its account', async () => {
    const editor = taskEditor({ existing: reminder() });
    editor.edit(toList('mac:garden'));
    await editor.save();
    expect(editor.calls).toMatchObject([
      ['updateTask', { changes: { moveToListId: 'garden' }, taskListId: 'home' }],
    ]);
  });
});

describe('Save moves a task to another list', () => {
  const address = { accountId: 'ada', taskId: 'bank', taskListId: 'inbox' };

  it('as a copy of the form, with nothing asked when nothing is lost', async () => {
    const editor = taskEditor({ existing: task() });
    editor.edit(title('Call the bank now'), toList('ada:errands'));
    await editor.save();
    const target = { accountId: 'ada', taskListId: 'errands' };
    expect(editor.asked).toEqual([]);
    expect(editor.calls).toEqual([
      ['previewMoveTask', { ...address, target }],
      [
        'moveTask',
        { ...address, draft: { dueDate: '2027-03-10', title: 'Call the bank now' }, target },
      ],
    ]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
    expect(editor.remembered).toEqual([]);
  });

  it('of the same id in another account', async () => {
    const lists = [
      { accountId: 'ada', id: 'inbox' },
      { accountId: 'work', id: 'inbox' },
    ].map((each) =>
      TaskListInfo.make({ ...each, isVisible: true, provider: 'google', title: 'My Tasks' }),
    );
    const editor = taskEditor({ existing: task() }, { facts: { taskLists: lists } });
    editor.edit(toList('work:inbox'));
    await editor.save();
    expect(sent(editor, 'moveTask')).toMatchObject({
      target: { accountId: 'work', taskListId: 'inbox' },
    });
  });

  it('with a reminder’s time, into another Reminders account', async () => {
    const other = TaskListInfo.make({
      accountId: 'imac',
      id: 'home',
      isVisible: true,
      provider: 'apple',
      title: 'Home',
    });
    const editor = taskEditor({ existing: reminder() }, { facts: { taskLists: [other] } });
    editor.edit(toList('imac:home'));
    await editor.save();
    expect(sent(editor, 'moveTask')).toHaveProperty('draft', {
      dueDate: '2027-03-10',
      dueTime: '17:00',
      title: 'Water the plants',
    });
  });

  it('only with a day, which a copy needs', async () => {
    const editor = taskEditor({ existing: task({ dueDate: undefined }) });
    editor.edit(toList('ada:errands'));
    expect(await refusal(editor)).toBe('Add a due date before moving this task to another list.');
  });

  it('only after a yes to what its form holds, unsaved, that Google cannot', async () => {
    const editor = taskEditor(
      { existing: reminder({ dueTime: undefined }) },
      { answer: () => false },
    );
    editor.edit({ kind: 'priority', priority: 'high' }, link, toList('ada:inbox'));
    await editor.save();
    expect(editor.asked).toMatchObject([
      { kind: 'move', subject: 'task', summary: expect.stringMatching(/priority/i) },
    ]);
    expect(editor.calls.map(([name]) => name)).toEqual(['previewMoveTask']);
    expect(editor.ended).toEqual([]);
    expect(editor.read().error).toBeNull();
  });

  it('after a yes to losing a time typed just now', async () => {
    const editor = taskEditor({ existing: reminder({ dueTime: undefined }) });
    editor.edit({ kind: 'timed', timed: true }, { kind: 'due-time', time: '18:30' });
    editor.edit(toList('ada:inbox'));
    await editor.save();
    expect(editor.asked).toMatchObject([{ kind: 'move', summary: expect.stringMatching(/time/i) }]);
  });

  it('with a link named as lost, not written into its notes', async () => {
    const editor = taskEditor({ existing: reminder({ dueTime: undefined }) });
    editor.edit(link, toList('ada:inbox'));
    await editor.save();
    expect(editor.asked).toHaveLength(1);
    expect(sent(editor, 'moveTask')).toHaveProperty('draft', {
      dueDate: '2027-03-10',
      title: 'Water the plants',
    });
  });

  it('asks about what only the backend knows', async () => {
    const editor = taskEditor(
      { existing: task() },
      { backend: { previewMoveTask: async () => ({ ...NO_LIST_LOSS, subtasksUnnested: 2 }) } },
    );
    editor.edit(toList('mac:home'));
    await editor.save();
    expect(editor.asked).toHaveLength(1);
    expect(sent(editor, 'moveTask')).toBeDefined();
  });
});

describe('Save converts an event', () => {
  const event = EventRecord.make({
    accountId: 'ada',
    calendarId: 'home',
    endUtc: Date.UTC(2027, 2, 10, 10),
    etag: null,
    id: 'weekly__1',
    isAllDay: false,
    originalStartUtc: Date.UTC(2027, 2, 10, 9),
    recurringEventId: 'weekly',
    startUtc: Date.UTC(2027, 2, 10, 9),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Review',
    updatedAt: 0,
  });
  const target = { accountId: 'ada', taskListId: 'inbox' };

  it('as the carried fields took it: this occurrence, or the series', async () => {
    const editor = taskEditor({ convertFromEvent: event, title: 'Review' });
    editor.edit(scope('instance'), link);
    await editor.save();
    const source = {
      accountId: 'ada',
      calendarId: 'home',
      eventId: 'weekly',
      occurrence: { originalStartUtc: Date.UTC(2027, 2, 10, 9) },
      target,
    };
    expect(editor.calls).toEqual([
      ['previewEventToTask', source],
      [
        'convertEventToTask',
        {
          ...source,
          draft: {
            dueDate: '2027-03-10',
            notes: 'https://example.com/menu',
            title: 'Review',
          },
        },
      ],
    ]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
    expect(editor.remembered).toEqual([]);

    const whole = taskEditor({ convertFromEvent: event, title: 'Review' });
    whole.edit(scope('series'));
    await whole.save();
    expect(sent(whole, 'convertEventToTask')).not.toHaveProperty('occurrence');
  });

  it('not without a scope that names a part of it', async () => {
    const editor = taskEditor({ convertFromEvent: event, title: 'Review' });
    const hint = 'Choose "This event" or "All events" to convert.';
    expect(await refusal(editor)).toBe(hint);
    editor.edit(scope('following'));
    expect(await refusal(editor)).toBe(hint);
  });

  it('only after a yes to what is lost, stored or typed at the switch', async () => {
    const editor = taskEditor(
      { convertFromEvent: event, title: 'Review' },
      { answer: () => false, backend: { previewEventToTask: twoGuests } },
    );
    editor.edit(scope('instance'));
    await editor.save();
    expect(editor.asked).toMatchObject([
      {
        kind: 'convert',
        subject: 'event',
        summary: expect.stringContaining('Converting this event to a task'),
      },
    ]);
    expect(editor.calls.map(([name]) => name)).toEqual(['previewEventToTask']);
    expect(editor.ended).toEqual([]);

    const typed = taskEditor({ convertFromEvent: event, kind: 'reminder', title: 'Review' });
    typed.edit(scope('instance'), {
      kind: 'event-form',
      values: { isAllDay: false, location: 'Office' },
    });
    await typed.save();
    expect(typed.asked).toMatchObject([
      { summary: expect.stringContaining('Converting this event to a reminder') },
    ]);
    expect(sent(typed, 'convertEventToTask')).toBeDefined();
  });
});

describe('the reason the last write was refused', () => {
  it('goes as the next one begins', async () => {
    const editor = taskEditor({ existing: task() }, { answer: () => false });
    const refusedFirst = async (press: () => Promise<unknown>) => {
      editor.edit(title(''));
      await editor.save();
      expect(editor.read().error).toBe('A title and task list are required.');
      await press();
      expect(editor.read().error).toBeNull();
    };
    await refusedFirst(editor.remove);
    await refusedFirst(() => editor.complete(() => Promise.resolve(false)));
  });
});

describe('Delete', () => {
  const address = { accountId: 'ada', taskId: 'bank', taskListId: 'inbox' };

  it('asks first, naming the subtasks that go too, and leaves everything on a no', async () => {
    const editor = taskEditor(
      { existing: task() },
      { answer: () => false, backend: { previewDeleteTask: async () => ({ subtasks: 2 }) } },
    );
    await editor.remove();
    expect(editor.asked).toEqual([
      {
        kind: 'delete',
        subject: 'task',
        summary: 'Delete “Call the bank” and its 2 subtasks?',
      },
    ]);
    expect(editor.calls).toEqual([['previewDeleteTask', address]]);
    expect(editor.ended).toEqual([]);
  });

  it('takes the task where it is, and closes without a word of a save', async () => {
    const editor = taskEditor({ existing: task() });
    editor.edit(toList('ada:errands'));
    await editor.remove();
    expect(editor.calls.at(-1)).toEqual(['deleteTask', address]);
    expect(editor.ended).toEqual(['closed']);
  });

  it('does nothing for a new task, or a reminder nobody may write', async () => {
    const readOnly = { facts: { readOnly: true } };
    for (const editor of [taskEditor(), taskEditor({ existing: reminder() }, readOnly)]) {
      await editor.remove();
      expect(editor.calls).toEqual([]);
      expect(editor.asked).toEqual([]);
    }
  });

  it('says why it was refused', async () => {
    const editor = taskEditor({ existing: task() }, { backend: { deleteTask: refused } });
    await editor.remove();
    expect(editor.read().error).toBe('Reminders said no.');
    expect(editor.ended).toEqual([]);
  });
});

describe('Mark as Done', () => {
  it('completes the task, or opens it again', async () => {
    const editor = taskEditor({ existing: task() });
    await editor.complete();
    const address = { accountId: 'ada', taskId: 'bank', taskListId: 'inbox' };
    expect(editor.calls).toEqual([['completeTask', { ...address, status: 'completed' }]]);
    expect(editor.ended).toEqual(['closed']);
    const done = taskEditor({ existing: task({ status: 'completed' }) });
    await done.complete();
    expect(sent(done, 'completeTask')).toHaveProperty('status', 'needsAction');
  });

  it('asks first about edits it would leave behind', async () => {
    const editor = taskEditor({ existing: task() });
    await editor.complete(() => Promise.resolve(false));
    expect(editor.calls).toEqual([]);
    await editor.complete(() => Promise.resolve(true));
    expect(editor.calls).toHaveLength(1);
  });

  it('says why it was refused', async () => {
    const editor = taskEditor({ existing: task() }, { backend: { completeTask: refused } });
    await editor.complete();
    expect(editor.read().error).toBe('Reminders said no.');
  });
});
