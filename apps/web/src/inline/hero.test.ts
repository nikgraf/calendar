import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vite-plus/test';
import script from './hero.js?raw';

// Run the homepage's actual inline script with the browser events under test control.
function setup(reduce = false, playLabel = 'Play') {
  const reduced = Object.assign(new EventTarget(), { matches: reduce });
  const root = { dataset: { theme: 'light' } };
  const toggle = Object.assign(new EventTarget(), {
    dataset: { pause: 'Pause', play: playLabel },
    querySelector: () => label,
  });
  const replay = new EventTarget();
  const label = { textContent: '' };
  const controls = {
    dataset: {},
    hidden: true,
    querySelector: (selector: string) => (selector === '[data-play]' ? toggle : replay),
  };
  const fetch = vi.fn(async (src: string) => ({ blob: async () => src, ok: true }));
  const revokeObjectURL = vi.fn();
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    dataset: { dark: 'dark.mp4', light: 'light.mp4' },
    load: () => {
      video.currentTime = 0;
      video.readyState = 0;
    },
    pause: () => {
      video.paused = true;
    },
    paused: true,
    play: vi.fn(async () => {
      video.paused = false;
    }),
    readyState: 0,
    removeAttribute: () => {
      video.src = '';
    },
    seeking: false,
    src: '',
  });
  const animation = { currentTime: 0, pause: vi.fn(), play: vi.fn() };
  const demo = {
    getAnimations: () => [animation],
    querySelector: (selector: string) => (selector === 'video' ? video : controls),
  };
  const document = Object.assign(new EventTarget(), {
    documentElement: root,
    hidden: false,
    querySelector: () => demo,
  });
  let show: (entries: Array<{ isIntersecting: boolean }>) => void;
  let themeChanged: () => void;
  runInNewContext(script, {
    AbortController,
    document,
    fetch,
    IntersectionObserver: class {
      constructor(callback: typeof show) {
        show = callback;
      }
      observe() {}
    },
    matchMedia: () => reduced,
    MutationObserver: class {
      constructor(callback: typeof themeChanged) {
        themeChanged = callback;
      }
      observe() {}
    },
    URL: { createObjectURL: (file: string) => `blob:${file}`, revokeObjectURL },
  });
  return {
    animation,
    controls,
    dark() {
      root.dataset.theme = 'dark';
      themeChanged();
    },
    fetch,
    label,
    light() {
      root.dataset.theme = 'light';
      themeChanged();
    },
    reduced,
    replay,
    revokeObjectURL,
    show: (isIntersecting: boolean) => show([{ isIntersecting }]),
    toggle,
    video,
  };
}

