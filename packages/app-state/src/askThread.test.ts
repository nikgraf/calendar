import { makeFixtureLanguageModel, tunedJobs } from '@calendar/ai';
import {
  type AskAnswer,
  type AskResult,
  CalendarInfo,
  EventRecord,
  EventSearchHit,
  type SearchBestHit,
  type SearchQuery,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import {
  answerQuestion,
  askedQuestion,
  type AskInput,
  type AskThreadState,
  askTurnBefore,
  type AskThreadTurn,
  droppedQuestion,
  landAskTurn,
  landingTurn,
} from './askThread.ts';

const EMPTY: AskResult = { near: [], past: 0, rows: [], upcoming: 0 };

/**
 * What the store holds now: an act reads its entry again from here, as
 * the backend answers. An event is kept under its account, calendar and
 * id, a to-do under its account, list and id: one asked for in another
 * calendar or list is not found — but for a reminder, which the backend
 * follows to another list by EventKit's stable id (`getTask`).
 */
const storeOf = (stored: {
  readonly events?: ReadonlyArray<EventRecord>;
  readonly tasks?: ReadonlyArray<TaskRecord>;
}): Pick<AskInput['backend'], 'getEvent' | 'getEventsInRange' | 'getTask'> => ({
  getEvent: ({ accountId, calendarId, eventId }) =>
    Effect.succeed(
      stored.events?.find(
        (event) =>
          event.accountId === accountId && event.calendarId === calendarId && event.id === eventId,
      ) ?? null,
    ),
  getEventsInRange: ({ rangeEndUtc, rangeStartUtc }) =>
    Effect.succeed(
      (stored.events ?? []).filter(
        (event) => event.startUtc < rangeEndUtc && event.endUtc > rangeStartUtc,
      ),
    ),
  getTask: ({ accountId, listId, taskId }) =>
    Effect.succeed(
      stored.tasks?.find(
        (task) => task.accountId === accountId && task.listId === listId && task.id === taskId,
      ) ??
        stored.tasks?.find(
          (task) => task.accountId === accountId && task.id === taskId && task.provider === 'apple',
        ) ??
        null,
    ),
});

const inputWith = (asked: Array<{ answer: AskAnswer; query: SearchQuery }>): AskInput => ({
  ask: tunedJobs(makeFixtureLanguageModel()).ask,
  backend: {
    ask: ({ answer, query }) =>
      Effect.sync(() => {
        asked.push({ answer, query });
        return { ...EMPTY, past: 3 };
      }),
    ...storeOf({}),
  },
  calendars: [],
  taskLists: [],
  timeZone: 'Europe/Vienna',
  today: '2026-12-04',
});

describe('answerQuestion', () => {
  it('plans, runs and words the answer; a follow-up reads the plan before it', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    const input = inputWith(asked);
    const first = await answerQuestion('lunch sarah | last month | count', [], input);
    expect(first).toEqual({
      outcome: {
        answer: 'count',
        kind: 'answered',
        query: { from: '2026-11-01', terms: ['lunch', 'sarah'], to: '2026-11-30' },
        result: { near: [], past: 3, rows: [], upcoming: 0 },
        sentence: '3 matches (Nov 1 – Nov 30).',
      },
      plan: { answer: 'count', when: 'last month', words: 'lunch sarah' },
      question: 'lunch sarah | last month | count',
    });
    const next = await answerQuestion('| this year |', [first], input);
    expect(asked.at(-1)).toEqual({
      answer: 'count',
      query: { from: '2026-01-01', terms: ['lunch', 'sarah'], to: '2026-12-31' },
    });
    expect(next.outcome).toMatchObject({ sentence: '3 matches (Jan 1 – Dec 31).' });
  });

  it('asks a follow-up after a refused question about what it could hold', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    const input = inputWith(asked);
    const refused = await answerQuestion('gym | since March | count', [], input);
    expect(refused).toMatchObject({
      outcome: { kind: 'failed' },
      plan: { answer: 'count', words: 'gym' },
    });
    expect(asked).toEqual([]);
    await answerQuestion('| this year | count', [refused], input);
    expect(asked).toEqual([
      { answer: 'count', query: { from: '2026-01-01', terms: ['gym'], to: '2026-12-31' } },
    ]);
  });

  it('runs nothing for words that ask nothing', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    await expect(answerQuestion('nothing at all', [], inputWith(asked))).resolves.toEqual({
      outcome: { kind: 'nothing' },
      question: 'nothing at all',
    });
    expect(asked).toEqual([]);
  });
});

/**
 * An index that finds `rows` for whatever is asked, over a store that
 * holds `stored` now: the rows' own entries unless a test says they
 * changed since.
 */
