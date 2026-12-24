import {
  Attendee,
  CalendarInfo,
  EventRecord,
  EventSearchHit,
  GeoLocation,
  type SearchBestHit,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { askActCopy, askActOpening, askActSentence, askActTarget } from './askAct.ts';

const calendar = (id: string, accessRole: CalendarInfo['accessRole'] = 'owner') =>
  CalendarInfo.make({
    accessRole,
    accountId: 'acc',
    colorHex: '#123456',
    id,
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: id,
    timeZone: 'Europe/Vienna',
  });
const list = (id: string, readOnly = false) =>
  TaskListInfo.make({
    accountId: 'apple-reminders',
    id,
    isVisible: true,
    provider: 'apple',
    readOnly,
    title: id,
  });
const containers = {
  calendars: [calendar('family'), calendar('holidays', 'reader')],
  taskLists: [list('errands'), list('shared', true)],
};
const context = { ...containers, timeZone: 'Europe/Vienna', today: '2026-12-05' };

const eventRow = (overrides: Partial<EventRecord> = {}, repeating = false): SearchBestHit => ({
  hit: EventSearchHit.make({
    event: EventRecord.make({
      accountId: 'acc',
      calendarId: 'family',
      // 12:30–13:45 in Vienna, three weeks before `today`.
      endUtc: Date.parse('2026-11-14T12:45:00Z'),
      etag: null,
      id: 'lunch',
      isAllDay: false,
      startUtc: Date.parse('2026-11-14T11:30:00Z'),
      status: 'confirmed',
      syncedAt: 0,
      syncStatus: 'synced',
      title: 'Lunch with Sarah',
      updatedAt: 0,
      ...overrides,
    }),
    repeating,
  }),
  kind: 'event',
});
const taskRow = (overrides: Partial<TaskRecord> = {}): SearchBestHit => ({
  kind: 'task',
  task: TaskRecord.make({
    accountId: 'apple-reminders',
    id: 'stamps',
    listId: 'errands',
    provider: 'apple',
    status: 'needsAction',
    title: 'Buy stamps',
    updatedAt: 0,
    ...overrides,
  }),
});

describe('askActTarget', () => {
  it('is the one entry a last or next question found', () => {
    const row = eventRow();
    expect(askActTarget('new', { answer: 'latest', rows: [row] }, containers)).toEqual({ row });
    expect(askActTarget('change', { answer: 'next', rows: [row] }, containers)).toEqual({ row });
  });

  it('is the only entry a count or a list stands on, and none of several', () => {
    const row = taskRow();
    expect(askActTarget('change', { answer: 'list', rows: [row] }, containers)).toEqual({ row });
    expect(askActTarget('new', { answer: 'count', rows: [row] }, containers)).toEqual({ row });
    expect(askActTarget('new', { answer: 'list', rows: [row, eventRow()] }, containers)).toEqual({
      reason: 'Several were found. Ask for the last or the next one, then say what to do with it.',
    });
  });

  it('says why when nothing was found', () => {
    expect(askActTarget('new', undefined, containers)).toEqual({
      reason: 'Ask about an event or a to-do first, then say what to do with it.',
    });
    expect(askActTarget('change', { answer: 'latest', rows: [] }, containers)).toEqual({
      reason: 'Nothing was found, so there is nothing to plan or change.',
    });
  });

  it('changes nothing that is read-only, and still plans another like it', () => {
    const holiday = eventRow({ calendarId: 'holidays', title: 'Nikolaus' });
    const shared = taskRow({ listId: 'shared' });
    expect(askActTarget('change', { answer: 'next', rows: [holiday] }, containers)).toEqual({
      reason: '“Nikolaus” can’t be changed: its calendar is read-only.',
    });
    expect(askActTarget('change', { answer: 'list', rows: [shared] }, containers)).toEqual({
      reason: '“Buy stamps” can’t be changed: its list is read-only.',
    });
    expect(askActTarget('new', { answer: 'next', rows: [holiday] }, containers)).toEqual({
      row: holiday,
    });
  });
});

describe('askActSentence', () => {
  it('names the entry and what the editor opened on', () => {
    expect(askActSentence('new', eventRow())).toBe('Opened a draft like “Lunch with Sarah”.');
    expect(askActSentence('change', taskRow({ title: '' }))).toBe(
      'Opened “Untitled” to change it.',
    );
  });
});

describe('askActCopy', () => {
  it('copies an event onto today with its times, place and calendar, and nothing else', () => {
    const geo = GeoLocation.make({ lat: 48.2, lng: 16.37, source: 'Figlmüller' });
    const copy = askActCopy(
      eventRow({
        attendees: [Attendee.make({ email: 'sarah@example.com', responseStatus: 'accepted' })],
        description: 'Bring the contract',
        geo,
        location: ' Figlmüller ',
        recurrence: ['RRULE:FREQ=WEEKLY'],
      }),
      context,
    );
    expect(copy).toEqual({
      day: '2026-11-14',
      extras: {
        attendees: [],
        calendarKey: 'acc:family',
        description: '',
        geo,
        reminders: undefined,
      },
      item: {
        kind: 'event',
        prefill: {
          date: '2026-12-05',
          endTime: '13:45',
          isAllDay: false,
          location: 'Figlmüller',
          startTime: '12:30',
          title: 'Lunch with Sarah',
        },
      },
    });
  });

  it('keeps the span of an event of several days, and leaves a calendar it cannot write', () => {
    const copy = askActCopy(
      eventRow({
        calendarId: 'holidays',
        endDate: '2026-11-17',
        endUtc: Date.parse('2026-11-16T23:00:00Z'),
        isAllDay: true,
        startDate: '2026-11-14',
        startUtc: Date.parse('2026-11-13T23:00:00Z'),
        title: 'Ski trip',
      }),
      context,
    );
    expect(copy.day).toBe('2026-11-14');
    expect(copy.extras).toEqual({ attendees: [], description: '', reminders: undefined });
    expect(copy.item.prefill).toEqual({
      date: '2026-12-05',
      endDate: '2026-12-07',
      endTime: '10:00',
      isAllDay: true,
      startTime: '09:00',
      title: 'Ski trip',
    });
  });

  it('keeps a private event private, and does not make a copy public', () => {
    for (const [visibility, copied] of [
      ['private', 'private'],
      ['confidential', 'confidential'],
      // The form shows no mark, so nobody would know that the new event is public.
      ['public', undefined],
      ['default', undefined],
    ] as const) {
      expect(askActCopy(eventRow({ visibility }), context).extras.visibility).toBe(copied);
    }
  });

  it('copies a to-do into its list: its time with a due day, no day without one', () => {
    expect(askActCopy(taskRow({ dueDate: '2026-11-20', dueTime: '08:00' }), context)).toEqual({
      day: '2026-11-20',
      extras: {
        attendees: [],
        description: '',
        listKey: 'apple-reminders:errands',
        reminders: undefined,
      },
      item: { kind: 'task', prefill: { date: '2026-12-05', time: '08:00', title: 'Buy stamps' } },
    });
    expect(askActCopy(taskRow({ listId: 'shared', notes: 'Ten of them' }), context)).toEqual({
      day: undefined,
      extras: { attendees: [], description: '', reminders: undefined, undated: true },
      item: { kind: 'task', prefill: { date: '2026-12-05', title: 'Buy stamps' } },
    });
  });
});

describe('askActOpening', () => {
  const found = 'When did I last have lunch with Sarah?';

  it('opens a new item on the copy, under the question that found the entry', () => {
    const row = eventRow();
    const opening = askActOpening({ act: 'new', found, row }, 'another one next Friday', context);
    const { extras, item } = askActCopy(row, context);
    expect(opening).toEqual({
      seed: {
        initialDate: Temporal.PlainDate.from('2026-12-05'),
        said: 'another one next Friday',
        // The entry's own day, which "two weeks after that" counts from.
        thread: {
          copyOf: '2026-11-14',
          extras,
          items: [item],
          origin: 'answer',
          utterance: found,
        },
      },
    });
  });

  it('gives a copy of a to-do without a due day no day to count from', () => {
    const opening = askActOpening({ act: 'new', found, row: taskRow() }, 'again Friday', context);
    expect(opening.seed.thread).not.toHaveProperty('copyOf');
  });

  it('opens the entry itself for words that change it', () => {
    const row = eventRow();
    const lunch = row.kind === 'event' ? row.hit.event : undefined;
    expect(askActOpening({ act: 'change', found, row }, 'move it to 3', context)).toEqual({
      seed: {
        event: lunch,
        initialDate: Temporal.PlainDate.from('2026-12-05'),
        said: 'move it to 3',
      },
    });
    const todo = taskRow();
    expect(askActOpening({ act: 'change', found, row: todo }, 'due Friday', context)).toEqual({
      seed: { initialDate: Temporal.PlainDate.from('2026-12-05'), said: 'due Friday' },
      task: todo.kind === 'task' ? todo.task : undefined,
    });
  });
});
