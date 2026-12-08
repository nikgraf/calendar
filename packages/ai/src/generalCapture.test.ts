import { describe, expect, it } from 'vite-plus/test';
import { buildGeneralCapturePrompt } from './generalCapture.ts';

// A Monday; the days below are relative to it.
const TODAY = '2026-12-07';

describe('buildGeneralCapturePrompt', () => {
  it('ends with today, the days and the text', () => {
    const lines = buildGeneralCapturePrompt({ referenceDate: TODAY, text: 'Dinner Friday' }).split(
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
