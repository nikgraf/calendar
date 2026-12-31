import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Effect, Fiber, Stream } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/** The helper processes started, each with what main wrote to it. */
const spawned: Array<
  EventEmitter & { readonly lines: Array<string>; readonly stdout: PassThrough }
> = [];

vi.mock('electron', () => ({ app: { isPackaged: false, on: () => undefined } }));
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: () => true,
}));
vi.mock('node:child_process', () => ({
  spawn: () => {
    const lines: Array<string> = [];
    const child = Object.assign(new EventEmitter(), {
      kill: () => undefined,
      lines,
      stdin: Object.assign(new EventEmitter(), {
        write: (line: string) => {
          lines.push(line);
        },
      }),
      stdout: new PassThrough(),
    });
    spawned.push(child);
    return child;
  },
}));

const turns = async () => {
  for (let turn = 0; turn < 5; turn++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

describe('the Apple Calendar client over the helper', () => {
  beforeEach(() => {
    vi.resetModules();
    spawned.length = 0;
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Nothing observes EventKit between a helper's exit and the next one's
  // start (the next call, up to a sync interval later): an edit made in
  // Calendar meanwhile was announced to nobody, and Apple events are only
  // read again on a change.
  it('counts a helper started again as a change', async () => {
    const { desktopAppleCalendarClient: client } = await import('./appleCalendarClient.ts');
    let changes = 0;
    const watching = Effect.runFork(
      Stream.runForEach(client.changes, () =>
        Effect.sync(() => {
          changes += 1;
        }),
      ),
    );
    await turns();
    const status = Effect.runPromise(Effect.result(client.status));
    expect(spawned).toHaveLength(1);
    await turns();
    // The first start is no change: nothing was shown before it.
    expect(changes).toBe(0);
    spawned[0]!.stdout.write(`${JSON.stringify({ event: 'calendar.changed' })}\n`);
    await turns();
    expect(changes).toBe(1);

    spawned[0]!.emit('exit', 1, null);
    await status;
    await turns();
    expect(changes).toBe(1);
    // Past the restart backoff, the next call starts a helper again.
    vi.advanceTimersByTime(5000);
    void Effect.runPromise(Effect.result(client.status));
    expect(spawned).toHaveLength(2);
    await turns();
    expect(changes).toBe(2);
    await Effect.runPromise(Fiber.interrupt(watching));
  });
});
