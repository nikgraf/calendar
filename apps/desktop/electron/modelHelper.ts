import { fixtureTextRecognizer, makeFixtureLanguageModel, type WordsSource } from '@calendar/ai';
import { isRecord } from '@calendar/core';
import { Schema } from 'effect';
import { generated, languages, prepared, reading, recognized } from '../hostRpcs.ts';
import { attempt, feed, type Handlers } from './host.ts';
import { webContents, systemPreferences } from 'electron';
import {
  callHelper,
  onHelperEvent,
  onHelperExit,
  registerHelperLifecycle,
} from './helperProcess.ts';
import { fixtureLanguages, fixtureListening, microphoneFixture } from './microphoneFixture.ts';
import {
  getModelProvider,
  providerChanges,
  providerGenerate,
  providerStatus,
  servedModelActive,
  setModelProvider,
  testModelProvider,
} from './modelProvider.ts';

/** Bound requests before forwarding them to the native helper. */
const MAX_SCHEMA_CHARS = 64_000;
/** Room for find a time's prompt, the one asked here, many times over. */
const MAX_PROMPT_CHARS = 20_000;
/** One block of the microphone: the renderer sends 100 ms (3,200 bytes); a second is plenty. */
const MAX_AUDIO_BLOCK_BYTES = 32_000;
/** ~18 MB of image: a full Retina screenshot as PNG is a few. */
const MAX_IMAGE_BASE64_CHARS = 24_000_000;
const LOCALE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
/** A second language as Settings › Dictation chose it: worked out, none, or a language. */
const isSecondLanguage = (value: unknown): value is string =>
  typeof value === 'string' && (value === 'auto' || value === 'off' || LOCALE.test(value));

/**
 * CALENDAR_MODEL=fixture (the e2e harness): the deterministic model and
 * recognizer from @calendar/ai answer in place of any provider, after the
 * same validation, so preload and IPC stay on the tested path while a run
 * no longer depends on the machine having Apple Intelligence.
 */
const fixture =
  process.env['CALENDAR_MODEL'] === 'fixture'
    ? { model: makeFixtureLanguageModel(), recognizer: fixtureTextRecognizer }
    : undefined;

const invalid = (what: string): Promise<never> =>
  Promise.reject(new Error(`model: invalid ${what}`));

/** The helper's status, or what its absence means (no binary, a crash): the renderer maps both. */
const appleStatus = async (): Promise<{ detail?: string; status: string }> => {
  try {
    const reply = await callHelper('status');
    const detail = isRecord(reply) ? reply['detail'] : undefined;
    const status = isRecord(reply) ? reply['status'] : undefined;
    return {
      ...(typeof detail === 'string' ? { detail } : {}),
      // Anything but 'ready' reads as unavailable (`providerStatus`).
      status: typeof status === 'string' ? status : 'unavailable',
    };
  } catch {
    return { detail: 'helperUnavailable', status: 'unavailable' };
  }
};

