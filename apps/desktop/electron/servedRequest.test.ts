import { FIND_TIME_JSON_SCHEMA, strictSchema } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import { ollamaChatRequest, openAiChatRequest, servedAnswer } from './servedRequest.ts';

const FIND_TIME_FIELDS = [
  'daysOfWeek',
  'durationMinutes',
  'earliestTime',
  'latestTime',
  'title',
  'windowEndDate',
  'windowStartDate',
];

describe('what a served model is asked', () => {
  it('on Ollama: the strict schema as format, thinking off, the context per call', () => {
    const request = ollamaChatRequest('gemma4', FIND_TIME_JSON_SCHEMA, 'Phrase: 30 min Friday');
    expect(request).toEqual({
      format: strictSchema(FIND_TIME_JSON_SCHEMA),
      keep_alive: '10m',
      messages: [{ content: 'Phrase: 30 min Friday', role: 'user' }],
      model: 'gemma4',
      options: { num_ctx: 16_384, temperature: 0 },
      stream: false,
      think: false,
    });
    // Every field is written, an optional one as null when the sentence has none.
    expect(request.format).toMatchObject({
      properties: { title: { type: ['string', 'null'] } },
      required: FIND_TIME_FIELDS,
    });
  });

  it('over an OpenAI-compatible endpoint: strict outputs, reasoning effort none', () => {
    expect(openAiChatRequest('gemma4', FIND_TIME_JSON_SCHEMA, 'Phrase: 30 min Friday')).toEqual({
      messages: [{ content: 'Phrase: 30 min Friday', role: 'user' }],
      model: 'gemma4',
      reasoning_effort: 'none',
      response_format: {
        json_schema: { name: 'answer', schema: strictSchema(FIND_TIME_JSON_SCHEMA), strict: true },
        type: 'json_schema',
      },
      temperature: 0,
    });
  });

  it('reads the answer without the nulls the strict schema asked for', () => {
    expect(
      servedAnswer(
        '{"daysOfWeek":[1,2],"durationMinutes":30,"earliestTime":null,"latestTime":null,"title":null,"windowEndDate":null,"windowStartDate":"2026-12-05"}',
      ),
    ).toEqual({ daysOfWeek: [1, 2], durationMinutes: 30, windowStartDate: '2026-12-05' });
  });
});
