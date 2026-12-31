import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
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

describe('the transport the store clients share', () => {
  beforeEach(() => {
    vi.resetModules();
    spawned.length = 0;
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Nothing observes Apple's stores between a helper's exit and the next
  // one's start (the next call, up to a sync interval later): an edit made
  // in Calendar or Contacts meanwhile was announced to nobody, and both are
  // only read again on a change.
  it('counts a helper started again as a change of every store', async () => {
    const { helperTransport } = await import('./helperProcess.ts');
    const transport = helperTransport('CALENDAR_TEST_SWITCH');
    if ('unavailable' in transport) {
      throw new Error(transport.unavailable);
    }
    const changes: Array<string> = [];
    const off = transport.subscribe('calendar.changed', () => changes.push('calendar'));
    transport.subscribe('contacts.changed', () => changes.push('contacts'));

    const first = transport.invoke('calendar.status').catch(() => undefined);
    expect(spawned).toHaveLength(1);
    await turns();
    // The first start is no change: nothing was shown before it.
    expect(changes).toEqual([]);
    spawned[0]!.stdout.write(`${JSON.stringify({ event: 'calendar.changed' })}\n`);
    await turns();
    expect(changes).toEqual(['calendar']);

    spawned[0]!.emit('exit', 1, null);
    await first;
    expect(changes).toEqual(['calendar']);
    // Past the restart backoff, the next call starts a helper again.
    vi.advanceTimersByTime(5000);
    const second = transport.invoke('calendar.status').catch(() => undefined);
    expect(spawned).toHaveLength(2);
    expect(changes).toEqual(['calendar', 'calendar', 'contacts']);

    // A client that stopped listening hears of no further restart.
    off();
    spawned[1]!.emit('exit', 1, null);
    await second;
    vi.advanceTimersByTime(5000);
    void transport.invoke('calendar.status').catch(() => undefined);
    expect(changes).toEqual(['calendar', 'calendar', 'contacts', 'contacts']);
  });
});
