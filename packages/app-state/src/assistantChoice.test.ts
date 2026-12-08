import { tunedJobs, generalJobs, makeFixtureLanguageModel } from '@calendar/ai';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  assistantOf,
  createServerWatch,
  type ModelChoice,
  NOT_READY_RECHECK_MS,
  readingOf,
  type ServerReading,
} from './assistantChoice.ts';

const OLLAMA = {
  baseUrl: 'http://localhost:11434',
  kind: 'ollama',
  model: 'gemma4',
} as const satisfies ModelChoice;
const OWN: ModelChoice = { baseUrl: '', kind: 'own', model: '' };
const model = makeFixtureLanguageModel();
const JOBS = { own: tunedJobs(model), served: generalJobs(model) };
const READY = readingOf(OLLAMA, { status: 'ready' });

describe('readingOf', () => {
  it('keeps why a server cannot answer; a missing model is checked again', () => {
    expect(READY).toEqual({
      endpoint: OLLAMA.baseUrl,
      kind: 'ollama',
      model: 'gemma4',
      problem: undefined,
      status: 'ready',
    });
    expect(readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' })).toMatchObject({
      problem: 'modelMissing',
      status: 'not-ready',
    });
    expect(
      readingOf(OLLAMA, { problem: 'endpointUnreachable', status: 'unavailable' }),
    ).toMatchObject({ problem: 'endpointUnreachable', status: 'unavailable' });
  });
});

describe('assistantOf', () => {
  const own = { state: { kind: 'ready', path: '/model.gguf' } as const, status: 'ready' as const };

  it('asks its own model, unknown until the choice is', () => {
    expect(assistantOf({ chosen: undefined, jobs: JOBS, own, reading: undefined })).toMatchObject({
      kind: 'own',
      status: null,
    });
    const asked = assistantOf({ chosen: OWN, jobs: JOBS, own, reading: READY });
    expect(asked).toMatchObject({ kind: 'own', status: 'ready' });
    expect(asked.jobs).toBe(JOBS.own);
  });

  it('asks the server chosen, by the reading taken of that server only', () => {
    const asked = assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: READY });
    expect(asked).toMatchObject({ kind: 'served', server: OLLAMA, status: 'ready' });
    expect(asked.jobs).toBe(JOBS.served);
    for (const chosen of [
      { ...OLLAMA, model: 'qwen3' },
      { ...OLLAMA, baseUrl: 'http://studio.local:11434' },
      { ...OLLAMA, kind: 'openai' as const },
    ]) {
      expect(assistantOf({ chosen, jobs: JOBS, own, reading: READY }).status).toBeNull();
    }
  });
});

/** A server read that answers only when the test says so. */
const pending = () => {
  const answers: Array<(reading: ServerReading | undefined) => void> = [];
  const read = vi.fn(
    () =>
      new Promise<ServerReading | undefined>((resolve) => {
        answers.push(resolve);
      }),
  );
  return { answers, read };
};

describe('createServerWatch', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('checks once on the first reader, then one check at a time, once more after', async () => {
    const { answers, read } = pending();
    const start = vi.fn();
    let current: ModelChoice = OLLAMA;
    const watch = createServerWatch({ chosen: () => current, read, start });
    const listener = vi.fn();
    watch.subscribe(listener);
    watch.subscribe(vi.fn());
    expect(read).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    // Asked again twice while the first is out: one more check, after it.
    watch.check();
    watch.check();
    expect(read).toHaveBeenCalledTimes(1);
    answers[0]?.(READY);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(watch.get()).toBe(READY);
    expect(listener).toHaveBeenCalledTimes(1);
    current = OWN;
    answers[1]?.(undefined);
    await vi.waitFor(() => expect(watch.get()).toBeUndefined());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('takes the reading a job made itself, so every screen sees a server that stopped', async () => {
    vi.useFakeTimers();
    const { answers, read } = pending();
    const watch = createServerWatch({ chosen: () => OLLAMA, read, start: () => undefined });
    const listener = vi.fn();
    watch.subscribe(listener);
    answers[0]?.(READY);
    await vi.advanceTimersByTimeAsync(0);
    const down = readingOf(OLLAMA, { problem: 'endpointUnreachable', status: 'unavailable' });
    watch.take(down);
    expect(watch.get()).toBe(down);
    expect(listener).toHaveBeenCalledTimes(2);
    // A missing model taken this way is checked again like one the watch read.
    watch.take(readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' }));
    await vi.advanceTimersByTimeAsync(NOT_READY_RECHECK_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('drops a reading of a server no longer chosen: the change checks the new one', async () => {
    vi.useFakeTimers();
    const { answers, read } = pending();
    let current: ModelChoice = OLLAMA;
    const watch = createServerWatch({ chosen: () => current, read, start: () => undefined });
    watch.subscribe(vi.fn());
    answers[0]?.(READY);
    await vi.advanceTimersByTimeAsync(0);
    // A job checked the old server; Settings picked another meanwhile, and its check came first.
    const studio = { ...OLLAMA, baseUrl: 'http://studio.local:11434' };
    current = studio;
    const studioReady = readingOf(studio, { status: 'ready' });
    watch.take(studioReady);
    watch.take(readingOf(OLLAMA, { problem: 'endpointUnreachable', status: 'unavailable' }));
    expect(watch.get()).toBe(studioReady);
    // Nor does a reading of the own model stand for a server.
    watch.take(undefined);
    expect(watch.get()).toBe(studioReady);
  });

  it('checks again every 30 s while the model is not on the server', async () => {
    vi.useFakeTimers();
    const { answers, read } = pending();
    const watch = createServerWatch({ chosen: () => OLLAMA, read, start: () => undefined });
    watch.subscribe(vi.fn());
    answers[0]?.(readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' }));
    await vi.advanceTimersByTimeAsync(NOT_READY_RECHECK_MS);
    expect(read).toHaveBeenCalledTimes(2);
    answers[1]?.(READY);
    await vi.advanceTimersByTimeAsync(NOT_READY_RECHECK_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
