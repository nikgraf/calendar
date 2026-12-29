import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vite-plus/test';
import script from './beta.js?raw';

const release = 'https://github.com/nikgraf/calendar/releases/tag/beta';

function setup() {
  const assign = vi.fn();
  const fetch = vi.fn(async () => ({ json: async (): Promise<unknown> => ({}), ok: true }));
  const link = Object.assign(new EventTarget(), {
    removeAttribute: vi.fn(),
    setAttribute: vi.fn(),
  });
  runInNewContext(script, {
    AbortSignal,
    document: {
      querySelectorAll: (selector: string) => (selector === `a[href="${release}"]` ? [link] : []),
    },
    fetch,
    location: { assign },
  });
  return {
    assign,
    click(metaKey = false) {
      const event = Object.assign(new Event('click', { cancelable: true }), { button: 0, metaKey });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    },
    fetch,
    link,
  };
}

describe('Mac beta download', () => {
  it('only looks up a ZIP on a regular click and picks the newest uploaded Apple silicon beta', async () => {
    const page = setup();
    const latest = 'Maytide-Beta-0.2.0-beta.100-arm64.zip';
    const assets = [
      { name: 'Maytide-Beta-0.2.0-beta.99-arm64.zip', state: 'uploaded' },
      { name: latest, state: 'uploaded' },
      { name: 'Maytide-Beta-0.2.0-beta.101-arm64.zip', state: 'starter' },
      { name: 'Maytide-Beta-0.2.0-beta.101-x64.zip', state: 'uploaded' },
      { name: 'Maytide-Beta-0.1.0-beta.555-arm64.zip', state: 'uploaded' },
      { name: 'RELEASES.json', state: 'uploaded' },
    ];
    page.fetch.mockResolvedValue({ json: async () => ({ assets }), ok: true });
    expect(page.click(true)).toBe(false);
    expect(page.fetch).not.toHaveBeenCalled();
    expect(page.click()).toBe(true);
    expect(page.click()).toBe(true);
    expect(page.fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.github.com/repos/nikgraf/calendar/releases/tags/beta',
      { signal: expect.any(AbortSignal) },
    );
    expect(page.link.setAttribute).toHaveBeenCalledWith('aria-busy', 'true');
    await vi.waitFor(() =>
      expect(page.assign).toHaveBeenCalledExactlyOnceWith(
        `https://github.com/nikgraf/calendar/releases/download/beta/${latest}`,
      ),
    );
    expect(page.link.removeAttribute).toHaveBeenCalledWith('aria-busy');
  });

  it('opens the release page if GitHub is unreachable, rejects the request or has no beta ZIP', async () => {
    const page = setup();
    const asset = { name: 'Maytide-Beta-1.0.0-beta.2-arm64.zip', state: 'uploaded' };
    page.fetch
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ json: async () => ({ assets: [asset] }), ok: false })
      .mockResolvedValueOnce({ json: async () => ({ assets: [] }), ok: true });
    for (const count of [1, 2, 3]) {
      page.click();
      await vi.waitFor(() => expect(page.assign).toHaveBeenCalledTimes(count));
      expect(page.assign).toHaveBeenLastCalledWith(release);
    }
  });
});
