import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vite-plus/test';
import script from './languages.js?raw';
import { aliases, languages } from '../assistantLanguages.ts';
import type { Language } from '../links.ts';

function button() {
  const target = new EventTarget();
  return Object.assign(target, {
    click: () => target.dispatchEvent(new Event('click')),
    focus: vi.fn(),
    textContent: '',
  });
}

function setup(lang: Language = 'en') {
  const children = languages(lang).map(({ label, name }) => ({
    button: button(),
    dataset: { alias: aliases[name], language: name },
    hidden: false,
    replaceChildren(child: ReturnType<typeof button>) {
      this.button = child;
    },
    textContent: label,
  }));
  const list = { children, querySelector: () => children.find((row) => !row.hidden)?.button };
  const search = Object.assign(new EventTarget(), {
    closest: () => ({}),
    focus: vi.fn(),
    value: '',
  });
  const status = {
    dataset:
      lang === 'de'
        ? { empty: 'Keine Treffer', many: 'Treffer', one: 'Treffer' }
        : { empty: 'No match', many: 'matches', one: 'match' },
    textContent: 'All languages',
  };
  const index = {
    hidden: false,
    querySelector: (selector: string) => {
      if (selector === 'input') {
        return search;
      }
      return selector === 'ul' ? list : status;
    },
  };
  const first = { hidden: false };
  const other = { hidden: false };
  const sample = { dataset: { language: 'French' }, hidden: true };
  const info = {
    hidden: false,
    querySelector: (selector: string) => {
      if (selector === '#language-first') {
        return first;
      }
      return selector === '#language-others' ? other : {};
    },
    querySelectorAll: () => [sample],
  };
  const back = { focus: vi.fn(), onclick: () => {} };
  const guide = Object.assign(new EventTarget(), {
    querySelector: (selector: string) => {
      if (selector === '#language-back') {
        return back;
      }
      return selector === '#language-index' ? index : info;
    },
  });
  runInNewContext(script, { document: { createElement: button, querySelector: () => guide } });
  const filter = (query: string) => {
    search.value = query;
    search.dispatchEvent(new Event('input'));
    return children.filter((row) => !row.hidden).map((row) => row.textContent);
  };
  const enter = (isComposing = false, keyCode = 13) =>
    search.dispatchEvent(
      Object.assign(new Event('keydown', { cancelable: true }), {
        isComposing,
        key: 'Enter',
        keyCode,
      }),
    );
  return { back, enter, filter, first, guide, index, info, other, sample, search, status };
}

describe('Assistant language search', () => {
  it('finds all three Chinese varieties by the German or English name', () => {
    const { filter } = setup('de');
    const names = ['Chinesisch (traditionell)', 'Chinesisch (vereinfacht)', 'Kantonesisch'];
    expect(filter('Chinesisch')).toEqual(names);
    expect(filter('Chinese')).toEqual(names);
  });

  it('uses the language key for examples and support while showing German labels', () => {
    const { back, enter, filter, first, sample, status } = setup('de');
    expect(filter('franzosisch')).toEqual(['Französisch']);
    expect(status.textContent).toBe('1 Treffer');
    enter();
    expect(first.hidden).toBe(true);
    expect(sample.hidden).toBe(false);
    back.onclick();
    expect(filter('German')).toEqual(['Deutsch']);
    enter();
    expect(first.hidden).toBe(false);
    expect(sample.hidden).toBe(true);
    back.onclick();
    expect(filter('zzz')).toEqual([]);
    expect(status.textContent).toBe('Keine Treffer');
  });

  it('keeps the list open when Enter is pressed without a search term', () => {
    const { enter, filter, info } = setup();
    enter();
    expect(info.hidden).toBe(true);
    filter('   ');
    enter();
    expect(info.hidden).toBe(true);
  });

  it('matches local names and accents and selects a result only after composition', () => {
    const { back, enter, filter, first, index, info, other, sample, search } = setup();
    expect(filter('bokmal')).toEqual(['Norwegian Bokmål']);
    expect(filter(' français ')).toEqual(['French']);
    expect(enter(true)).toBe(true);
    expect(enter(false, 229)).toBe(true);
    expect(info.hidden).toBe(true);
    // Cancel Enter so it cannot also activate the newly focused Back button.
    expect(enter()).toBe(false);
    expect(index.hidden).toBe(true);
    expect(back.focus).toHaveBeenCalledOnce();
    expect(first.hidden).toBe(true);
    expect(other.hidden).toBe(false);
    expect(sample.hidden).toBe(false);
    back.onclick();
    expect(search.value).toBe(' français ');
    expect(index.hidden).toBe(false);
    expect(filter('deutsch')).toEqual(['German']);
    enter();
    expect(first.hidden).toBe(false);
    expect(other.hidden).toBe(true);
    expect(sample.hidden).toBe(true);
  });

  it('handles an empty result and clears the query on close', () => {
    const { enter, filter, guide, info, search, status } = setup();
    expect(filter('zzz')).toEqual([]);
    enter();
    expect(info.hidden).toBe(true);
    expect(status.textContent).toMatch(/No match/);
    guide.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' }));
    expect(status.textContent).toBe('All languages');
    expect(search.value).toBe('');
  });
});
