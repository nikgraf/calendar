import { describe, expect, it } from 'vite-plus/test';
import { MAX_ANSWER_EVENTS } from './capture.ts';
import { buildTunedPrompt } from './tuned.ts';
import { buildTunedAskPrompt } from './tunedAsk.ts';
import { buildTunedCapturePrompt } from './tunedCapture.ts';
import { buildTunedFinderPrompt } from './tunedFinder.ts';
import { tunedAnswerShape } from './tunedShape.ts';

const referenceDate = '2026-11-25';

describe('tunedAnswerShape', () => {
  it('holds a draft, a find-a-time sentence and a question to one object, whatever its keys', () => {
    const prompts = [
      buildTunedPrompt({ phrase: 'Lunch tomorrow at 1', referenceDate }),
      buildTunedFinderPrompt({ phrase: 'find an hour tomorrow', referenceDate }),
      buildTunedAskPrompt({ question: 'When is my next dentist?' }),
    ];
    for (const prompt of prompts) {
      expect(tunedAnswerShape(prompt)).toEqual({ type: 'object' });
    }
  });

  it('holds a capture answer to a list of events, no longer than an answer may list', () => {
    const prompt = buildTunedCapturePrompt({ referenceDate, text: 'Reading group, Thursday 7pm' });
    expect(tunedAnswerShape(prompt)).toEqual({
      additionalProperties: false,
      properties: {
        events: { items: { type: 'object' }, maxItems: MAX_ANSWER_EVENTS, type: 'array' },
      },
      required: ['events'],
      type: 'object',
    });
  });

  it('holds nothing over a prompt that is none of the model’s jobs', () => {
    expect(tunedAnswerShape('Phrase: Dinner')).toBeUndefined();
    expect(tunedAnswerShape('')).toBeUndefined();
  });
});
