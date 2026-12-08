import { describe, expect, it } from 'vite-plus/test';
import { generalJobs, tunedJobs } from './assistantJobs.ts';
import { fixtureTextRecognizer, makeFixtureLanguageModel } from './fixtureModel.ts';
import { buildGeneralFinderPrompt, GENERAL_FINDER_SCHEMA } from './generalFinder.ts';
import { buildTunedFinderPrompt } from './tunedFinder.ts';

// A Sunday: next week starts tomorrow.
const CONTEXT = { referenceDate: '2026-09-20', timeZone: 'Europe/Vienna' };

describe('makeFixtureLanguageModel', () => {
  const model = makeFixtureLanguageModel();

  it('is always ready', async () => {
    await expect(model.status()).resolves.toBe('ready');
  });

  it('reads a finder sentence in its grammar, the same on either finder prompt', async () => {
    const phrase = 'find 30 min tomorrow morning | Focus';
    const expected = {
      durationMinutes: 30,
      earliestTime: '08:00',
      latestTime: '12:00',
      title: 'Focus',
      windowEndDate: '2026-09-21',
      windowStartDate: '2026-09-21',
    };
    await expect(
      model.generateJson({
        jsonSchema: undefined,
        prompt: buildTunedFinderPrompt({ phrase, referenceDate: CONTEXT.referenceDate }),
      }),
    ).resolves.toEqual(expected);
    await expect(
      model.generateJson({
        jsonSchema: GENERAL_FINDER_SCHEMA,
        prompt: buildGeneralFinderPrompt({ phrase, ...CONTEXT }),
      }),
    ).resolves.toEqual(expected);
    await expect(
      model.generateJson({
        jsonSchema: undefined,
        prompt: buildTunedFinderPrompt({
          phrase: 'find 2 h next week on Tuesdays',
          referenceDate: CONTEXT.referenceDate,
        }),
      }),
    ).resolves.toEqual({
      daysOfWeek: [2],
      durationMinutes: 120,
      windowEndDate: '2026-09-27',
      windowStartDate: '2026-09-21',
    });
  });

  it('searches the finder’s own length where the sentence says none, on either job set', async () => {
    const input = { fallbackDurationMinutes: 45, phrase: 'find a slot tomorrow', ...CONTEXT };
    const tuned = await tunedJobs(model).finder(input);
    expect(tuned).toMatchObject({ constraints: { durationMinutes: 45 } });
    await expect(generalJobs(model).finder(input)).resolves.toEqual(tuned);
  });

  it('answers the general phrase prompts with the whole draft, the day on show where none is said', async () => {
    const { reader } = generalJobs(model);
    const first = await reader.first({
      fallbackDate: '2026-09-23',
      phrase: 'Lunch | | 12:30-13:30 | Figlmüller',
      referenceDate: CONTEXT.referenceDate,
      timeZone: CONTEXT.timeZone,
    });
    expect(first).toMatchObject({
      kind: 'parsed',
      prefill: { date: '2026-09-23', location: 'Figlmüller', startTime: '12:30', title: 'Lunch' },
    });
    if (first.kind !== 'parsed') {
      throw new Error('not parsed');
    }
    await expect(
      reader.change({
        draft: { guests: [], kind: 'event', prefill: first.prefill },
        referenceDate: CONTEXT.referenceDate,
        said: ['Lunch | | 12:30-13:30 | Figlmüller'],
        timeZone: CONTEXT.timeZone,
        utterance: '| +1 |',
      }),
    ).resolves.toMatchObject({
      kind: 'parsed',
      prefill: { date: '2026-09-21', startTime: '12:30', title: 'Lunch' },
    });
  });

  it('answers a general question and a general capture in the same grammar', async () => {
    const { ask, capture } = generalJobs(model);
    await expect(
      ask({
        calendars: [],
        question: 'lunch sarah | last month | count',
        taskLists: [],
        today: CONTEXT.referenceDate,
      }),
    ).resolves.toMatchObject({ answer: 'count', kind: 'plan' });
    await expect(
      capture(
        { kind: 'text', text: 'Planning | +2 | 10:00-11:00' },
        { recognizer: fixtureTextRecognizer, ...CONTEXT },
      ),
    ).resolves.toMatchObject({
      drafts: [{ date: '2026-09-22', startTime: '10:00', title: 'Planning' }],
      kind: 'parsed',
    });
  });
});

describe('fixtureTextRecognizer', () => {
  it('decodes UTF-8 bytes', async () => {
    const base64 = btoa(String.fromCharCode(...new TextEncoder().encode('Figlmüller 19:00')));
    await expect(fixtureTextRecognizer.recognizeText({ base64, kind: 'base64' })).resolves.toBe(
      'Figlmüller 19:00',
    );
  });

  it('reads base64 only', async () => {
    await expect(
      fixtureTextRecognizer.recognizeText({ kind: 'uri', uri: 'file:///x' }),
    ).rejects.toMatchObject({ _tag: 'TextRecognitionError' });
  });
});
