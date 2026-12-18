import { Effect, Fiber, Stream } from 'effect';
import { describe, expect, it, vi } from 'vite-plus/test';

const mac = vi.hoisted(() => ({
  accent: '007AFFFF',
  focusRing: '#0067F47F',
  listeners: new Set<() => void>(),
}));

vi.mock('electron', () => ({
  nativeTheme: {
    off: (_: 'updated', listener: () => void) => mac.listeners.delete(listener),
    on: (_: 'updated', listener: () => void) => mac.listeners.add(listener),
  },
  systemPreferences: {
    getAccentColor: () => mac.accent,
    getColor: () => mac.focusRing,
  },
}));

const { focusRingPair, registerSystemColors } = await import('./systemColors.ts');

describe('the Mac’s colors', () => {
  it('reach a window as CSS colors when it subscribes, again when they change, and no longer once it is gone', async () => {
    const seen: Array<unknown> = [];
    const arrived = async (count: number) =>
      vi.waitFor(() => {
        expect(seen).toHaveLength(count);
      });
    const fiber = Effect.runFork(
      Stream.runForEach(registerSystemColors().onSystemColors(), (colors) =>
        Effect.sync(() => seen.push(colors)),
      ),
    );
    await arrived(1);
    // The accent comes without its `#`; the focus color with it, for one
    // appearance, and the other's is looked up.
    expect(seen).toEqual([
      { accent: '#007AFFFF', focusRing: { dark: '#1AA9FF7F', light: '#0067F47F' } },
    ]);

    // Orange chosen in System Settings: `nativeTheme` says something changed.
    mac.accent = 'F7821BFF';
    mac.focusRing = '#EC70027F';
    expect(mac.listeners.size).toBe(1);
    for (const listener of mac.listeners) {
      listener();
    }
    await arrived(2);
    expect(seen[1]).toEqual({
      accent: '#F7821BFF',
      focusRing: { dark: '#FFB33A7F', light: '#EC70027F' },
    });

    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(mac.listeners.size).toBe(0);
  });
});

describe('the focus color in both appearances', () => {
  const blue = { dark: '#1AA9FF7F', light: '#0067F47F' };

  it('is found from either one, however the hex is cased', () => {
    expect(focusRingPair('#0067F47F')).toEqual(blue);
    expect(focusRingPair('#1AA9FF7F')).toEqual(blue);
    expect(focusRingPair('#1aa9ff7f')).toEqual(blue);
    expect(focusRingPair('#8787877F')).toEqual({ dark: '#C3C3C37F', light: '#8787877F' });
  });

  it('is the reported color twice for an accent the list does not know', () => {
    expect(focusRingPair('#12345680')).toEqual({ dark: '#12345680', light: '#12345680' });
  });
});
