import { fixtureTextRecognizer, makeFixtureLanguageModel, type WordsSource } from '@calendar/ai';
import { ipcMain, systemPreferences, type WebContents } from 'electron';
import {
  callHelper,
  onHelperEvent,
  onHelperExit,
  registerHelperLifecycle,
} from './helperProcess.ts';
import { fixtureLanguages, fixtureListening, microphoneFixture } from './microphoneFixture.ts';
import {
  getModelProvider,
  providerGenerate,
  providerStatus,
  setModelProvider,
  testModelProvider,
} from './modelProvider.ts';

/**
 * Exposes the model seam to the renderer over plain preload IPC — model
 * calls are a window-level concern, not calendar data, so they stay off
 * the rpc seam by design. `model:generate` and `model:status` go to the
 * model server chosen in Settings › AI Model (modelProvider.ts), when one
 * is; the Assistant's own model answers over `assistant:*`
 * (assistantModel/). Dictation and text recognition always go to the
 * helper. The process itself lives in helperProcess.ts.
 */
/**
 * Input bounds for the renderer-facing handlers. `privacy:set` allowlists
 * its argument; these used to forward raw `unknown` — including an
 * unbounded audio payload — straight onto the helper's stdin.
 */
const MAX_SCHEMA_CHARS = 64_000;
/**
 * Room for the longest prompt a server is asked: capture's, with up to
 * 4,000 characters of pasted text, or a phrase with its draft and the
 * turns before.
 */
const MAX_PROMPT_CHARS = 40_000;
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
 * recognizer from @calendar/ai answer in place of a chosen server, after
 * the same validation, so preload and IPC stay on the tested path while a
 * run depends on no server.
 */
const fixture =
  process.env['CALENDAR_MODEL'] === 'fixture'
    ? { model: makeFixtureLanguageModel(), recognizer: fixtureTextRecognizer }
    : undefined;

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalid = (what: string): Promise<never> =>
  Promise.reject(new Error(`model: invalid ${what}`));

export const registerModelHelper = (): void => {
  ipcMain.handle('model:status', async () => {
    if (fixture) {
      // The fixture stands in for any server chosen, ready at once.
      const { baseUrl, kind, model } = getModelProvider();
      return kind === 'own'
        ? { provider: 'own', status: 'unavailable' }
        : { endpoint: baseUrl, model, provider: kind, status: 'ready' };
    }
    return providerStatus();
  });
  // The helper itself, whatever model the Assistant asks: dictation and
  // text recognition are its alone, so their support is read here — only
  // whether the binary answered (no binary, a crash).
  ipcMain.handle('model:helper-status', async () => {
    if (fixture) {
      return { helper: true };
    }
    try {
      await callHelper('ping');
      return { helper: true };
    } catch {
      return { helper: false };
    }
  });
  ipcMain.handle(
    'model:generate',
    async (_event, schema: unknown, prompt: unknown, think: unknown) => {
      // No schema is a question whose prompt spells the answer out (Ask, capture).
      if (
        schema !== undefined &&
        (!isJsonObject(schema) || JSON.stringify(schema).length > MAX_SCHEMA_CHARS)
      ) {
        return invalid('schema');
      }
      if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT_CHARS) {
        return invalid('prompt');
      }
      if (think !== undefined && typeof think !== 'boolean') {
        return invalid('think');
      }
      if (fixture) {
        return {
          json: JSON.stringify(await fixture.model.generateJson({ jsonSchema: schema, prompt })),
        };
      }
      return providerGenerate(schema, prompt, { think: think === true });
    },
  );
  ipcMain.handle('model:prepare-speech', async (_event, locale: unknown, other: unknown) => {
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
    return callHelper('prepareSpeech', { locale, other });
  });
  registerSpeech();
  // Bytes only: the renderer never names a path, so the helper reads
  // nothing but what was pasted.
  ipcMain.handle('model:recognize-text', async (_event, imageBase64: unknown) => {
    if (typeof imageBase64 !== 'string' || imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
      return invalid('image');
    }
    if (fixture) {
      return {
        text: await fixture.recognizer.recognizeText({ base64: imageBase64, kind: 'base64' }),
      };
    }
    return callHelper('ocr.recognizeText', { imageBase64 });
  });
  // The provider itself: read, changed (checked field by field in
  // modelProvider.ts) and probed from the settings window.
  ipcMain.handle('model:provider-get', () => getModelProvider());
  ipcMain.handle('model:provider-set', (_event, changes: unknown) => setModelProvider(changes));
  ipcMain.handle('model:provider-test', (_event, candidate: unknown) =>
    testModelProvider(candidate),
  );
  registerHelperLifecycle();
};

