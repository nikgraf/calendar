import { CalendarInfo } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { generalJobs, tunedJobs } from './assistantJobs.ts';
import { buildGeneralAskPrompt } from './generalAsk.ts';
import { buildGeneralCapturePrompt } from './generalCapture.ts';
import {
  buildGeneralChangePrompt,
  buildGeneralPhrasePrompt,
  generalPhraseSchema,
} from './generalPhrase.ts';
import { type LanguageModel, type ModelStatus, ModelUnavailableError } from './model.ts';
import type { TextRecognizer } from './textRecognition.ts';
import type { TunedExchange } from './tuned.ts';
import { draftState, type TurnDraft } from './tunedResult.ts';

// A Thursday; every date below is worked out from it.
const TODAY = '2026-11-12';
const ZONE = 'Europe/Vienna';

interface Asked {
  readonly jsonSchema: unknown;
  readonly prompt: string;
  readonly think: boolean | undefined;
}

const modelOf = (
  answer: unknown,
  status: ModelStatus = 'ready',
): { readonly asked: Array<Asked>; readonly model: LanguageModel } => {
  const asked: Array<Asked> = [];
  return {
    asked,
    model: {
      generateJson: async ({ jsonSchema, prompt, think }) => {
        asked.push({ jsonSchema, prompt, think });
        return answer;
      },
      status: async () => status,
    },
  };
};

const noText: TextRecognizer = {
  recognizeText: async () => {
    throw new Error('no image here');
  },
};

const dinner: TurnDraft = {
  guests: [],
  kind: 'event',
  prefill: {
    date: '2026-11-13',
    endTime: '20:00',
    isAllDay: false,
    startTime: '19:00',
    title: 'Dinner',
  },
};

/** A to-do without a due day: its day is the placeholder, today. */
const bank: TurnDraft = {
  guests: [],
  kind: 'task',
  prefill: {
    date: TODAY,
    endTime: '10:00',
    isAllDay: true,
    startTime: '09:00',
    title: 'Call the bank',
  },
  undated: true,
};

const ASK_CONTEXT = {
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc',
      colorHex: '#4285f4',
      id: 'work',
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: ZONE,
    }),
  ],
  taskLists: [],
  today: TODAY,
};

