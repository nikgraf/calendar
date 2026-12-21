import {
  type Heard,
  listenForPhrase,
  meterOf,
  MicrophoneDeniedError,
  noSoundArrives,
  type PhraseListener,
  type SoundWatch,
  SpeechUnsupportedError,
  type SpeechToText,
  watchSound,
  type WordsSource,
} from '@calendar/ai';
import { Schema } from 'effect';
import {
  type DictationClock,
  dictationClocks,
  type DictationCommand,
  type DictationEvent,
  dictationReducer,
  type DictationState,
  earOf,
  listeningId,
  type StartFailure,
} from './dictation.ts';
import { createMicLevel, type MicLevel } from './micLevel.ts';

/** What dictation needs of the editor it is in, as the latest render has it. */
export interface DictationEditor {
  /** The thread drops the answer to the phrase it is reading. */
  readonly dropPhrase?: (() => void) | undefined;
  /** The form is still taking the last phrase in. */
  readonly hold: boolean;
  /** The thread reads the words: an error message, or nothing when they were taken. */
  readonly onPhrase: (text: string, heard?: Heard) => Promise<string | undefined>;
}

export interface Dictation {
  /**
   * Something happened. The state is the next one as this returns; the
   * promise ends with all that was asked for because of it (a phrase
   * submitted: once it was answered), and never rejects.
   */
  readonly dispatch: (event: DictationEvent) => Promise<void>;
  /** The editor as it is now: a reading takes seconds, and its words go to the latest render's thread. */
  readonly follow: (editor: DictationEditor) => void;
  /** The microphone's meter while it is open: the halo draws it, outside React. */
  readonly level: MicLevel;
}

const deniedOr = (error: unknown, otherwise: StartFailure): StartFailure =>
  Schema.is(MicrophoneDeniedError)(error) ? 'denied' : otherwise;

/**
 * Carries out what `dictationReducer` asks for, and tells it how that
 * ended. Everything with a life of its own is here, outside React: the
 * speech adapter, the timers, the ear that hears a phrase pause, the
 * microphone's level. It holds the state too, since two events can come
 * before a render; `onChange` hands each new one to whoever draws it.
 */