export const registerModelHelper = () => {
  const words = feed<{ session: number; source: WordsSource; text: string }>();
  const lost = feed<{ session: number }>();
  const speech = registerSpeech(words.publish, lost.publish);
  registerHelperLifecycle();
  return {
    modelGenerate: ({ prompt, schema, think }) =>
      attempt(async () => {
        if (JSON.stringify(schema).length > MAX_SCHEMA_CHARS) {
          return invalid('schema');
        }
        if (prompt.length > MAX_PROMPT_CHARS) {
          return invalid('prompt');
        }

        if (fixture) {
          return {
            json: JSON.stringify(await fixture.model.generateJson({ jsonSchema: schema, prompt })),
          };
        }
        if (servedModelActive()) {
          return providerGenerate(schema, prompt, { think });
        }
        return Schema.decodeUnknownPromise(generated)(
          await callHelper('generateJson', { prompt, schema }),
        );
      }),
    // Dictation only needs the helper, regardless of which model answers generation.
    modelHelperStatus: () =>
      attempt(async () => {
        if (fixture) {
          return { helper: true };
        }
        const apple = await appleStatus();
        return { helper: apple.detail !== 'helperUnavailable' };
      }),
    modelPrepareSpeech: ({ locale, other }) =>
      attempt(async () => {
        if (typeof locale !== 'string' || !LOCALE.test(locale)) {
          return invalid('locale');
        }
        if (!isSecondLanguage(other)) {
          return invalid('second language');
        }
        // The fixture's microphone is a file: nothing to ask, nothing to install.
        if (microphoneFixture) {
          return { prepared: true };
        }
        // The OS mic prompt needs a main-process ask; denial is a typed state,
        // not an exception, so the renderer can map MicrophoneDeniedError.
        const granted = await systemPreferences.askForMediaAccess('microphone');
        if (!granted) {
          return { denied: true };
        }
        return Schema.decodeUnknownPromise(prepared)(
          await callHelper('prepareSpeech', { locale, other }),
        );
      }),
    modelProviderGet: () => attempt(getModelProvider),
    modelProviderSet: (changes) => attempt(() => setModelProvider(changes)),
    modelProviderTest: (candidate) => attempt(() => testModelProvider(candidate)),
    // Pass only image bytes. The renderer never names a file for the helper to read.
    modelRecognizeText: ({ imageBase64 }) =>
      attempt(async () => {
        if (imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
          return invalid('image');
        }
        if (fixture) {
          return {
            text: await fixture.recognizer.recognizeText({ base64: imageBase64, kind: 'base64' }),
          };
        }
        return Schema.decodeUnknownPromise(recognized)(
          await callHelper('ocr.recognizeText', { imageBase64 }),
        );
      }),
    modelSpeechAudio: ({ pcm, session }, { client }) =>
      attempt(() => speech.audio(ownerOf(client.id), session, pcm)),
    modelSpeechCancel: ({ session }, { client }) =>
      attempt(() => speech.cancel(ownerOf(client.id), session)),
    modelSpeechCut: ({ mark, session }, { client }) =>
      attempt(() => speech.cut(ownerOf(client.id), session, mark)),
    modelSpeechFinish: ({ session }, { client }) =>
      attempt(() => speech.finish(ownerOf(client.id), session)),
    modelSpeechLanguages: ({ locale }) => attempt(() => speech.languages(locale)),
    modelSpeechRead: ({ session }, { client }) =>
      attempt(() => speech.read(ownerOf(client.id), session)),
    modelSpeechStart: ({ locale, other }, { client }) =>
      attempt(() => speech.start(ownerOf(client.id), locale, other)),
    modelStatus: () =>
      attempt(async () => {
        if (fixture) {
          return { provider: 'apple' as const, status: 'ready' as const };
        }
        return providerStatus(appleStatus);
      }),
    onModelProviderChanged: () => providerChanges.stream(),
    onSpeechLost: (_, { client }) => lost.stream(undefined, client.id),
    onSpeechWords: (_, { client }) => words.stream(undefined, client.id),
  } satisfies Handlers;
};

const ownerOf = (id: number) => {
  const sender = webContents.fromId(id);
  if (!sender) {
    throw new Error('The listening window closed.');
  }
  return sender;
};

const isSession = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

