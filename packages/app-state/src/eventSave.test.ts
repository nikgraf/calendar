import {
  type EventDraft,
  EventReminders,
  GeoLocation,
  ReminderOverride,
  type SeriesEditLoss,
  TaskRecord,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import type { EventFormEdit } from './eventForm.ts';
import {
  at,
  event,
  eventEditor,
  guest,
  NO_MOVE_LOSS,
  NO_TASK_LOSS,
  occurrence,
  phrase,
  TIME_ZONE,
  UNREAD,
  weekly,
} from './testing/eventEditor.ts';

const popups = (...minutes: ReadonlyArray<number>) =>
  EventReminders.make({
    overrides: minutes.map((each) => ReminderOverride.make({ method: 'popup', minutes: each })),
    useDefault: false,
  });
const title = (text: string): EventFormEdit => ({ kind: 'title', title: text });
const scope = (to: 'following' | 'instance' | 'series'): EventFormEdit => ({
  kind: 'scope',
  scope: to,
});
const toCalendar = (calendarKey: string): EventFormEdit => ({ calendarKey, kind: 'calendar' });
const repeats = (to: Extract<EventFormEdit, { kind: 'repeat' }>['edit']): EventFormEdit => ({
  edit: to,
  kind: 'repeat',
});
const refused = () => Promise.reject(new Error('Google said no.'));

/** A move that drops a guest, so it is asked about. */
const losesAGuest = { previewMove: async () => ({ ...NO_MOVE_LOSS, attendees: 1 }) };

/** What a move that drops a guest asks. */
const questionOfMoveTo = async (calendarKey: string) => {
  const editor = eventEditor({ event: event() }, { backend: losesAGuest });
  editor.edit(toCalendar(calendarKey));
  await editor.save();
  return editor.asked[0]?.summary;
};

/** What a Save is refused with; nothing is asked or written then. */
const refusal = async (editor: ReturnType<typeof eventEditor>) => {
  await editor.save();
  expect(editor.calls).toEqual([]);
  expect(editor.asked).toEqual([]);
  expect(editor.ended).toEqual([]);
  return editor.read().error;
};

describe('Save refuses', () => {
  it('a form without a title, a calendar or a day', async () => {
    expect(await refusal(eventEditor())).toBe('A title and calendar are required.');
    const nowhere = eventEditor({ prefill: phrase() }, { facts: { calendars: [] } });
    expect(await refusal(nowhere)).toBe('A title and calendar are required.');
    const dayless = eventEditor({ prefill: phrase() });
    dayless.edit({ date: '', kind: 'date' });
    expect(await refusal(dayless)).toBe('A date is required.');
  });

  it('a repeat with an end that names no day, or one before the start', async () => {
    const editor = eventEditor({ prefill: phrase({ recurrence: { freq: 'weekly' } }) });
    editor.edit(repeats({ kind: 'set', to: { ends: 'on' } }));
    expect(await refusal(editor)).toBe('Choose the day the repeat ends.');
    editor.edit(repeats({ kind: 'set', to: { until: '2027-03-01' } }));
    expect(await refusal(editor)).toMatch(/end/);
  });

  it('a repeat a phrase gave whose rule cannot be, new or changed', async () => {
    const said = phrase({ recurrence: { freq: 'weekly', untilDate: '2027-03-01' } });
    const past = await refusal(eventEditor({ prefill: said }));
    expect(past).toMatch(/end|until/i);
    const editor = eventEditor({ event: occurrence(), initialScope: 'series' });
    editor.edit(repeats({ kind: 'set', to: { ends: 'on', until: '2027-03-01' } }));
    expect(await refusal(editor)).toBe(past);
  });

  it('a rule changed for one occurrence', async () => {
    const editor = eventEditor({ event: occurrence() });
    editor.edit(repeats({ kind: 'set', to: { interval: '2' } }));
    expect(await refusal(editor)).toMatch(/^Choose the entire series or this and following events/);
  });

  it('an all-day series moved whole, though not its title', async () => {
    const existing = occurrence({
      endDate: '2027-03-11',
      isAllDay: true,
      startDate: '2027-03-10',
    });
    const world = { facts: { master: weekly({ isAllDay: true }) } };
    const moved = eventEditor({ event: existing, initialScope: 'series' }, world);
    moved.edit({ date: '2027-03-11', kind: 'date' });
    expect(await refusal(moved)).toMatch(/^An all-day repeating event moves one occurrence/);
    // Longer by a day, then with another first day alone.
    moved.edit({ date: '2027-03-10', kind: 'date' }, { date: '2027-03-11', kind: 'end-date' });
    expect(await refusal(moved)).toMatch(/^An all-day repeating event moves one occurrence/);
    moved.edit({ date: '2027-03-09', kind: 'date' }, { date: '2027-03-10', kind: 'end-date' });
    expect(await refusal(moved)).toMatch(/^An all-day repeating event moves one occurrence/);
    moved.edit(scope('instance'));
    await moved.save();
    expect(moved.calls.map(([name]) => name)).toEqual(['updateRecurring']);

    const titled = eventEditor({ event: existing, initialScope: 'series' }, world);
    titled.edit(title('Stand-up'));
    await titled.save();
    expect(titled.read().error).toBeNull();
    expect(titled.ended).toContain('closed');
  });

  it('nothing of an unchanged rule that ends before the occurrence now', async () => {
    // The occurrence was moved past its series' end: only a rule being written is checked.
    const master = weekly({ recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20270317T090000Z'] });
    const editor = eventEditor({ event: occurrence() }, { facts: { master } });
    editor.edit({ date: '2027-04-02', kind: 'date' });
    await editor.save();
    expect(editor.read().error).toBeNull();
    expect(editor.calls).toHaveLength(1);
  });
});

describe('Save creates', () => {
  it('what the form holds, and says so before it closes', async () => {
    const editor = eventEditor({ initialTimes: { endTime: '11:30', startTime: '10:15' } });
    editor.edit(title(' Tea '));
    await editor.save();
    const draft = {
      accountId: 'ada',
      calendarId: 'home',
      endUtc: at('2027-03-10T11:30'),
      geo: undefined,
      isAllDay: false,
      location: undefined,
      recurrence: undefined,
      startTimeZone: TIME_ZONE,
      startUtc: at('2027-03-10T10:15'),
      title: 'Tea',
    };
    expect(editor.calls).toEqual([['createEvent', draft]]);
    expect(editor.asked).toEqual([]);
    expect(editor.ended).toEqual([{ saved: { event: draft, kind: 'event' } }, 'closed']);
    expect(editor.remembered).toEqual(['ada:home']);
  });

  const full: ReadonlyArray<EventFormEdit> = [
    title('Tea'),
    { attendee: { email: 'cy@example.com' }, kind: 'guest-added' },
    { kind: 'guest-text', text: 'dee@example.com' },
    { kind: 'description', text: 'Bring cake ' },
    {
      kind: 'place',
      place: GeoLocation.make({ lat: 48.2, lng: 16.37, source: 'Café Example' }),
    },
    repeats({ kind: 'set', to: { interval: '2', repeat: 'weekly' } }),
  ];
  const withUrl: EventFormEdit = {
    extras: {
      attendees: [],
      description: '',
      reminders: undefined,
      url: 'https://example.com/menu',
      visibility: 'private',
    },
    kind: 'draft',
    typing: false,
  };
  const created = async (calendarKey: string, ...more: ReadonlyArray<EventFormEdit>) => {
    const editor = eventEditor({ calendarKey });
    editor.edit(withUrl, ...full, ...more);
    await editor.save();
    const draft = editor.calls.find(([name]) => name === 'createEvent')?.[1];
    return { draft: draft as EventDraft | undefined, editor };
  };

  it('for Google: the guests, a carried link in the notes, a copy’s mark', async () => {
    const { draft, editor } = await created('ada:side');
    expect(draft).toMatchObject({
      attendees: [{ email: 'cy@example.com' }, { email: 'dee@example.com' }],
      description: 'Bring cake\n\nhttps://example.com/menu',
      geo: { lat: 48.2, source: 'Café Example' },
      location: 'Café Example',
      recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=2'],
      visibility: 'private',
    });
    // Untouched notifications are the calendar's own to say.
    expect(draft).not.toHaveProperty('reminders');
    expect(draft).not.toHaveProperty('url');
    expect(editor.asked).toEqual([]);
  });

  it('with the notifications once they are not the calendar’s default', async () => {
    const { draft } = await created('ada:side', { kind: 'reminder-added', minutes: 30 });
    expect(draft?.reminders).toEqual(popups(30));
  });

  it('for the Mac’s calendar: no guests, the link its own, once the lost mark is agreed', async () => {
    const { draft, editor } = await created('mac:local');
    expect(editor.asked).toMatchObject([{ kind: 'create', subject: 'event' }]);
    expect(draft).toMatchObject({
      description: 'Bring cake',
      reminders: popups(),
      url: 'https://example.com/menu',
    });
    expect(draft).not.toHaveProperty('attendees');
    expect(draft).not.toHaveProperty('visibility');
  });

  it('nothing after a no: the form stays, another calendar can be picked', async () => {
    const editor = eventEditor({ calendarKey: 'mac:local' }, { answer: () => false });
    editor.edit(withUrl, title('Tea'));
    await editor.save();
    expect(editor.calls).toEqual([]);
    expect(editor.ended).toEqual([]);
    expect(editor.remembered).toEqual([]);
    expect(editor.read()).toMatchObject({ error: null, title: 'Tea' });
  });

  it('no pin of a text typed over since', async () => {
    const { draft } = await created('ada:side', { kind: 'location', text: 'Elsewhere' });
    expect(draft).toMatchObject({ geo: undefined, location: 'Elsewhere' });
  });

  it('and keeps the form open with the reason when the backend refuses', async () => {
    const editor = eventEditor({ prefill: phrase() }, { backend: { createEvent: refused } });
    await editor.save();
    expect(editor.read().error).toBe('Google said no.');
    expect(editor.ended).toEqual([]);
    expect(editor.remembered).toEqual([]);
  });
});

describe('Save converts a task', () => {
  const task = TaskRecord.make({
    accountId: 'ada',
    id: 'bank',
    listId: 'inbox',
    provider: 'google',
    status: 'needsAction',
    title: 'Call the bank',
    updatedAt: 0,
  });
  const address = { accountId: 'ada', taskId: 'bank', taskListId: 'inbox' };
  const converting = (world: Parameters<typeof eventEditor>[1] = {}) =>
    eventEditor({ convertFromTask: task, prefill: phrase() }, world);

  it('into the event of the form, with nothing asked when nothing is lost', async () => {
    const editor = converting();
    await editor.save();
    expect(editor.asked).toEqual([]);
    expect(editor.calls).toMatchObject([
      ['previewTaskToEvent', address],
      ['convertTaskToEvent', { ...address, draft: { calendarId: 'home', title: 'Lunch' } }],
    ]);
    // Nothing new was made, but the calendar was picked for it.
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
    expect(editor.remembered).toEqual(['ada:home']);
  });

  it('only after a yes to what the task holds, or its form held', async () => {
    const subtasks = { previewTaskToEvent: async () => ({ ...NO_TASK_LOSS, subtasks: 2 }) };
    const kept = converting({ answer: () => false, backend: subtasks });
    await kept.save();
    expect(kept.asked).toMatchObject([{ kind: 'convert', subject: 'task' }]);
    expect(kept.calls.map(([name]) => name)).toEqual(['previewTaskToEvent']);
    expect(kept.ended).toEqual([]);

    const typed = converting();
    typed.edit({
      kind: 'task-form',
      values: {
        alarms: [],
        completed: false,
        dueDate: '2027-03-12',
        notes: '',
        priority: 'high',
        title: 'Call the bank',
      },
    });
    await typed.save();
    expect(typed.asked).toHaveLength(1);
    expect(typed.ended).toContain('closed');
  });
});

describe('Save updates a stored event', () => {
  it('with only what was changed', async () => {
    const editor = eventEditor({ event: event({ description: 'Bring cake', location: 'Office' }) });
    editor.edit(title('Review 2'), { kind: 'location', text: '' });
    await editor.save();
    expect(editor.calls).toEqual([
      [
        'updateEvent',
        {
          accountId: 'ada',
          calendarId: 'home',
          changes: { geo: null, location: '', title: 'Review 2' },
          eventId: 'review',
        },
      ],
    ]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
    expect(editor.remembered).toEqual([]);
  });

  it('with nothing when nothing was changed, or it was changed back', async () => {
    const editor = eventEditor({ event: event() });
    editor.edit(title('Review 2'), title('Review '));
    await editor.save();
    expect(editor.calls).toEqual([]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
  });

  it('with its times once they are others, its kind along', async () => {
    const editor = eventEditor({ event: event() });
    editor.edit({ isAllDay: true, kind: 'all-day' });
    await editor.save();
    expect(editor.calls).toMatchObject([
      [
        'updateEvent',
        { changes: { endDate: '2027-03-11', isAllDay: true, startDate: '2027-03-10' } },
      ],
    ]);
  });

  it('whose opening values are what is compared, not the row as it is now', async () => {
    const editor = eventEditor({ event: event() });
    editor.now({ existing: event({ description: 'From another device', title: 'Renamed' }) });
    editor.edit({ kind: 'description', text: 'Mine' });
    await editor.save();
    expect(editor.calls).toMatchObject([['updateEvent', { changes: { description: 'Mine' } }]]);
    expect(editor.calls[0]?.[1]).not.toHaveProperty('changes.title');
  });

  it('and keeps the form open with the reason when the backend refuses', async () => {
    const editor = eventEditor({ event: event() }, { backend: { updateEvent: refused } });
    editor.edit(title('Review 2'));
    await editor.save();
    expect(editor.read().error).toBe('Google said no.');
    expect(editor.ended).toEqual([]);
  });
});

/** An occurrence opened in a scope, the answers a preview gives with it. */
const inScope = (
  initialScope: 'following' | 'instance' | 'series',
  loss: SeriesEditLoss = { changed: 0, deleted: 0 },
  answer = true,
) =>
  eventEditor(
    { event: occurrence(), initialScope },
    { answer: () => answer, backend: { previewSeriesEdit: () => Promise.resolve(loss) } },
  );

describe('Save updates an occurrence', () => {
  const address = {
    accountId: 'ada',
    calendarId: 'home',
    masterId: 'weekly',
    originalStartUtc: at('2027-03-10T10:00'),
  };
  it('through its series, for that one alone: no question of the others', async () => {
    const editor = inScope('instance', { changed: 3, deleted: 0 });
    editor.edit(title('Review 2'));
    await editor.save();
    expect(editor.calls).toEqual([
      ['updateRecurring', { ...address, changes: { title: 'Review 2' }, scope: 'instance' }],
    ]);
    expect(editor.asked).toEqual([]);
  });

  it('with nothing when nothing was changed', async () => {
    const editor = inScope('series');
    await editor.save();
    expect(editor.calls).toEqual([]);
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
  });

  it('and all events once what that undoes is agreed', async () => {
    const editor = inScope('series', { changed: 3, deleted: 0 });
    editor.edit({ kind: 'start-time', time: '09:00' });
    await editor.save();
    const edit = { ...address, scope: 'series' };
    expect(editor.asked).toMatchObject([{ kind: 'allEvents', subject: 'event' }]);
    expect(editor.calls).toMatchObject([
      ['previewSeriesEdit', edit],
      ['updateRecurring', { ...edit, changes: { startUtc: at('2027-03-10T09:00') } }],
    ]);

    const kept = inScope('series', { changed: 3, deleted: 0 }, false);
    kept.edit({ kind: 'start-time', time: '09:00' });
    await kept.save();
    expect(kept.calls.map(([name]) => name)).toEqual(['previewSeriesEdit']);
    expect(kept.ended).toEqual([]);
  });

  it('and the ones after it with the times it shows, moved or not', async () => {
    const editor = inScope('following');
    editor.edit(title('Review 2'));
    await editor.save();
    expect(editor.calls.at(-1)).toMatchObject([
      'updateRecurring',
      {
        changes: { isAllDay: false, startUtc: at('2027-03-10T10:00'), title: 'Review 2' },
        scope: 'following',
      },
    ]);
  });

  it('with the rule only once it is another one, or none', async () => {
    const editor = inScope('series');
    editor.edit(repeats({ kind: 'set', to: { interval: '2' } }));
    await editor.save();
    expect(editor.calls.at(-1)?.[1]).toHaveProperty('changes', {
      recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=2'],
    });
    const off = inScope('series');
    off.edit(repeats({ kind: 'set', to: { repeat: 'none' } }));
    await off.save();
    expect(off.calls.at(-1)?.[1]).toHaveProperty('changes', { recurrence: null });
  });

  it('with a rule in the series’ kind, from an occurrence made all-day', async () => {
    const existing = occurrence({
      endDate: '2027-03-11',
      isAllDay: true,
      startDate: '2027-03-10',
      startUtc: at('2027-03-10T00:00'),
    });
    const editor = eventEditor({ event: existing, initialScope: 'series' });
    editor.edit(repeats({ kind: 'set', to: { ends: 'on', until: '2027-04-28' } }));
    await editor.save();
    // A timed series ends at an instant, an all-day one on a day.
    expect(editor.calls.at(-1)).toMatchObject([
      'updateRecurring',
      { changes: { recurrence: [expect.stringMatching(/UNTIL=\d{8}T\d{6}Z/)] } },
    ]);
  });

  it('with a rule in the new kind, for a series switched whole', async () => {
    const editor = inScope('series');
    editor.edit(
      { isAllDay: true, kind: 'all-day' },
      repeats({ kind: 'set', to: { ends: 'on', until: '2027-04-28' } }),
    );
    await editor.save();
    expect(editor.calls.at(-1)).toMatchObject([
      'updateRecurring',
      { changes: { isAllDay: true, recurrence: [expect.stringMatching(/UNTIL=20270428$/)] } },
    ]);
  });

  it('by its slot in the series, wherever it was moved to', async () => {
    const moved = occurrence({ endUtc: at('2027-03-11T16:00'), startUtc: at('2027-03-11T15:00') });
    const editor = eventEditor({ event: moved });
    editor.edit(title('Review 2'));
    await editor.save();
    expect(editor.calls).toMatchObject([['updateRecurring', address]]);
  });

  it('before its series is read, for the parts that do not need it', async () => {
    const editor = eventEditor({ event: occurrence() }, { facts: { master: UNREAD } });
    editor.edit(title('Review 2'));
    await editor.save();
    expect(editor.calls).toMatchObject([['updateRecurring', { changes: { title: 'Review 2' } }]]);
  });
});

describe('Save moves an event to another calendar', () => {
  const move = {
    accountId: 'ada',
    calendarId: 'home',
    eventId: 'review',
    target: { accountId: 'work', calendarId: 'team' },
  };

  it('after the update, which the move takes along', async () => {
    const editor = eventEditor({ event: event() });
    editor.edit(title('Review 2'), toCalendar('work:team'));
    await editor.save();
    expect(editor.asked).toEqual([]);
    expect(editor.calls).toMatchObject([
      ['previewMove', move],
      ['updateEvent', { calendarId: 'home', changes: { title: 'Review 2' } }],
      ['moveEvent', move],
    ]);
    expect(editor.remembered).toEqual([]);
  });

  it('alone when nothing else was changed', async () => {
    const editor = eventEditor({ event: event() });
    editor.edit(toCalendar('work:team'));
    await editor.save();
    expect(editor.calls.map(([name]) => name)).toEqual(['previewMove', 'moveEvent']);
  });

  it('whole, for a series: its master', async () => {
    const editor = eventEditor({ event: occurrence(), initialScope: 'series' });
    editor.edit(toCalendar('ada:side'));
    await editor.save();
    expect(editor.calls).toMatchObject([
      ['previewMove', { eventId: 'weekly' }],
      ['moveEvent', { eventId: 'weekly', target: { calendarId: 'side' } }],
    ]);
  });

  it('not for one occurrence', async () => {
    const editor = eventEditor({ event: occurrence() });
    editor.edit(toCalendar('ada:side'));
    await editor.save();
    expect(editor.calls).toEqual([]);
  });

  it('only after a yes to what it drops, and writes nothing on a no', async () => {
    const editor = eventEditor({ event: event() }, { answer: () => false, backend: losesAGuest });
    editor.edit(title('Review 2'), toCalendar('work:team'));
    await editor.save();
    expect(editor.asked).toMatchObject([{ kind: 'move', subject: 'event' }]);
    expect(editor.calls.map(([name]) => name)).toEqual(['previewMove']);
    expect(editor.ended).toEqual([]);
    expect(editor.read()).toMatchObject({ error: null, title: 'Review 2' });
  });

  it('naming what it drops, there or in another account', async () => {
    const [there, elsewhere] = await Promise.all(['ada:side', 'work:team'].map(questionOfMoveTo));
    expect(there).toBe('Moving this event to that calendar drops 1 guest.');
    expect(elsewhere).toBe('Moving this event to another account drops 1 guest.');
  });

  it('and sends the times again only where they are others than landed', async () => {
    const editor = eventEditor({ event: event() }, { backend: { moveEvent: refused } });
    const changes = async (...edits: ReadonlyArray<EventFormEdit>) => {
      editor.calls.length = 0;
      editor.edit(...edits);
      await editor.save();
      const update = editor.calls.find(([name]) => name === 'updateEvent');
      return update === undefined ? undefined : update[1];
    };
    const ten = { kind: 'start-time', time: '10:00' } as const;
    const half = { kind: 'start-time', time: '10:30' } as const;
    expect(await changes(toCalendar('work:team'), half)).toMatchObject({
      changes: { startUtc: at('2027-03-10T10:30') },
    });
    // Set back: as the event was, and another than what landed.
    expect(await changes(ten)).toMatchObject({ changes: { startUtc: at('2027-03-10T10:00') } });
    expect(await changes()).toBeUndefined();
  });

  it('and measures a Save again from what landed when the move failed', async () => {
    let fails = true;
    const editor = eventEditor(
      { event: occurrence(), initialScope: 'series' },
      { backend: { moveEvent: () => (fails ? refused() : Promise.resolve()) } },
    );
    editor.edit(title('Review 2'), { kind: 'start-time', time: '09:00' }, toCalendar('ada:side'));
    await editor.save();
    expect(editor.read().error).toBe('Google said no.');
    expect(editor.ended).toEqual([]);
    // Another try that changes no time: the series stays where the first put it.
    editor.edit(title('Review 3'));
    await editor.save();

    // Set back to the opening title: a change from what landed.
    fails = false;
    editor.calls.length = 0;
    editor.edit(title('Review'));
    await editor.save();
    expect(editor.calls.find(([name]) => name === 'updateRecurring')?.[1]).toMatchObject({
      changes: { startUtc: at('2027-03-10T09:00'), title: 'Review' },
      // The series is shifted by the hours from here: not twice.
      originalStartUtc: at('2027-03-10T09:00'),
    });
    expect(editor.ended).toEqual([{ saved: undefined }, 'closed']);
  });
});

describe('the reason the last write was refused', () => {
  // It stayed under a Save that asked about something else, and after a no to it.
  it('goes as the next one begins', async () => {
    const editor = eventEditor(
      { event: event({ attendees: [guest('ada@example.com')] }) },
      { answer: () => false, backend: losesAGuest },
    );
    editor.edit(title(''), toCalendar('work:team'));
    const refusedFirst = async (press: () => Promise<void>) => {
      editor.edit(title(''));
      await editor.save();
      expect(editor.read().error).toBe('A title and calendar are required.');
      editor.edit(title('Review'));
      await press();
      expect(editor.read().error).toBeNull();
    };
    await refusedFirst(editor.save);
    await refusedFirst(editor.remove);
    await refusedFirst(() => editor.respond('accepted'));
    expect(editor.asked.map(({ kind }) => kind)).toEqual(['move', 'delete']);
  });
});

describe('Delete', () => {
  it('asks first, and leaves everything on a no', async () => {
    const editor = eventEditor({ event: event() }, { answer: () => false });
    await editor.remove();
    expect(editor.asked).toEqual([
      { kind: 'delete', series: undefined, subject: 'event', summary: 'Delete “Review”?' },
    ]);
    expect(editor.calls).toEqual([]);
    expect(editor.ended).toEqual([]);
  });

  it('takes the event, and closes without a word of a save', async () => {
    const editor = eventEditor({ event: event() });
    await editor.remove();
    expect(editor.calls).toEqual([
      ['deleteEvent', { accountId: 'ada', calendarId: 'home', eventId: 'review' }],
    ]);
    expect(editor.ended).toEqual(['closed']);
  });

  it('takes of a series what the question’s answer names, else the form', async () => {
    const slot = { masterId: 'weekly', originalStartUtc: at('2027-03-10T10:00') };
    const editor = eventEditor({ event: occurrence(), initialScope: 'following' });
    await editor.remove();
    expect(editor.asked).toEqual([
      {
        kind: 'delete',
        series: { question: 'Delete “Review”?', scope: 'following' },
        subject: 'event',
        summary: 'Delete “Review” from this occurrence on?',
      },
    ]);
    expect(editor.calls).toMatchObject([['deleteRecurring', { ...slot, scope: 'following' }]]);

    const picked = eventEditor({ event: occurrence() }, { answer: () => ({ scope: 'series' }) });
    await picked.remove();
    expect(picked.calls).toMatchObject([['deleteRecurring', { ...slot, scope: 'series' }]]);
  });

  it('says why it was refused', async () => {
    const editor = eventEditor({ event: event() }, { backend: { deleteEvent: refused } });
    await editor.remove();
    expect(editor.read().error).toBe('Google said no.');
    expect(editor.ended).toEqual([]);
  });

  it('does nothing for a new event', async () => {
    const editor = eventEditor();
    await editor.remove();
    expect(editor.asked).toEqual([]);
  });
});

describe('a reply', () => {
  const attendees = [guest('ada@example.com')];

  it('shows at once, and goes to the event', async () => {
    const editor = eventEditor({ event: event({ attendees }) });
    const sent = editor.respond('accepted');
    expect(editor.read().rsvp).toBe('accepted');
    await sent;
    expect(editor.calls).toEqual([
      [
        'respondToEvent',
        { accountId: 'ada', calendarId: 'home', eventId: 'review', response: 'accepted' },
      ],
    ]);
    expect(editor.ended).toEqual([]);
  });

  it('goes to the series from an occurrence, which is named too', async () => {
    const editor = eventEditor({ event: occurrence({ attendees }) });
    await editor.respond('declined');
    expect(editor.calls).toMatchObject([
      ['respondToEvent', { eventId: 'weekly', occurrenceId: 'weekly__1', response: 'declined' }],
    ]);
  });

  it('says why it was refused', async () => {
    const editor = eventEditor(
      { event: event({ attendees }) },
      { backend: { respondToEvent: refused } },
    );
    await editor.respond('accepted');
    expect(editor.read()).toMatchObject({ error: 'Google said no.', rsvp: 'accepted' });
  });
});
