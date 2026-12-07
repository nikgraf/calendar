import { describe, expect, it } from 'vite-plus/test';
import type { LanguageModel } from './model.ts';
import { shortDraft, tunedAnswer, tunedPrompt, tunedTurn } from './tuned.ts';
import type { TurnDraft } from './tunedResult.ts';

// A Thursday; every date below is worked out from it.
const TODAY = '2026-11-12';

const lunch: TurnDraft = {
  guests: ['tom.baker@example.com'],
  kind: 'event',
  prefill: {
    date: '2026-11-13',
    endTime: '14:00',
    isAllDay: false,
    location: 'Café Roth',
    startTime: '13:00',
    title: 'Lunch with Tom',
  },
  reminders: [30],
};

const answering = (answer: unknown): { model: LanguageModel; prompts: Array<string> } => {
  const prompts: Array<string> = [];
  return {
    model: {
      generateJson: async ({ jsonSchema, prompt }) => {
        expect(jsonSchema).toBeUndefined();
        prompts.push(prompt);
        return answer;
      },
      status: async () => 'ready',
    },
    prompts,
  };
};

describe('the tuned prompts', () => {
  // The model was trained on these bytes: a change here needs a model trained again,
  // and TUNED_PROMPT_RELEASE moved to that model's release.
  it('ask a first phrase in the bytes the model was trained on', () => {
    expect(
      tunedPrompt({
        draft: undefined,
        earlier: [],
        referenceDate: TODAY,
        text: 'Lunch tomorrow at 1',
      }),
    ).toBe(
      [
        'Calendar entry as JSON.',
        'Days: Thu 2026-11-12 (today), Fri 2026-11-13, Sat 2026-11-14, Sun 2026-11-15, Mon 2026-11-16, Tue 2026-11-17, Wed 2026-11-18, Thu 2026-11-19, Fri 2026-11-20, Sat 2026-11-21, Sun 2026-11-22, Mon 2026-11-23, Tue 2026-11-24, Wed 2026-11-25',
        'Phrase: Lunch tomorrow at 1',
      ].join('\n'),
    );
  });

  it('ask a later turn with the draft written short, what was said and what is said now', () => {
    expect(
      tunedPrompt({
        draft: lunch,
        earlier: ['Lunch with Tom tomorrow at 1'],
        referenceDate: TODAY,
        text: 'make it 2',
      })
        .split('\n')
        .slice(2),
    ).toEqual([
      'Draft: {"kind":"event","title":"Lunch with Tom","date":"2026-11-13","startTime":"13:00","endTime":"14:00","location":"Café Roth","guests":["tom.baker@example.com"],"reminders":[30]}',
      'Said before: ["Lunch with Tom tomorrow at 1"]',
      'Now: make it 2',
    ]);
  });
});

describe('the tuned prompts, with calendars and lists to choose from', () => {
  const CALENDARS = ['Work', 'Family'];
  const LISTS = ['Reminders', 'Shopping'];
  const first = {
    draft: undefined,
    earlier: [],
    referenceDate: TODAY,
    text: 'Lunch tomorrow at 1',
  };

  // The model was trained on these bytes too: the names right after the days, the
  // calendars before the lists, each as a JSON list.
  it('list the names after the days, in a first phrase and in a later turn', () => {
    expect(tunedPrompt({ ...first, calendars: CALENDARS, lists: LISTS }).split('\n')).toEqual([
      'Calendar entry as JSON.',
      expect.stringMatching(/^Days: Thu 2026-11-12 \(today\), /u),
      'Calendars: ["Work","Family"]',
      'Lists: ["Reminders","Shopping"]',
      'Phrase: Lunch tomorrow at 1',
    ]);
    expect(
      tunedPrompt({
        calendars: CALENDARS,
        draft: lunch,
        earlier: ['Lunch with Tom tomorrow at 1'],
        lists: LISTS,
        referenceDate: TODAY,
        text: 'put it in Family',
      })
        .split('\n')
        .slice(2),
    ).toEqual([
      'Calendars: ["Work","Family"]',
      'Lists: ["Reminders","Shopping"]',
      // The draft shows neither: where it is put is said by a turn, like a guest invited.
      'Draft: {"kind":"event","title":"Lunch with Tom","date":"2026-11-13","startTime":"13:00","endTime":"14:00","location":"Café Roth","guests":["tom.baker@example.com"],"reminders":[30]}',
      'Said before: ["Lunch with Tom tomorrow at 1"]',
      'Now: put it in Family',
    ]);
  });

  it('list only what there is a choice of', () => {
    expect(
      tunedPrompt({ ...first, calendars: CALENDARS, lists: ['Reminders'] }).split('\n'),
    ).toEqual([
      'Calendar entry as JSON.',
      expect.stringMatching(/^Days: /u),
      'Calendars: ["Work","Family"]',
      'Phrase: Lunch tomorrow at 1',
    ]);
    expect(tunedPrompt({ ...first, lists: LISTS }).split('\n')[2]).toBe(
      'Lists: ["Reminders","Shopping"]',
    );
  });

  it('are the bytes without names where there is nothing to choose from', () => {
    const plain = tunedPrompt(first);
    expect(tunedPrompt({ ...first, calendars: [], lists: [] })).toBe(plain);
    expect(tunedPrompt({ ...first, calendars: ['Work'], lists: ['Reminders'] })).toBe(plain);
    expect(tunedPrompt({ ...first, calendars: ['Work', ' work '] })).toBe(plain);
  });

  it('list a dozen names at most, none longer than forty characters', () => {
    const many = Array.from({ length: 14 }, (_, index) => `Team ${String(index + 1)}`);
    const line = tunedPrompt({ ...first, calendars: ['x'.repeat(41), ...many] }).split('\n')[2];
    expect(line).toBe(`Calendars: ${JSON.stringify(many.slice(0, 12))}`);
  });
});

