import { CalendarInfo, TaskListInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  batchErrorOf,
  draftCalendarKey,
  draftListKey,
  planAddAll,
  stopAfterLeaving,
  taskFromPrefill,
  todoPrefillError,
} from './addAll.ts';
import { type Draft, type DraftExtras, focusDraft, startThread } from './draftThread.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { type RepeatSeed, seedRepeatFields } from './repeatState.ts';

const TZ = 'Europe/Vienna';
const calendar = (
  accountId: string,
  id: string,
  provider: 'apple' | 'google' = 'google',
  accessRole: CalendarInfo['accessRole'] = 'owner',
) =>
  CalendarInfo.make({
    accessRole,
    accountId,
    colorHex: '#123456',
    id,
    isPrimary: false,
    isVisible: true,
    provider,
    summary: id,
    timeZone: TZ,
  });
const calendars = [
  calendar('acc', 'work'),
  calendar('acc', 'home'),
  calendar('apple-calendar', 'family', 'apple'),
  calendar('acc', 'holidays', 'google', 'reader'),
];
const list = (accountId: string, id: string, readOnly = false) =>
  TaskListInfo.make({
    accountId,
    id,
    isVisible: true,
    provider: accountId === 'apple-reminders' ? 'apple' : 'google',
    readOnly,
    title: id,
  });
const taskLists = [
  list('acc', 'inbox'),
  list('acc', 'errands'),
  list('apple-reminders', 'groceries'),
  list('apple-reminders', 'shared', true),
];
const defaults = { calendarKey: 'acc:work', listKey: 'acc:inbox' };

const event = (title: string, startTime = '09:00', endTime = '10:00'): QuickAddItem => ({
  kind: 'event',
  prefill: { date: '2026-08-28', endTime, isAllDay: false, startTime, title },
});
const todo = (title: string, time?: string, recurrence?: RepeatSeed): QuickAddItem => ({
  kind: 'task',
  prefill: {
    date: '2026-08-29',
    ...(recurrence?.freq === undefined
      ? {}
      : { recurrence: { ...recurrence, freq: recurrence.freq } }),
    ...(time === undefined ? {} : { time }),
    title,
  },
});
const held = (extras: Partial<DraftExtras>): DraftExtras => ({
  attendees: [],
  description: '',
  reminders: undefined,
  ...extras,
});
/** A reminder's own fields as the form keeps them; no repeat unless given. */
const reminderOf = ({
  repeat,
  ...rest
}: {
  alarms?: Array<number>;
  priority?: 'high' | 'low';
  repeat?: RepeatSeed;
  url?: string;
}) => ({
  alarms: [],
  repeat: seedRepeatFields(repeat),
  url: '',
  ...rest,
});
const ids = () => {
  let count = 0;
  return () => {
    count += 1;
    return `d${String(count)}`;
  };
};
/** A thread of drafts, each with the extras the form left on it, the first one focused. */
const thread = (...drafts: ReadonlyArray<[QuickAddItem, Partial<DraftExtras>?]>) => {
  const state = startThread(
    drafts.map(([item]) => item),
    'x',
    { id: ids() },
  );
  return {
    ...state,
    drafts: state.drafts.map((draft, index): Draft =>
      drafts[index]?.[1] ? { ...draft, extras: held(drafts[index][1]) } : draft,
    ),
  };
};

describe('draftCalendarKey and draftListKey', () => {
  it('keep the calendar or list a draft was given while it can still take one, else the form’s', () => {
    const given = (extras: Partial<DraftExtras>): Draft => ({
      extras: held(extras),
      id: 'd',
      item: event('x'),
    });
    expect(draftCalendarKey(given({ calendarKey: 'acc:home' }), calendars, 'acc:work')).toBe(
      'acc:home',
    );
    // Gone, or read-only since: the form's.
    expect(draftCalendarKey(given({ calendarKey: 'acc:gone' }), calendars, 'acc:work')).toBe(
      'acc:work',
    );
    expect(draftCalendarKey(given({ calendarKey: 'acc:holidays' }), calendars, 'acc:work')).toBe(
      'acc:work',
    );
    // Never given one: the form's.
    expect(draftCalendarKey({ id: 'd', item: event('x') }, calendars, 'acc:work')).toBe('acc:work');
    expect(
      draftListKey(given({ listKey: 'apple-reminders:groceries' }), taskLists, 'acc:inbox'),
    ).toBe('apple-reminders:groceries');
    expect(draftListKey(given({ listKey: 'apple-reminders:shared' }), taskLists, 'acc:inbox')).toBe(
      'acc:inbox',
    );
    expect(draftListKey({ id: 'd', item: todo('x') }, taskLists, 'acc:inbox')).toBe('acc:inbox');
  });
});

