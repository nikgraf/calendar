import { automaticLocale } from '@calendar/ai';
import { Settings } from 'react-native';
import { loadSpeechModule } from '../modules/maytide-speech/index.ts';
import { deviceLocale } from './deviceLocale.ts';

/**
 * The languages the iPhone is set to, first choice first (the Settings
 * app, General › Language & Region), as iOS keeps them (`AppleLanguages`);
 * none when it keeps something else.
 */
export const preferredLanguages = (stored: unknown): ReadonlyArray<string> =>
  Array.isArray(stored)
    ? stored.filter((id): id is string => typeof id === 'string' && id !== '')
    : [];

const NONE: ReadonlyArray<string> = [];

/** The languages Apple's recogniser has: the same for the app's whole run, once known. */
let recogniser: ReadonlyArray<string> | undefined;
let asking: Promise<ReadonlyArray<string>> | undefined;
const listeners = new Set<() => void>();

const learned = (available: ReadonlyArray<string>) => {
  recogniser = available;
  for (const listener of listeners) {
    listener();
  }
  return available;
};

/**
 * Asks the native module for the recogniser's languages, once: every
 * caller meanwhile waits for the same answer. A binary built before the
 * module could list them has none to check against, and neither has an
 * answer that failed (the module itself never fails it): Automatic is the
 * fallback then, as it was before, rather than unknown for good.
 */
const ask = (): Promise<ReadonlyArray<string>> => {
  if (recogniser !== undefined) {
    return Promise.resolve(recogniser);
  }
  const languages = loadSpeechModule()?.languages;
  if (languages === undefined) {
    return Promise.resolve(learned(NONE));
  }
  asking ??= languages(deviceLocale()).then(
    ({ available }) => learned(available),
    () => learned(NONE),
  );
  return asking;
};

const among = (available: ReadonlyArray<string>): string =>
  automaticLocale(preferredLanguages(Settings.get('AppleLanguages')), available, deviceLocale());

/**
 * What Automatic comes to in Settings › Dictation › Language: the first
 * of the iPhone's languages that the recogniser has. `deviceLocale` alone
 * is not that: it is the language the app runs in, English on an iPhone
 * set to a language the app has no translation for ("en-DE" on a German
 * one), so Automatic listened in English there. It is the fallback, for
 * an iPhone none of whose languages the recogniser has, and on a
 * simulator, whose recogniser lists none.
 */
export const automaticLanguage = {
  /** Undefined until the recogniser's languages are known (`load`, or a subscriber). */
  get: (): string | undefined => (recogniser === undefined ? undefined : among(recogniser)),
  /** The language, once the recogniser's languages are known. */
  load: async (): Promise<string> => among(await ask()),
  /** Told when the language becomes known; the first subscriber has it asked for. */
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    void ask();
    return () => {
      listeners.delete(listener);
    };
  },
};
