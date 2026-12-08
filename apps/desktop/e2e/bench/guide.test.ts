import { join } from 'node:path';
import { guideSections, type GuideSource } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import { loadAskCases } from './ask.ts';
import { loadCases } from './cases.ts';
import { loadFinderCases } from './finder.ts';

const BENCH_DIR = import.meta.dirname;

const phrases = new Map(loadCases(join(BENCH_DIR, 'cases')).map((each) => [each.id, each]));
const finder = new Map(
  loadFinderCases(join(BENCH_DIR, 'finder.json')).map((each) => [each.id, each]),
);
const ask = new Map(loadAskCases(join(BENCH_DIR, 'ask.json')).map((each) => [each.id, each]));

/** The words a source's case says, and whether it is blind; undefined for no such case. */
const caseWords = (
  source: GuideSource,
): { readonly blind: boolean; readonly lang: string; readonly words: string } | undefined => {
  switch (source.bench) {
    case 'phrase': {
      const found = phrases.get(source.id);
      const input = found?.turns[source.turn ?? 0]?.input;
      return found === undefined || input === undefined || !('text' in input)
        ? undefined
        : { blind: found.blind, lang: found.lang, words: input.text };
    }
    case 'finder': {
      const found = finder.get(source.id);
      return found && { blind: found.blind ?? false, lang: found.lang, words: found.text };
    }
    case 'ask': {
      const found = ask.get(source.id);
      return found && { blind: found.blind ?? false, lang: found.lang, words: found.text };
    }
  }
};

describe("the Assistant's guide", () => {
  // Every example is a typed bench case's words to the letter: the guide
  // shows only what the model was measured on, never words written for it.
  it('shows each example as its open bench case says it', () => {
    for (const device of ['iPhone', 'Mac'] as const) {
      for (const section of guideSections(device)) {
        for (const example of section.examples) {
          const said = caseWords(example.source);
          expect(said, `${example.source.bench}:${example.source.id}`).toEqual({
            blind: false,
            lang: 'en',
            words: example.words,
          });
        }
      }
    }
  });
});