export const createDictation = ({
  editor: first,
  initial,
  onChange,
  speech,
}: {
  readonly editor: DictationEditor;
  readonly initial: DictationState;
  readonly onChange: (state: DictationState) => void;
  readonly speech: SpeechToText;
}): Dictation => {
  let state = initial;
  let editor = first;
  const level = createMicLevel();
  /** The languages were prepared once: listening again skips straight to the microphone. */
  let prepared = false;
  /** The latest start: aborted when it is given up, so that the adapter stops only what it opened. */
  let starting: AbortController | undefined;
  let ear: { readonly listener: PhraseListener; readonly phrase: number } | undefined;
  const timers = new Map<
    DictationClock['event'],
    { readonly key: number; readonly timer: ReturnType<typeof setTimeout> }
  >();

  /** The timers the state asks for run, and no others. */
  const keepTime = () => {
    const wanted = dictationClocks(state);
    for (const [event, { key, timer }] of timers) {
      if (!wanted.some((clock) => clock.event === event && clock.key === key)) {
        clearTimeout(timer);
        timers.delete(event);
      }
    }
    for (const { event, key, ms } of wanted) {
      if (!timers.has(event)) {
        const timer = setTimeout(() => {
          timers.delete(event);
          void dispatch({ kind: event });
        }, ms);
        timers.set(event, { key, timer });
      }
    }
  };

  /** The phrase being said has its ear, told of its words; a phrase that is over has none. */
  const keepEar = () => {
    const wanted = earOf(state);
    if (ear && ear.phrase !== wanted?.phrase) {
      ear.listener.stop();
      ear = undefined;
    }
    if (!wanted) {
      return;
    }
    const { phrase, sources, words } = wanted;
    ear ??= {
      listener: listenForPhrase(() => void dispatch({ kind: 'paused', phrase })),
      phrase,
    };
    ear.listener.listensWith(sources);
    for (const source of ['accurate', 'quick'] as const) {
      // The same words again are no news to it (`createPhraseEnd`).
      ear.listener.words(source, words[source]);
    }
  };

  const dispatch = async (event: DictationEvent): Promise<void> => {
    const before = state;
    const next = dictationReducer(state, event, { hold: editor.hold, now: Date.now() });
    if (next.state !== before) {
      state = next.state;
      keepTime();
      keepEar();
      if (listeningId(before) !== undefined && listeningId(state) === undefined) {
        // The microphone closed: the meter rests.
        level.emit(0);
      }
      onChange(state);
    }
    await Promise.all(next.commands.map(carryOut));
  };

  const start = async (listening: number) => {
    const controller = new AbortController();
    const { signal } = controller;
    starting = controller;
    const failed = (why: StartFailure) => dispatch({ kind: 'start-failed', listening, why });
    // A language picked in Settings since is prepared again, in view.
    if (!prepared || speech.isPrepared?.() === false) {
      void dispatch({ kind: 'preparing', listening });
      try {
        // Prepare first: asking for the microphone before knowing dictation
        // can run would extract a permanent permission for nothing.
        await speech.prepare();
      } catch (error) {
        return failed(
          Schema.is(SpeechUnsupportedError)(error)
            ? 'unsupported'
            : deniedOr(error, 'not-prepared'),
        );
      }
      prepared = true;
      // Preparing can take minutes (the locale's models download): a field
      // closed or a dictation ended meanwhile must not switch the
      // microphone on afterwards.
      if (signal.aborted) {
        return;
      }
    }
    let sound: SoundWatch | undefined;
    let started;
    try {
      started = await speech.start({
        onLevel: (db) => {
          // Only this listening's microphone: one that ended moves no meter.
          if (listeningId(state) !== listening) {
            return;
          }
          level.emit(meterOf(db));
          const was = noSoundArrives(sound);
          sound = watchSound(sound, db, Date.now());
          const silent = noSoundArrives(sound);
          if (silent !== was) {
            void dispatch({ kind: 'silent', listening, silent });
          }
        },
        onLost: () => void dispatch({ kind: 'lost', listening }),
        onWords: (source: WordsSource, text: string) =>
          void dispatch({ kind: 'words', listening, source, text }),
        signal,
      });
    } catch (error) {
      return failed(deniedOr(error, 'not-started'));
    }
    // None: given up while the microphone was being granted. The adapter
    // has already stopped what this start opened.
    if (started) {
      return dispatch({ kind: 'started', listening, sources: started.sources });
    }
  };

  const read = async (flight: number) => {
    let phrase;
    try {
      phrase = await speech.read();
    } catch {
      return dispatch({ flight, kind: 'read-failed' });
    }
    return dispatch({ flight, kind: 'read', read: phrase });
  };

  const finish = async () => {
    let heard;
    try {
      heard = await speech.finish();
    } catch {
      return dispatch({ kind: 'finish-failed' });
    }
    return dispatch({ heard, kind: 'finished' });
  };

  const send = async ({
    heard,
    text,
    turn,
  }: Extract<DictationCommand, { readonly kind: 'send' }>) => {
    let error: string | undefined;
    try {
      error = await editor.onPhrase(text, heard);
    } catch {
      error = 'The Assistant’s model is not available.';
    }
    return dispatch({ error: error ?? null, kind: 'answered', turn });
  };

  const carryOut = async (command: DictationCommand): Promise<void> => {
    switch (command.kind) {
      case 'cancel':
        starting?.abort();
        return speech.cancel();
      case 'cut':
        speech.cut(command.mark);
        return;
      case 'drop':
        editor.dropPhrase?.();
        return;
      case 'finish':
        return finish();
      case 'read':
        return read(command.flight);
      case 'send':
        return send(command);
      case 'start':
        return start(command.listening);
    }
  };

  return {
    dispatch,
    follow: (latest) => {
      editor = latest;
    },
    level,
  };
};
