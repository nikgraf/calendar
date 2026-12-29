import type { ParakeetState } from '@calendar/ai';
import { useSyncExternalStore } from 'react';
import { deviceLocale, dictationLanguage } from './dictationSettings.ts';

/**
 * Parakeet as this window sees it (electron/parakeetModel.ts): where it
 * stands, followed over `onParakeet`, and the start of a phrase, which
 * main answers with the names to listen for (`beforeListening`, from
 * desktopSpeech.ts). Main is told the language picked for dictation, which
 * lives in this window's storage, and what Automatic is here: the model
 * offered follows the language dictation listens in.
 */

let state: ParakeetState | undefined;
const listeners = new Set<() => void>();
let following = false;

/** Tells main the language picked for dictation (Automatic, or one) and what Automatic is. */
const tellLanguage = () => {
  void window.calendarBridge
    .parakeetListens(dictationLanguage.get(), deviceLocale())
    .catch(() => undefined);
};

const follow = () => {
  if (following) {
    return;
  }
  following = true;
  tellLanguage();
  // This window's picks, and the other window's.
  dictationLanguage.subscribe(tellLanguage);
  window.calendarBridge.onParakeet((next) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  });
};

const subscribe = (listener: () => void) => {
  follow();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Where Parakeet stands; undefined until main has answered. */
export const useParakeetState = (): ParakeetState | undefined =>
  useSyncExternalStore(subscribe, () => state);

/**
 * As a phrase starts: main reads the names to listen for from the backend
 * it hosts and hands them to Parakeet, loading it meanwhile. Also how a
 * helper that started again hears it.
 */
export const beforeListening = async (): Promise<void> => {
  await window.calendarBridge.parakeetVocabulary().catch(() => undefined);
};
