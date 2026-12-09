import { describe, expect, it } from 'vite-plus/test';
import { buildTunedCapturePrompt } from '@calendar/ai';
import {
  buildCaptureLabelPrompt,
  capturedLabel,
  captureExample,
  captureVoteKey,
  isCurrentLabel,
} from './captureLabel.ts';

// A Monday; the days below are relative to it.
const TODAY = '2026-12-07';

const label = (events: ReadonlyArray<Record<string, unknown>>, text: string) =>
  capturedLabel({ events }, { referenceDate: TODAY, text });

describe('buildCaptureLabelPrompt', () => {
  it('ends with today, the days and the text', () => {
    const lines = buildCaptureLabelPrompt({ referenceDate: TODAY, text: 'Dinner Friday' }).split(
      '\n',
    );
    expect(lines.slice(-4)).toEqual([
      'Today is Monday, 2026-12-07.',
      expect.stringMatching(/^Days: Mon 2026-12-07 \(today\), Tue 2026-12-08, /u),
      'Text:',
      'Dinner Friday',
    ]);
  });
});

describe('capturedLabel', () => {
  it('keeps a listed day whole and writes a later one as its month and day, in the draft order', () => {
    expect(
      JSON.stringify(
        label(
          [
            { date: '2026-12-11', startTime: '19:30', title: 'Dinner' },
            { date: '2027-01-15', location: 'Rotterdam', title: 'Summit' },
          ],
          'Dinner on Friday at 7:30. The summit is on 15 January in Rotterdam.',
        ),
      ),
    ).toBe(
      '{"events":[{"title":"Dinner","date":"2026-12-11","startTime":"19:30"},' +
        '{"title":"Summit","date":"01-15","location":"Rotterdam"}]}',
    );
  });

  it('keeps a day whole where the text gives its year', () => {
    expect(
      label([{ date: '2027-06-05', title: 'Reunion' }], 'Saturday, 5 June 2027')?.events[0]?.[
        'date'
      ],
    ).toBe('2027-06-05');
    // A year the mail's sent line writes is no year of the reunion's: the
    // app moves a whole day that far back on a year, so no label holds it.
    expect(
      label([{ date: '2026-03-14', title: 'Reunion' }], '7 December 2026\nReunion on 14 March'),
    ).toBeUndefined();
  });

  it('writes a last day as its month and day, read from the first', () => {
    expect(
      label(
        [{ date: '2027-02-01', endDate: '2027-02-05', title: 'Ski week' }],
        'Ski week: 1–5 February',
      )?.events[0],
    ).toEqual({ date: '02-01', endDate: '02-05', title: 'Ski week' });
  });

  it('leaves out a last day the end before the start says already', () => {
    expect(
      label(
        [
          {
            date: '2026-12-31',
            endDate: '2027-01-01',
            endTime: '02:00',
            startTime: '21:00',
            title: 'Party',
          },
        ],
        '31 December from 21:00 till 2am',
      )?.events[0],
    ).toEqual({ date: '12-31', endTime: '02:00', startTime: '21:00', title: 'Party' });
  });

  it('keeps the last day of a night longer than the app works out, so the label reads back the same', () => {
    // Review: an end before the start says the next day only for a night of 12 hours at most.
    const text =
      'Night train Vienna – Hamburg, departs 11 December 19:58, arrives 12 December 09:15';
    const train = {
      date: '2026-12-11',
      endDate: '2026-12-12',
      endTime: '09:15',
      startTime: '19:58',
      title: 'Night train to Hamburg',
    };
    const written = label([train], text);
    expect(written?.events[0]).toEqual({
      date: '2026-12-11',
      endDate: '2026-12-12',
      endTime: '09:15',
      startTime: '19:58',
      title: 'Night train to Hamburg',
    });
    const context = { referenceDate: TODAY, text };
    expect(captureVoteKey(written, context)).toEqual(captureVoteKey({ events: [train] }, context));
  });

  it('makes no label of a day the text does not give, or one that reads back as another', () => {
    // "In three weeks": the model would have to count.
    expect(
      label([{ date: '2026-12-28', title: 'Check-up' }], 'Check-up in three weeks'),
    ).toBeUndefined();
    // A month and day this far back reads as next year's: the teacher's day is not the app's.
    expect(
      label([{ date: '2026-09-01', title: 'Course' }], 'Course on 1 September'),
    ).toBeUndefined();
    expect(label([{ date: '12/11', title: 'Dinner' }], 'Dinner on 12/11')).toBeUndefined();
    expect(
      label([{ date: '2026-12-11', startTime: '7:30pm', title: 'Dinner' }], 'Friday'),
    ).toBeUndefined();
  });

  it('keeps a text with no event, and makes no label of an answer that lists none', () => {
    expect(label([], 'Opening hours: Mon–Fri 8–18')).toEqual({ events: [] });
    expect(capturedLabel({ title: 'Dinner' }, { referenceDate: TODAY, text: 'x' })).toBeUndefined();
  });
});

