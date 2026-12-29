import {
  BackendError,
  type EventConvertSource,
  eventToTaskLoss,
  type PreviewEventToTaskParams,
  type RecurringScope,
  type TaskConvertValues,
  TaskListInfo,
  TaskRecord,
} from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import type { useEventEditorModel } from './editorModel.ts';
import { type LastCarry, newestSwitch, switchEditorMode } from './editorSwitch.ts';
import { type RepeatFields, type RepeatSeed, seedRepeatFields } from './repeatState.ts';
import type { useTaskEditorModel } from './taskEditorModel.ts';

const list = (accountId: string, id: string) =>
  TaskListInfo.make({
    accountId,
    id,
    isVisible: true,
    provider: accountId === 'apple-reminders' ? 'apple' : 'google',
    title: id,
  });
const lists = [
  list('apple-reminders', 'reminders'),
  list('google-a', 'inbox'),
  list('google-a', 'errands'),
];

type Form = ReturnType<typeof useEventEditorModel>;

/** A task model in create mode, holding only what the switch reads and sets. */
const taskModel = (listKey: string) => {
  const picked: Array<string> = [];
  const model = {
    adopt: () => undefined,
    existing: undefined,
    listKey,
    offeredLists: lists,
    provider: listKey.startsWith('apple') ? 'apple' : 'google',
    setListKey: (key: string) => picked.push(key),
    values: () => ({ alarms: [], completed: false, dueDate: '2026-10-10', notes: '', title: 'x' }),
  } as unknown as ReturnType<typeof useTaskEditorModel>;
  return { model, picked };
};
const eventModel = {
  adopt: () => undefined,
  existing: undefined,
  showError: () => undefined,
  targetProvider: 'google',
  values: () => ({
    attendees: [],
    date: '2026-10-10',
    defaultReminderMinutes: [],
    endTime: '10:00',
    isAllDay: false,
    reminders: { overrides: [], useDefault: true },
    startTime: '09:00',
    timeChosen: false,
    title: 'x',
  }),
} as unknown as ReturnType<typeof useEventEditorModel>;

const switchTo = (next: 'event' | 'reminder' | 'task', from: 'event' | 'todo', listKey: string) => {
  const { model, picked } = taskModel(listKey);
  return switchEditorMode({
    carry: { current: null },
    confirm: () => Promise.resolve(true),
    eventModel,
    from,
    latest: () => ({ eventModel, taskModel: model }),
    next,
    previewEventToTask: () => Promise.reject(new Error('not an existing event')),
    sourceKind: 'new',
    stands: () => true,
    taskModel: model,
    timeZone: 'UTC',
  }).then((switched) => ({ picked, switched }));
};

describe('switchEditorMode', () => {
  it('keeps a list already picked for the kind on the way back from the event form', async () => {
    expect(await switchTo('task', 'event', 'google-a:errands')).toEqual({
      picked: ['google-a:errands'],
      switched: true,
    });
  });

  it("picks the kind's default list when the picked one is the other provider's", async () => {
    expect(await switchTo('reminder', 'event', 'google-a:errands')).toEqual({
      picked: ['apple-reminders:reminders'],
      switched: true,
    });
    expect(await switchTo('task', 'todo', 'apple-reminders:reminders')).toEqual({
      picked: ['google-a:inbox'],
      switched: true,
    });
  });

  it('names a private copy’s mark on the way to either to-do kind, and keeps the event on a no', async () => {
    const form = {
      ...eventModel,
      values: () => ({ ...eventModel.values(), visibility: 'private' as const }),
    };
    for (const [next, listKey] of [
      ['reminder', 'apple-reminders:reminders'],
      // Its list can still become a shared Reminders list before Save.
      ['task', 'google-a:inbox'],
    ] as const) {
      const asked: Array<string> = [];
      const { model, picked } = taskModel(listKey);
      const switched = await switchEditorMode({
        carry: { current: null },
        confirm: ({ summary }) => {
          asked.push(summary);
          return Promise.resolve(false);
        },
        eventModel: form,
        from: 'event',
        latest: () => ({ eventModel: form, taskModel: model }),
        next,
        previewEventToTask: () => Promise.reject(new Error('unused')),
        sourceKind: 'new',
        stands: () => true,
        taskModel: model,
        timeZone: 'UTC',
      });
      expect(asked).toEqual([`Switching to a ${next} drops the “Private” mark.`]);
      expect(switched).toBe(false);
      expect(picked).toEqual([]);
    }
  });

  it('cannot switch to a kind without a list', async () => {
    const { model } = taskModel('google-a:inbox');
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: () => Promise.resolve(true),
      eventModel,
      from: 'todo',
      latest: () => ({ eventModel, taskModel: model }),
      next: 'reminder',
      previewEventToTask: () => Promise.reject(new Error('unused')),
      sourceKind: 'new',
      stands: () => true,
      taskModel: { ...model, offeredLists: lists.slice(1) },
      timeZone: 'UTC',
    });
    expect(switched).toBe(false);
  });
});