describe('a draft written short', () => {
  it('writes a last day right after the first, and none where the draft has none', () => {
    const several = shortDraft({
      date: '2026-11-10',
      endDate: '2026-11-13',
      kind: 'event',
      title: 'Holiday',
    });
    expect(Object.keys(several)).toEqual(['kind', 'title', 'date', 'endDate']);
    expect(tunedAnswer({ ...several, nothingToSchedule: false })).toEqual(several);
    expect(shortDraft({ date: '2026-11-10', kind: 'event', title: 'Dinner' })).toEqual({
      date: '2026-11-10',
      kind: 'event',
      title: 'Dinner',
    });
  });
});

describe('an answer as the model is trained to write it, with a calendar or a list', () => {
  const names = { calendars: ['Work', 'Family'], lists: ['Reminders', 'Shopping'] };

  it('writes the calendar last, as it was listed', () => {
    const written = tunedAnswer(
      { calendar: 'work', date: '2026-11-13', kind: 'event', reminders: [10], title: 'Review' },
      names,
    );
    expect(written).toEqual({
      calendar: 'Work',
      date: '2026-11-13',
      kind: 'event',
      reminders: [10],
      title: 'Review',
    });
    expect(Object.keys(written ?? {})).toEqual(['kind', 'title', 'date', 'reminders', 'calendar']);
  });

  it('keeps a first phrase’s empty notifications at their place, before the list', () => {
    const written = tunedAnswer(
      { kind: 'task', list: 'Shopping', reminders: [], title: 'Milk' },
      { ...names, first: true },
    );
    expect(JSON.stringify(written)).toBe(
      '{"kind":"task","title":"Milk","reminders":[],"list":"Shopping"}',
    );
    // Without a name the answer is the one v4 was trained on, byte for byte.
    expect(
      JSON.stringify(tunedAnswer({ kind: 'event', reminders: [], title: 'Run' }, { first: true })),
    ).toBe('{"kind":"event","title":"Run","reminders":[]}');
  });

  it('leaves out a name that was not listed, and the one its kind cannot be put in', () => {
    expect(tunedAnswer({ calendar: 'School', kind: 'event', title: 'Review' }, names)).toEqual({
      kind: 'event',
      title: 'Review',
    });
    expect(
      tunedAnswer({ calendar: 'Work', kind: 'task', list: 'Shopping', title: 'Milk' }, names),
    ).toEqual({ kind: 'task', list: 'Shopping', title: 'Milk' });
    expect(tunedAnswer({ kind: 'event', list: 'Shopping', title: 'Dinner' }, names)).toEqual({
      kind: 'event',
      title: 'Dinner',
    });
    // A first phrase that names a list is a to-do, whatever kind was written:
    // the label says what the app reads from the same answer (`answerResult`).
    expect(
      tunedAnswer(
        { date: '2026-12-08', kind: 'event', list: 'shopping', title: 'Eggs' },
        { ...names, first: true },
      ),
    ).toEqual({ date: '2026-12-08', kind: 'task', list: 'Shopping', title: 'Eggs' });
    // A calendar named beside it says an event, there too.
    expect(
      tunedAnswer(
        { calendar: 'Family', kind: 'event', list: 'Shopping', title: 'Dinner' },
        { ...names, first: true },
      ),
    ).toEqual({ calendar: 'Family', kind: 'event', title: 'Dinner' });
    // A list that was not listed makes no to-do.
    expect(
      tunedAnswer({ kind: 'event', list: 'Chores', title: 'Dinner' }, { ...names, first: true }),
    ).toEqual({ kind: 'event', title: 'Dinner' });
    // No names shown, none written.
    expect(tunedAnswer({ calendar: 'Work', kind: 'event', title: 'Review' })).toEqual({
      kind: 'event',
      title: 'Review',
    });
  });
});