describe('homepage demo', () => {
  it('restores the German play label after pausing', () => {
    const { label, toggle } = setup(true, 'Abspielen');
    toggle.dispatchEvent(new Event('click'));
    expect(label.textContent).toBe('Pause');
    toggle.dispatchEvent(new Event('click'));
    expect(label.textContent).toBe('Abspielen');
  });

  it('waits for visibility and explicit play under reduced motion, then respects pause offscreen', async () => {
    const page = setup(true);
    page.dark();
    page.show(true);
    expect(page.video.src).toBe('');
    expect(page.fetch).not.toHaveBeenCalled();
    expect(page.label.textContent).toBe('Play');
    page.toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(page.video.src).toBe('blob:dark.mp4'));
    expect(page.fetch).toHaveBeenCalledOnce();
    expect(page.video.paused).toBe(false);
    page.toggle.dispatchEvent(new Event('click'));
    page.show(false);
    page.show(true);
    expect(page.video.paused).toBe(true);
  });

  it('keeps both clips seekable without HTTP range support and restores a paused frame', async () => {
    const page = setup();
    expect(page.fetch).not.toHaveBeenCalled();
    expect(page.video.src).toBe('');
    page.show(true);
    await vi.waitFor(() => expect(page.video.src).toBe('blob:light.mp4'));
    page.video.readyState = 4;
    page.video.dispatchEvent(new Event('playing'));
    expect(page.animation.play).toHaveBeenCalledOnce();
    page.video.currentTime = 8.5;
    page.show(false);
    expect(page.video.paused).toBe(true);
    page.video.dispatchEvent(new Event('pause'));
    expect(page.animation.currentTime).toBe(8500);
    expect(page.animation.pause).toHaveBeenCalledOnce();
    page.dark();
    await vi.waitFor(() => expect(page.video.src).toBe('blob:dark.mp4'));
    expect(page.revokeObjectURL).toHaveBeenCalledWith('blob:light.mp4');
    expect(page.video.paused).toBe(true);
    page.video.currentTime = 0;
    page.video.readyState = 4;
    page.video.dispatchEvent(new Event('loadedmetadata'));
    expect(page.video.currentTime).toBe(8.5);
    page.show(true);
    page.replay.dispatchEvent(new Event('click'));
    expect(page.video.currentTime).toBe(0);
    page.video.dispatchEvent(new Event('seeked'));
    expect(page.animation.currentTime).toBe(0);
    page.reduced.matches = true;
    page.reduced.dispatchEvent(new Event('change'));
    expect(page.video.paused).toBe(true);
  });

  it('captures the playing frame before a theme switch unloads the old clip', async () => {
    const page = setup();
    page.show(true);
    await vi.waitFor(() => expect(page.video.paused).toBe(false));
    page.video.readyState = 4;
    page.video.dispatchEvent(new Event('playing'));
    // The browser queues the pause event, but replacing the source resets the clock immediately.
    page.video.currentTime = 6.5;
    page.dark();
    await vi.waitFor(() => expect(page.video.src).toBe('blob:dark.mp4'));
    page.video.dispatchEvent(new Event('loadedmetadata'));
    expect(page.video.currentTime).toBe(6.5);
    expect(page.video.paused).toBe(false);
  });

  it('freezes the last frame during a loop seek instead of jumping to an earlier pause', async () => {
    const page = setup();
    page.show(true);
    await vi.waitFor(() => expect(page.video.paused).toBe(false));
    page.video.readyState = 4;
    page.video.currentTime = 5;
    page.video.dispatchEvent(new Event('playing'));
    // The animation clock runs independently between media events.
    page.animation.currentTime = 12_499;
    page.video.seeking = true;
    page.video.currentTime = 0;
    page.video.readyState = 1;
    page.video.dispatchEvent(new Event('waiting'));
    expect(page.animation.pause).toHaveBeenCalled();
    expect(page.animation.currentTime).toBe(12_499);
    page.video.seeking = false;
    page.video.readyState = 4;
    page.video.dispatchEvent(new Event('seeked'));
    expect(page.animation.currentTime).toBe(0);
    expect(page.animation.play).toHaveBeenCalledTimes(2);
  });

  it('resumes at the loop start if the theme changes during the seek to zero', async () => {
    const page = setup();
    page.show(true);
    await vi.waitFor(() => expect(page.video.paused).toBe(false));
    page.video.readyState = 4;
    page.video.currentTime = 5;
    page.video.dispatchEvent(new Event('playing'));
    page.video.seeking = true;
    page.video.currentTime = 0;
    page.video.readyState = 1;
    page.dark();
    await vi.waitFor(() => expect(page.video.src).toBe('blob:dark.mp4'));
    page.video.seeking = false;
    page.video.dispatchEvent(new Event('loadedmetadata'));
    expect(page.video.currentTime).toBe(0);
  });

  it('ignores a superseded download and honors a pause while loading', async () => {
    const page = setup();
    let finish!: (file: string) => void;
    const previous = new Promise<string>((resolve) => {
      finish = resolve;
    });
    page.fetch.mockResolvedValueOnce({ blob: () => previous, ok: true });
    page.show(true);
    page.dark();
    page.toggle.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(page.video.src).toBe('blob:dark.mp4'));
    finish('light.mp4');
    await previous;
    expect(page.video.src).toBe('blob:dark.mp4');
    expect(page.video.play).not.toHaveBeenCalled();
    page.light();
    await vi.waitFor(() => expect(page.video.src).toBe('blob:light.mp4'));
    expect(page.video.paused).toBe(true);
  });

  it('leaves the opening stills when the selected download fails', async () => {
    const page = setup();
    page.fetch.mockRejectedValueOnce(new Error('offline'));
    page.show(true);
    await vi.waitFor(() => expect(page.controls.hidden).toBe(true));
    expect(page.video.src).toBe('');
    expect(page.video.play).not.toHaveBeenCalled();
  });

  it('does not feed a missing asset page to the video player', async () => {
    const page = setup();
    const blob = vi.fn(async () => 'error page');
    page.fetch.mockResolvedValueOnce({ blob, ok: false });
    page.show(true);
    await vi.waitFor(() => expect(page.controls.hidden).toBe(true));
    expect(blob).not.toHaveBeenCalled();
  });

  it('offers Play when autoplay is denied and falls back to the stills on a media error', async () => {
    const page = setup();
    page.video.play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    page.show(true);
    await vi.waitFor(() => expect(page.label.textContent).toBe('Play'));
    expect(page.controls.hidden).toBe(false);
    page.video.dispatchEvent(new Event('error'));
    expect(page.revokeObjectURL).toHaveBeenCalledWith('blob:light.mp4');
    page.show(true);
    expect(page.video.paused).toBe(true);
    expect(page.controls.hidden).toBe(true);
    expect(page.animation.currentTime).toBe(0);
  });
});