describe('switchEditorMode while its question is open', () => {
  // A turn that landed while the question was asked was undone by the answer:
  // the switch carried the values read before it.
  it('carries an event as it is once answered', async () => {
    const adopted: Array<TaskConvertValues> = [];
    const { model } = taskModel('google-a:inbox');
    const values = { ...eventModel.values(), attendees: [{ email: 'anna@example.com' }] };
    let now = values;
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: () => {
        now = { ...values, date: '2026-10-13' };
        return Promise.resolve(true);
      },
      eventModel: { ...eventModel, values: () => values },
      from: 'event',
      latest: () => ({
        eventModel: { changedRule: undefined, values: () => now },
        taskModel: model,
      }),
      next: 'task',
      previewEventToTask: () => Promise.reject(new Error('unused')),
      sourceKind: 'new',
      stands: () => true,
      taskModel: { ...model, adopt: (next) => adopted.push(next) },
      timeZone: 'UTC',
    });
    expect(switched).toBe(true);
    expect(adopted.map((next) => next.dueDate)).toEqual(['2026-10-13']);
  });

  it('asks again when what it drops grew meanwhile, and stops at a no', async () => {
    const { model } = taskModel('google-a:inbox');
    const values = { ...eventModel.values(), location: 'Room 4' };
    const run = async (answers: Array<boolean>) => {
      const asked: Array<string> = [];
      let now = values;
      const switched = await switchEditorMode({
        carry: { current: null },
        confirm: ({ summary }) => {
          asked.push(summary);
          now = { ...values, attendees: [{ email: 'anna@example.com' }] };
          return Promise.resolve(answers.shift() ?? false);
        },
        eventModel,
        from: 'event',
        latest: () => ({
          eventModel: { changedRule: undefined, values: () => now },
          taskModel: model,
        }),
        next: 'task',
        previewEventToTask: () => Promise.reject(new Error('unused')),
        sourceKind: 'new',
        stands: () => true,
        taskModel: model,
        timeZone: 'UTC',
      });
      return { asked, switched };
    };
    const agreed = await run([true, true]);
    expect(agreed.switched).toBe(true);
    expect(agreed.asked).toHaveLength(2);
    expect(agreed.asked[0]).not.toContain('guest');
    expect(agreed.asked[1]).toContain('1 guest');
    expect((await run([true, false])).switched).toBe(false);
  });

  it('names a private copy’s mark with what a turn added meanwhile', async () => {
    const { model } = taskModel('google-a:inbox');
    const values = { ...eventModel.values(), visibility: 'private' as const };
    const asked: Array<string> = [];
    let now: ReturnType<typeof eventModel.values> = values;
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: ({ summary }) => {
        asked.push(summary);
        now = { ...values, location: 'Room 4' };
        return Promise.resolve(true);
      },
      eventModel: { ...eventModel, values: () => values },
      from: 'event',
      latest: () => ({
        eventModel: { changedRule: undefined, values: () => now },
        taskModel: model,
      }),
      next: 'task',
      previewEventToTask: () => Promise.reject(new Error('unused')),
      sourceKind: 'new',
      stands: () => true,
      taskModel: model,
      timeZone: 'UTC',
    });
    expect(switched).toBe(true);
    expect(asked).toEqual([
      'Switching to a task drops the “Private” mark.',
      'Switching to a task drops the location and the “Private” mark.',
    ]);
  });

  it('asks again when a reminder a Google list cannot keep whole gained a time', async () => {
    const { model, picked } = taskModel('apple-reminders:reminders');
    const values: TaskConvertValues = { ...model.values(), priority: 'high' };
    const asked: Array<string> = [];
    let now = values;
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: ({ summary }) => {
        asked.push(summary);
        now = { ...values, dueTime: '15:00' };
        return Promise.resolve(asked.length === 1);
      },
      eventModel,
      from: 'todo',
      latest: () => ({ eventModel, taskModel: { values: () => now } }),
      next: 'task',
      previewEventToTask: () => Promise.reject(new Error('unused')),
      sourceKind: 'new',
      stands: () => true,
      taskModel: { ...model, values: () => values },
      timeZone: 'UTC',
    });
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toContain('time');
    expect(asked[1]).toContain('time');
    expect(switched).toBe(false);
    expect(picked).toEqual([]);
  });

  it('carries a to-do as it is once answered', async () => {
    const adopted: Array<string> = [];
    const { model } = taskModel('apple-reminders:reminders');
    const values: TaskConvertValues = { ...model.values(), priority: 'high' };
    let now = values;
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: () => {
        now = { ...values, dueDate: '2026-10-13' };
        return Promise.resolve(true);
      },
      eventModel: { ...eventModel, adopt: (next) => adopted.push(next.date) },
      from: 'todo',
      latest: () => ({ eventModel, taskModel: { values: () => now } }),
      next: 'event',
      previewEventToTask: () => Promise.reject(new Error('unused')),
      sourceKind: 'new',
      stands: () => true,
      taskModel: { ...model, values: () => values },
      timeZone: 'UTC',
    });
    expect(switched).toBe(true);
    expect(adopted).toEqual(['2026-10-13']);
  });
});