const inputFinding = (
  rows: ReadonlyArray<SearchBestHit>,
  stored: Parameters<typeof storeOf>[0] = {
    events: rows.flatMap((row) => (row.kind === 'event' ? [row.hit.event] : [])),
    tasks: rows.flatMap((row) => (row.kind === 'task' ? [row.task] : [])),
  },
): AskInput => ({
  ...inputWith([]),
  backend: {
    ask: () => Effect.succeed({ ...EMPTY, past: rows.length, rows }),
    ...storeOf(stored),
  },
});

describe('an act asked of an answer', () => {
  const lunch: SearchBestHit = {
    hit: EventSearchHit.make({
      event: EventRecord.make({
        accountId: 'acc',
        calendarId: 'cal',
        endUtc: Date.parse('2026-11-14T12:30:00Z'),
        etag: null,
        id: 'lunch',
        isAllDay: false,
        startUtc: Date.parse('2026-11-14T11:30:00Z'),
        status: 'confirmed',
        syncedAt: 0,
        syncStatus: 'synced',
        title: 'Lunch with Sarah',
        updatedAt: 0,
      }),
      repeating: false,
    }),
    kind: 'event',
  };
  it('is about the entry the question before found, and leaves that question the one to follow up on', async () => {
    const input = inputFinding([lunch]);
    const first = await answerQuestion('lunch sarah | | latest', [], input);
    const acted = await answerQuestion('new: | +7', [first], input);
    expect(acted).toEqual({
      outcome: {
        act: 'new',
        found: 'lunch sarah | | latest',
        kind: 'acted',
        row: lunch,
        sentence: 'Opened a draft like “Lunch with Sarah”.',
      },
      question: 'new: | +7',
    });
    // No plan of its own: the next question still reads the one that found the entry.
    expect(askTurnBefore([first, acted])).toEqual({
      plan: first.plan,
      question: 'lunch sarah | | latest',
    });
    const again = await answerQuestion('change: | | 15:00-16:00', [first, acted], input);
    expect(again.outcome).toMatchObject({ act: 'change', kind: 'acted', row: lunch });
  });

  it('says why when the answer before holds no one entry', async () => {
    const none = inputFinding([]);
    const first = await answerQuestion('lunch sarah | | latest', [], none);
    await expect(answerQuestion('change: | +1', [first], none)).resolves.toEqual({
      outcome: {
        kind: 'failed',
        reason: 'Nothing was found, so there is nothing to plan or change.',
      },
      question: 'change: | +1',
    });
    const refused = await answerQuestion('gym | since March | count', [], none);
    await expect(answerQuestion('new: | +1', [refused], none)).resolves.toMatchObject({
      outcome: {
        kind: 'failed',
        reason: 'Ask about an event or a to-do first, then say what to do with it.',
      },
    });
  });

  it('is about the entry as it is stored now, not as the question found it', async () => {
    const first = await answerQuestion('lunch sarah | | latest', [], inputFinding([lunch]));
    // Changed since the answer (an act before this one saved it, another device): three hours later.
    const moved = EventRecord.make({
      ...lunch.hit.event,
      endUtc: lunch.hit.event.endUtc + 3 * 3_600_000,
      startUtc: lunch.hit.event.startUtc + 3 * 3_600_000,
    });
    const acted = await answerQuestion(
      'change: | +1',
      [first],
      inputFinding([lunch], { events: [moved] }),
    );
    expect(acted.outcome).toEqual({
      act: 'change',
      found: 'lunch sarah | | latest',
      kind: 'acted',
      row: { hit: EventSearchHit.make({ event: moved, repeating: false }), kind: 'event' },
      sentence: 'Opened “Lunch with Sarah” to change it.',
    });
    // Moved out of the days around where it was found: read by its id.
    const far = EventRecord.make({
      ...moved,
      endUtc: moved.endUtc + 9 * 86_400_000,
      startUtc: moved.startUtc + 9 * 86_400_000,
    });
    const again = await answerQuestion(
      'new: | +1',
      [first, acted],
      inputFinding([lunch], { events: [far] }),
    );
    expect(again.outcome).toMatchObject({ act: 'new', row: { hit: { event: far } } });

    // A to-do likewise, by its id.
    const stamps = TaskRecord.make({
      accountId: 'acc',
      id: 'stamps',
      listId: 'errands',
      provider: 'google',
      status: 'needsAction',
      title: 'Buy stamps',
      updatedAt: 0,
    });
    const todo: SearchBestHit = { kind: 'task', task: stamps };
    const found = await answerQuestion('stamps | | list', [], inputFinding([todo]));
    const renamed = TaskRecord.make({ ...stamps, dueDate: '2026-12-10', title: 'Buy ten stamps' });
    const changed = await answerQuestion(
      'change: | +2',
      [found],
      inputFinding([todo], { tasks: [renamed] }),
    );
    expect(changed.outcome).toMatchObject({
      row: { kind: 'task', task: renamed },
      sentence: 'Opened “Buy ten stamps” to change it.',
    });
  });

  it('holds a change to an entry whose calendar takes none, and still copies it', async () => {
    const input: AskInput = {
      ...inputFinding([lunch]),
      calendars: [
        CalendarInfo.make({
          accessRole: 'reader',
          accountId: 'acc',
          colorHex: '#123456',
          id: 'cal',
          isPrimary: false,
          isVisible: true,
          provider: 'google',
          summary: 'Shared',
          timeZone: 'Europe/Vienna',
        }),
      ],
    };
    const first = await answerQuestion('lunch sarah | | latest', [], input);
    await expect(answerQuestion('change: | +1', [first], input)).resolves.toMatchObject({
      outcome: {
        kind: 'failed',
        reason: '“Lunch with Sarah” can’t be changed: its calendar is read-only.',
      },
    });
    const copied = await answerQuestion('new: | +1', [first], input);
    expect(copied.outcome).toMatchObject({ act: 'new', row: { hit: { event: lunch.hit.event } } });
  });

  it('does not follow an event or a task elsewhere: it is no longer where it was found', async () => {
    const first = await answerQuestion('lunch sarah | | latest', [], inputFinding([lunch]));
    // Moved since the answer (an act before this one put it in another calendar).
    const moved = EventRecord.make({ ...lunch.hit.event, calendarId: 'family' });
    await expect(
      answerQuestion('change: | +1', [first], inputFinding([lunch], { events: [moved] })),
    ).resolves.toMatchObject({
      outcome: {
        kind: 'failed',
        reason:
          '“Lunch with Sarah” is no longer where it was found. Ask about it again, then say what to do with it.',
      },
    });
    const stamps = TaskRecord.make({
      accountId: 'acc',
      id: 'stamps',
      listId: 'errands',
      provider: 'google',
      status: 'needsAction',
      title: 'Buy stamps',
      updatedAt: 0,
    });
    const todo: SearchBestHit = { kind: 'task', task: stamps };
    const found = await answerQuestion('stamps | | list', [], inputFinding([todo]));
    const elsewhere = TaskRecord.make({ ...stamps, listId: 'home' });
    await expect(
      answerQuestion('new: | +1', [found], inputFinding([todo], { tasks: [elsewhere] })),
    ).resolves.toMatchObject({
      outcome: {
        kind: 'failed',
        reason:
          '“Buy stamps” is no longer where it was found. Ask about it again, then say what to do with it.',
      },
    });
  });

  it('follows a reminder to the list it is on now, and holds a change where that list takes none', async () => {
    const milk = TaskRecord.make({
      accountId: 'apple-reminders',
      id: 'milk',
      listId: 'groceries',
      provider: 'apple',
      status: 'needsAction',
      title: 'Buy milk',
      updatedAt: 0,
    });
    const todo: SearchBestHit = { kind: 'task', task: milk };
    const found = await answerQuestion('milk | | list', [], inputFinding([todo]));
    // Moved since the answer, in Reminders, onto a list shared read-only.
    const shared = TaskRecord.make({ ...milk, listId: 'shared' });
    const input: AskInput = {
      ...inputFinding([todo], { tasks: [shared] }),
      taskLists: [
        TaskListInfo.make({
          accountId: 'apple-reminders',
          id: 'shared',
          isVisible: true,
          provider: 'apple',
          readOnly: true,
          title: 'Shared',
        }),
      ],
    };
    await expect(answerQuestion('change: | +1', [found], input)).resolves.toMatchObject({
      outcome: {
        kind: 'failed',
        reason: '“Buy milk” can’t be changed: its list is read-only.',
      },
    });
    const copied = await answerQuestion('new: | +1', [found], input);
    expect(copied.outcome).toMatchObject({ act: 'new', row: { kind: 'task', task: shared } });
  });

  it('says so when the entry is no longer there', async () => {
    const first = await answerQuestion('lunch sarah | | latest', [], inputFinding([lunch]));
    const gone = inputFinding([lunch], {});
    for (const words of ['change: | +1', 'new: | +1']) {
      await expect(answerQuestion(words, [first], gone)).resolves.toEqual({
        outcome: {
          kind: 'failed',
          reason:
            '“Lunch with Sarah” is no longer where it was found. Ask about it again, then say what to do with it.',
        },
        question: words,
      });
    }
  });

  it('lands as read once the app opened its editor, and says so when the person had moved on', async () => {
    const input = inputFinding([lunch]);
    const first = await answerQuestion('lunch sarah | | latest', [], input);
    const acted = await answerQuestion('new: | +7', [first], input);
    const context = {
      calendars: [],
      taskLists: [],
      timeZone: 'Europe/Vienna',
      today: '2026-12-04',
    };
    const opened: Array<unknown> = [];
    const open = (answer: boolean) => (opening: unknown) => {
      opened.push(opening);
      return answer;
    };
    expect(landingTurn(acted, { context, current: true, open: open(true) })).toBe(acted);
    expect(opened).toEqual([
      {
        seed: {
          initialDate: Temporal.PlainDate.from('2026-12-04'),
          said: 'new: | +7',
          thread: {
            // The lunch's own day: a stretch said of it counts from there.
            copyOf: '2026-11-14',
            extras: { attendees: [], description: '', reminders: undefined },
            items: [
              {
                kind: 'event',
                prefill: {
                  date: '2026-12-04',
                  endTime: '13:30',
                  isAllDay: false,
                  startTime: '12:30',
                  title: 'Lunch with Sarah',
                },
              },
            ],
            origin: 'answer',
            utterance: 'lunch sarah | | latest',
          },
        },
      },
    ]);
    // The app opened nothing (the thread is no longer in front): the turn says so.
    const unopened = landingTurn(acted, { context, current: true, open: open(false) });
    expect(unopened).toEqual({
      outcome: {
        kind: 'failed',
        reason:
          'This was read after you had moved on, so nothing was opened. Say it again to open it.',
      },
      question: 'new: | +7',
    });
    expect(landingTurn(acted, { context, current: true, open: undefined })).toEqual(unopened);
    // A question asked since: the app is not asked, and the turn does not land anyway.
    opened.length = 0;
    expect(landingTurn(acted, { context, current: false, open: open(true) })).toBe(acted);
    expect(opened).toEqual([]);
    // Any other turn lands as read.
    expect(landingTurn(first, { context, current: true, open: open(true) })).toBe(first);
    expect(opened).toEqual([]);
    // Said again, it is still about the entry the question before found.
    const again = await answerQuestion('new: | +7', [first, unopened], input);
    expect(again.outcome).toMatchObject({ act: 'new', kind: 'acted', row: lunch });
  });
});

