import { describe, expect, it } from 'vite-plus/test';
import { buildFindTimePrompt, FIND_TIME_JSON_SCHEMA, parseFindTime } from './findTime.ts';
import { fixtureTextRecognizer, makeFixtureLanguageModel } from './fixtureModel.ts';
import { buildTunedFinderPrompt, tunedFindTime } from './tunedFinder.ts';

const CONTEXT = { referenceDate: '2026-09-20', timeZone: 'Europe/Vienna' };

describe('makeFixtureLanguageModel', () => {
  const model = makeFixtureLanguageModel();

  it('is always ready', async () => {
    await expect(model.status()).resolves.toBe('ready');
  });

  it('answers a finder sentence with the title after the bar and an hour', async () => {
    await expect(
      model.generateJson({
        jsonSchema: FIND_TIME_JSON_SCHEMA,
        prompt: buildFindTimePrompt({ phrase: 'find 30 min tomorrow morning | Focus', ...CONTEXT }),
      }),
    ).resolves.toEqual({ durationMinutes: 60, title: 'Focus' });
    await expect(
      model.generateJson({
        jsonSchema: FIND_TIME_JSON_SCHEMA,
        prompt: buildFindTimePrompt({ phrase: 'find a slot tomorrow', ...CONTEXT }),
      }),
    ).resolves.toEqual({ durationMinutes: 60 });
  });

  it('answers the Assistant’s finder prompt as the word rules read the sentence: the same search', async () => {
    const phrase = 'find 30 min tomorrow morning | Focus';
    const answer = await model.generateJson({
      jsonSchema: undefined,
      prompt: buildTunedFinderPrompt({ phrase, referenceDate: CONTEXT.referenceDate }),
    });
    expect(answer).toMatchObject({ durationMinutes: 30, title: 'Focus' });
    // Read without the rules, it searches what the rules read from the app's own prompt.
    const tuned = await tunedFindTime(model, { fallbackDurationMinutes: 45, phrase, ...CONTEXT });
    const rules = await parseFindTime(model, { fallbackDurationMinutes: 45, phrase, ...CONTEXT });
    expect(tuned).toEqual(rules);
    // No length said: the finder's own.
    await expect(
      tunedFindTime(model, {
        fallbackDurationMinutes: 45,
        phrase: 'find a slot tomorrow',
        ...CONTEXT,
      }),
    ).resolves.toMatchObject({ constraints: { durationMinutes: 45 } });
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
