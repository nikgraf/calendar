import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vite-plus/test';
import script from './hero.js?raw';

// Run the homepage's actual inline script with the browser events under test control.
function setup(reduce = false) {
  const reduced = Object.assign(new EventTarget(), { matches: reduce });
  const root = { dataset: { theme: 'light' } };
  const toggle = Object.assign(new EventTarget(), { querySelector: () => label });
  const replay = new EventTarget();
  const label = { textContent: '' };
  const controls = {
    dataset: {},
    hidden: true,
    querySelector: (selector: string) => (selector === '[data-play]' ? toggle : replay),
  };
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    dataset: { dark: 'dark.mp4', light: 'light.mp4' },
    getAttribute: () => video.src,
    hasAttribute: () => !!video.src,
    pause: () => {
      video.paused = true;
    },
    paused: true,
    play: vi.fn(async () => {
      video.paused = false;
    }),
    readyState: 0,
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
    document,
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
  });
  return {
    animation,
    controls,
    dark() {
      root.dataset.theme = 'dark';
      themeChanged();
    },
    label,
    reduced,
    replay,
    show: (isIntersecting: boolean) => show([{ isIntersecting }]),
    toggle,
    video,
  };
}

describe('homepage demo', () => {
  it('waits for visibility and explicit play under reduced motion, then respects pause offscreen', () => {
    const page = setup(true);
    page.dark();
    page.show(true);
    expect(page.video.src).toBe('');
    expect(page.label.textContent).toBe('Play');
    page.toggle.dispatchEvent(new Event('click'));
    expect(page.video.src).toBe('dark.mp4');
    expect(page.video.paused).toBe(false);
    page.toggle.dispatchEvent(new Event('click'));
    page.show(false);
    page.show(true);
    expect(page.video.paused).toBe(true);
  });

  it('starts on screen, freezes both devices on pause and replays from the opening frame', () => {
    const page = setup();
    expect(page.video.src).toBe('');
    page.show(true);
    expect(page.video.src).toBe('light.mp4');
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
    page.video.currentTime = 0;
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

  it('offers Play when autoplay is denied and falls back to the stills on a media error', async () => {
    const page = setup();
    page.video.play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    page.show(true);
    await vi.waitFor(() => expect(page.label.textContent).toBe('Play'));
    expect(page.controls.hidden).toBe(false);
    page.video.dispatchEvent(new Event('error'));
    page.show(true);
    expect(page.video.paused).toBe(true);
    expect(page.controls.hidden).toBe(true);
    expect(page.animation.currentTime).toBe(0);
  });
});
