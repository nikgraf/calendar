import { CalendarInfo, TaskListInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { makeFixtureLanguageModel } from './fixtureModel.ts';
import type { LanguageModel, ModelStatus } from './model.ts';
import {
  type AskContext,
  askReadingOf,
  askTurnAfter,
  buildTunedAskPrompt,
  tunedAsk,
  tunedAskAnswer,
} from './tunedAsk.ts';

// A Friday; every date below is relative to it.
const TODAY = '2026-12-04';

const calendar = (id: string, summary: string, isVisible = true) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#4285f4',
    id,
    isPrimary: false,
    isVisible,
    provider: 'google',
    summary,
    timeZone: 'Europe/Vienna',
  });

const CONTEXT: AskContext = {
  calendars: [calendar('work', 'Work'), calendar('old', 'Old work', false)],
  taskLists: [
    TaskListInfo.make({
      accountId: 'acc',
      id: 'errands',
      isVisible: true,
      provider: 'google',
      title: 'Errands',
    }),
  ],
  today: TODAY,
};

const modelOf = (answer: unknown, status: ModelStatus = 'ready') => {
  const asked: Array<string> = [];
  const model: LanguageModel = {
    generateJson: async ({ prompt }) => {
      asked.push(prompt);
      return answer;
    },
    status: async () => status,
  };
  return { asked, model };
};

describe('buildTunedAskPrompt', () => {
  it('is its first line and the question; a follow-up shows the turn before', () => {
    expect(buildTunedAskPrompt({ question: 'when did I last see Anna?' })).toBe(
      'Calendar question as JSON.\nQuestion: when did I last see Anna?',
    );
    expect(
      buildTunedAskPrompt({
        before: {
          plan: { answer: 'latest', words: 'anna' },
          question: 'when did I last see Anna?',
        },
        question: 'how often this year?',
      }),
    ).toBe(
      [
        'Calendar question as JSON.',
        'Asked before: when did I last see Anna?',
        'Plan: {"words":"anna","answer":"latest"}',
        'Now: how often this year?',
      ].join('\n'),
    );
  });
});

describe('tunedAskAnswer', () => {
  it('writes the fields in one order, the empty ones left out', () => {
    expect(
      JSON.stringify(
        tunedAskAnswer({ answer: 'count', kind: '', when: 'this year', words: 'gym' }),
      ),
    ).toBe('{"words":"gym","when":"this year","answer":"count"}');
    expect(tunedAskAnswer({ nothingToFind: true, words: 'x' })).toEqual({ nothingToFind: true });
    expect(tunedAskAnswer('lunch')).toBeUndefined();
  });

  it('writes an act alone', () => {
    expect(tunedAskAnswer({ act: 'new', words: 'dentist' })).toEqual({ act: 'new' });
    expect(tunedAskAnswer({ act: 'change' })).toEqual({ act: 'change' });
    // An act it does not know is none: what else was written is the plan.
    expect(tunedAskAnswer({ act: 'delete', words: 'dentist' })).toEqual({ words: 'dentist' });
  });
});

/** What a plan reads as: a plan, nothing, or failed. */
const failed = (answer: Record<string, unknown>, question: string) =>
  askReadingOf(answer, question, CONTEXT).kind;

/** "in March" read for `answer`, asked on `today`. */
const daysOf = (answer: string, question: string, today = TODAY) =>
  askReadingOf({ answer, when: 'in March', words: 'dentist' }, question, {
    ...CONTEXT,
    today,
  });

/** Doctor visits between November and February, as `answer`, asked on `today`. */
const span = (answer: string, today: string) =>
  askReadingOf(
    { answer, from: 'November', to: 'February', words: 'doctor' },
    'show me doctor visits between November and February',
    { ...CONTEXT, today },
  );

