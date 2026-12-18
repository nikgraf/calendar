import { Effect, Fiber, Schema, Stream } from 'effect';
import { describe, expect, it, vi } from 'vite-plus/test';
import { HostRpcs, ModelProviderView } from '../hostRpcs.ts';
import { attempt, changes, feed } from './host.ts';

describe('desktop host RPC', () => {
  it('only accepts the three privacy choices', () => {
    const rpc = HostRpcs.requests.get('privacySet');
    if (rpc?._tag !== 'privacySet') {
      throw new Error('missing privacySet');
    }
    const decode = Schema.decodeUnknownOption(rpc.payloadSchema);
    for (const choice of ['visible', 'hidden', 'pause10m']) {
      expect(decode({ choice })._tag).toBe('Some');
    }
    expect(decode({ choice: 'pauseForever' })._tag).toBe('None');
  });

  it('carries only the selected audio bytes across a JSON frame', () => {
    const rpc = HostRpcs.requests.get('modelSpeechAudio');
    if (rpc?._tag !== 'modelSpeechAudio') {
      throw new Error('missing audio');
    }
    const pcm = new Uint8Array([99, 0, 255, 1, 128, 42]).subarray(1, 5);
    const frame = Schema.encodeSync(rpc.payloadSchema)({ pcm, session: 7 });
    expect(frame).toEqual({ pcm: 'AP8BgA==', session: 7 });
    expect(Schema.decodeSync(rpc.payloadSchema)(frame)).toEqual({
      pcm,
      session: 7,
    });
  });

  it('leaves credentials out of provider replies', () => {
    const view = {
      baseUrl: 'http://localhost',
      hasApiKey: true,
      kind: 'openai' as const,
      model: 'test',
    };
    const stored = { ...view, apiKey: 'private' };
    expect(Schema.encodeSync(ModelProviderView)(stored)).toEqual(view);
  });

  it('releases the subscription after delivering the first state', async () => {
    const off = vi.fn();
    const subscribe = vi.fn(() => off);
    const result = await Effect.runPromise(Stream.runHead(changes(subscribe, () => false)));
    expect(result).toMatchObject({ _tag: 'Some', value: false });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(off).toHaveBeenCalledOnce();
  });

  it('keeps targeted messages in their window and broadcasts changes to both', async () => {
    const events = feed<string>();
    const first: Array<string> = [];
    const second: Array<string> = [];
    const listen = (id: number, seen: Array<string>) =>
      Effect.runFork(
        Stream.runForEach(
          events.stream(() => 'ready', id),
          (value) =>
            Effect.sync(() => {
              seen.push(value);
            }),
        ),
      );
    const a = listen(1, first);
    const b = listen(2, second);
    try {
      await vi.waitFor(() => expect([first, second]).toEqual([['ready'], ['ready']]));
      events.publish('words', 1);
      events.publish('settings');
      await vi.waitFor(() =>
        expect([first, second]).toEqual([
          ['ready', 'words', 'settings'],
          ['ready', 'settings'],
        ]),
      );
    } finally {
      await Effect.runPromise(Fiber.interrupt(a));
      await Effect.runPromise(Fiber.interrupt(b));
    }
  });

  it('reports both synchronous failures and native rejections through the error channel', async () => {
    for (const run of [
      () => {
        throw new Error('unavailable');
      },
      () => Promise.reject(new Error('unavailable')),
    ]) {
      expect(await Effect.runPromise(Effect.flip(attempt(run)))).toBe('Error: unavailable');
    }
  });
});
