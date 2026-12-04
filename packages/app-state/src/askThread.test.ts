import { makeFixtureLanguageModel } from '@calendar/ai';
import type { AskAnswer, AskResult, SearchQuery } from '@calendar/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { answerQuestion, type AskInput, askTurnBefore, type AskThreadTurn } from './askThread.ts';

const EMPTY: AskResult = { past: 0, rows: [], upcoming: 0 };

const inputWith = (asked: Array<{ answer: AskAnswer; query: SearchQuery }>): AskInput => ({
  backend: {
    ask: ({ answer, query }) =>
      Effect.sync(() => {
        asked.push({ answer, query });
        return { ...EMPTY, past: 3 };
      }),
  },
  calendars: [],
  model: makeFixtureLanguageModel(),
  taskLists: [],
  timeZone: 'Europe/Vienna',
  today: '2026-12-04',
});

describe('answerQuestion', () => {
  it('plans, runs and words the answer; a follow-up reads the plan before it', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    const input = inputWith(asked);
    const first = await answerQuestion('lunch sarah | last month | count', [], input);
    expect(first).toEqual({
      outcome: {
        answer: 'count',
        kind: 'answered',
        query: { from: '2026-11-01', terms: ['lunch', 'sarah'], to: '2026-11-30' },
        result: { past: 3, rows: [], upcoming: 0 },
        sentence: '3 matches (Nov 1 – Nov 30).',
      },
      plan: { answer: 'count', when: 'last month', words: 'lunch sarah' },
      question: 'lunch sarah | last month | count',
    });
    const next = await answerQuestion('| this year |', [first], input);
    expect(asked.at(-1)).toEqual({
      answer: 'count',
      query: { from: '2026-01-01', terms: ['lunch', 'sarah'], to: '2026-12-31' },
    });
    expect(next.outcome).toMatchObject({ sentence: '3 matches (Jan 1 – Dec 31).' });
  });

  it('runs nothing for words that ask nothing', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    await expect(answerQuestion('nothing at all', [], inputWith(asked))).resolves.toEqual({
      outcome: { kind: 'nothing' },
      question: 'nothing at all',
    });
    expect(asked).toEqual([]);
  });
});

describe('askTurnBefore', () => {
  it('is the latest turn a plan answered', () => {
    const turns: ReadonlyArray<AskThreadTurn> = [
      { outcome: { kind: 'nothing' }, question: 'a' },
      { outcome: { kind: 'nothing' }, plan: { words: 'gym' }, question: 'b' },
      { outcome: { kind: 'nothing' }, question: 'c' },
    ];
    expect(askTurnBefore(turns)).toEqual({ plan: { words: 'gym' }, question: 'b' });
    expect(askTurnBefore([])).toBeUndefined();
  });
});