/**
 * The phrase being listened to, and the window listening: its words go
 * there only, and audio from anywhere else is not taken.
 */
let listening: { readonly owner: WebContents; readonly session: number } | null = null;
let sessions = 0;
/** Windows whose closing is watched: a phrase they leave behind is dropped, audio and all. */
const watched = new WeakSet<WebContents>();

const dropLeftBehind = (owner: WebContents) => {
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
    current.owner.send('model:speech-words', { session, source, text });
  }
};

const isSession = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Only the window listening ends its phrase; an older phrase is nobody's, and ending it does nothing. */
const ownedBy = (session: number, sender: WebContents) =>
  listening?.session !== session || listening.owner === sender;

/**
 * Dictation, one listening at a time: the renderer owns the microphone and
 * streams it here (`model:speech-audio`, 16 kHz mono Int16 blocks); the
 * helper's recognisers write the words as they are said
 * (`model:speech-words`, pushed to the window listening); the renderer
 * decides when a phrase ended and asks for it read whole, listening on
 * (`model:speech-read`, then `model:speech-cut` once it landed) or
 * closing (`model:speech-finish`). Under the e2e fixture the same calls answer
 * from `microphoneFixture.ts`.
 */
const registerSpeech = () => {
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
      current.owner.send('model:speech-lost', { session: current.session });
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
  ipcMain.handle('model:speech-languages', async (_event, locale: unknown) => {
    if (typeof locale !== 'string' || !LOCALE.test(locale)) {
      return invalid('locale');
    }
    // No recogniser under the fixture: a short list, as the helper's looks.
    if (microphoneFixture) {
      return fixtureLanguages(locale);
    }
    return callHelper('speech.languages', { locale });
  });
  ipcMain.handle('model:speech-start', async (event, locale: unknown, other: unknown) => {
    if (typeof locale !== 'string' || !LOCALE.test(locale)) {
      return invalid('locale');
    }
    if (!isSecondLanguage(other)) {
      return invalid('second language');
    }
    sessions += 1;
    const session = sessions;
    const owner = event.sender;
    listening = { owner, session };
    // Closed mid-phrase, the window's own cleanup never runs: main drops it.
    if (!watched.has(owner)) {
      watched.add(owner);
      owner.once('destroyed', () => dropLeftBehind(owner));
    }
    if (microphoneFixture) {
      fixtureListening.start(session, (source, text) => sendWords(session, source, text));
      return { session, sources: ['accurate', 'quick'] };
    }
    const started = (await callHelper('speech.start', { locale, other, session })) as {
      readonly sources?: unknown;
    };
    const sources = Array.isArray(started.sources)
      ? started.sources.filter((source) => source === 'accurate' || source === 'quick')
      : ['accurate'];
    return { session, sources };
  });
  ipcMain.on('model:speech-audio', (event, session: unknown, pcm: unknown) => {
    if (
      !isSession(session) ||
      listening?.session !== session ||
      listening.owner !== event.sender ||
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
  });
  // A reading while listening goes on: the phrase stays the window's.
  ipcMain.handle('model:speech-read', (event, session: unknown) => {
    if (!isSession(session) || listening?.session !== session || listening.owner !== event.sender) {
      return { segments: [] };
    }
    return microphoneFixture
      ? fixtureListening.read(session)
      : callHelper('speech.read', { session });
  });
  ipcMain.on('model:speech-cut', (event, session: unknown, mark: unknown) => {
    if (
      !isSession(session) ||
      listening?.session !== session ||
      listening.owner !== event.sender ||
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
  });
  ipcMain.handle('model:speech-finish', (event, session: unknown) => {
    if (!isSession(session) || !ownedBy(session, event.sender)) {
      return invalid('session');
    }
    if (listening?.session === session) {
      listening = null;
    }
    return microphoneFixture
      ? fixtureListening.finish(session)
      : callHelper('speech.finish', { session });
  });
  ipcMain.handle('model:speech-cancel', async (event, session: unknown) => {
    if (!isSession(session) || !ownedBy(session, event.sender)) {
      return invalid('session');
    }
    if (listening?.session === session) {
      listening = null;
    }
    if (microphoneFixture) {
      fixtureListening.cancel(session);
      return {};
    }
    return callHelper('speech.cancel', { session });
  });
};
