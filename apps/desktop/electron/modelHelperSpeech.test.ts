import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

interface Sender {
  readonly destroy: () => void;
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly lost: Array<unknown>;
  readonly once: (name: 'destroyed', listener: () => void) => void;
  readonly sent: Array<unknown>;
}

const main = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; params: unknown }>,
  exits: [] as Array<() => void>,
  helperEvents: new Map<string, (body: Record<string, unknown>) => void>(),
}));

vi.mock('electron', () => ({
  systemPreferences: { askForMediaAccess: async () => true },
}));

vi.mock('./helperProcess.ts', () => ({
  callHelper: async (method: string, params: unknown) => {
    main.calls.push({ method, params });
    if (method === 'speech.read') {
      return { mark: 32_000, segments: [{ alternatives: [], text: 'Lunch' }] };
    }
    if (method === 'speech.finish') {
      return { segments: [{ alternatives: [], text: 'Lunch' }] };
    }
    if (method === 'speech.languages') {
      return { available: [] };
    }
    return method === 'speech.start' ? { sources: ['accurate', 'quick'] } : {};
  },
  onHelperEvent: (name: string, listener: (body: Record<string, unknown>) => void) => {
    main.helperEvents.set(name, listener);
    return () => undefined;
  },
  onHelperExit: (listener: () => void) => {
    main.exits.push(listener);
    return () => undefined;
  },
  registerHelperLifecycle: () => undefined,
}));

vi.mock('./modelProvider.ts', () => ({
  getModelProvider: () => undefined,
  providerGenerate: async () => ({}),
  providerStatus: async () => ({}),
  servedModelActive: () => false,
  setModelProvider: async () => ({}),
  testModelProvider: async () => ({}),
}));

let speech: ReturnType<typeof import('./modelHelper.ts').registerSpeech>;
const windows = new Map<number, Sender>();
const sender = (): Sender => {
  const sent: Array<unknown> = [];
  const lost: Array<unknown> = [];
  const closing: Array<() => void> = [];
  let destroyed = false;
  const window: Sender = {
    destroy: () => {
      destroyed = true;
      for (const listener of closing.splice(0)) {
        listener();
      }
    },
    id: windows.size + 1,
    isDestroyed: () => destroyed,
    lost,
    once: (_name, listener) => {
      closing.push(listener);
    },
    sent,
  };
  windows.set(window.id, window);
  return window;
};

const helperSays = (body: Record<string, unknown>) => main.helperEvents.get('speech.words')?.(body);

beforeEach(async () => {
  main.calls.length = 0;
  main.exits.length = 0;
  windows.clear();
  main.helperEvents.clear();
  vi.resetModules();
  const { registerSpeech } = await import('./modelHelper.ts');
  speech = registerSpeech(
    (value, id) => windows.get(id)?.sent.push(value),
    (value, id) => windows.get(id)?.lost.push(value),
  );
});