describe('captureVoteKey', () => {
  const text = 'Dinner at Café Mira on Friday at 7:30, and the summit on 15 January.';
  const key = (events: ReadonlyArray<Record<string, unknown>>) =>
    captureVoteKey({ events }, { referenceDate: TODAY, text });

  it('compares answers on the drafts the app makes of them, whatever the titles', () => {
    const one = key([
      { date: '2026-12-11', location: 'Café Mira', startTime: '19:30', title: 'Dinner' },
      { date: '2027-01-15', title: 'Summit' },
    ]);
    expect(
      key([
        { date: '2027-01-15', title: 'The summit' },
        { date: '2026-12-11', location: 'Café Mira', startTime: '19:30', title: 'Dinner at Mira' },
      ]),
    ).toEqual(one);
    expect(one).toEqual({
      count: 2,
      days: [
        ['2026-12-11', null],
        ['2027-01-15', null],
      ],
      places: ['Café Mira', null],
      times: [['19:30', '20:30'], null],
    });
    expect(key([{ date: '2026-12-11', startTime: '19:00', title: 'Dinner' }])).not.toEqual(one);
  });

  it('sets an answer that lists no events apart from one that finds none', () => {
    expect(captureVoteKey({ answer: 'none' }, { referenceDate: TODAY, text })).toEqual({
      count: 'none',
    });
    expect(key([])).toMatchObject({ count: 0 });
  });
});

describe('captureExample', () => {
  it('is the prompt the app sends and the label written as the text says the day', () => {
    const text = 'The summit is on 15 January in Rotterdam.';
    expect(
      captureExample({
        answer: { events: [{ date: '2027-01-15', location: 'Rotterdam', title: 'Summit' }] },
        referenceDate: TODAY,
        text,
      }),
    ).toEqual({
      messages: [
        { content: buildTunedCapturePrompt({ referenceDate: TODAY, text }), role: 'user' },
        {
          content: '{"events":[{"title":"Summit","date":"01-15","location":"Rotterdam"}]}',
          role: 'assistant',
        },
      ],
    });
    expect(captureExample({ answer: { found: [] }, referenceDate: TODAY, text })).toBeUndefined();
  });
});

describe('isCurrentLabel', () => {
  it('keeps a label while its text is still the prompt the app asks', () => {
    expect(isCurrentLabel({ text: 'Lunch Friday at 12' }, ['Lunch Friday at 12'])).toBe(true);
    expect(isCurrentLabel({ piece: 1, text: 'b' }, ['a', 'b'])).toBe(true);
  });

  it('leaves a label behind once the cut asks another prompt', () => {
    // Labelled whole, now cut into pieces.
    expect(isCurrentLabel({ text: 'a\nb' }, ['a', 'b'])).toBe(false);
    // The piece at its index now holds other rows, or there is no such piece.
    expect(isCurrentLabel({ piece: 1, text: 'b' }, ['a', 'b and c'])).toBe(false);
    expect(isCurrentLabel({ piece: 2, text: 'c' }, ['a', 'b'])).toBe(false);
    // Labelled a piece at a time, now read whole.
    expect(isCurrentLabel({ piece: 0, text: 'a' }, ['a\nb'])).toBe(false);
  });
});