describe('askReadingOf', () => {
  it('keeps the words said, looks the calendar up and reads the days', () => {
    const reading = askReadingOf(
      {
        answer: 'count',
        calendar: 'work',
        kind: 'event',
        when: 'last month',
        words: 'lunch sarah',
      },
      'how often did I have lunch with Sarah on my work calendar last month?',
      CONTEXT,
    );
    expect(reading).toEqual({
      answer: 'count',
      kind: 'plan',
      plan: {
        answer: 'count',
        calendar: 'work',
        kind: 'event',
        when: 'last month',
        words: 'lunch sarah',
      },
      query: {
        calendars: ['acc:work'],
        from: '2026-11-01',
        kind: 'event',
        terms: ['lunch', 'sarah'],
        to: '2026-11-30',
      },
    });
    // Written in the model's own order, for a follow-up.
    expect(Object.keys((reading as { plan: object }).plan)).toEqual([
      'words',
      'calendar',
      'kind',
      'when',
      'answer',
    ]);
  });

  it('cannot read an answer with nothing of a plan in it', () => {
    expect(failed({}, 'when did I last have lunch?')).toBe('failed');
    expect(failed({ title: 'Lunch with Sam' }, 'when did I last have lunch with Sam?')).toBe(
      'failed',
    );
  });

  it('reads "May" in a plan as the month', () => {
    expect(
      askReadingOf(
        { answer: 'count', from: 'March', to: 'May', words: 'gym' },
        'how often did I go to the gym between March and May?',
        CONTEXT,
      ),
    ).toMatchObject({ kind: 'plan', query: { from: '2026-03-01', to: '2026-05-31' } });
  });

  it('takes an answer it does not know as a list', () => {
    expect(
      askReadingOf({ answer: 'often', words: 'lunch' }, 'when did I last have lunch?', CONTEXT),
    ).toEqual({
      answer: 'list',
      kind: 'plan',
      plan: { answer: 'list', words: 'lunch' },
      query: { terms: ['lunch'] },
    });
  });

  it('cannot read a plan whose days, words or calendar it keeps none of', () => {
    // Days the date reader does not read, said or not: else a count over all time.
    expect(
      failed(
        { answer: 'count', when: 'since March', words: 'gym' },
        'how many times did I go to the gym since March?',
      ),
    ).toBe('failed');
    expect(
      failed(
        { answer: 'latest', when: 'last summer', words: 'lunch' },
        'when did I last have lunch last summer?',
      ),
    ).toBe('failed');
    expect(
      failed(
        { answer: 'count', when: 'this year', words: 'gym' },
        'how many times did I go to the gym?',
      ),
    ).toBe('failed');
    // Days the reader reads only a part of: else a wider question than asked.
    expect(
      failed(
        { answer: 'list', when: 'the first week of June', words: 'gym' },
        'gym in the first week of June?',
      ),
    ).toBe('failed');
    expect(
      failed(
        { answer: 'count', when: 'not last month', words: 'gym' },
        'how often did I go to the gym, not last month?',
      ),
    ).toBe('failed');
    expect(
      failed(
        { answer: 'count', from: 'March', to: 'the first half of this year', words: 'gym' },
        'how often gym from March to the first half of this year?',
      ),
    ).toBe('failed');
    // Words to look for, none of them said: else the latest event of all.
    expect(
      failed({ answer: 'latest', words: 'dentist' }, 'Wann war ich zuletzt beim Zahnarzt?'),
    ).toBe('failed');
    // One of them not said: else an answer about Anna alone.
    expect(
      failed(
        { answer: 'latest', words: 'anna dentist' },
        'Wann war ich zuletzt mit Anna beim Zahnarzt?',
      ),
    ).toBe('failed');
    // A calendar no calendar or list is called: else every calendar.
    expect(
      failed({ answer: 'list', calendar: 'family' }, "what's on my family calendar this week?"),
    ).toBe('failed');
    expect(askReadingOf({ answer: 'next' }, "what's next?", CONTEXT)).toMatchObject({
      kind: 'plan',
      query: { terms: [] },
    });
  });

  it('lets a follow-up read the turn a plan was kept of, a refused one too', () => {
    const before = { plan: { answer: 'list', words: 'lunch' }, question: 'lunch?' };
    const question = 'how many times did I go to the gym since March?';
    const refused = askReadingOf(
      { answer: 'count', when: 'since March', words: 'gym' },
      question,
      CONTEXT,
    );
    expect(askTurnAfter(before, refused, question)).toEqual({
      plan: { answer: 'count', words: 'gym' },
      question,
    });
    expect(askTurnAfter(before, { kind: 'nothing' }, 'thanks')).toBe(before);
    expect(askTurnAfter(before, { kind: 'failed', reason: 'no' }, 'hm')).toBe(before);
    // Words that act on what was found leave it the turn the next question reads.
    expect(askTurnAfter(before, { act: 'new', kind: 'act' }, 'plan the next one')).toBe(before);
  });

  it('keeps what it could hold of a refused plan, for the follow-up', () => {
    expect(
      askReadingOf(
        { answer: 'count', calendar: 'work', when: 'since March', words: 'gym' },
        'how many times did I go to the gym on my work calendar since March?',
        CONTEXT,
      ),
    ).toEqual({
      kind: 'failed',
      plan: { answer: 'count', calendar: 'work', words: 'gym' },
      reason: expect.stringContaining('which days'),
    });
  });

  it('reads a span that reads backwards as the one today is in or nearest', () => {
    expect(span('list', TODAY)).toMatchObject({
      query: { from: '2026-11-01', terms: ['doctor'], to: '2027-02-28' },
    });
    expect(span('count', '2027-01-15')).toMatchObject({
      query: { from: '2026-11-01', to: '2027-02-28' },
    });
    // The end a year on stays the month's last day: 2028 is a leap year.
    expect(span('list', '2027-12-04')).toMatchObject({
      query: { from: '2027-11-01', to: '2028-02-29' },
    });
  });

  it('leans the months at the ends of a span as it does a month alone', () => {
    expect(
      askReadingOf(
        { answer: 'next', from: 'January', to: 'March', words: 'dentist' },
        'when is my next dentist appointment between January and March?',
        CONTEXT,
      ),
    ).toMatchObject({ query: { from: '2027-01-01', to: '2027-03-31' } });
    expect(
      askReadingOf(
        { answer: 'latest', from: 'October', to: 'December', words: 'dentist' },
        'when was I last at the dentist between October and December?',
        { ...CONTEXT, today: '2026-02-10' },
      ),
    ).toMatchObject({ query: { from: '2025-10-01', to: '2025-12-31' } });
  });

  it('reads a month named bare as the next one for next, the last one for latest', () => {
    expect(daysOf('next', 'when is my next dentist appointment in March?')).toMatchObject({
      query: { from: '2027-03-01', to: '2027-03-31' },
    });
    expect(daysOf('count', 'how often was I at the dentist in March?')).toMatchObject({
      query: { from: '2026-03-01', to: '2026-03-31' },
    });
    expect(
      daysOf('latest', 'when was I last at the dentist in March?', '2026-02-10'),
    ).toMatchObject({ query: { from: '2025-03-01', to: '2025-03-31' } });
  });

  it('reads the ends of a span, and a list by its name', () => {
    expect(
      askReadingOf(
        { answer: 'list', calendar: 'errands', from: 'last week', to: 'next week' },
        'what is on my errands list from last week to next week?',
        CONTEXT,
      ),
    ).toMatchObject({
      query: { from: '2026-11-23', lists: ['acc:errands'], terms: [], to: '2026-12-13' },
    });
  });

  it('says when the words ask the calendar nothing', () => {
    expect(askReadingOf({ nothingToFind: true }, 'hello', CONTEXT)).toEqual({ kind: 'nothing' });
    expect(askReadingOf([], 'hello', CONTEXT)).toMatchObject({ kind: 'failed' });
  });

  it('says when the words ask to do something with what was found', () => {
    expect(askReadingOf({ act: 'new' }, 'plan the one after', CONTEXT)).toEqual({
      act: 'new',
      kind: 'act',
    });
    expect(askReadingOf({ act: 'change' }, 'move it to Friday', CONTEXT)).toEqual({
      act: 'change',
      kind: 'act',
    });
  });
});

