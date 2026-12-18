import {
  generalJobs,
  type LanguageModel,
  makeFixtureLanguageModel,
  type ModelStatus,
  ModelUnavailableError,
  type TextRecognizer,
  tunedJobs,
} from '@calendar/ai';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  assistantOf,
  createServerWatch,
  serverAnswers,
  type ModelChoice,
  readingOf,
  SERVER_RECHECK_MS,
  type ServerReading,
  servedOrOwn,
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
const DOWN = readingOf(OLLAMA, { problem: 'endpointUnreachable', status: 'unavailable' });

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

  it('is ready on the own model while the server cannot answer, and says why', () => {
    const asked = assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: DOWN });
    expect(asked).toMatchObject({
      kind: 'served',
      problem: 'endpointUnreachable',
      standIn: true,
      status: 'ready',
    });
    expect(asked.jobs).toBe(JOBS.served);
    const missing = readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' });
    expect(assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: missing })).toMatchObject({
      standIn: true,
      status: 'ready',
    });
    expect(assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: READY })).toMatchObject({
      standIn: false,
    });
  });

  it('says the server answers only while it does, not while the own model stands in', () => {
    expect(serverAnswers(assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: READY }))).toBe(
      true,
    );
    expect(serverAnswers(assistantOf({ chosen: OLLAMA, jobs: JOBS, own, reading: DOWN }))).toBe(
      false,
    );
    expect(serverAnswers(assistantOf({ chosen: OWN, jobs: JOBS, own, reading: undefined }))).toBe(
      false,
    );
  });

  it('names the server that cannot answer while the own model is not here either', () => {
    const absent = { state: { kind: 'unasked' } as const, status: 'not-ready' as const };
    expect(assistantOf({ chosen: OLLAMA, jobs: JOBS, own: absent, reading: DOWN })).toMatchObject({
      problem: 'endpointUnreachable',
      standIn: false,
      status: 'unavailable',
    });
  });
});

/** A model that answers `answer` while its status is `status`, and counts what it was asked. */
const modelOf = (answer: unknown, status: () => ModelStatus = () => 'ready') => {
  const asked: Array<string> = [];
  const model: LanguageModel = {
    generateJson: async ({ prompt }) => {
      asked.push(prompt);
      return answer;
    },
    status: async () => status(),
  };
  return { asked, model };
};

const TODAY = '2026-11-12';
const ZONE = 'Europe/Vienna';
const LUNCH = {
  date: TODAY,
  kind: 'event',
  nothingToSchedule: false,
  startTime: '12:30',
  title: 'Lunch',
};
const noText: TextRecognizer = {
  recognizeText: async () => {
    throw new Error('no image here');
  },
};

