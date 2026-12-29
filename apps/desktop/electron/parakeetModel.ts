import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUTOMATIC,
  createParakeetStore,
  fixtureParakeetPort,
  listenedLocale,
  type ParakeetPort,
  type ParakeetStore,
  type PhraseRecogniser,
  readLanguage,
  readParakeetChoice,
  readsWithParakeet,
} from '@calendar/ai';
import { type DictationVocabulary, isRecord } from '@calendar/core';
import { attempt, changes, type Handlers } from './host.ts';
import { callHelper, helperAvailable, onHelperEvent } from './helperProcess.ts';

/**
 * The speech model on the Mac (`createParakeetStore`, shared with the
 * iPhone): its files under the profile's `parakeet/` folder, kept by the
 * helper (`parakeet.*`, ParakeetBridge.swift), the switch, the recogniser
 * chosen and the download asked for in `parakeet.json` beside them. Dictation in the helper reads each
 * phrase with it once it is here and the switch is on; as a phrase starts
 * the renderer says so (`parakeetVocabulary`), and main reads the names to
 * listen for from the backend it hosts (`readNames`): calendar and contact
 * names never cross IPC.
 *
 * Switches: CALENDAR_PARAKEET=off leaves it out (the e2e harness: nothing
 * fetched, nothing loaded); CALENDAR_PARAKEET=fixture keeps it in memory,
 * with a download that is done at once and nothing loaded (the specs of
 * Settings › Dictation and the Create lesson).
 */
const SWITCH = process.env['CALENDAR_PARAKEET'];

const helperPort = (userDataDir: string, language: () => string): ParakeetPort => {
  const folder = join(userDataDir, 'parakeet');
  const choiceFile = join(userDataDir, 'parakeet.json');
  // Sent with every call: a helper that started again reads with Parakeet until told.
  let reads: PhraseRecogniser | undefined;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    callHelper(method, {
      folder,
      ...(reads === undefined ? {} : { recogniser: reads }),
      ...params,
    });
  return {
    cancel: () => {
      call('parakeet.cancel').catch(() => undefined);
    },
    download: async (onProgress) => {
      const off = onHelperEvent('parakeet.progress', (body) => {
        const { fraction } = body;
        if (typeof fraction === 'number') {
          onProgress(fraction);
        }
      });
      try {
        await call('parakeet.download');
      } finally {
        off();
      }
    },
    files: async () => {
      const found = await call('parakeet.state');
      const bytes = isRecord(found) ? found['bytes'] : undefined;
      return {
        bytes: typeof bytes === 'number' ? bytes : 0,
        here: isRecord(found) && found['here'] === true,
      };
    },
    language,
    prepare: async () => {
      await call('parakeet.prepare');
    },
    readChoice: async () => {
      try {
        return readParakeetChoice(JSON.parse(readFileSync(choiceFile, 'utf8')));
      } catch {
        return undefined;
      }
    },
    recogniser: async (name) => {
      reads = name;
    },
    remove: async () => {
      await call('parakeet.remove');
    },
    use: async (on, vocabulary, people) => {
      await call('parakeet.use', { on, people, vocabulary });
    },
    writeChoice: async (choice) => {
      mkdirSync(userDataDir, { recursive: true });
      writeFileSync(choiceFile, JSON.stringify(choice));
    },
  };
};

/**
 * `listened`: the language dictation listens in. `picked`: the one picked
 * in Settings, for the fixture, whose offer never follows the machine's own.
 */
const storeOf = (
  userDataDir: string,
  listened: () => string,
  picked: () => string | undefined,
): ParakeetStore => {
  if (SWITCH === 'off') {
    return createParakeetStore({ reason: 'off', supported: false });
  }
  if (SWITCH === 'fixture') {
    return createParakeetStore({ port: fixtureParakeetPort(picked), supported: true });
  }
  return helperAvailable()
    ? createParakeetStore({ port: helperPort(userDataDir, listened), supported: true })
    : createParakeetStore({ reason: 'module', supported: false });
};

export const registerParakeetModel = (
  userDataDir: string,
  /** The names dictation listens for, from the backend (`dictationVocabulary`). */
  readNames: () => Promise<DictationVocabulary>,
  /** The language the app runs in: what Automatic is until a window says. */
  language: () => string,
) => {
  // Settings › Dictation › Language lives in the renderer's storage, and
  // Automatic is the window's own language: the windows say both
  // (`parakeetListens`). Until one has: Automatic, in the app's language.
  let picked = AUTOMATIC;
  let automatic: string | undefined;
  const store = storeOf(
    userDataDir,
    () => listenedLocale(picked, automatic ?? language()),
    () => (picked === AUTOMATIC ? undefined : picked),
  );
  // A helper that started again holds no model until told: each phrase's
  // names (`parakeetVocabulary`) tell it again whether to read with it.
  void store.boot();

  return {
    onParakeet: () =>
      changes((emit) => store.subscribe(() => emit(store.getState())), store.getState),
    parakeetDownload: () =>
      attempt(() => {
        void store.download('any');
      }),
    // The language picked for dictation and what Automatic is, at a
    // window's start and when the pick changes: the model offered follows
    // the language dictation listens in until one was chosen.
    parakeetListens: ({ automatic: device, language: said }) =>
      attempt(async () => {
        const next = readLanguage(said);
        if (next !== picked || device !== automatic) {
          picked = next;
          automatic = device;
          await store.offerAgain();
        }
      }),
    parakeetRemove: () => attempt(store.remove),
    parakeetRetry: () =>
      attempt(() => {
        void store.retry();
      }),
    parakeetSetOn: ({ on }) => attempt(() => store.setOn(on)),
    parakeetSetRecogniser: ({ recogniser }) => attempt(() => store.setRecogniser(recogniser)),
    // A phrase starts: the names, and the models loaded while it is said. A
    // failed read leaves the names handed on last.
    parakeetVocabulary: () =>
      attempt(async () => {
        if (!readsWithParakeet(store.getState())) {
          return;
        }
        const names = await readNames().catch(() => undefined);
        if (names !== undefined) {
          await store.vocabulary([...names.people, ...names.places], names.people);
        }
      }),
  } satisfies Handlers;
};