describe('tunedAsk', () => {
  it('lets a follow-up keep what the plan before it said', async () => {
    const { asked, model } = modelOf({ answer: 'count', when: 'this year', words: 'lunch sarah' });
    const reading = await tunedAsk(model, {
      ...CONTEXT,
      before: {
        plan: { answer: 'latest', words: 'lunch sarah' },
        question: 'when did I last have lunch with Sarah?',
      },
      question: 'how often this year?',
    });
    expect(asked[0]).toContain('Now: how often this year?');
    expect(reading).toMatchObject({
      answer: 'count',
      query: { from: '2026-01-01', terms: ['lunch', 'sarah'], to: '2026-12-31' },
    });
  });

  it('takes an act only after a question: there is nothing to act on before one', async () => {
    const before = {
      plan: { answer: 'latest', words: 'dentist' },
      question: 'when was I last at the dentist?',
    };
    const { asked, model } = modelOf({ act: 'new' });
    await expect(
      tunedAsk(model, { ...CONTEXT, before, question: 'plan the next one for March' }),
    ).resolves.toEqual({ act: 'new', kind: 'act' });
    // The prompt is the follow-up's, as for any question after another.
    expect(asked[0]).toContain('Now: plan the next one for March');
    await expect(
      tunedAsk(model, { ...CONTEXT, question: 'plan a dentist visit for March' }),
    ).resolves.toEqual({
      kind: 'failed',
      reason: 'Ask about an event or a to-do first, then say what to do with it.',
    });
  });

  it('throws while the model is not here', async () => {
    await expect(
      tunedAsk(modelOf({}, 'not-ready').model, { ...CONTEXT, question: 'when?' }),
    ).rejects.toMatchObject({ _tag: 'ModelUnavailableError' });
  });

  it('runs on the fixture grammar', async () => {
    const model = makeFixtureLanguageModel();
    const first = await tunedAsk(model, {
      ...CONTEXT,
      question: 'lunch sarah | last month | count',
    });
    expect(first).toMatchObject({
      answer: 'count',
      query: { from: '2026-11-01', terms: ['lunch', 'sarah'], to: '2026-11-30' },
    });
    const next = await tunedAsk(model, {
      ...CONTEXT,
      before: {
        plan: (first as { plan: Record<string, unknown> }).plan,
        question: 'lunch sarah | last month | count',
      },
      question: '| this year | latest',
    });
    expect(next).toMatchObject({
      answer: 'latest',
      query: { from: '2026-01-01', terms: ['lunch', 'sarah'], to: '2026-12-31' },
    });
    await expect(tunedAsk(model, { ...CONTEXT, question: 'nothing here' })).resolves.toEqual({
      kind: 'nothing',
    });
    const before = {
      plan: (first as { plan: Record<string, unknown> }).plan,
      question: 'lunch sarah | last month | count',
    };
    await expect(tunedAsk(model, { ...CONTEXT, before, question: 'new: | +7' })).resolves.toEqual({
      act: 'new',
      kind: 'act',
    });
    await expect(
      tunedAsk(model, { ...CONTEXT, before, question: 'Change: | | 10:00-11:00' }),
    ).resolves.toEqual({ act: 'change', kind: 'act' });
  });
});

describe('askReadingOf, as a model may write a plan', () => {
  it('takes a list of words as the words', () => {
    const reading = askReadingOf(
      { answer: 'next', words: ['dentist'] },
      'when is my next dentist appointment?',
      CONTEXT,
    );
    expect(reading).toMatchObject({ kind: 'plan', query: { terms: ['dentist'] } });
  });

  it('looks a calendar up by a compound that holds its name', () => {
    const reading = askReadingOf(
      { answer: 'list', calendar: 'Workcalendar' },
      'what is on my workcalendar?',
      CONTEXT,
    );
    expect(reading).toMatchObject({ kind: 'plan', query: { calendars: ['acc:work'] } });
  });
});