interface Owner {
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly once: (name: 'destroyed', cb: () => void) => void;
}
/** One window owns a phrase. Audio, partial readings and the final reply follow that session. */
export const registerSpeech = (
  words: (value: { session: number; source: WordsSource; text: string }, id: number) => void,
  lost: (value: { session: number }, id: number) => void,
) => {
  let listening: { readonly owner: Owner; readonly session: number } | null = null;
  let sessions = 0;
  /** Windows whose closing is watched: a phrase they leave behind is dropped, audio and all. */
  const watched = new WeakSet<Owner>();

  const dropLeftBehind = (owner: Owner) => {
    const current = listening;
    if (current?.owner !== owner) {
      return;
    }
    listening = null;
    if (microphoneFixture) {
      fixtureListening.cancel(current.session);
    } else {
      callHelper('speech.cancel', { session: current.session }).catch(() => undefined);
    }
  };

  const sendWords = (session: number, source: WordsSource, text: string) => {
    const current = listening;
    if (current?.session === session && !current.owner.isDestroyed()) {
      words({ session, source, text }, current.owner.id);
    }
  };

  /** Only the window listening ends its phrase; an older phrase is nobody's, and ending it does nothing. */
  const ownedBy = (session: number, sender: Owner) =>
    listening?.session !== session || listening.owner === sender;

  // The helper went away mid-phrase, its recognisers and the audio with
  // it: a new one knows nothing of the phrase, so the window is told
  // rather than left listening to nothing.
  onHelperExit(() => {
    const current = listening;
    if (!current || microphoneFixture) {
      return;
    }
    listening = null;
    if (!current.owner.isDestroyed()) {
      lost({ session: current.session }, current.owner.id);
    }
  });
  onHelperEvent('speech.words', (body) => {
    const { session, source, text } = body;
    if (
      isSession(session) &&
      (source === 'accurate' || source === 'quick') &&
      typeof text === 'string'
    ) {
      sendWords(session, source, text);
    }
  });
  return {
    audio: (sender: Owner, session: unknown, pcm: unknown) => {
      if (
        !isSession(session) ||
        listening?.session !== session ||
        listening.owner !== sender ||
        !ArrayBuffer.isView(pcm) ||
        pcm.byteLength > MAX_AUDIO_BLOCK_BYTES
      ) {
        return;
      }
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      if (microphoneFixture) {
        fixtureListening.audio(session, bytes);
        return;
      }
      callHelper('speech.audio', {
        pcmBase64: Buffer.from(bytes).toString('base64'),
        session,
      }).catch(() => undefined);
    },
    cancel: async (sender: Owner, session: unknown) => {
      if (!isSession(session) || !ownedBy(session, sender)) {
        return invalid('session');
      }
      if (listening?.session === session) {
        listening = null;
      }
      if (microphoneFixture) {
        fixtureListening.cancel(session);
        return;
      }
      await callHelper('speech.cancel', { session });
    },
    cut: (sender: Owner, session: unknown, mark: unknown) => {
      if (
        !isSession(session) ||
        listening?.session !== session ||
        listening.owner !== sender ||
        typeof mark !== 'number' ||
        !Number.isSafeInteger(mark) ||
        mark < 0
      ) {
        return;
      }
      if (microphoneFixture) {
        fixtureListening.cut(session, mark);
        return;
      }
      callHelper('speech.cut', { mark, session }).catch(() => undefined);
    },
    finish: async (sender: Owner, session: unknown) => {
      if (!isSession(session) || !ownedBy(session, sender)) {
        return invalid('session');
      }
      if (listening?.session === session) {
        listening = null;
      }
      return microphoneFixture
        ? fixtureListening.finish(session)
        : Schema.decodeUnknownPromise(reading)(await callHelper('speech.finish', { session }));
    },
    languages: async (locale: unknown) => {
      if (typeof locale !== 'string' || !LOCALE.test(locale)) {
        return invalid('locale');
      }
      // No recogniser under the fixture: a short list, as the helper's looks.
      if (microphoneFixture) {
        return fixtureLanguages(locale);
      }
      return Schema.decodeUnknownPromise(languages)(
        await callHelper('speech.languages', { locale }),
      );
    },
    read: async (sender: Owner, session: unknown) => {
      if (!isSession(session) || listening?.session !== session || listening.owner !== sender) {
        return { segments: [] };
      }
      return microphoneFixture
        ? fixtureListening.read(session)
        : Schema.decodeUnknownPromise(reading)(await callHelper('speech.read', { session }));
    },
    start: async (owner: Owner, locale: unknown, other?: unknown) => {
      if (typeof locale !== 'string' || !LOCALE.test(locale)) {
        return invalid('locale');
      }
      if (!isSecondLanguage(other)) {
        return invalid('second language');
      }
      sessions += 1;
      const session = sessions;

      listening = { owner, session };
      // Closed mid-phrase, the window's own cleanup never runs: main drops it.
      if (!watched.has(owner)) {
        watched.add(owner);
        owner.once('destroyed', () => dropLeftBehind(owner));
      }
      if (microphoneFixture) {
        fixtureListening.start(session, (source, text) => sendWords(session, source, text));
        return { session, sources: ['accurate', 'quick'] as const };
      }
      const started = await callHelper('speech.start', { locale, other, session });
      const given = isRecord(started) ? started['sources'] : undefined;
      const sources: ReadonlyArray<WordsSource> = Array.isArray(given)
        ? given.filter(
            (source): source is WordsSource => source === 'accurate' || source === 'quick',
          )
        : ['accurate'];
      return { session, sources };
    },
  };
};
