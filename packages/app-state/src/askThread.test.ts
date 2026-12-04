import { makeFixtureLanguageModel } from '@calendar/ai';
import type { AskAnswer, AskResult, SearchQuery } from '@calendar/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import {
  answerQuestion,
  askedQuestion,
  type AskInput,
  type AskThreadState,
  askTurnBefore,
  type AskThreadTurn,
  droppedQuestion,
  landAskTurn,
} from './askThread.ts';

const EMPTY: AskResult = { near: [], past: 0, rows: [], upcoming: 0 };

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
        result: { near: [], past: 3, rows: [], upcoming: 0 },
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

  it('asks a follow-up after a refused question about what it could hold', async () => {
    const asked: Array<{ answer: AskAnswer; query: SearchQuery }> = [];
    const input = inputWith(asked);
    const refused = await answerQuestion('gym | since March | count', [], input);
    expect(refused).toMatchObject({
      outcome: { kind: 'failed' },
      plan: { answer: 'count', words: 'gym' },
    });
    expect(asked).toEqual([]);
    await answerQuestion('| this year | count', [refused], input);
    expect(asked).toEqual([
      { answer: 'count', query: { from: '2026-01-01', terms: ['gym'], to: '2026-12-31' } },
    ]);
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

const turn = (question: string): AskThreadTurn => ({ outcome: { kind: 'nothing' }, question });

describe('landAskTurn', () => {
  it('lands a turn in its thread and clears the question on its way', () => {
    const asked: AskThreadState = { id: 1, pending: 'b', turns: [turn('a')] };
    expect(landAskTurn(asked, 1, turn('b'))).toEqual({
      id: 1,
      pending: null,
      turns: [turn('a'), turn('b')],
    });
  });

  it('drops the answer of a thread a new one replaced while it was on its way', () => {
    // "a" asked, then a new thread started with "b" before a's answer came.
    const started: AskThreadState = { id: 2, pending: 'b', turns: [] };
    expect(landAskTurn(started, 1, turn('a'))).toBe(started);
    expect(landAskTurn(started, 2, turn('b'))).toEqual({
      id: 2,
      pending: null,
      turns: [turn('b')],
    });
  });

  it('drops the answer of a dictated phrase let go of, and lands the grown one', () => {
    const before: AskThreadState = { id: 2, pending: null, turns: [turn('a')] };
    // "how many times did I" sent at a pause, then let go of when the words grew.
    const sent = askedQuestion(before, 3, 'how many times did I', false);
    const dropped = droppedQuestion(sent, 4);
    expect(dropped).toEqual({ id: 4, pending: null, turns: [turn('a')] });
    expect(landAskTurn(dropped, 3, turn('how many times did I'))).toBe(dropped);
    const grown = askedQuestion(dropped, 5, 'how many times did I see Marta', false);
    expect(landAskTurn(grown, 3, turn('how many times did I'))).toBe(grown);
    expect(landAskTurn(grown, 5, turn('how many times did I see Marta'))).toEqual({
      id: 5,
      pending: null,
      turns: [turn('a'), turn('how many times did I see Marta')],
    });
  });

  it('starts a new thread without the turns before', () => {
    const before: AskThreadState = { id: 2, pending: null, turns: [turn('a')] };
    expect(askedQuestion(before, 3, 'b', true)).toEqual({ id: 3, pending: 'b', turns: [] });
  });
});