describe('planAddAll', () => {
  it("writes a capture's text as the notes of a draft the form never showed", () => {
    const state = startThread([event('Focused'), event('Standup')], 'From your paste', {
      id: ids(),
      source: 'Standup at nine\nRoom 4',
    });
    const plan = planAddAll(state, { calendars, defaults, taskLists, timeZone: TZ });
    expect(plan).toMatchObject({
      kind: 'ready',
      writes: [
        {
          event: {
            accountId: 'acc',
            calendarId: 'work',
            description: 'Standup at nine\nRoom 4',
            title: 'Standup',
          },
          id: 'd2',
          kind: 'event',
        },
      ],
    });
  });

  it('writes every draft beside the focused one, events and to-dos, each where it was put', () => {
    const state = thread(
      [event('Focused'), { calendarKey: 'acc:home' }],
      [event('Standup'), { calendarKey: 'apple-calendar:family' }],
      [
        todo('Buy milk', '18:00'),
        {
          listKey: 'apple-reminders:groceries',
          reminder: reminderOf({ alarms: [-15], priority: 'high' }),
          taskNotes: ' oat ',
        },
      ],
      [todo('Call the bank')],
      [event('Review', '14:00', '15:00')],
    );
    const plan = planAddAll(state, { calendars, defaults, taskLists, timeZone: TZ });
    expect(plan.kind).toBe('ready');
    if (plan.kind !== 'ready') {
      return;
    }
    expect(plan.writes.map((write) => write.id)).toEqual(['d2', 'd3', 'd4', 'd5']);
    const [standup, milk, bank, review] = plan.writes;
    // An Apple calendar: no guests, notifications explicit.
    expect(standup).toMatchObject({
      event: {
        accountId: 'apple-calendar',
        calendarId: 'family',
        reminders: { overrides: [], useDefault: false },
        title: 'Standup',
      },
      kind: 'event',
    });
    expect(milk).toEqual({
      id: 'd3',
      kind: 'task',
      task: {
        accountId: 'apple-reminders',
        alarms: [-15],
        dueDate: '2026-08-29',
        dueTime: '18:00',
        notes: 'oat',
        priority: 'high',
        taskListId: 'groceries',
        title: 'Buy milk',
      },
    });
    // Never shown: where the form points now.
    expect(bank).toMatchObject({ kind: 'task', task: { accountId: 'acc', taskListId: 'inbox' } });
    expect(review).toMatchObject({
      event: { accountId: 'acc', calendarId: 'work', title: 'Review' },
      kind: 'event',
    });
    expect(review?.kind === 'event' ? review.event : undefined).not.toHaveProperty('reminders');
  });

  it('stops at the first draft Save would refuse, with Save’s reason, and writes nothing', () => {
    expect(
      planAddAll(thread([event('Ok')], [todo(' ')], [event('Backwards', '11:00', '10:00')]), {
        calendars,
        defaults,
        taskLists,
        timeZone: TZ,
      }),
    ).toEqual({ index: 1, kind: 'blocked', reason: 'A title and task list are required.' });
    const later = focusDraft(
      thread([event('Ok')], [todo(' ')], [event('Backwards', '11:00', '10:00')]),
      1,
    );
    expect(planAddAll(later, { calendars, defaults, taskLists, timeZone: TZ })).toMatchObject({
      index: 2,
      kind: 'blocked',
    });
    // No calendar to go to, or no list.
    expect(
      planAddAll(thread([event('Ok')], [event('Lunch')]), {
        calendars,
        defaults: { ...defaults, calendarKey: '' },
        taskLists,
        timeZone: TZ,
      }),
    ).toMatchObject({ index: 1, reason: 'A title and calendar are required.' });
  });

  it('stops at an event whose repeat ends on a day the form had emptied', () => {
    const context = { calendars, defaults, taskLists, timeZone: TZ };
    const weekly = { ...seedRepeatFields({ freq: 'weekly' }), ends: 'on' as const };
    const sport: QuickAddItem = {
      kind: 'event',
      prefill: {
        date: '2026-08-28',
        endTime: '10:00',
        isAllDay: false,
        // What the form's prefill holds of "On" without a day: no end at all.
        recurrence: { freq: 'weekly', interval: 1 },
        startTime: '09:00',
        title: 'Sport',
      },
    };
    expect(planAddAll(thread([event('Ok')], [sport, { repeat: weekly }]), context)).toEqual({
      index: 1,
      kind: 'blocked',
      reason: 'Choose the day the repeat ends.',
    });
    // Meant to have no end, or given another rule by a turn since: written.
    for (const repeat of [
      { ...weekly, ends: 'never' as const },
      { ...weekly, repeat: 'daily' as const },
    ]) {
      expect(planAddAll(thread([event('Ok')], [sport, { repeat }]), context)).toMatchObject({
        kind: 'ready',
      });
    }
  });

  it('stops at a draft whose calendar or list went away, rather than moving it unasked', () => {
    // Review: a reminder falling back to a Google list lost its time and priority silently.
    const context = { calendars, defaults, taskLists, timeZone: TZ };
    expect(
      planAddAll(
        thread(
          [event('Ok')],
          [
            todo('Milk', '08:00'),
            { listKey: 'apple-reminders:shared', reminder: reminderOf({ priority: 'high' }) },
          ],
        ),
        context,
      ),
    ).toEqual({
      index: 1,
      kind: 'blocked',
      reason: 'The list picked for this draft is no longer available — pick another.',
    });
    expect(
      planAddAll(thread([event('Ok')], [event('Lunch'), { calendarKey: 'acc:holidays' }]), context),
    ).toMatchObject({
      index: 1,
      reason: 'The calendar picked for this draft is no longer available — pick another.',
    });
    // Review: gone as well when it is the form's pick too — given, or taken by a draft never shown.
    const goneEverywhere = {
      ...context,
      defaults: { calendarKey: 'acc:holidays', listKey: 'apple-reminders:shared' },
    };
    expect(
      planAddAll(
        thread([event('Ok')], [todo('Milk'), { listKey: 'apple-reminders:shared' }]),
        goneEverywhere,
      ),
    ).toMatchObject({ index: 1, kind: 'blocked' });
    expect(planAddAll(thread([event('Ok')], [todo('Milk')]), goneEverywhere)).toMatchObject({
      index: 1,
      reason: 'The list picked for this draft is no longer available — pick another.',
    });
    expect(planAddAll(thread([todo('Milk')], [event('Lunch')]), goneEverywhere)).toMatchObject({
      index: 1,
      reason: 'The calendar picked for this draft is no longer available — pick another.',
    });
  });
});

