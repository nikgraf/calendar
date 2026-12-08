import { type AssistantModelManifest, statusOf } from '@calendar/ai';
import { describe, expect, it, vi } from 'vite-plus/test';
import { assistantCapture } from './assistantCapture.ts';
import {
  createAssistantDownload,
  type ModelFiles,
  type TransferPort,
} from './assistantDownload.ts';

const MANIFEST: AssistantModelManifest = {
  bytes: 1000,
  file: 'assistant.gguf',
  sha256: 'abc123',
  url: 'https://example.com/assistant.gguf',
  version: 'v1',
};

/**
 * A store whose file is here and agreed to, but not checked yet: the
 * check (the file's SHA-256) waits until `check` is called.
 */
const landedStore = ({ running }: { readonly running: boolean }) => {
  let check: (() => void) | undefined;
  let exists = !running;
  let handlers: Parameters<TransferPort['subscribe']>[0] | undefined;
  const files: ModelFiles = {
    destination: 'file:///caches/assistant.gguf',
    exists: () => exists,
    readAnswer: () => ({ answer: 'wifi', version: MANIFEST.version }),
    readVerified: () => undefined,
    remove: () => undefined,
    sha256: () =>
      new Promise((resolve) => {
        check = () => {
          resolve(MANIFEST.sha256);
        };
      }),
    size: () => MANIFEST.bytes,
    writeAnswer: () => undefined,
    writeVerified: () => undefined,
  };
  const transfer: TransferPort = {
    cancel: async () => undefined,
    current: async () =>
      running
        ? { expected: 1000, network: 'wifi', received: 400, state: 'running' }
        : { state: 'none' },
    path: () => ({ constrained: false, expensive: false, satisfied: true }),
    start: async () => ({ network: 'wifi', started: false }),
    subscribe: (next) => {
      handlers = next;
      return () => undefined;
    },
    useNetwork: async () => false,
  };
  const download = createAssistantDownload({
    files,
    manifest: MANIFEST,
    supported: true,
    transfer,
  });
  return {
    check: () => {
      check?.();
    },
    download,
    finish: () => {
      exists = true;
      handlers?.onFinish({ path: files.destination });
    },
  };
};

const captureOf = (download: ReturnType<typeof landedStore>['download']) =>
  assistantCapture({
    download,
    model: { generateJson: async () => ({ events: [] }), status: async () => 'ready' },
    status: () => statusOf(download.getState()),
  });

describe('assistantCapture', () => {
  it('finds a model already on the iPhone when a share comes before the launch looked for it', async () => {
    // Review: a cold launch from the share sheet reads the share before
    // CalendarScreen boots the download, whose state is still "not asked".
    let kind: 'ready' | 'unasked' = 'unasked';
    const boot = vi.fn(async () => {
      kind = 'ready';
    });
    const capture = assistantCapture({
      download: {
        boot,
        getState: () => (kind === 'ready' ? { kind, path: 'file:///assistant.gguf' } : { kind }),
        subscribe: () => () => undefined,
      },
      model: { generateJson: async () => ({ events: [] }), status: async () => 'ready' },
      status: () => (kind === 'ready' ? 'ready' : 'not-ready'),
    });
    await expect(capture.status()).resolves.toBe('ready');
    expect(boot).toHaveBeenCalledOnce();
  });

  it('waits for a launch another caller started, which checks a file that landed meanwhile', async () => {
    // Review round 2: CalendarScreen's boot runs first; a second call
    // returned at once and read "not asked" while the file was checked.
    const { check, download } = landedStore({ running: false });
    void download.boot();
    const status = captureOf(download).status();
    await vi.waitFor(() => {
      expect(download.getState().kind).toBe('verifying');
    });
    check();
    await expect(status).resolves.toBe('ready');
  });

  it('waits out the check of a file that finished downloading while the app was away', async () => {
    const { check, download, finish } = landedStore({ running: true });
    await download.boot();
    expect(download.getState().kind).toBe('downloading');
    finish();
    expect(download.getState().kind).toBe('verifying');
    const status = captureOf(download).status();
    let answered = false;
    void status.then(() => {
      answered = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(answered).toBe(false);
    check();
    await expect(status).resolves.toBe('ready');
  });

  it('asks the Assistant’s model itself', async () => {
    const generateJson = vi.fn(async () => ({ events: [] }));
    const { download } = landedStore({ running: false });
    const capture = assistantCapture({
      download,
      model: { generateJson, status: async () => 'ready' },
      status: () => 'ready',
    });
    const request = { jsonSchema: undefined, prompt: 'Events from a text as JSON.' };
    await capture.generateJson(request);
    expect(generateJson).toHaveBeenCalledWith(request);
  });
});