describe('generalJobs: a model server asked the general prompts', () => {
  it('reads a first phrase as the whole draft, the day on show where the words name none', async () => {
    const { asked, model } = modelOf({
      date: '2026-11-16',
      kind: 'event',
      nothingToSchedule: false,
      startTime: '12:30',
      timeAssumed: true,
      title: 'Lunch with Maria',
    });
    const exchanges: Array<TunedExchange> = [];
    const result = await generalJobs(model).reader.first({
      calendars: ['Work', 'Family'],
      fallbackDate: '2026-11-16',
      onExchange: (exchange) => exchanges.push(exchange),
      phrase: 'lunch with Maria',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    const prompt = buildGeneralPhrasePrompt({
      calendars: ['Work', 'Family'],
      fallbackDate: '2026-11-16',
      phrase: 'lunch with Maria',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(prompt).toContain('No day said means 2026-11-16.');
    expect(asked).toEqual([
      {
        jsonSchema: generalPhraseSchema({ calendars: ['Work', 'Family'] }),
        prompt,
        think: undefined,
      },
    ]);
    expect(exchanges).toEqual([{ answer: expect.anything(), prompt }]);
    expect(result).toMatchObject({
      kind: 'parsed',
      prefill: { date: '2026-11-16', startTime: '12:30', title: 'Lunch with Maria' },
    });
  });

  it('puts an answer that writes no day on the day on show, not today', async () => {
    // The strict schema lets a general model write null for the date; the nulls are gone by now.
    const { model } = modelOf({
      kind: 'event',
      nothingToSchedule: false,
      startTime: '19:00',
      title: 'Dinner',
    });
    const result = await generalJobs(model).reader.first({
      calendars: ['Work'],
      fallbackDate: '2026-11-20',
      phrase: 'dinner at 7pm',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(result).toMatchObject({ kind: 'parsed', prefill: { date: '2026-11-20' } });
  });

  it('asks on today as the teacher was asked, where the day on show is today', () => {
    const asTaught = buildGeneralPhrasePrompt({
      phrase: 'lunch',
      referenceDate: TODAY,
      timeZone: ZONE,
    });
    expect(asTaught).toContain('No day said means today.');
    expect(
      buildGeneralPhrasePrompt({
        fallbackDate: TODAY,
        phrase: 'lunch',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).toBe(asTaught);
  });

  it('refuses a time that does not exist that day', async () => {
    // Vienna's clocks go from 02:00 to 03:00 on 28 March 2027.
    const { model } = modelOf({
      date: '2027-03-28',
      kind: 'event',
      nothingToSchedule: false,
      startTime: '02:30',
      title: 'Call',
    });
    await expect(
      generalJobs(model).reader.first({
        phrase: 'call on 28 March at 2:30',
        referenceDate: TODAY,
        timeZone: ZONE,
      }),
    ).resolves.toMatchObject({ kind: 'rejected' });
  });

  it('changes a draft from the whole draft the answer writes back, earlier turns capped', async () => {
    const { asked, model } = modelOf({
      date: '2026-11-14',
      endTime: '21:00',
      kind: 'event',
      nothingToSchedule: false,
      startTime: '20:00',
      title: 'Dinner',
    });
    const said = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'dinner tomorrow at 7'];
    const result = await generalJobs(model).reader.change({
      draft: dinner,
      referenceDate: TODAY,
      said,
      timeZone: ZONE,
      utterance: 'make it Saturday at 8',
    });
    expect(asked[0]?.prompt).toBe(
      buildGeneralChangePrompt({
        earlier: said.slice(-6),
        referenceDate: TODAY,
        state: draftState(dinner),
        timeZone: ZONE,
        utterance: 'make it Saturday at 8',
      }),
    );
    expect(result).toMatchObject({
      kind: 'parsed',
      prefill: { date: '2026-11-14', endTime: '21:00', startTime: '20:00' },
    });
    expect(result).not.toHaveProperty('saidDay');
    expect(asked[0]?.prompt).not.toContain('without a day');
    expect(asked[0]?.prompt).toContain('No day said means today.');
  });

  it('shows a to-do without a day no day, and dates it once the answer writes one, "due today" too', async () => {
    const { asked, model } = modelOf({
      date: TODAY,
      kind: 'task',
      nothingToSchedule: false,
      title: 'Call the bank',
    });
    const result = await generalJobs(model).reader.change({
      draft: bank,
      referenceDate: TODAY,
      said: ['call the bank'],
      timeZone: ZONE,
      utterance: 'due today',
    });
    const { date: _placeholder, ...shown } = draftState(bank);
    expect(asked[0]?.prompt).toBe(
      buildGeneralChangePrompt({
        earlier: ['call the bank'],
        referenceDate: TODAY,
        state: shown,
        timeZone: ZONE,
        undated: true,
        utterance: 'due today',
      }),
    );
    expect(asked[0]?.prompt).toContain(`Draft: ${JSON.stringify(shown)}`);
    expect(asked[0]?.prompt).toContain(
      '- The draft is a to-do without a day, so it shows no date.',
    );
    // Nor is it told that no day said means today: that would date it.
    expect(asked[0]?.prompt).not.toContain('No day said means');
    expect(result).toMatchObject({ kind: 'parsed', prefill: { date: TODAY }, saidDay: true });
  });

  it('keeps a to-do without a day on its placeholder when the answer writes none', async () => {
    const { model } = modelOf({
      kind: 'task',
      nothingToSchedule: false,
      title: 'Call the bank about the loan',
    });
    const result = await generalJobs(model).reader.change({
      draft: bank,
      referenceDate: TODAY,
      said: ['call the bank'],
      timeZone: ZONE,
      utterance: 'about the loan',
    });
    expect(result).toMatchObject({
      kind: 'parsed',
      prefill: { date: TODAY, title: 'Call the bank about the loan' },
    });
    expect(result).not.toHaveProperty('saidDay');
  });

  it.each(['', ' ', 'none', '2026-11-31'])(
    'keeps a to-do without a day on its placeholder when the answer writes %j for its date',
    async (date) => {
      const { model } = modelOf({
        date,
        kind: 'task',
        nothingToSchedule: false,
        title: 'Call the bank about the loan',
      });
      const result = await generalJobs(model).reader.change({
        draft: bank,
        referenceDate: TODAY,
        said: ['call the bank'],
        timeZone: ZONE,
        utterance: 'about the loan',
      });
      expect(result).toMatchObject({ kind: 'parsed', prefill: { date: TODAY } });
      expect(result).not.toHaveProperty('saidDay');
    },
  );

  it('plans a question with the job spelled out, read by the same code', async () => {
    const { asked, model } = modelOf({ answer: 'next', calendar: 'work', words: 'dentist' });
    const reading = await generalJobs(model).ask({
      ...ASK_CONTEXT,
      question: 'when is my next dentist on my work calendar?',
    });
    expect(asked).toEqual([
      {
        jsonSchema: undefined,
        prompt: buildGeneralAskPrompt({
          question: 'when is my next dentist on my work calendar?',
        }),
        think: undefined,
      },
    ]);
    expect(reading).toMatchObject({
      answer: 'next',
      kind: 'plan',
      query: { calendars: ['acc:work'] },
    });
  });

  it('reads a text into drafts with the job spelled out', async () => {
    const { asked, model } = modelOf({
      events: [{ date: '2026-11-17', startTime: '10:00', title: 'Planning' }],
    });
    const result = await generalJobs(model).capture(
      { kind: 'text', text: 'Planning on Tuesday at 10' },
      { recognizer: noText, referenceDate: TODAY, timeZone: ZONE },
    );
    expect(asked).toEqual([
      {
        jsonSchema: undefined,
        prompt: buildGeneralCapturePrompt({
          referenceDate: TODAY,
          text: 'Planning on Tuesday at 10',
        }),
        think: undefined,
      },
    ]);
    expect(result).toMatchObject({
      drafts: [{ date: '2026-11-17', startTime: '10:00', title: 'Planning' }],
      kind: 'parsed',
    });
  });

  it('throws without the model, for the caller’s notice, in every job', async () => {
    const { asked, model } = modelOf({}, 'unavailable');
    const jobs = generalJobs(model);
    await expect(
      jobs.reader.first({ phrase: 'lunch', referenceDate: TODAY, timeZone: ZONE }),
    ).rejects.toThrow(ModelUnavailableError);
    await expect(
      jobs.finder({ phrase: 'an hour', referenceDate: TODAY, timeZone: ZONE }),
    ).rejects.toThrow(ModelUnavailableError);
    await expect(jobs.ask({ ...ASK_CONTEXT, question: 'dentist?' })).rejects.toThrow(
      ModelUnavailableError,
    );
    await expect(
      jobs.capture(
        { kind: 'text', text: 'Lunch' },
        { recognizer: noText, referenceDate: TODAY, timeZone: ZONE },
      ),
    ).rejects.toThrow(ModelUnavailableError);
    expect(asked).toEqual([]);
  });
});

describe('tunedJobs: the Assistant’s own model asked the tuned prompts', () => {
  it('names each job by the line its model was trained on, without a schema', async () => {
    const { asked, model } = modelOf({});
    const jobs = tunedJobs(model);
    await jobs.reader.first({ phrase: 'lunch', referenceDate: TODAY, timeZone: ZONE });
    await jobs.finder({ phrase: 'an hour', referenceDate: TODAY, timeZone: ZONE });
    await jobs.ask({ ...ASK_CONTEXT, question: 'dentist?' });
    await jobs.capture(
      { kind: 'text', text: 'Lunch' },
      { recognizer: noText, referenceDate: TODAY, timeZone: ZONE },
    );
    expect(asked.map(({ prompt }) => prompt.split('\n')[0])).toEqual([
      'Calendar entry as JSON.',
      'Free time as JSON.',
      'Calendar question as JSON.',
      'Events from a text as JSON.',
    ]);
    expect(asked.map(({ jsonSchema }) => jsonSchema)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
  it('shows a to-do without a day as the model learnt it, the placeholder day included', async () => {
    const { asked, model } = modelOf({});
    const turn = {
      referenceDate: TODAY,
      said: ['call the bank'],
      timeZone: ZONE,
      utterance: 'due today',
    };
    await tunedJobs(model).reader.change({ ...turn, draft: bank });
    await tunedJobs(model).reader.change({ ...turn, draft: { ...bank, undated: undefined } });
    expect(asked[0]?.prompt).toBe(asked[1]?.prompt);
  });
});