describe('todoPrefillError', () => {
  const reminders = { listKey: 'apple-reminders:groceries', provider: 'apple' as const };
  it('checks what the form’s Save checks, the Reminders-only fields only on a Reminders list', () => {
    expect(todoPrefillError(todo('Milk').prefill, reminders)).toBeUndefined();
    expect(todoPrefillError({ date: '', title: 'Milk' }, reminders)).toBe(
      'A due date is required.',
    );
    // The Mac's field for a Google task's day is typed: a day the month does not have.
    expect(
      todoPrefillError(
        { date: '2027-11-31', title: 'Milk' },
        { listKey: 'acc:inbox', provider: 'google' },
      ),
    ).toBe('That due date is not valid.');
    // Undated: the placeholder day is not checked.
    expect(
      todoPrefillError(
        { date: '', title: 'Milk' },
        { ...reminders, extras: held({ undated: true }) },
      ),
    ).toBeUndefined();
    expect(todoPrefillError(todo('Milk', '9:5').prefill, reminders)).toBe(
      'The due time must be HH:MM.',
    );
    const badUrl = held({ reminder: reminderOf({ url: 'not a url' }) });
    expect(todoPrefillError(todo('Milk').prefill, { ...reminders, extras: badUrl })).toBe(
      'The URL is not valid.',
    );
    expect(
      todoPrefillError(todo('Milk').prefill, {
        extras: badUrl,
        listKey: 'acc:inbox',
        provider: 'google',
      }),
    ).toBeUndefined();
    const early = { freq: 'weekly', interval: 1, untilDate: '2026-08-01' } as const;
    expect(
      todoPrefillError(todo('Milk', undefined, early).prefill, {
        ...reminders,
        extras: held({ reminder: reminderOf({ repeat: early }) }),
      }),
    ).toBe('The repeat must end on or after its first day.');
    // The item's rule, though the form never held the draft (a first phrase's).
    expect(todoPrefillError(todo('Milk', undefined, early).prefill, reminders)).toBe(
      'The repeat must end on or after its first day.',
    );
    // Review: a repeat number Save refuses stays refused — the fields are kept as typed.
    const zero = { ...seedRepeatFields({ freq: 'daily', interval: 1 }), interval: '0' };
    expect(
      todoPrefillError(todo('Milk', undefined, { freq: 'daily' }).prefill, {
        ...reminders,
        extras: held({ reminder: { ...reminderOf({}), repeat: zero } }),
      }),
    ).toBe('The repeat interval must be a whole number between 1 and 999.');
    // An end day emptied in the field: written, the reminder would repeat for good.
    const noEnd = { ...seedRepeatFields({ freq: 'daily' }), ends: 'on' as const };
    expect(
      todoPrefillError(todo('Milk', undefined, { freq: 'daily' }).prefill, {
        ...reminders,
        extras: held({ reminder: { ...reminderOf({}), repeat: noEnd } }),
      }),
    ).toBe('Choose the day the repeat ends.');
    // Fields typed for a rule a turn has changed since are not the item's: its own is checked.
    expect(
      todoPrefillError(todo('Milk', undefined, { freq: 'weekly' }).prefill, {
        ...reminders,
        extras: held({ reminder: { ...reminderOf({}), repeat: zero } }),
      }),
    ).toBeUndefined();
    // Undated: the rule is not written, so not checked.
    expect(
      todoPrefillError(todo('Milk', undefined, early).prefill, {
        ...reminders,
        extras: held({ reminder: reminderOf({ repeat: early }), undated: true }),
      }),
    ).toBeUndefined();
  });
});

