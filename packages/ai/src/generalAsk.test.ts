import { describe, expect, it } from 'vite-plus/test';
import { buildGeneralAskPrompt } from './generalAsk.ts';

describe('buildGeneralAskPrompt', () => {
  it('spells the job out and ends with the question', () => {
    const lines = buildGeneralAskPrompt({ question: 'when did I last see Anna?' }).split('\n');
    expect(lines[0]).toContain("a person's calendar into a plan");
    expect(lines.at(-1)).toBe('Question: when did I last see Anna?');
    // No date: the code reads the days from the words.
    expect(lines.join('\n')).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
  });

  it('shows a follow-up the question before it and its plan, in the order the model writes it', () => {
    const lines = buildGeneralAskPrompt({
      before: { plan: { answer: 'latest', words: 'anna' }, question: 'when did I last see Anna?' },
      question: 'how often this year?',
    }).split('\n');
    expect(lines.slice(-3)).toEqual([
      'Asked before: when did I last see Anna?',
      'Its plan: {"words":"anna","answer":"latest"}',
      'Follow-up: how often this year?',
    ]);
  });
});