describe('switchEditorMode on a saved item with fields typed and not saved', () => {
  const base = {
    next: 'task',
    previewEventToTask: () => Promise.reject(new Error('unused')),
    stands: () => true,
    timeZone: 'UTC',
  } as const;

  /** A saved Google task shown as a reminder, holding `values`, switched back to Task; the answer is no, or a yes a newer switch overtook. */
  const switchBack = async (
    values: Partial<TaskConvertValues>,
    from: 'event' | 'todo' = 'todo',
    overtaken = false,
  ) => {
    const asked: Array<string> = [];
    const { model, picked } = taskModel('apple-reminders:reminders');
    const form = {
      ...model,
      existing: TaskRecord.make({
        accountId: 'google-a',
        id: 'task',
        listId: 'inbox',
        provider: 'google',
        status: 'needsAction',
        title: 'x',
        updatedAt: 1,
      }),
      values: () => ({ ...model.values(), ...values }),
    } as typeof model;
    const switched = await switchEditorMode({
      ...base,
      carry: { current: null },
      confirm: ({ summary }) => {
        asked.push(summary);
        return Promise.resolve(overtaken);
      },
      eventModel,
      from,
      latest: () => ({ eventModel, taskModel: form }),
      sourceKind: 'task',
      stands: () => !overtaken,
      taskModel: form,
    });
    return { asked, picked, switched };
  };

  it('asks before a Google task shown as a reminder goes back to its own list', async () => {
    expect(await switchBack({ priority: 'high', url: 'https://example.com' })).toEqual({
      asked: ['Switching to a task drops the priority and the URL.'],
      picked: [],
      switched: false,
    });
    // The same by way of the event form.
    expect(await switchBack({ priority: 'high' }, 'event')).toEqual({
      asked: ['Switching to a task drops the priority.'],
      picked: [],
      switched: false,
    });
    expect(await switchBack({})).toEqual({ asked: [], picked: ['google-a:inbox'], switched: true });
  });

  it('a yes to that question no longer counts once another kind was tapped', async () => {
    expect(await switchBack({ priority: 'high' }, 'event', true)).toEqual({
      asked: ['Switching to a task drops the priority.'],
      picked: [],
      switched: false,
    });
  });

  it('hands the to-do form to the event a saved to-do becomes, for Save to ask', async () => {
    const handed: Array<TaskConvertValues> = [];
    const { model } = taskModel('apple-reminders:reminders');
    const values: TaskConvertValues = { ...model.values(), priority: 'high' };
    await switchEditorMode({
      ...base,
      carry: { current: null },
      confirm: () => Promise.reject(new Error('a saved to-do asks on Save')),
      eventModel: {
        ...eventModel,
        setTaskForm: (next: TaskConvertValues) => handed.push(next),
      } as Form,
      from: 'todo',
      latest: () => ({ eventModel, taskModel: { values: () => values } }),
      next: 'event',
      sourceKind: 'task',
      taskModel: model,
    });
    expect(handed).toEqual([values]);
  });

  it('hands over the event form with only the guests the stored event lacks', async () => {
    const handed: Array<EventConvertSource> = [];
    const { model } = taskModel('google-a:inbox');
    const form = {
      ...eventModel,
      existing: {
        accountId: 'google-a',
        attendees: [{ email: 'Me@example.com', isSelf: true }],
        calendarId: 'cal',
        id: 'event',
        startUtc: 0,
      },
      scope: 'instance',
      values: () => ({
        ...eventModel.values(),
        attendees: [{ email: 'me@example.com' }, { email: 'anna@example.com' }],
        location: 'Room 4',
      }),
    } as unknown as Form;
    await switchEditorMode({
      ...base,
      carry: { current: null },
      confirm: () => Promise.reject(new Error('a saved event asks on Save')),
      eventModel: form,
      from: 'event',
      latest: () => ({ eventModel: form, taskModel: model }),
      previewEventToTask: () =>
        Promise.resolve({ loss: eventToTaskLoss({ isAllDay: true }, 'google', 0) }),
      sourceKind: 'event',
      taskModel: {
        ...model,
        setConvertScope: () => undefined,
        setEventForm: (next: EventConvertSource) => handed.push(next),
      } as typeof model,
    });
    expect(handed).toHaveLength(1);
    expect(handed[0]).toMatchObject({
      attendees: [{ email: 'anna@example.com' }],
      location: 'Room 4',
    });
  });
});