describe('askTurnBefore', () => {
  it('is the latest turn a plan answered', () => {
    const turns: ReadonlyArray<AskThreadTurn> = [
      { outcome: { kind: 'nothing' }, question: 'a' },
      { outcome: { kind: 'nothing' }, plan: { words: 'gym' }, question: 'b' },
      { outcome: { kind: 'nothing' }, question: 'c' },
    ];
    expect(askTurnBefore(turns)).toEqual({ plan: { words: 'gym' }, question: 'b' });
    expect(askTurnBefore([])).toBeUndefined();
  });
});

const turn = (question: string): AskThreadTurn => ({ outcome: { kind: 'nothing' }, question });

describe('landAskTurn', () => {
  it('lands a turn in its thread and clears the question on its way', () => {
    const asked: AskThreadState = { id: 1, pending: 'b', turns: [turn('a')] };
    expect(landAskTurn(asked, 1, turn('b'))).toEqual({
      id: 1,
      pending: null,
      turns: [turn('a'), turn('b')],
    });
  });

  it('drops the answer of a thread a new one replaced while it was on its way', () => {
    // "a" asked, then a new thread started with "b" before a's answer came.
    const started: AskThreadState = { id: 2, pending: 'b', turns: [] };
    expect(landAskTurn(started, 1, turn('a'))).toBe(started);
    expect(landAskTurn(started, 2, turn('b'))).toEqual({
      id: 2,
      pending: null,
      turns: [turn('b')],
    });
  });

  it('drops the answer of a dictated phrase let go of, and lands the grown one', () => {
    const before: AskThreadState = { id: 2, pending: null, turns: [turn('a')] };
    // "how many times did I" sent at a pause, then let go of when the words grew.
    const sent = askedQuestion(before, 3, 'how many times did I', false);
    const dropped = droppedQuestion(sent, 4);
    expect(dropped).toEqual({ id: 4, pending: null, turns: [turn('a')] });
    expect(landAskTurn(dropped, 3, turn('how many times did I'))).toBe(dropped);
    const grown = askedQuestion(dropped, 5, 'how many times did I see Marta', false);
    expect(landAskTurn(grown, 3, turn('how many times did I'))).toBe(grown);
    expect(landAskTurn(grown, 5, turn('how many times did I see Marta'))).toEqual({
      id: 5,
      pending: null,
      turns: [turn('a'), turn('how many times did I see Marta')],
    });
  });

  it('starts a new thread without the turns before', () => {
    const before: AskThreadState = { id: 2, pending: null, turns: [turn('a')] };
    expect(askedQuestion(before, 3, 'b', true)).toEqual({ id: 3, pending: 'b', turns: [] });
  });
});
