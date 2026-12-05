import { CAPTURE_JSON_SCHEMA, strictSchema } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import { ollamaChatRequest, openAiChatRequest, servedAnswer } from './servedRequest.ts';

const EVENT_FIELDS = ['date', 'endTime', 'isAllDay', 'location', 'startTime', 'title'];

describe('what a served model is asked', () => {
  it('on Ollama: the strict schema as format, thinking off, the context per call', () => {
    const request = ollamaChatRequest('gemma4', CAPTURE_JSON_SCHEMA, 'Text:\nDinner at 7');
    expect(request).toEqual({
      format: strictSchema(CAPTURE_JSON_SCHEMA),
      keep_alive: '10m',
      messages: [{ content: 'Text:\nDinner at 7', role: 'user' }],
      model: 'gemma4',
      options: { num_ctx: 16_384, temperature: 0 },
      stream: false,
      think: false,
    });
    // Every field of an event is written, an optional one as null when the text has none.
    expect(request.format).toMatchObject({
      properties: {
        events: { items: { properties: { location: { type: ['string', 'null'] } } } },
      },
    });
    expect(request.format).toMatchObject({
      properties: { events: { items: { required: EVENT_FIELDS } } },
    });
  });

  it('over an OpenAI-compatible endpoint: strict outputs, reasoning effort none', () => {
    expect(openAiChatRequest('gemma4', CAPTURE_JSON_SCHEMA, 'Text:\nDinner at 7')).toEqual({
      messages: [{ content: 'Text:\nDinner at 7', role: 'user' }],
      model: 'gemma4',
      reasoning_effort: 'none',
      response_format: {
        json_schema: { name: 'answer', schema: strictSchema(CAPTURE_JSON_SCHEMA), strict: true },
        type: 'json_schema',
      },
      temperature: 0,
    });
  });

  it('reads the answer without the nulls the strict schema asked for', () => {
    expect(
      servedAnswer(
        '{"events":[{"date":"2026-12-05","endTime":null,"isAllDay":false,"location":null,"startTime":"19:00","title":"Dinner"}]}',
      ),
    ).toEqual({
      events: [{ date: '2026-12-05', isAllDay: false, startTime: '19:00', title: 'Dinner' }],
    });
  });
});
