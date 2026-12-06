import { describe, expect, it } from 'vite-plus/test';
import {
  buildTextIndex,
  type IndexedText,
  markMatches,
  searchWords,
  withinOneEdit,
} from './textIndex.ts';

const ITEMS: ReadonlyArray<IndexedText> = [
  { notes: 'Bring the contract', place: 'Figlmüller, Wollzeile 5', title: 'Lunch with Sarah' },
  { people: ['Sarah Keller', 'sarah.keller@example.com'], title: 'Design review' },
  { title: 'Zahnarzt Dr. Huber' },
  { place: 'Café Prückel', title: 'Mittagessen' },
  { notes: 'lunch after the demo', title: 'Sprint demo' },
];

const positions = (words: ReadonlyArray<string>, exact = false) =>
  [...buildTextIndex(ITEMS).match(words, { exact }).scores.keys()].sort();

describe('searchWords', () => {
  it('folds accents and case and splits on anything not a letter or digit', () => {
    expect(searchWords('Café Prückel, 1010 Wien')).toEqual(['cafe', 'pruckel', '1010', 'wien']);
    expect(searchWords('sarah.keller@example.com')).toEqual(['sarah', 'keller', 'example', 'com']);
  });
});

describe('buildTextIndex', () => {
  it('matches a word as typed, at its start, and inside it from three letters', () => {
    expect(positions(['lunch'])).toEqual([0, 4]);
    expect(positions(['lun'])).toEqual([0, 4]);
    expect(positions(['arzt'])).toEqual([2]);
    // Two letters meet only a word's start: "ab" is in too many words.
    expect(positions(['ar'])).toEqual([]);
  });

  it('needs every word, in any field', () => {
    expect(positions(['lunch', 'contract'])).toEqual([0]);
    expect(positions(['sarah'])).toEqual([0, 1]);
    expect(positions(['keller', 'review'])).toEqual([1]);
    expect(positions(['lunch', 'zahnarzt'])).toEqual([]);
  });

  it('ignores accents and case on both sides', () => {
    expect(positions(['pruckel'])).toEqual([3]);
    expect(positions(['cafe'])).toEqual([3]);
    expect(positions(['figlmuller'])).toEqual([0]);
  });

  it('reads a word that meets nothing as one edit away, and says so', () => {
    const matches = buildTextIndex(ITEMS).match(['lunhc']);
    expect([...matches.scores.keys()].sort()).toEqual([0, 4]);
    expect(matches.near).toEqual([{ read: 'lunch', typed: 'lunhc' }]);
    // Asked exactly, the typo finds nothing.
    expect(positions(['lunhc'], true)).toEqual([]);
    // Short words are never read near: "lumch" is five letters, "lumc" four.
    expect(positions(['lumc'])).toEqual([]);
  });

  it('reads a word near as the one spelling it names, never two', () => {
    const matches = buildTextIndex([
      { title: 'Lunch with Marie' },
      { title: 'Lunch with Marta' },
      { title: 'Coffee with Marta' },
    ]).match(['maria']);
    expect(matches.near).toEqual([{ read: 'marta', typed: 'maria' }]);
    expect([...matches.scores.keys()].sort()).toEqual([1, 2]);
  });

  it('does not read a word near when it meets something as typed', () => {
    const matches = buildTextIndex([{ title: 'Brunch' }, { title: 'Lunch' }]).match(['brunch']);
    expect([...matches.scores.keys()]).toEqual([0]);
    expect(matches.near).toEqual([]);
  });

  it('scores a title over notes and a whole word over its start', () => {
    const { scores } = buildTextIndex(ITEMS).match(['lunch']);
    expect(scores.get(0)).toBeGreaterThan(scores.get(4)!);
    const starts = buildTextIndex([{ title: 'Lunchbox' }, { title: 'Lunch' }]).match(['lunch']);
    expect(starts.scores.get(1)).toBeGreaterThan(starts.scores.get(0)!);
  });

  it('meets a word only at its strongest when asked: whole, else a start, else inside', () => {
    const index = buildTextIndex([
      { title: 'Lunch with Ann' },
      { title: 'Annual review' },
      { title: 'Sprint planning' },
      { title: 'Coffee with Johanna' },
    ]);
    const strongest = (word: string) => [...index.match([word], { strongest: true }).scores.keys()];
    expect([...index.match(['ann']).scores.keys()].sort()).toEqual([0, 1, 2, 3]);
    expect(strongest('ann')).toEqual([0]);
    expect(strongest('annu')).toEqual([1]);
    expect(strongest('ohann').sort()).toEqual([3]);
  });

  it('matches every item with no words', () => {
    expect(positions([])).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('withinOneEdit', () => {
  it('allows one letter changed, added, dropped, or two swapped', () => {
    expect(withinOneEdit('lunch', 'lunch')).toBe(true);
    expect(withinOneEdit('lunhc', 'lunch')).toBe(true);
    expect(withinOneEdit('lunck', 'lunch')).toBe(true);
    expect(withinOneEdit('luch', 'lunch')).toBe(true);
    expect(withinOneEdit('lunchy', 'lunch')).toBe(true);
    expect(withinOneEdit('lnuhc', 'lunch')).toBe(false);
    expect(withinOneEdit('lun', 'lunch')).toBe(false);
  });
});

const marked = (text: string, words: ReadonlyArray<string>) =>
  markMatches(text, words)
    .map((piece) => (piece.marked ? `[${piece.text}]` : piece.text))
    .join('');

describe('markMatches', () => {
  it('marks the letters as written where a word meets them', () => {
    expect(marked('Lunch with Sarah', ['sar'])).toBe('Lunch with [Sar]ah');
    expect(marked('Café Prückel', ['cafe', 'pruck'])).toBe('[Café] [Prück]el');
    expect(marked('Zahnarzt Dr. Huber', ['arzt'])).toBe('Zahn[arzt] Dr. Huber');
  });

  it('marks a short word only at a word start', () => {
    expect(marked('Kabel and Abend', ['ab'])).toBe('Kabel and [Ab]end');
  });

  it('marks nothing without words', () => {
    expect(marked('Lunch', [])).toBe('Lunch');
  });
});
