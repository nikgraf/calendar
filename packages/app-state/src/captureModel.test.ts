import { type LanguageModel, type TextRecognizer, tunedJobs } from '@calendar/ai';
import { describe, expect, it } from 'vite-plus/test';
import {
  applyCaptureEvent,
  captureMissingNote,
  markCaptureRowAdded,
  runCapture,
  type CaptureEvent,
  type CaptureState,
} from './captureModel.ts';

const TIME_ZONE = 'Europe/Vienna';

const modelAnswering = (events: ReadonlyArray<Record<string, unknown>>): LanguageModel => ({
  generateJson: async () => ({ events }),
  status: async () => 'ready',
});

const recognizer: TextRecognizer = { recognizeText: async () => 'Poster text' };

/** A date well ahead of any "today", so nothing is read as last year. */
const ahead = (days: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 400 + days);
  return date.toISOString().slice(0, 10);
};

const eventsOf = async (model: LanguageModel, source = { kind: 'text', text: 'mail' } as const) => {
  const events: Array<CaptureEvent> = [];
  await runCapture(
    { capture: tunedJobs(model).capture, recognizer, timeZone: TIME_ZONE },
    source,
    (event) => events.push(event),
  );
  return events;
};

// `useCaptureModel.start` fires `onSettled` on the terminal event — the
// moment a shared image may be deleted — so every path below must end in
// exactly one, the unavailable model (no OCR ever ran) included.
describe('runCapture', () => {
  it('reports the phases, then a review for several events', async () => {
    const events = await eventsOf(
      modelAnswering([
        { date: ahead(1), title: 'Standup' },
        { date: ahead(2), startTime: '10:00', title: 'Review' },
      ]),
    );
    expect(events.map((event) => event.kind)).toEqual(['phase', 'review']);
    // The text that was read rides along, for the drafts' notes.
    expect(events[1]).toMatchObject({ kind: 'review', missing: undefined, notes: 'mail' });
    expect(events[1]?.kind === 'review' && events[1].drafts.map((d) => d.title)).toEqual([
      'Standup',
      'Review',
    ]);
  });

  it('hands a single event straight to the caller', async () => {
    const events = await eventsOf(modelAnswering([{ date: ahead(1), title: 'Dinner' }]), {
      image: { base64: 'x', kind: 'base64' },
      kind: 'image',
    } as never);
    expect(events.map((event) => event.kind)).toEqual(['phase', 'phase', 'single']);
    // A photo's notes are what text recognition read.
    expect(events.at(-1)).toMatchObject({
      kind: 'single',
      notes: 'Poster text',
      prefill: { title: 'Dinner' },
    });
  });

  it('shows one draft as a review, not as the only event, when some may be missing', async () => {
    // Every piece after the first fails: the one draft found may not be the text's only event.
    let calls = 0;
    const failingLater: LanguageModel = {
      generateJson: async () => {
        calls += 1;
        if (calls > 1) {
          throw new Error('The app left the screen.');
        }
        return { events: [{ date: ahead(1), startTime: '09:00', title: 'Keynote' }] };
      },
      status: async () => 'ready',
    };
    const rows = Array.from(
      { length: 24 },
      (_, index) => `${String(8 + (index % 10))}:00 Talk ${String(index)}`,
    );
    const events = await eventsOf(failingLater, { kind: 'text', text: rows.join('\n') } as never);
    expect(events.at(-1)).toMatchObject({ kind: 'review', missing: 'unread' });
    expect(events.at(-1)?.kind === 'review' && events.at(-1)).toMatchObject({
      drafts: [{ title: 'Keynote' }],
    });
    expect(captureMissingNote('unread')).toBe(
      "Part of the text couldn't be read — some events may be missing.",
    );
    expect(captureMissingNote('capped')).toContain('some may be missing');
  });

  it('turns a rejection into an error, and a missing model into its own end', async () => {
    expect(await eventsOf(modelAnswering([]))).toEqual([
      { kind: 'phase', phase: 'extracting' },
      { kind: 'error', message: 'No dated events were found.' },
    ]);
    const unavailable: LanguageModel = {
      generateJson: async () => ({}),
      status: async () => 'unavailable',
    };
    // The Assistant's model is not here: the caller shows its notice, no OCR ran.
    expect(await eventsOf(unavailable)).toEqual([{ kind: 'unavailable' }]);
  });
});

describe('capture state', () => {
  it('builds rows from a review and marks one added', () => {
    const review = applyCaptureEvent({
      drafts: [
        { date: '2030-01-01', endTime: '01:00', isAllDay: true, startTime: '00:00', title: 'A' },
        { date: '2030-01-02', endTime: '01:00', isAllDay: true, startTime: '00:00', title: 'B' },
      ],
      kind: 'review',
      missing: 'cut',
      notes: 'The mail',
    });
    expect(review).toMatchObject({ kind: 'review', missing: 'cut', notes: 'The mail' });
    const added = markCaptureRowAdded(review, 'capture-1');
    expect(added.kind === 'review' && added.rows.map((row) => row.status)).toEqual([
      'open',
      'added',
    ]);
    expect(markCaptureRowAdded(added, 'nope')).toEqual(added);
  });

  it('maps the other events and leaves non-review states alone', () => {
    expect(applyCaptureEvent({ kind: 'phase', phase: 'reading' })).toEqual({ kind: 'reading' });
    expect(applyCaptureEvent({ kind: 'unavailable' })).toEqual({ kind: 'unavailable' });
    expect(applyCaptureEvent({ kind: 'error', message: 'x' })).toEqual({
      kind: 'error',
      message: 'x',
    });
    const single: CaptureState = applyCaptureEvent({
      kind: 'single',
      notes: 'The mail',
      prefill: {
        date: '2030-01-01',
        endTime: '01:00',
        isAllDay: true,
        startTime: '00:00',
        title: 'A',
      },
    });
    expect(single).toEqual({ kind: 'idle' });
    expect(markCaptureRowAdded(single, 'capture-0')).toEqual(single);
  });
});
