import { describe, expect, it } from 'vite-plus/test';
import type { FindTimeParse } from './findTime.ts';
import { buildGeneralFinderPrompt, GENERAL_FINDER_SCHEMA, generalFinder } from './generalFinder.ts';
import { type LanguageModel, type ModelStatus, ModelUnavailableError } from './model.ts';

const CONTEXT = { referenceDate: '2026-08-24', timeZone: 'Europe/Vienna' };

const fakeModel = (
  parse: FindTimeParse | (() => never),
  { status = 'ready' }: { status?: ModelStatus } = {},
): LanguageModel & {
  asked: Array<{ jsonSchema: unknown; prompt: string; think: boolean | undefined }>;
} => {
  const asked: Array<{ jsonSchema: unknown; prompt: string; think: boolean | undefined }> = [];
  return {
    asked,
    generateJson: async ({ jsonSchema, prompt, think }) => {
      asked.push({ jsonSchema, prompt, think });
      return typeof parse === 'function' ? parse() : parse;
    },
    status: async () => status,
  };
};

describe('buildGeneralFinderPrompt', () => {
  it('states the job, today, the bounds and the phrase, a length only where one is said', () => {
    const prompt = buildGeneralFinderPrompt({ phrase: 'mornings next week', ...CONTEXT });
    expect(prompt).toContain('Today is 2026-08-24 in time zone Europe/Vienna.');
    expect(prompt).toContain('(today)');
    expect(prompt).toContain('"mornings" is 08:00–12:00');
    expect(prompt).toContain('"dinner" 18:00–21:00');
    expect(prompt).toContain('durationMinutes only when the phrase says how long');
    expect(prompt.endsWith('\nPhrase: mornings next week')).toBe(true);
    expect(GENERAL_FINDER_SCHEMA.required).toEqual([]);
  });
});

describe('generalFinder', () => {
  it('asks under the schema, lets the model think, and reads the answer as it stands', async () => {
    const model = fakeModel({
      durationMinutes: 120,
      title: 'Dinner with Teo',
      windowEndDate: '2026-09-06',
      windowStartDate: '2026-08-31',
    });
    const result = await generalFinder(model)({
      fallbackDurationMinutes: 60,
      phrase: 'dinner with Teo next week',
      ...CONTEXT,
    });
    expect(model.asked).toEqual([
      {
        jsonSchema: GENERAL_FINDER_SCHEMA,
        prompt: buildGeneralFinderPrompt({ phrase: 'dinner with Teo next week', ...CONTEXT }),
        think: true,
      },
    ]);
    // No word rule: the model's length stands, though the words give none.
    expect(result).toEqual({
      constraints: {
        durationMinutes: 120,
        windowEndDate: '2026-09-06',
        windowStartDate: '2026-08-31',
      },
      kind: 'parsed',
      title: 'Dinner with Teo',
    });
  });

  it('searches the length on show where the answer gives none', async () => {
    await expect(
      generalFinder(fakeModel({ earliestTime: '08:00', latestTime: '12:00' }))({
        fallbackDurationMinutes: 45,
        phrase: 'mornings',
        ...CONTEXT,
      }),
    ).resolves.toMatchObject({
      constraints: { durationMinutes: 45, earliestTime: '08:00', latestTime: '12:00' },
    });
  });

  it('rejects an empty phrase without calling the model', async () => {
    const model = fakeModel({ durationMinutes: 90 });
    await expect(generalFinder(model)({ phrase: '  ', ...CONTEXT })).resolves.toMatchObject({
      kind: 'rejected',
    });
    expect(model.asked).toHaveLength(0);
  });

  it('throws when the model is not there, for the caller’s notice', async () => {
    const model = fakeModel({ durationMinutes: 90 }, { status: 'unavailable' });
    await expect(generalFinder(model)({ phrase: 'x', ...CONTEXT })).rejects.toThrow(
      ModelUnavailableError,
    );
  });

  it('turns a model failure into a rejection, not a crash', async () => {
    const model = fakeModel(() => {
      throw new Error('generation timed out');
    });
    await expect(
      generalFinder(model)({ phrase: '90 min focus', ...CONTEXT }),
    ).resolves.toMatchObject({ kind: 'rejected' });
  });
});
