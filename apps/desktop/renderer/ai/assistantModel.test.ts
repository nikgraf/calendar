import { generalJobs, makeFixtureLanguageModel, tunedJobs } from '@calendar/ai';
import { assistantOf, readingOf } from '@calendar/app-state';
import { describe, expect, it } from 'vite-plus/test';
import { assistantFieldCopy, replyReading } from './assistantModel.ts';

const OLLAMA = { baseUrl: 'http://localhost:11434', kind: 'ollama' as const, model: 'gemma4:e2b' };
const model = makeFixtureLanguageModel();
const JOBS = { own: tunedJobs(model), served: generalJobs(model) };

describe('replyReading', () => {
  it('reads main’s reply as a reading of the server it was for', () => {
    expect(
      replyReading({
        endpoint: OLLAMA.baseUrl,
        model: OLLAMA.model,
        provider: 'ollama',
        status: 'ready',
      }),
    ).toEqual(readingOf(OLLAMA, { status: 'ready' }));
    expect(replyReading({ provider: 'own', status: 'unavailable' })).toBeUndefined();
  });

  it('keeps why the server cannot answer, and words an unknown reason as no answer', () => {
    const reply = { endpoint: OLLAMA.baseUrl, model: OLLAMA.model, provider: 'ollama' as const };
    expect(replyReading({ ...reply, detail: 'modelMissing', status: 'unavailable' })).toMatchObject(
      { problem: 'modelMissing', status: 'not-ready' },
    );
    expect(
      replyReading({ ...reply, detail: 'something new', status: 'unavailable' }),
    ).toMatchObject({ problem: 'endpointUnreachable', status: 'unavailable' });
  });
});

describe('assistantFieldCopy', () => {
  it('says why the server does not answer, or where the own model stands', () => {
    const missing = assistantOf({
      chosen: OLLAMA,
      jobs: JOBS,
      own: { state: undefined, status: null },
      reading: readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' }),
    });
    expect(assistantFieldCopy(missing)).toBe('The model is not on the server');
    const own = assistantOf({
      chosen: { baseUrl: '', kind: 'own', model: '' },
      jobs: JOBS,
      own: { state: { kind: 'unasked' }, status: 'not-ready' },
      reading: undefined,
    });
    expect(assistantFieldCopy(own)).toBe('The Assistant needs its model');
  });
});
