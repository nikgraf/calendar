import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/** The iPhone as the store meets it: its languages, the app's own, and the module's answer. */
const device = vi.hoisted(() => ({
  /** How the module answers when asked for its languages; undefined: a binary that cannot list them. */
  answer: undefined as (() => Promise<{ available: ReadonlyArray<string> }>) | undefined,
  asked: [] as Array<string>,
  /** The language the app runs in. */
  locale: 'en-US',
  /** `AppleLanguages` as iOS keeps it. */
  preferred: undefined as unknown,
}));

vi.mock('react-native', () => ({
  Settings: { get: (key: string) => (key === 'AppleLanguages' ? device.preferred : undefined) },
}));
vi.mock('./deviceLocale.ts', () => ({ deviceLocale: () => device.locale }));
vi.mock('../modules/maytide-speech/index.ts', () => ({
  loadSpeechModule: () =>
    device.answer === undefined
      ? {}
      : {
          languages: (locale: string) => {
            device.asked.push(locale);
            return device.answer?.();
          },
        },
}));

/** The store afresh: what it learned lasts for the app's run. */
const load = async () => {
  vi.resetModules();
  return import('./automaticLanguage.ts');
};

const RECOGNISER = ['de-AT', 'de-DE', 'en-GB', 'en-US', 'fr-FR'];

beforeEach(() => {
  device.answer = async () => ({ available: RECOGNISER });
  device.asked.length = 0;
  device.locale = 'en-US';
  device.preferred = undefined;
});

describe('preferredLanguages', () => {
  it('reads the list iOS keeps, and nothing from anything else', async () => {
    const { preferredLanguages } = await load();
    expect(preferredLanguages(['sv-SE', 'en-SE'])).toEqual(['sv-SE', 'en-SE']);
    expect(preferredLanguages(['de', '', 7, null, 'en-DE'])).toEqual(['de', 'en-DE']);
    for (const stored of [undefined, null, 'de-DE', { 0: 'de-DE' }, []]) {
      expect(preferredLanguages(stored)).toEqual([]);
    }
  });
});

describe('automaticLanguage', () => {
  it('is the iPhone’s language, not the one the app runs in, once the recogniser’s are known', async () => {
    device.preferred = ['de-DE'];
    device.locale = 'en-DE';
    const { automaticLanguage } = await load();
    expect(automaticLanguage.get()).toBeUndefined();
    await expect(automaticLanguage.load()).resolves.toBe('de-DE');
    expect(automaticLanguage.get()).toBe('de-DE');
  });

  it('is the language the app runs in on an iPhone whose languages the recogniser lacks', async () => {
    device.preferred = ['sv-SE'];
    device.locale = 'en-SE';
    const { automaticLanguage } = await load();
    await expect(automaticLanguage.load()).resolves.toBe('en-SE');
  });

  it('tells a subscriber once it is known, and asks the module once for all of them', async () => {
    device.preferred = ['de-AT', 'en-AT'];
    device.locale = 'en-AT';
    let answer: ((value: { available: ReadonlyArray<string> }) => void) | undefined;
    device.answer = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const { automaticLanguage } = await load();
    const told: Array<string | undefined> = [];
    const leave = automaticLanguage.subscribe(() => told.push(automaticLanguage.get()));
    const gone: Array<string | undefined> = [];
    automaticLanguage.subscribe(() => gone.push(automaticLanguage.get()))();
    const loading = automaticLanguage.load();
    expect(automaticLanguage.get()).toBeUndefined();
    expect(told).toEqual([]);
    answer?.({ available: RECOGNISER });
    await expect(loading).resolves.toBe('de-AT');
    expect(told).toEqual(['de-AT']);
    // One that left before the answer hears nothing.
    expect(gone).toEqual([]);
    leave();
    // Known for the app's whole run: nobody asks again.
    automaticLanguage.subscribe(() => undefined);
    await automaticLanguage.load();
    expect(device.asked).toEqual(['en-AT']);
  });

  it('is the language the app runs in on a binary that cannot list languages', async () => {
    device.answer = undefined;
    device.preferred = ['de-DE'];
    device.locale = 'en-DE';
    const { automaticLanguage } = await load();
    const told: Array<string | undefined> = [];
    automaticLanguage.subscribe(() => told.push(automaticLanguage.get()));
    // Known at once: a page that subscribed is never left without a language.
    expect(told).toEqual(['en-DE']);
    await expect(automaticLanguage.load()).resolves.toBe('en-DE');
  });

  it('is the language the app runs in when the module’s answer fails, and is not left unknown', async () => {
    device.answer = () => Promise.reject(new Error('bridge gone'));
    device.preferred = ['de-DE'];
    device.locale = 'en-DE';
    const { automaticLanguage } = await load();
    const told: Array<string | undefined> = [];
    automaticLanguage.subscribe(() => told.push(automaticLanguage.get()));
    await expect(automaticLanguage.load()).resolves.toBe('en-DE');
    expect(told).toEqual(['en-DE']);
    expect(automaticLanguage.get()).toBe('en-DE');
  });
});