describe('switchEditorMode on an occurrence of a series', () => {
  const rule = { freq: 'weekly', interval: 1 } as const;
  /** The third occurrence of `series`, as the grid hands it to the editor. */
  const occurrence = {
    accountId: 'google-a',
    calendarId: 'cal',
    id: 'series_20261024T090000Z',
    originalStartUtc: 1_792_832_400_000,
    recurringEventId: 'series',
    startUtc: 1_792_832_400_000,
  };

  /**
   * Flips the editor to a task at `scope`: what the backend was asked,
   * what the form took, and the scope Save was told the fields stand for.
   * `whilePreviewing` runs while the preview is on its way, as a click on
   * the event form's scope control would.
   */
  const convertAt = async (
    scope: RecurringScope,
    whilePreviewing?: (form: Form) => void,
    refusal?: Error,
    changedRule?: Form['changedRule'],
  ) => {
    const asked: Array<PreviewEventToTaskParams> = [];
    const adopted: Array<TaskConvertValues> = [];
    const scopes: Array<RecurringScope> = [];
    const shown: Array<string | null> = [];
    const { model } = taskModel('google-a:inbox');
    const form: Form = {
      ...eventModel,
      changedRule,
      existing: occurrence,
      scope,
      showError: (message: string | null) => {
        shown.push(message);
      },
    } as Form;
    const switched = await switchEditorMode({
      carry: { current: null },
      confirm: () => Promise.reject(new Error('an existing event asks on Save')),
      eventModel: form,
      from: 'event',
      latest: () => ({ eventModel: form, taskModel: model }),
      next: 'task',
      previewEventToTask: (params) => {
        asked.push(params);
        whilePreviewing?.(form);
        if (refusal) {
          return Promise.reject(refusal);
        }
        return Promise.resolve({
          carriedRecurrence: rule,
          loss: {
            attendees: 0,
            dueTime: true,
            location: false,
            modifiedOccurrences: 0,
            privateMark: false,
            recurrence: false,
            reminders: 0,
          },
        });
      },
      sourceKind: 'event',
      stands: () => true,
      taskModel: {
        ...model,
        adopt: (next: TaskConvertValues) => adopted.push(next),
        setConvertScope: (next: RecurringScope) => scopes.push(next),
        setEventForm: () => undefined,
      },
      timeZone: 'UTC',
    });
    return { adopted, asked, scopes, shown, switched };
  };

  it('"This event" asks about that occurrence and tells Save so', async () => {
    const { adopted, asked, scopes, switched } = await convertAt('instance');
    expect(switched).toBe(true);
    expect(asked).toEqual([
      {
        accountId: 'google-a',
        calendarId: 'cal',
        eventId: 'series',
        occurrence: { originalStartUtc: occurrence.originalStartUtc },
        target: { accountId: 'google-a', taskListId: 'inbox' },
      },
    ]);
    expect(adopted).toHaveLength(1);
    expect(adopted[0]).toMatchObject({ dueDate: '2026-10-10', title: 'x' });
    expect(scopes).toEqual(['instance']);
  });

  it('changes which events a reminder replaces without adopting the title and notes again', async () => {
    const carry: { current: LastCarry } = { current: null };
    const { model } = taskModel('apple-reminders:reminders');
    const adopted: Array<TaskConvertValues> = [];
    const rules: Array<RepeatSeed | undefined> = [];
    const scopes: Array<RecurringScope> = [];
    const sources: Array<PreviewEventToTaskParams> = [];
    const edited = seedRepeatFields({ count: 5, freq: 'monthly', interval: 2 });
    const restored: Array<RepeatFields> = [];
    for (const scope of ['instance', 'series', 'instance', 'series'] as const) {
      const form = { ...eventModel, existing: occurrence, scope } as Form;
      const current = {
        ...model,
        repeatFields: carry.current?.scope === 'series' ? edited : seedRepeatFields(undefined),
      };
      const switched = await switchEditorMode({
        carry,
        confirm: () => Promise.resolve(false),
        eventModel: form,
        from: 'event',
        latest: () => ({ eventModel: form, taskModel: current }),
        next: 'reminder',
        previewEventToTask: (params) => {
          sources.push(params);
          return Promise.resolve({
            ...(params.occurrence ? {} : { carriedRecurrence: rule }),
            loss: eventToTaskLoss({ isAllDay: false }, 'apple', 0),
          });
        },
        sourceKind: 'event',
        stands: () => true,
        taskModel: {
          ...model,
          adopt: (values) => adopted.push(values),
          resetRepeat: (next) => rules.push(next),
          restoreRepeatFields: (next) => restored.push(next),
          setConvertScope: (next) => scopes.push(next),
          setEventForm: () => undefined,
        },
        timeZone: 'UTC',
      });
      expect(switched).toBe(true);
    }
    expect(sources.map((source) => source.occurrence?.originalStartUtc)).toEqual([
      occurrence.originalStartUtc,
      undefined,
      occurrence.originalStartUtc,
      undefined,
    ]);
    expect(scopes).toEqual(['instance', 'series', 'instance', 'series']);
    expect(adopted).toHaveLength(1);
    expect(rules).toEqual([rule]);
    expect(restored).toEqual([seedRepeatFields(undefined), edited]);
  });

  it('"All events" asks about the series and carries the rule the preview holds', async () => {
    const { adopted, asked, scopes } = await convertAt('series');
    expect(asked).toEqual([
      {
        accountId: 'google-a',
        calendarId: 'cal',
        eventId: 'series',
        target: { accountId: 'google-a', taskListId: 'inbox' },
      },
    ]);
    expect(adopted[0]?.recurrence).toEqual(rule);
    expect(scopes).toEqual(['series']);
  });

  it('carries a rule changed for all events, or taken off, over the stored one', async () => {
    const daily = { freq: 'daily', interval: 1 } as const;
    const { adopted } = await convertAt('series', undefined, undefined, { rule: daily });
    expect(adopted[0]?.recurrence).toEqual(daily);
    const off = await convertAt('series', undefined, undefined, { rule: undefined });
    expect(off.adopted[0]?.recurrence).toBeUndefined();
  });

  it('"This event" with a changed rule stays an event and says what converts it', async () => {
    const why = 'Choose “All events” to convert it with this repeat, or set the repeat back.';
    const changed = { rule: { freq: 'daily', interval: 1 } } as const;
    const stopped = await convertAt('instance', undefined, undefined, changed);
    expect(stopped).toMatchObject({ adopted: [], asked: [], shown: [why], switched: false });
    // Changed while the preview was on its way.
    const late = await convertAt('instance', (form) => {
      (form as { changedRule: Form['changedRule'] }).changedRule = changed;
    });
    expect(late).toMatchObject({ adopted: [], shown: [why], switched: false });
  });

  it('Save is told the scope the carry was made for, not one picked while it loaded', async () => {
    const { asked, scopes } = await convertAt('instance', (form) => {
      (form as { scope: RecurringScope }).scope = 'series';
    });
    expect(asked[0]?.occurrence).toEqual({ originalStartUtc: occurrence.originalStartUtc });
    expect(scopes).toEqual(['instance']);
  });

  it('"This and following" does not switch: nothing is asked, carried or told', async () => {
    expect(await convertAt('following')).toEqual({
      adopted: [],
      asked: [],
      scopes: [],
      shown: [],
      switched: false,
    });
  });

  it('a preview the backend refuses keeps the event form, with the reason on it', async () => {
    const { adopted, asked, scopes, shown, switched } = await convertAt(
      'instance',
      undefined,
      BackendError.make({
        message: 'This event can no longer be found.',
        tag: 'EventNotFoundError',
      }),
    );
    expect(switched).toBe(false);
    expect(asked).toHaveLength(1);
    expect(adopted).toEqual([]);
    expect(scopes).toEqual([]);
    expect(shown).toEqual(['This event can no longer be found.']);
  });

  it('a switch that goes through takes an earlier refusal off the event form', async () => {
    expect((await convertAt('instance')).shown).toEqual([null]);
  });
});

