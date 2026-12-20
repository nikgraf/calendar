import {
  type Heard,
  MicrophoneDeniedError,
  PHRASE_CHECK_MS,
  PHRASE_END_DEFAULTS,
  type PhraseRead,
  type SpeechStart,
  SpeechUnsupportedError,
  type SpeechToText,
} from '@calendar/ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { dictationView, initialDictation } from './dictation.ts';
import { createDictation, type DictationEditor } from './dictationRunner.ts';
import { CLICK_AFTER_UP_MS, HOLD_MS } from './voiceLoop.ts';

/** An answer the test gives when it wants to. */
const deferred = <A>() => {
  let resolve!: (value: A) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<A>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
};

type Opened = Parameters<SpeechToText['start']>[0];

/**
 * Dictation whole, but for React and the microphone: an adapter and a
 * thread that answer when the test says so, and write down each call.
 */
const dictating = () => {
  const calls: Array<string> = [];
  const opened: Array<Opened> = [];
  const starts: Array<ReturnType<typeof deferred<SpeechStart | undefined>>> = [];
  const reads: Array<ReturnType<typeof deferred<PhraseRead | undefined>>> = [];
  const finishes: Array<ReturnType<typeof deferred<Heard | undefined>>> = [];
  const answers: Array<ReturnType<typeof deferred<string | undefined>>> = [];
  const language = { prepared: true };
  const prepare = vi.fn(() => Promise.resolve());
  const asked =
    <A>(name: string, list: Array<ReturnType<typeof deferred<A>>>) =>
    () => {
      calls.push(name);
      const answer = deferred<A>();
      list.push(answer);
      return answer.promise;
    };
  const start = asked('start', starts);
  const editor: DictationEditor = {
    dropPhrase: () => calls.push('drop'),
    hold: false,
    onPhrase: (text) => asked(`phrase: ${text}`, answers)(),
  };
  let state = initialDictation();
  const dictation = createDictation({
    editor,
    initial: state,
    onChange: (next) => {
      state = next;
    },
    speech: {
      cancel: () => {
        calls.push('cancel');
        return Promise.resolve();
      },
      cut: (mark) => calls.push(`cut ${mark}`),
      finish: asked('finish', finishes),
      isPrepared: () => language.prepared,
      isSupported: () => Promise.resolve(true),
      prepare,
      read: asked('read', reads),
      start: (options) => {
        opened.push(options);
        return start();
      },
    },
  });
  const tap = async () => {
    for (const kind of ['down', 'lifted', 'clicked'] as const) {
      void dictation.dispatch({ kind });
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    answers,
    calls,
    dictation,
    editor,
    finishes,
    language,
    /** The microphone open, after a tap. */
    listen: async () => {
      await tap();
      starts.at(-1)?.resolve({ sources: ['accurate', 'quick'] });
      await vi.advanceTimersByTimeAsync(CLICK_AFTER_UP_MS);
    },
    opened,
    prepare,
    reads,
    say: (text: string) => opened.at(-1)?.onWords('quick', text),
    starts,
    tap,
    view: () => dictationView(state),
  };
};

const PAUSE_MS = PHRASE_END_DEFAULTS.quickPauseMs + PHRASE_CHECK_MS;
const heard = (text: string): Heard => ({ segments: [], text });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createDictation', () => {
  it('sends phrase after phrase from one microphone', async () => {
    const run = dictating();
    await run.listen();
    expect(run.view().voice).toBe('recording');

    run.say('Lunch tomorrow');
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    run.reads[0]?.resolve({ heard: heard('Lunch tomorrow.'), mark: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(run.view().pending).toBe('Lunch tomorrow.');
    run.answers[0]?.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);

    run.say('Lunch tomorrow make it two');
    expect(run.view().pending).toBe('make it two');
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    expect(run.calls).toEqual(['start', 'read', 'phrase: Lunch tomorrow.', 'cut 1', 'read']);
  });

  it('reads a phrase that went on before it landed again, whole, and drops the first answer', async () => {
    const run = dictating();
    await run.listen();
    run.say('Lunch');
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    run.reads[0]?.resolve({ heard: heard('Lunch.'), mark: 1 });
    await vi.advanceTimersByTimeAsync(0);
    run.say('Lunch tomorrow');
    run.answers[0]?.resolve('No time in it.');
    await vi.advanceTimersByTimeAsync(0);
    expect(run.view()).toMatchObject({ error: null, pending: 'Lunch tomorrow' });
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    expect(run.calls).toEqual(['start', 'read', 'phrase: Lunch.', 'drop', 'read']);
  });

  it('ends a phrase by the recognisers that listen: without the quick one, a lone word waits longer', async () => {
    const run = dictating();
    await run.tap();
    run.starts[0]?.resolve({ sources: ['accurate'] });
    await vi.advanceTimersByTimeAsync(0);
    run.opened[0]?.onWords('accurate', 'Tomorrow');
    await vi.advanceTimersByTimeAsync(PHRASE_END_DEFAULTS.lonePauseMs - PHRASE_CHECK_MS);
    expect(run.calls).toEqual(['start']);
    await vi.advanceTimersByTimeAsync(2 * PHRASE_CHECK_MS);
    expect(run.calls).toEqual(['start', 'read']);
  });

  it('gives a start up when stopped meanwhile, and leaves the microphone off', async () => {
    const run = dictating();
    await run.tap();
    await vi.advanceTimersByTimeAsync(CLICK_AFTER_UP_MS);
    await run.tap();
    expect(run.opened[0]?.signal?.aborted).toBe(true);
    run.starts[0]?.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.calls).toEqual(['start', 'cancel']);
    expect(run.view()).toMatchObject({ handsFree: false, voice: 'idle' });
  });

  it('never opens the microphone when the languages arrive after the press was taken back', async () => {
    const run = dictating();
    const languages = deferred<void>();
    run.prepare.mockReturnValueOnce(languages.promise);
    void run.dictation.dispatch({ kind: 'down' });
    expect(run.view().voice).toBe('preparing');
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(run.view().holding).toBe(true);
    void run.dictation.dispatch({ kind: 'lifted' });
    languages.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(run.calls).toEqual(['cancel']);
    expect(run.view()).toMatchObject({ handsFree: false, holding: false, voice: 'idle' });
  });

  it('prepares the languages once, and again when another was picked', async () => {
    const run = dictating();
    await run.listen();
    await run.tap();
    run.finishes[0]?.resolve(undefined);
    await vi.advanceTimersByTimeAsync(CLICK_AFTER_UP_MS);
    await run.listen();
    expect(run.prepare).toHaveBeenCalledTimes(1);
    expect(run.calls).toEqual(['start', 'finish', 'start']);

    await run.tap();
    run.finishes[1]?.resolve(undefined);
    await vi.advanceTimersByTimeAsync(CLICK_AFTER_UP_MS);
    run.language.prepared = false;
    await run.tap();
    expect(run.prepare).toHaveBeenCalledTimes(2);
  });

  it('tells a declined microphone from a device that cannot, at either step', async () => {
    const declined = MicrophoneDeniedError.make({ message: 'No.' });
    const failing = async (fail: (run: ReturnType<typeof dictating>) => void) => {
      const run = dictating();
      void run.dictation.dispatch({ available: true, kind: 'support' });
      fail(run);
      await run.tap();
      run.starts[0]?.reject(declined);
      await vi.advanceTimersByTimeAsync(0);
      return run.view();
    };
    const off = 'Microphone access is off — you can still type.';
    expect(await failing(() => undefined)).toMatchObject({ error: off, voiceAvailable: true });
    expect(await failing((run) => run.prepare.mockRejectedValueOnce(declined))).toMatchObject({
      error: off,
      voiceAvailable: true,
    });
    const never = SpeechUnsupportedError.make({ message: 'Never.' });
    expect(await failing((run) => run.prepare.mockRejectedValueOnce(never))).toMatchObject({
      error: 'Dictation is unavailable on this device.',
      voiceAvailable: false,
    });
  });

  it('turns itself off after half a minute of nobody speaking, and cuts a phrase after a minute', async () => {
    const run = dictating();
    await run.listen();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run.calls).toEqual(['start', 'cancel']);
    expect(run.view().handsFree).toBe(false);

    const talking = dictating();
    await talking.listen();
    const words: Array<string> = [];
    for (let second = 0; second <= 120; second += 1) {
      words.push(`word${second}`);
      talking.say(words.join(' '));
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(talking.calls).toEqual(['start', 'read']);
    expect(talking.view().handsFree).toBe(true);
  });

  it('closes the microphone with the editor, and hears nothing more of it', async () => {
    const run = dictating();
    await run.listen();
    run.say('Lunch');
    void run.dictation.dispatch({ kind: 'closed' });
    expect(run.calls).toEqual(['start', 'cancel']);
    const closed = run.view();
    run.say('Lunch tomorrow');
    run.opened[0]?.onLost?.();
    expect(vi.getTimerCount()).toBe(0);
    expect(run.view()).toEqual(closed);
    expect(run.calls).toEqual(['start', 'cancel']);
  });

  it('ends a submit once it was answered, by the latest render’s thread', async () => {
    const run = dictating();
    const latest = deferred<string | undefined>();
    run.dictation.follow({ ...run.editor, onPhrase: () => latest.promise });
    let ended = false;
    void run.dictation.dispatch({ kind: 'submitted', text: 'Dinner' }).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(run.view().busy).toBe(true);
    expect(ended).toBe(false);
    latest.reject(new Error('Gone.'));
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(true);
    expect(run.view()).toMatchObject({
      busy: false,
      error: 'The Assistant’s model is not available.',
    });
    expect(run.calls).toEqual([]);
  });

  it('moves the meter with the open microphone alone, and says when no sound arrives', async () => {
    const run = dictating();
    let meter = -1;
    run.dictation.level.subscribe((value) => {
      meter = value;
    });
    await run.listen();
    run.opened[0]?.onLevel?.(-15);
    expect(meter).toBe(1);
    const silence = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 100) {
        run.opened[0]?.onLevel?.(Number.NEGATIVE_INFINITY);
        await vi.advanceTimersByTimeAsync(100);
      }
    };
    await silence(2900);
    expect(run.view().noSound).toBe(false);
    await silence(400);
    expect(run.view().noSound).toBe(true);
    run.opened[0]?.onLevel?.(-40);
    expect(run.view().noSound).toBe(false);
    expect(meter).toBeGreaterThan(0);

    await run.tap();
    expect(meter).toBe(0);
    run.opened[0]?.onLevel?.(-15);
    expect(meter).toBe(0);
  });
});
