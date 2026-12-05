import { describe, expect, it } from 'vite-plus/test';
import { countNames, namesStartedBy } from './names.ts';

const PEOPLE = countNames([
  { label: 'Sarah Keller', value: 'sarah.keller@example.com' },
  { label: 'Sarah Keller', value: 'sarah.keller@example.com' },
  { label: 'sarah.keller@example.com', value: 'Sarah.Keller@example.com' },
  { label: 'Sarah Lindqvist', value: 'sarah.l@example.com' },
  { label: 'Tom Berger', value: 'tom@example.com' },
]);

describe('countNames', () => {
  it('counts one entry per value, named by the label seen most', () => {
    const sarah = PEOPLE.find((entry) => entry.value === 'sarah.keller@example.com');
    expect(sarah).toMatchObject({ count: 3, label: 'Sarah Keller' });
    expect(PEOPLE).toHaveLength(3);
  });
});

const labels = (terms: ReadonlyArray<string>) => {
  const found = namesStartedBy(PEOPLE, terms, 3);
  return found && { labels: found.names.map((entry) => entry.label), words: found.words };
};

describe('namesStartedBy', () => {
  it('offers the names the last word starts, the most used first', () => {
    expect(labels(['sar'])).toEqual({ labels: ['Sarah Keller', 'Sarah Lindqvist'], words: 1 });
  });

  it('takes the longest run of last words that starts a name', () => {
    expect(labels(['lunch', 'sarah', 'kel'])).toEqual({ labels: ['Sarah Keller'], words: 2 });
  });

  it('reads the words of an address too', () => {
    expect(labels(['berger'])).toEqual({ labels: ['Tom Berger'], words: 1 });
    expect(labels(['tom@'])).toEqual({ labels: ['Tom Berger'], words: 1 });
  });

  it('offers nothing for one letter, or a word no name starts', () => {
    expect(labels(['s'])).toBeUndefined();
    expect(labels(['lunch'])).toBeUndefined();
    expect(labels([])).toBeUndefined();
  });
});
