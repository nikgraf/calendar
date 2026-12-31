import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import script from './birthdays.js?raw';

function setup(reduce = false, lang = 'en') {
  const reduced = Object.assign(new EventTarget(), { matches: reduce });
  const extra = { hidden: false };
  const shared = { hidden: true };
  const button = Object.assign(new EventTarget(), {
    dataset: { add: lang === 'de' ? 'Erinnerung hinzufügen' : 'Add reminder' },
    hidden: true,
    setAttribute: vi.fn(),
    textContent: lang === 'de' ? 'Standard verwenden' : 'Use defaults',
  });
  const demo = {
    dataset: {},
    querySelector: (selector: string) => {
      if (selector === 'button') {
        return button;
      }
      return selector === 'p' ? shared : extra;
    },
  };
  let show: (entries: Array<{ isIntersecting: boolean }>) => void;
  runInNewContext(script, {
    clearTimeout,
    document: { querySelector: () => demo },
    IntersectionObserver: class {
      constructor(callback: typeof show) {
        show = callback;
      }
      disconnect() {}
      observe(target: typeof shared) {
        expect(target.hidden).toBe(false);
      }
    },
    matchMedia: () => reduced,
    setTimeout,
  });
  const click = () => button.dispatchEvent(new Event('click'));
  const enter = () => show([{ isIntersecting: true }]);
  return { button, click, enter, extra, reduced, shared };
}

describe('birthday reminder demo', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets visitors switch between the two schedules after the extra reminder appears', () => {
    vi.useFakeTimers();
    const { button, click, enter, extra, shared } = setup();
    expect(button.hidden).toBe(false);
    expect(extra.hidden).toBe(true);
    enter();
    vi.runAllTimers();
    expect(extra.hidden).toBe(false);
    expect(shared.hidden).toBe(true);
    expect(button.textContent).toBe('Use defaults');
    click();
    expect(button.setAttribute).toHaveBeenLastCalledWith('aria-expanded', 'false');
    expect(button.textContent).toBe('Add reminder');
    expect(extra.hidden).toBe(true);
    expect(shared.hidden).toBe(false);
    click();
    expect(button.setAttribute).toHaveBeenLastCalledWith('aria-expanded', 'true');
    expect(extra.hidden).toBe(false);
  });

  it('keeps the German labels when toggling the extra reminder', () => {
    const { button, click } = setup(true, 'de');
    click();
    expect(button.textContent).toBe('Erinnerung hinzufügen');
    click();
    expect(button.textContent).toBe('Standard verwenden');
  });

  it('keeps a manual reset even with an automatic addition pending', () => {
    vi.useFakeTimers();
    const { click, enter, extra } = setup();
    enter();
    click();
    click();
    vi.runAllTimers();
    expect(extra.hidden).toBe(true);
  });

  it('shows the finished example immediately with reduced motion or when it changes', () => {
    expect(setup(true).extra.hidden).toBe(false);
    const { extra, reduced } = setup();
    reduced.matches = true;
    reduced.dispatchEvent(new Event('change'));
    expect(extra.hidden).toBe(false);
  });
});