const due = (values: Partial<TaskConvertValues>): TaskConvertValues => ({
  alarms: [],
  completed: false,
  dueDate: '2026-10-10',
  notes: '',
  title: 'x',
  ...values,
});

describe('switchEditorMode there and back', () => {
  const plain = eventModel.values();

  /** Two mounted forms with values to edit, and what each switch told them to take. */
  const editor = (sourceKind: 'event' | 'new' | 'task') => {
    const { model } = taskModel('apple-reminders:reminders');
    const now: { event: typeof plain; rule?: Form['changedRule']; todo: TaskConvertValues } = {
      event: plain,
      todo: due({}),
    };
    const took: Array<string> = [];
    const carry: { current: LastCarry } = { current: null };
    let previews = 0;
    let refused: Error | undefined;
    const shown: Array<string | null> = [];
    const eventForm = {
      ...eventModel,
      adopt: (_: unknown, options?: { readonly keepTimes?: boolean }) => {
        took.push(options?.keepTimes ? 'event, its times kept' : 'event');
      },
      get changedRule() {
        return now.rule;
      },
      existing:
        sourceKind === 'event'
          ? { accountId: 'google-a', calendarId: 'cal', id: 'evt' }
          : undefined,
      scope: 'series',
      setTaskForm: () => undefined,
      showError: (message: string | null) => {
        shown.push(message);
      },
      values: () => now.event,
    } as unknown as Form;
    const todoForm = {
      ...model,
      adopt: (_: unknown, options?: { readonly keepDue?: boolean }) => {
        took.push(options?.keepDue ? 'to-do, its due day kept' : 'to-do');
      },
      setConvertScope: () => undefined,
      setEventForm: () => undefined,
      values: () => now.todo,
    } as unknown as ReturnType<typeof useTaskEditorModel>;
    const flip = (next: 'event' | 'reminder', stands: () => boolean = () => true) =>
      switchEditorMode({
        carry,
        confirm: () => Promise.resolve(true),
        eventModel: eventForm,
        from: next === 'event' ? 'todo' : 'event',
        latest: () => ({ eventModel: eventForm, taskModel: todoForm }),
        next,
        previewEventToTask: () => {
          previews += 1;
          if (refused) {
            return Promise.reject(refused);
          }
          return Promise.resolve({
            loss: {
              attendees: 0,
              dueTime: false,
              location: false,
              modifiedOccurrences: 0,
              privateMark: false,
              recurrence: false,
              reminders: 0,
            },
          });
        },
        sourceKind,
        stands,
        taskModel: todoForm,
        timeZone: 'UTC',
      });
    const refuse = (error: Error | undefined) => {
      refused = error;
    };
    return { carry, flip, now, previews: () => previews, refuse, shown, took };
  };

  it('carries a series again once its rule was changed or taken off', async () => {
    const { flip, now, took } = editor('event');
    await flip('reminder');
    await flip('event');
    now.rule = { rule: undefined };
    await flip('reminder');
    await flip('event');
    await flip('reminder');
    expect(took).toEqual(['to-do', 'to-do']);
  });

  it('keeps a new event’s times while the to-do’s day and time stay', async () => {
    const { flip, now, took } = editor('new');
    now.event = { ...plain, endTime: '12:00', startTime: '10:00', timeChosen: true };
    await flip('reminder');
    now.todo = due({ dueTime: '10:00', title: 'Workshop' });
    await flip('event');
    expect(took).toEqual(['to-do', 'event, its times kept']);
  });

  it('takes the to-do’s day and time once either was changed there', async () => {
    for (const changed of [{ dueTime: '15:00' }, { dueDate: '2026-10-11', dueTime: '10:00' }, {}]) {
      const { flip, now, took } = editor('new');
      now.event = { ...plain, endTime: '12:00', startTime: '10:00', timeChosen: true };
      await flip('reminder');
      now.todo = due(changed);
      await flip('event');
      expect(took).toEqual(['to-do', 'event']);
    }
  });

  it('keeps a new to-do without a due day so, unless the event was given a day or time', async () => {
    const { flip, now, took } = editor('new');
    await flip('event');
    await flip('reminder');
    await flip('event');
    now.event = { ...plain, date: '2026-10-12' };
    await flip('reminder');
    expect(took).toEqual(['event', 'to-do, its due day kept', 'event, its times kept', 'to-do']);
  });

  it('gives a to-do without a due day the event’s day once the event repeats', async () => {
    const { flip, now, took } = editor('new');
    await flip('event');
    now.event = { ...plain, recurrence: ['RRULE:FREQ=WEEKLY'] };
    await flip('reminder');
    expect(took).toEqual(['event', 'to-do']);
  });

  it('carries whole again once another draft took the forms', async () => {
    const { carry, flip, took } = editor('new');
    await flip('event');
    carry.current = null;
    await flip('reminder');
    expect(took).toEqual(['event', 'to-do']);
  });

  it('finds what was typed on a converted event’s to-do, and carries an edit since', async () => {
    const { flip, now, previews, took } = editor('event');
    await flip('reminder');
    now.todo = due({ notes: 'bring wine' });
    await flip('event');
    expect(await flip('reminder')).toBe(true);
    expect(took).toEqual(['to-do']);
    expect(previews()).toBe(1);
    await flip('event');
    now.event = { ...plain, title: 'Late dinner' };
    await flip('reminder');
    expect(took).toEqual(['to-do', 'to-do']);
    expect(previews()).toBe(2);
  });

  it('takes a refusal off the event form once its edit is undone', async () => {
    const { flip, now, refuse, shown } = editor('event');
    await flip('reminder');
    await flip('event');
    now.event = { ...plain, title: 'Late dinner' };
    refuse(new Error('This event can no longer be found.'));
    expect(await flip('reminder')).toBe(false);
    now.event = plain;
    expect(await flip('reminder')).toBe(true);
    expect(shown).toEqual([null, 'This event can no longer be found.', null]);
  });

  it('finds what was typed on a stored to-do’s event, and carries an edit since', async () => {
    const { flip, now, took } = editor('task');
    await flip('event');
    now.event = { ...plain, description: 'Room 4' };
    await flip('reminder');
    expect(await flip('event')).toBe(true);
    expect(took).toEqual(['event']);
    await flip('reminder');
    now.todo = due({ title: 'Call Anna' });
    await flip('event');
    expect(took).toEqual(['event', 'event']);
  });

  it('a preview answered after another choice changes nothing', async () => {
    const { carry, flip, took } = editor('event');
    expect(await flip('reminder', () => false)).toBe(false);
    expect(took).toEqual([]);
    expect(carry.current).toBeNull();
  });

  it('a question answered after another choice changes nothing', async () => {
    const { flip, now, took } = editor('new');
    now.event = { ...plain, location: 'Room 4' };
    expect(await flip('reminder', () => false)).toBe(false);
    expect(took).toEqual([]);
  });
});

