import { createParakeetStore, fixtureParakeetPort } from '@calendar/ai';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

/** The iPhone as the runtime meets it: its languages, its notes, and the recogniser's answer, held until let through. */
const device = vi.hoisted(() => ({
  answer: undefined as ((list: { available: ReadonlyArray<string> }) => void) | undefined,
  notes: new Map<string, string>(),
  preferred: ['sv-SE', 'en-SE'] as ReadonlyArray<string>,
}));

vi.mock('react-native', () => ({
  Settings: { get: (key: string) => (key === 'AppleLanguages' ? device.preferred : undefined) },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(
      _directory: string,
      private readonly name: string,
    ) {}
    create() {
      device.notes.set(this.name, '');
    }
    get exists() {
      return device.notes.has(this.name);
    }
    textSync() {
      return device.notes.get(this.name) ?? '';
    }
    writeSync(text: string) {
      device.notes.set(this.name, text);
    }
  },
  Paths: { document: '/documents' },
}));
vi.mock('./deviceLocale.ts', () => ({ deviceLocale: () => 'en-SE' }));
vi.mock('./backend.ts', () => ({ backendClient: {} }));
vi.mock('./model.ts', () => ({ modelFixture: false }));
vi.mock('../modules/maytide-model-download/index.ts', () => ({
  loadModelDownloadModule: () => undefined,
}));
vi.mock('../modules/maytide-speech/index.ts', () => ({
  loadParakeet: () => undefined,
  loadSpeechModule: () => ({
    languages: () =>
      new Promise<{ available: ReadonlyArray<string> }>((resolve) => {
        device.answer = resolve;
      }),
  }),
}));

const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
};

beforeEach(() => {
  vi.resetModules();
  device.answer = undefined;
  device.notes.clear();
});

it('offers the speech model again once Automatic is known, and at a pick', async () => {
  const { followDictationLanguage } = await import('./parakeetRuntime.ts');
  const { dictationLanguage, dictationLocale } = await import('./dictationLanguages.ts');
  // A store that asks the language as the iPhone's does: the one the recogniser is told.
  const store = createParakeetStore({
    port: fixtureParakeetPort(dictationLocale),
    supported: true,
  });
  await store.boot();
  followDictationLanguage(store);
  await settled();
  // Until the recogniser's languages are known, Automatic is the language the app runs in.
  expect(store.getState().recogniser).toBe('cohere');

  // The recogniser has Swedish, the iPhone's first language, which Parakeet alone knows.
  device.answer?.({ available: ['en-US', 'ja-JP', 'sv-SE'] });
  await settled();
  expect(dictationLocale()).toBe('sv-SE');
  expect(store.getState().recogniser).toBe('parakeet');

  dictationLanguage.set('ja-JP');
  await settled();
  expect(store.getState().recogniser).toBe('cohere');
});
