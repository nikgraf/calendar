import { describe, expect, it } from 'vite-plus/test';
import type { ModelProviderView } from '../backend.ts';
import { assistantFieldCopy, assistantOf, readingOf } from './assistantModel.ts';

const OLLAMA: ModelProviderView = {
  baseUrl: 'http://localhost:11434',
  hasApiKey: false,
  kind: 'ollama',
  model: 'gemma4:e2b',
};
const OWN: ModelProviderView = { baseUrl: '', hasApiKey: false, kind: 'own', model: '' };

describe('readingOf', () => {
  it('reads a ready server, and none while the own model is chosen', () => {
    expect(
      readingOf({
        endpoint: OLLAMA.baseUrl,
        model: OLLAMA.model,
        provider: 'ollama',
        status: 'ready',
      }),
    ).toEqual({
      endpoint: OLLAMA.baseUrl,
      kind: 'ollama',
      model: OLLAMA.model,
      problem: undefined,
      status: 'ready',
    });
    expect(readingOf({ provider: 'own', status: 'unavailable' })).toBeUndefined();
  });

  it('keeps why a server cannot answer; a missing model is checked again', () => {
    const reply = { endpoint: OLLAMA.baseUrl, model: OLLAMA.model, provider: 'ollama' as const };
    expect(readingOf({ ...reply, detail: 'modelMissing', status: 'unavailable' })).toMatchObject({
      problem: 'modelMissing',
      status: 'not-ready',
    });
    expect(
      readingOf({ ...reply, detail: 'endpointUnreachable', status: 'unavailable' }),
    ).toMatchObject({ problem: 'endpointUnreachable', status: 'unavailable' });
    expect(readingOf({ ...reply, detail: 'something new', status: 'unavailable' })).toMatchObject({
      problem: undefined,
      status: 'unavailable',
    });
  });
});

describe('assistantOf', () => {
  it('asks the own model, unknown until the choice is', () => {
    const ready = { kind: 'ready', path: '/model.gguf' } as const;
    expect(assistantOf(undefined, ready, undefined)).toMatchObject({ kind: 'own', status: null });
    expect(assistantOf(OWN, ready, undefined)).toMatchObject({ kind: 'own', status: 'ready' });
    expect(assistantOf(OWN, { kind: 'unasked' }, undefined)).toMatchObject({
      kind: 'own',
      status: 'not-ready',
    });
  });

  it('asks the server chosen, with general jobs, by the reading taken of that server', () => {
    const reading = {
      endpoint: OLLAMA.baseUrl,
      kind: 'ollama' as const,
      model: OLLAMA.model,
      problem: undefined,
      status: 'ready' as const,
    };
    const served = assistantOf(OLLAMA, { kind: 'ready', path: '/model.gguf' }, reading);
    expect(served).toMatchObject({ kind: 'served', server: OLLAMA, status: 'ready' });
    expect(served.jobs).not.toBe(assistantOf(OWN, undefined, undefined).jobs);
    // Another model, or another server, is unknown until it is checked.
    expect(assistantOf({ ...OLLAMA, model: 'qwen3' }, undefined, reading).status).toBeNull();
    expect(
      assistantOf({ ...OLLAMA, baseUrl: 'http://studio.local:11434' }, undefined, reading).status,
    ).toBeNull();
  });

  it('says in the field why the server does not answer', () => {
    const missing = assistantOf(OLLAMA, undefined, {
      endpoint: OLLAMA.baseUrl,
      kind: 'ollama',
      model: OLLAMA.model,
      problem: 'modelMissing',
      status: 'not-ready',
    });
    expect(assistantFieldCopy(missing)).toBe('The model is not on the server');
    expect(assistantFieldCopy(assistantOf(OWN, { kind: 'unasked' }, undefined))).toBe(
      'The Assistant needs its model',
    );
  });
});