describe('a later turn on a draft of several days', () => {
  it('is asked in the bytes the model was trained on: the draft shown has its last day', () => {
    const several: TurnDraft = {
      guests: [],
      kind: 'event',
      prefill: {
        date: '2026-12-01',
        endDate: '2026-12-03',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Conference',
      },
    };
    const prompt = tunedPrompt({
      draft: several,
      earlier: ['Conference'],
      referenceDate: '2026-11-25',
      text: 'call it kickoff',
    });
    expect(prompt).toContain(
      'Draft: {"kind":"event","title":"Conference","date":"2026-12-01","endDate":"2026-12-03"}',
    );
    // One day has none to show.
    expect(
      tunedPrompt({ draft: lunch, earlier: ['Lunch'], referenceDate: TODAY, text: 'at 2' }),
    ).not.toContain('endDate');
  });
});

describe('tunedTurn', () => {
  it('ends an end moved by an amount on the last day the answer writes', async () => {
    // Tuesday 09:00 to Thursday 17:00; "until Friday, and half an hour longer".
    const long: TurnDraft = {
      guests: [],
      kind: 'event',
      prefill: {
        date: '2026-12-01',
        endDate: '2026-12-03',
        endTime: '17:00',
        isAllDay: false,
        startTime: '09:00',
        title: 'Fair',
      },
    };
    const turn = { draft: long, earlier: ['Fair'], referenceDate: '2026-11-25', text: 'x' };
    const friday = answering({
      endDate: '2026-12-04',
      endTime: '+30m',
      kind: 'event',
      startTime: '09:00',
      title: 'Fair',
    });
    await expect(tunedTurn(friday.model, turn)).resolves.toMatchObject({
      prefill: { date: '2026-12-01', endDate: '2026-12-04', endTime: '17:30', startTime: '09:00' },
    });
    // Without a last day of its own the draft's days are counted, as before.
    const longer = answering({ endTime: '+30m', kind: 'event', startTime: '09:00', title: 'Fair' });
    await expect(tunedTurn(longer.model, turn)).resolves.toMatchObject({
      prefill: { endDate: '2026-12-03', endTime: '17:30' },
    });
    // One day again, and half an hour longer: the first day's own evening.
    const one = answering({
      endDate: '2026-12-01',
      endTime: '+30m',
      kind: 'event',
      startTime: '09:00',
      title: 'Fair',
    });
    const day = await tunedTurn(one.model, turn);
    expect(day).toMatchObject({ prefill: { date: '2026-12-01', endTime: '17:30' } });
    expect(day).not.toHaveProperty('prefill.endDate');
  });

  it('works out a day said by its number before it reads the answer', async () => {
    const { model, prompts } = answering({ date: '03-14', kind: 'event', title: 'Party' });
    const result = await tunedTurn(model, {
      draft: undefined,
      earlier: [],
      referenceDate: TODAY,
      text: 'Party on March 14',
    });
    expect(result).toMatchObject({
      kind: 'parsed',
      prefill: { date: '2027-03-14', isAllDay: true },
    });
    expect(prompts).toHaveLength(1);
  });

  it('keeps a later turn’s bare day in the draft’s month', async () => {
    const { model } = answering({
      date: '20',
      kind: 'event',
      startTime: '13:00',
      title: 'Lunch with Tom',
    });
    const result = await tunedTurn(model, {
      draft: { ...lunch, prefill: { ...lunch.prefill, date: '2027-03-14' } },
      earlier: ['Lunch with Tom March 14 at 1'],
      referenceDate: TODAY,
      text: 'actually the 20th',
    });
    expect(result.kind === 'parsed' && result.prefill.date).toBe('2027-03-20');
  });

  it('puts a first phrase in the calendar or on the list its answer names', async () => {
    const names = { calendars: ['Work', 'Family'], lists: ['Reminders', 'Shopping'] };
    const first = { ...names, draft: undefined, earlier: [], referenceDate: TODAY, text: 'x' };
    const review = answering({ calendar: 'work', kind: 'event', title: 'Review' });
    await expect(tunedTurn(review.model, first)).resolves.toMatchObject({
      calendar: 'Work',
      kind: 'parsed',
    });
    expect(review.prompts[0]).toContain('\nCalendars: ["Work","Family"]\n');
    const milk = answering({ kind: 'task', list: 'Shopping', title: 'Milk' });
    await expect(tunedTurn(milk.model, first)).resolves.toEqual({
      kind: 'task',
      list: 'Shopping',
      prefill: { date: TODAY, title: 'Milk' },
    });
    // Only a to-do goes on a list: one named makes the phrase a to-do, whatever kind was written.
    const eggs = answering({ kind: 'event', list: 'shopping', title: 'Eggs' });
    await expect(tunedTurn(eggs.model, first)).resolves.toMatchObject({
      kind: 'task',
      list: 'Shopping',
    });
    // A calendar named beside it says an event.
    const both = answering({
      calendar: 'Family',
      kind: 'event',
      list: 'Shopping',
      title: 'Dinner',
    });
    const dinner = await tunedTurn(both.model, first);
    expect(dinner).toMatchObject({ calendar: 'Family', kind: 'parsed' });
    expect(dinner).not.toHaveProperty('list');
  });

  it('keeps no name that was not listed, and none without a choice', async () => {
    const answer = { calendar: 'School', kind: 'event', list: 'Chores', title: 'Review' };
    const turn = { draft: undefined, earlier: [], referenceDate: TODAY, text: 'x' };
    const listed = await tunedTurn(answering(answer).model, {
      ...turn,
      calendars: ['Work', 'Family'],
      lists: ['Reminders', 'Shopping'],
    });
    expect(listed).toMatchObject({ kind: 'parsed' });
    expect(listed).not.toHaveProperty('calendar');
    expect(listed).not.toHaveProperty('list');
    // One calendar is no choice: its name was not shown, so it is not taken either.
    const single = await tunedTurn(answering({ ...answer, calendar: 'Work' }).model, {
      ...turn,
      calendars: ['Work'],
    });
    expect(single).not.toHaveProperty('calendar');
  });

  it('moves a draft to the calendar or the list a later turn names, by the draft’s kind', async () => {
    const names = { calendars: ['Work', 'Family'], lists: ['Reminders', 'Shopping'] };
    const answer = { calendar: 'family', kind: 'event', list: 'Shopping', title: 'Lunch with Tom' };
    const turn = { ...names, earlier: ['Lunch'], referenceDate: TODAY, text: 'x' };
    const moved = await tunedTurn(answering(answer).model, { ...turn, draft: lunch });
    expect(moved).toMatchObject({ calendar: 'Family', kind: 'parsed' });
    expect(moved).not.toHaveProperty('list');
    // A to-do keeps its kind: the list is its, a calendar is not.
    const todo: TurnDraft = {
      guests: [],
      kind: 'task',
      prefill: {
        date: TODAY,
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'Milk',
      },
    };
    const listed = await tunedTurn(answering({ ...answer, kind: 'task', title: 'Milk' }).model, {
      ...turn,
      draft: todo,
    });
    expect(listed).toMatchObject({ kind: 'parsed', list: 'Shopping' });
    expect(listed).not.toHaveProperty('calendar');
  });

  it('turns down empty words without asking, and a model that fails', async () => {
    const { model, prompts } = answering({});
    await expect(
      tunedTurn(model, { draft: undefined, earlier: [], referenceDate: TODAY, text: ' ' }),
    ).resolves.toMatchObject({ kind: 'rejected' });
    expect(prompts).toEqual([]);
    const failing: LanguageModel = {
      generateJson: async () => {
        throw new Error('down');
      },
      status: async () => 'ready',
    };
    await expect(
      tunedTurn(failing, { draft: undefined, earlier: [], referenceDate: TODAY, text: 'Lunch' }),
    ).resolves.toEqual({ kind: 'rejected', reason: "That couldn't be read — try rephrasing." });
  });
});
