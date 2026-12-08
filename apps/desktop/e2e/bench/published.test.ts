import { describe, expect, it } from 'vite-plus/test';
import { publishedReport } from './published.ts';

const open = { id: 'open-case', ok: false, tags: ['de'], turns: [{ got: 'x' }] };

describe('publishedReport', () => {
  it('keeps a blind phrase case whether it passed, and an open case whole', () => {
    expect(
      publishedReport({
        cases: [open, { blind: true, id: 'blind-case', ok: true, tags: ['en'], turns: [] }],
        sha: 'abc',
      }),
    ).toEqual({ cases: [open, { blind: true, ok: true }], sha: 'abc' });
  });

  it('keeps a blind finder case whether each arm passed', () => {
    expect(
      publishedReport({
        cases: [
          {
            answer: { title: 'Focus' },
            arms: {
              raw: { failed: ['title'], got: { title: 'Focus' } },
              rules: { failed: [], got: {} },
            },
            blind: true,
            id: 'finder-blind',
            text: 'find 90 minutes',
          },
        ],
      }),
    ).toEqual({ cases: [{ arms: { raw: { ok: false }, rules: { ok: true } }, blind: true }] });
  });

  it('keeps a blind capture case whether every event was right and nothing made up', () => {
    const capture = {
      answer: {},
      blind: true,
      events: [{ failed: [], got: 'Dinner' }],
      id: 'capture-blind',
      madeUp: [],
      prompt: 'Events from a text as JSON.',
      text: 'Dinner Friday at 7',
      unread: false,
    };
    expect(publishedReport({ cases: [capture] })).toEqual({ cases: [{ blind: true, ok: true }] });
    expect(publishedReport({ cases: [{ ...capture, madeUp: ['Lunch'] }] })).toEqual({
      cases: [{ blind: true, ok: false }],
    });
  });

  it('keeps a blind ask case whether no part failed', () => {
    expect(
      publishedReport({
        cases: [
          { blind: true, failed: ['when'], got: {}, id: 'ask-blind', text: 'When did I last…' },
        ],
      }),
    ).toEqual({ cases: [{ blind: true, ok: false }] });
  });

  it('leaves what is no report as it is', () => {
    expect(publishedReport({ model: 'v6' })).toEqual({ model: 'v6' });
    expect(publishedReport('text')).toBe('text');
  });
});
