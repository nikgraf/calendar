import type { ModelStatus } from '@calendar/ai';
import { describe, expect, it, vi } from 'vite-plus/test';
import { assistantCapture } from './assistantCapture.ts';

describe('assistantCapture', () => {
  it('finds a model already on the iPhone when a share comes before the launch looked for it', async () => {
    // Review: a cold launch from the share sheet reads the share before
    // CalendarScreen boots the download, whose state is still "not asked".
    let status: ModelStatus = 'not-ready';
    const boot = vi.fn(async () => {
      status = 'ready';
    });
    const capture = assistantCapture({
      boot,
      model: { generateJson: async () => ({ events: [] }), status: async () => 'ready' },
      status: () => status,
    });
    await expect(capture.status()).resolves.toBe('ready');
    expect(boot).toHaveBeenCalledOnce();
  });

  it('asks the Assistant’s model itself', async () => {
    const generateJson = vi.fn(async () => ({ events: [] }));
    const capture = assistantCapture({
      boot: async () => undefined,
      model: { generateJson, status: async () => 'ready' },
      status: () => 'ready',
    });
    const request = { jsonSchema: undefined, prompt: 'Events from a text as JSON.' };
    await capture.generateJson(request);
    expect(generateJson).toHaveBeenCalledWith(request);
  });
});