/** Switches that wait for `answer`, and whether each still stood by then. */
const waiting = () => {
  const answers: Array<() => void> = [];
  const run = (stands: () => boolean) =>
    new Promise<boolean>((resolve) => {
      answers.push(() => resolve(stands()));
    });
  return { answer: (index: number) => answers[index]?.(), run, started: () => answers.length };
};

describe('newestSwitch', () => {
  it('previews a new scope for the same kind and ignores it once the original scope is picked again', async () => {
    const { answer, run, started } = waiting();
    const switches = newestSwitch();
    const reminder = { next: 'reminder', shown: 'reminder', shownScope: 'instance' } as const;
    const pending = switches.ask({ ...reminder, scope: 'series' }, run);
    expect(started()).toBe(1);
    expect(await switches.ask({ ...reminder, scope: 'instance' }, run)).toBe(true);
    answer(0);
    expect(await pending).toBe(false);
  });

  it('joins a switch already on its way to the same kind', async () => {
    const { answer, run, started } = waiting();
    const switches = newestSwitch();
    const first = switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    const second = switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    expect(started()).toBe(1);
    answer(0);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    // Settled: the next one is a switch of its own.
    void switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    expect(started()).toBe(2);
  });

  it('gives way to another kind, to the kind on show, and to another draft', async () => {
    const { answer, run } = waiting();
    const switches = newestSwitch();
    const older = switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    const newer = switches.ask({ next: 'reminder', scope: 'series', shown: 'event' }, run);
    answer(0);
    expect(await older).toBe(false);
    answer(1);
    expect(await newer).toBe(true);

    const left = switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    expect(await switches.ask({ next: 'event', scope: 'series', shown: 'event' }, run)).toBe(true);
    answer(2);
    expect(await left).toBe(false);

    const dropped = switches.ask({ next: 'task', scope: 'series', shown: 'event' }, run);
    switches.drop();
    answer(3);
    expect(await dropped).toBe(false);
  });

  it('makes a switch of its own at another scope: the older one would convert the whole series', async () => {
    const { answer, run, started } = waiting();
    const switches = newestSwitch();
    const series = switches.ask({ next: 'reminder', scope: 'series', shown: 'event' }, run);
    const instance = switches.ask({ next: 'reminder', scope: 'instance', shown: 'event' }, run);
    expect(started()).toBe(2);
    answer(1);
    expect(await instance).toBe(true);
    answer(0);
    expect(await series).toBe(false);
  });

  it('asks anew after a switch that failed', async () => {
    const switches = newestSwitch();
    await expect(
      switches.ask({ next: 'task', scope: 'series', shown: 'event' }, () =>
        Promise.reject(new Error('lost')),
      ),
    ).rejects.toThrow('lost');
    expect(
      await switches.ask({ next: 'task', scope: 'series', shown: 'event' }, () =>
        Promise.resolve(true),
      ),
    ).toBe(true);
  });
});