describe('taskFromPrefill', () => {
  const extras = held({
    reminder: reminderOf({
      alarms: [0, -60],
      priority: 'low',
      repeat: { freq: 'daily', interval: 2 },
      url: ' https://example.com/list ',
    }),
    taskNotes: 'two cartons',
  });

  it('writes a reminder with its own time and Reminders-only fields', () => {
    expect(
      taskFromPrefill(todo('Milk', '08:00', { freq: 'daily', interval: 2 }).prefill, {
        extras,
        listKey: 'apple-reminders:groceries',
        provider: 'apple',
      }),
    ).toEqual({
      accountId: 'apple-reminders',
      alarms: [0, -60],
      dueDate: '2026-08-29',
      dueTime: '08:00',
      notes: 'two cartons',
      priority: 'low',
      recurrence: { freq: 'daily', interval: 2 },
      taskListId: 'groceries',
      title: 'Milk',
      url: 'https://example.com/list',
    });
  });

  it('writes the repeat a first phrase gave a to-do the form never held, on a Reminders list only', () => {
    const plants = todo('Water the plants', undefined, { freq: 'weekly' }).prefill;
    expect(
      taskFromPrefill(plants, { listKey: 'apple-reminders:groceries', provider: 'apple' }),
    ).toEqual({
      accountId: 'apple-reminders',
      dueDate: '2026-08-29',
      recurrence: { freq: 'weekly', interval: 1 },
      taskListId: 'groceries',
      title: 'Water the plants',
    });
    expect(taskFromPrefill(plants, { listKey: 'acc:inbox', provider: 'google' })).toEqual({
      accountId: 'acc',
      dueDate: '2026-08-29',
      taskListId: 'inbox',
      title: 'Water the plants',
    });
  });

  it('writes an undated reminder without a day, and so without its time or rule', () => {
    expect(
      taskFromPrefill(todo('Milk', '08:00', { freq: 'daily', interval: 2 }).prefill, {
        extras: { ...extras, undated: true },
        listKey: 'apple-reminders:groceries',
        provider: 'apple',
      }),
    ).toEqual({
      accountId: 'apple-reminders',
      alarms: [0, -60],
      notes: 'two cartons',
      priority: 'low',
      taskListId: 'groceries',
      title: 'Milk',
      url: 'https://example.com/list',
    });
  });

  it('writes a Google task date-only, the link in its notes; an undated one without a day', () => {
    expect(
      taskFromPrefill(todo('Milk', '08:00').prefill, {
        extras: { ...extras, undated: true },
        listKey: 'acc:inbox',
        provider: 'google',
      }),
    ).toEqual({
      accountId: 'acc',
      notes: 'two cartons\n\nhttps://example.com/list',
      taskListId: 'inbox',
      title: 'Milk',
    });
  });
});

describe('why Add all stopped', () => {
  const [first, second] = startThread([event('Standup'), event('Retro')], 'pasted').drafts;
  const stopped = { id: second?.id ?? '', reason: 'The calendar refused it.' };

  it('is said while its draft is there, and not once it was saved or removed', () => {
    expect(
      batchErrorOf(
        stopped,
        [first, second].filter((draft) => draft !== undefined),
      ),
    ).toBe('The calendar refused it.');
    expect(
      batchErrorOf(
        stopped,
        [first].filter((draft) => draft !== undefined),
      ),
    ).toBeNull();
    expect(batchErrorOf(null, [])).toBeNull();
  });

  it('stays on the way to its draft, a write refused with another on show, and goes when that is left', () => {
    expect(stopAfterLeaving(stopped, first?.id)).toBe(stopped);
    expect(stopAfterLeaving(stopped, second?.id)).toBeNull();
  });
});
