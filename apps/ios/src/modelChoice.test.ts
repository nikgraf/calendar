import { SERVED_DEFAULTS } from '@calendar/ai';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/** The note on disk and the Keychain, as the mocks below keep them. */
const disk = {
  files: new Map<string, string>(),
  /** Holds a Keychain write's answer back once the item is written, while set. */
  hold: undefined as Promise<void> | undefined,
  keychain: new Map<string, string>(),
};

vi.mock('expo-file-system', () => ({
  File: class {
    readonly uri: string;
    constructor(...parts: Array<string>) {
      this.uri = parts.join('/');
    }
    get exists() {
      return disk.files.has(this.uri);
    }
    create() {
      disk.files.set(this.uri, '');
    }
    textSync() {
      return disk.files.get(this.uri) ?? '';
    }
    writeSync(text: string) {
      disk.files.set(this.uri, text);
    }
  },
  Paths: { document: 'documents' },
}));
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK: 'afterFirstUnlock',
  deleteItemAsync: (key: string) => Promise.resolve(void disk.keychain.delete(key)),
  getItemAsync: (key: string) => Promise.resolve(disk.keychain.get(key) ?? null),
  setItemAsync: async (key: string, value: string) => {
    disk.keychain.set(key, value);
    await disk.hold;
  },
}));

/** The module afresh, as at launch: it keeps the note it read. */
const launch = async () => {
  vi.resetModules();
  return import('./modelChoice.ts');
};

beforeEach(() => {
  disk.files.clear();
  disk.hold = undefined;
  disk.keychain.clear();
});

describe('model choice', () => {
  it('asks the own model on a fresh install and on a note it cannot read', async () => {
    expect((await launch()).modelChoice()).toEqual({
      baseUrl: '',
      hasApiKey: false,
      kind: 'own',
      model: '',
    });
    disk.files.set('documents/model-provider.json', '{"kind":"apple"}');
    expect((await launch()).modelChoice().kind).toBe('own');
  });

  it('keeps a server across launches, starting a new kind from its defaults', async () => {
    const first = await launch();
    await first.setModelChoice({ kind: 'ollama' });
    expect(first.modelChoice()).toMatchObject({
      baseUrl: SERVED_DEFAULTS.ollama.baseUrl,
      kind: 'ollama',
    });
    await first.setModelChoice({ baseUrl: 'http://studio.local:11434/', model: ' gemma4 ' });
    expect((await launch()).modelChoice()).toEqual({
      baseUrl: 'http://studio.local:11434',
      hasApiKey: false,
      kind: 'ollama',
      model: 'gemma4',
    });
  });

  it('sends the key only to the origin it was entered for', async () => {
    const choice = await launch();
    await choice.setModelChoice({ kind: 'openai' });
    await choice.setModelChoice({ apiKey: 'sk-test', baseUrl: 'https://models.example.com/v1' });
    expect(choice.modelChoice().hasApiKey).toBe(true);
    expect(await choice.serverKey('https://models.example.com/v1/chat/completions')).toBe(
      'sk-test',
    );
    expect(await choice.serverKey('https://other.example.com/v1/chat/completions')).toBeUndefined();
    // A path on the same server keeps it; another origin drops it, from the Keychain too.
    await choice.setModelChoice({ baseUrl: 'https://models.example.com/api/v1' });
    expect(choice.modelChoice().hasApiKey).toBe(true);
    await choice.setModelChoice({ baseUrl: 'https://other.example.com/v1' });
    expect(choice.modelChoice().hasApiKey).toBe(false);
    expect(await choice.serverKey('https://models.example.com/v1/models')).toBeUndefined();
    expect(disk.keychain.size).toBe(0);
  });

  it('never hands the key for a new server to the one before, while it is being written', async () => {
    const choice = await launch();
    await choice.setModelChoice({ kind: 'openai' });
    await choice.setModelChoice({ apiKey: 'sk-old', baseUrl: 'https://old.example.com/v1' });
    const held = Promise.withResolvers<void>();
    disk.hold = held.promise;
    const saving = choice.setModelChoice({
      apiKey: 'sk-new',
      baseUrl: 'https://new.example.com/v1',
    });
    await vi.waitFor(() => {
      expect([...disk.keychain.values()].join()).toContain('sk-new');
    });
    // The Keychain holds the new key and the note still names the old server.
    expect(await choice.serverKey('https://old.example.com/v1/models')).toBeUndefined();
    held.resolve();
    await saving;
    expect(await choice.serverKey('https://new.example.com/v1/models')).toBe('sk-new');
    expect(await choice.serverKey('https://old.example.com/v1/models')).toBeUndefined();
  });

  it('drops the key with a switch of kind, and refuses a URL that is not http', async () => {
    const choice = await launch();
    await choice.setModelChoice({ kind: 'openai' });
    await choice.setModelChoice({ apiKey: 'sk-test', baseUrl: 'https://models.example.com/v1' });
    await choice.setModelChoice({ kind: 'own' });
    await choice.setModelChoice({ kind: 'openai' });
    expect(choice.modelChoice().hasApiKey).toBe(false);
    expect(disk.keychain.size).toBe(0);
    await expect(choice.setModelChoice({ baseUrl: 'file:///etc/hosts' })).rejects.toThrow(
      'not an http or https address',
    );
    expect(choice.modelChoice().baseUrl).toBe(SERVED_DEFAULTS.openai.baseUrl);
  });
});