describe('dictation in main', () => {
  it('starts a phrase on the helper and gives the window its session', async () => {
    const window = sender();
    await expect(speech.start(window, 'en-US', 'auto')).resolves.toEqual({
      session: 1,
      sources: ['accurate', 'quick'],
    });
    expect(main.calls).toEqual([
      { method: 'speech.start', params: { locale: 'en-US', other: 'auto', session: 1 } },
    ]);
    await expect(speech.start(window, 'not a locale!', 'auto')).rejects.toThrow('invalid locale');
  });

  it('passes the second language Settings › Dictation chose, and refuses anything else', async () => {
    const window = sender();
    await speech.start(window, 'en-US', 'off');
    await speech.start(window, 'en-US', 'de-AT');
    expect(main.calls.map((entry) => (entry.params as { other?: unknown }).other)).toEqual([
      'off',
      'de-AT',
    ]);
    await expect(speech.start(window, 'en-US', 'de; rm')).rejects.toThrow(
      'invalid second language',
    );
    await expect(speech.start(window, 'en-US')).rejects.toThrow('invalid second language');
  });

  it('asks the helper for the languages it has', async () => {
    await speech.languages('en-US');
    expect(main.calls).toEqual([{ method: 'speech.languages', params: { locale: 'en-US' } }]);
    await expect(speech.languages('nope!')).rejects.toThrow('invalid locale');
  });

  it('passes the window’s audio on, as base64, and nobody else’s', async () => {
    const window = sender();
    const other = sender();
    await speech.start(window, 'en-US', 'auto');
    main.calls.length = 0;
    speech.audio(window, 1, new Uint8Array([1, 0, 255, 127]));
    speech.audio(other, 1, new Uint8Array([1, 0]));
    speech.audio(window, 2, new Uint8Array([1, 0]));
    speech.audio(window, 1, 'not audio');
    speech.audio(window, 1, new Uint8Array(64_000));
    expect(main.calls).toEqual([
      { method: 'speech.audio', params: { pcmBase64: 'AQD/fw==', session: 1 } },
    ]);
  });

  it('pushes the phrase’s words to the window listening, until it is finished', async () => {
    const window = sender();
    await speech.start(window, 'en-US', 'auto');
    helperSays({ session: 1, source: 'quick', text: 'Lunch' });
    helperSays({ session: 9, source: 'quick', text: 'an older phrase' });
    helperSays({ session: 1, source: 'nobody', text: 'not a recogniser' });
    await expect(speech.finish(window, 1)).resolves.toEqual({
      segments: [{ alternatives: [], text: 'Lunch' }],
    });
    helperSays({ session: 1, source: 'accurate', text: 'Lunch with' });
    speech.audio(window, 1, new Uint8Array([1, 0]));
    expect(window.sent).toEqual([{ session: 1, source: 'quick', text: 'Lunch' }]);
    expect(main.calls.map((entry) => entry.method)).toEqual(['speech.start', 'speech.finish']);
  });

  it('a newer phrase takes the words over; a cancel drops only its own', async () => {
    const first = sender();
    const second = sender();
    await speech.start(first, 'en-US', 'auto');
    await speech.start(second, 'en-US', 'auto');
    await speech.cancel(first, 1);
    helperSays({ session: 2, source: 'quick', text: 'Dinner' });
    expect(first.sent).toEqual([]);
    expect(second.sent).toEqual([{ session: 2, source: 'quick', text: 'Dinner' }]);
    expect(main.calls.at(-1)).toEqual({ method: 'speech.cancel', params: { session: 1 } });
  });

  it('drops the phrase of a window closed mid-phrase', async () => {
    const window = sender();
    await speech.start(window, 'en-US', 'auto');
    window.destroy();
    expect(main.calls.at(-1)).toEqual({ method: 'speech.cancel', params: { session: 1 } });
    helperSays({ session: 1, source: 'quick', text: 'Lunch' });
    expect(window.sent).toEqual([]);
  });

  it('lets only the window listening end its phrase', async () => {
    const window = sender();
    const other = sender();
    await speech.start(window, 'en-US', 'auto');
    await expect(speech.finish(other, 1)).rejects.toThrow('invalid session');
    await expect(speech.cancel(other, 1)).rejects.toThrow('invalid session');
    helperSays({ session: 1, source: 'quick', text: 'Lunch' });
    expect(window.sent).toEqual([{ session: 1, source: 'quick', text: 'Lunch' }]);
    expect(main.calls.map((entry) => entry.method)).toEqual(['speech.start']);
  });

  it('reads the window’s phrase listening on, and lets go of it once it landed', async () => {
    const window = sender();
    const other = sender();
    await speech.start(window, 'en-US', 'auto');
    await expect(speech.read(window, 1)).resolves.toEqual({
      mark: 32_000,
      segments: [{ alternatives: [], text: 'Lunch' }],
    });
    // Another window's, an older phrase's, a mark that is no frame: nothing.
    expect(await speech.read(other, 1)).toEqual({ segments: [] });
    expect(await speech.read(window, 2)).toEqual({ segments: [] });
    speech.cut(other, 1, 32_000);
    speech.cut(window, 1, -1);
    speech.cut(window, 1, 1.5);
    speech.cut(window, 1, 32_000);
    // Still listening: the words keep coming to the window.
    helperSays({ session: 1, source: 'quick', text: 'Lunch make it two' });
    expect(window.sent).toEqual([{ session: 1, source: 'quick', text: 'Lunch make it two' }]);
    expect(main.calls.slice(1)).toEqual([
      { method: 'speech.read', params: { session: 1 } },
      { method: 'speech.cut', params: { mark: 32_000, session: 1 } },
    ]);
  });

  it('tells the window its phrase was lost when the helper exits', async () => {
    const window = sender();
    await speech.start(window, 'en-US', 'auto');
    for (const exit of main.exits) {
      exit();
    }
    expect(window.lost).toEqual([{ session: 1 }]);
    // Gone with it: a new helper's late words or a later finish find nothing here.
    helperSays({ session: 1, source: 'quick', text: 'Lunch' });
    expect(window.sent).toEqual([]);
  });
});
