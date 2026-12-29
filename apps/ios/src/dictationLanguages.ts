import { AUTOMATIC, listenedLocale, readLanguage, readSecondLanguage } from '@calendar/ai';
import { isRecord } from '@calendar/core';
import { File, Paths } from 'expo-file-system';
import { automaticLanguage } from './automaticLanguage.ts';
import { deviceLocale } from './deviceLocale.ts';

/**
 * Settings › Dictation › Language and Second Language: this iPhone's
 * choices alone, kept beside the app's other notes (`voice-processing.json`
 * is the other). Automatic until picked: the first of the iPhone's
 * languages the recogniser has (`automaticLanguage`), and the native
 * side's rule for the second (`SpeechAssets.other`).
 */
interface Note {
  readonly language: string;
  readonly second: string;
}

const NONE: Note = { language: AUTOMATIC, second: AUTOMATIC };

const file = () => new File(Paths.document, 'dictation-languages.json');

let cached: Note | undefined;
const listeners = new Set<() => void>();

const read = (): Note => {
  try {
    const target = file();
    if (!target.exists) {
      return NONE;
    }
    const stored: unknown = JSON.parse(target.textSync());
    if (!isRecord(stored)) {
      return NONE;
    }
    return { language: readLanguage(stored.language), second: readSecondLanguage(stored.second) };
  } catch {
    return NONE;
  }
};

const note = (): Note => {
  cached ??= read();
  return cached;
};

const write = (next: Note) => {
  cached = next;
  try {
    const target = file();
    if (!target.exists) {
      target.create();
    }
    target.writeSync(JSON.stringify(next));
  } catch {
    // Kept for this launch even when the note cannot be written.
  }
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The language dictation listens in: `AUTOMATIC` (`automaticLanguage`) or one picked. */
export const dictationLanguage = {
  get: (): string => note().language,
  set: (language: string) => write({ ...note(), language: readLanguage(language) }),
  subscribe,
};

/**
 * The language dictation listens in now: the one picked, else Automatic's
 * (`automaticLanguage`: the first of the iPhone's languages the recogniser
 * has; the language the app runs in until its languages are known). One
 * answer for the two that go by it: the recogniser is told it
 * (appleSpeech.ts, which waits for Automatic first), and the speech model
 * offered follows it (parakeetRuntime.ts, which offers again when the pick
 * changes and when Automatic becomes known). Whatever Automatic comes to
 * is decided there, for both.
 */
export const dictationLocale = (): string =>
  listenedLocale(dictationLanguage.get(), automaticLanguage.get() ?? deviceLocale());

/** The second language a phrase is read in for places: `AUTOMATIC`, `OFF` or one picked. */
export const secondLanguage = {
  get: (): string => note().second,
  set: (second: string) => write({ ...note(), second: readSecondLanguage(second) }),
  subscribe,
};
