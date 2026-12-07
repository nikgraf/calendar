import { describe, expect, it } from 'vite-plus/test';
import { buildCaptureLabelPrompt, capturedLabel } from './captureLabel.ts';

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