describe('servedOrOwn', () => {
  const lunch = { phrase: 'lunch at 12:30', referenceDate: TODAY, timeZone: ZONE };

  it('asks the server while it answers', async () => {
    const server = modelOf(LUNCH);
    const device = modelOf(LUNCH);
    const jobs = servedOrOwn({
      down: () => false,
      own: generalJobs(device.model),
      served: generalJobs(server.model),
    });
    await expect(jobs.reader.first(lunch)).resolves.toMatchObject({ kind: 'parsed' });
    expect(server.asked).toHaveLength(1);
    expect(device.asked).toHaveLength(0);
  });

  it('has the own model answer every job, the server not asked, while its reading says it cannot', async () => {
    const serverStatus = vi.fn((): ModelStatus => 'ready');
    const server = modelOf(LUNCH, serverStatus);
    const device = modelOf(LUNCH);
    const jobs = servedOrOwn({
      down: () => true,
      own: generalJobs(device.model),
      served: generalJobs(server.model),
    });
    await jobs.reader.first(lunch);
    await jobs.reader.change({
      draft: {
        guests: [],
        kind: 'event',
        prefill: {
          date: TODAY,
          endTime: '13:30',
          isAllDay: false,
          startTime: '12:30',
          title: 'Lunch',
        },
      },
      referenceDate: TODAY,
      said: ['lunch'],
      timeZone: ZONE,
      utterance: 'at 1',
    });
    await jobs.finder({ phrase: 'an hour tomorrow', referenceDate: TODAY, timeZone: ZONE });
    await jobs.ask({ calendars: [], question: 'when is lunch?', taskLists: [], today: TODAY });
    await jobs.capture(
      { kind: 'text', text: 'Lunch on Friday at 1' },
      { recognizer: noText, referenceDate: TODAY, timeZone: ZONE },
    );
    expect(device.asked).toHaveLength(5);
    expect(server.asked).toHaveLength(0);
    expect(serverStatus).not.toHaveBeenCalled();
  });

  it("has the own model answer when the job's own check finds the server down", async () => {
    const server = modelOf(LUNCH, () => 'unavailable');
    const device = modelOf(LUNCH);
    const jobs = servedOrOwn({
      down: () => false,
      own: generalJobs(device.model),
      served: generalJobs(server.model),
    });
    await expect(jobs.reader.first(lunch)).resolves.toMatchObject({ kind: 'parsed' });
    expect(device.asked).toHaveLength(1);
  });

  it('asks the server after all while the own model is not ready, and its notice stands', async () => {
    const back = modelOf(LUNCH);
    const absent = modelOf(LUNCH, () => 'not-ready');
    const jobs = servedOrOwn({
      down: () => true,
      own: generalJobs(absent.model),
      served: generalJobs(back.model),
    });
    // The reading was old: the server answers again.
    await expect(jobs.reader.first(lunch)).resolves.toMatchObject({ kind: 'parsed' });
    expect(back.asked).toHaveLength(1);
    const still = servedOrOwn({
      down: () => true,
      own: generalJobs(absent.model),
      served: generalJobs(modelOf(LUNCH, () => 'unavailable').model),
    });
    await expect(still.reader.first(lunch)).rejects.toThrow(ModelUnavailableError);
    expect(absent.asked).toHaveLength(0);
  });

  it('leaves a question the server failed as it was: its answer, not its absence', async () => {
    const device = modelOf(LUNCH);
    const failing: LanguageModel = {
      generateJson: async () => {
        throw new Error('500');
      },
      status: async () => 'ready',
    };
    const jobs = servedOrOwn({
      down: () => false,
      own: generalJobs(device.model),
      served: generalJobs(failing),
    });
    await expect(jobs.reader.first(lunch)).resolves.toMatchObject({ kind: 'rejected' });
    expect(device.asked).toHaveLength(0);
    // A job that throws for another reason than a missing model: thrown as it is.
    const ocr = new Error('Vision failed');
    const thrown = servedOrOwn({
      down: () => false,
      own: generalJobs(device.model),
      served: {
        ...generalJobs(failing),
        capture: async () => {
          throw ocr;
        },
      },
    });
    await expect(
      thrown.capture(
        { kind: 'text', text: 'Lunch' },
        { recognizer: noText, referenceDate: TODAY, timeZone: ZONE },
      ),
    ).rejects.toBe(ocr);
    expect(device.asked).toHaveLength(0);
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
    await vi.advanceTimersByTimeAsync(SERVER_RECHECK_MS);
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

  it('checks again every 30 s while the server cannot answer, until it does', async () => {
    vi.useFakeTimers();
    const { answers, read } = pending();
    const watch = createServerWatch({ chosen: () => OLLAMA, read, start: () => undefined });
    watch.subscribe(vi.fn());
    answers[0]?.(readingOf(OLLAMA, { problem: 'modelMissing', status: 'unavailable' }));
    await vi.advanceTimersByTimeAsync(SERVER_RECHECK_MS);
    expect(read).toHaveBeenCalledTimes(2);
    // Not started (the iPhone away from home): checked again, as the own model answers meanwhile.
    answers[1]?.(DOWN);
    await vi.advanceTimersByTimeAsync(SERVER_RECHECK_MS);
    expect(read).toHaveBeenCalledTimes(3);
    answers[2]?.(READY);
    await vi.advanceTimersByTimeAsync(SERVER_RECHECK_MS * 2);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('says the server is down only by a reading of the server chosen', async () => {
    vi.useFakeTimers();
    const { answers, read } = pending();
    let current: ModelChoice | undefined = OLLAMA;
    const watch = createServerWatch({ chosen: () => current, read, start: () => undefined });
    watch.subscribe(vi.fn());
    expect(watch.down()).toBe(false);
    answers[0]?.(DOWN);
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.down()).toBe(true);
    // Another server chosen, not checked yet: unknown, so it is asked.
    current = { ...OLLAMA, baseUrl: 'http://studio.local:11434' };
    expect(watch.down()).toBe(false);
    current = OWN;
    expect(watch.down()).toBe(false);
    current = OLLAMA;
    watch.take(READY);
    expect(watch.down()).toBe(false);
  });
});
