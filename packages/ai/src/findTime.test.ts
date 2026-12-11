import { describe, expect, it } from 'vite-plus/test';
import { normalizeFindTime } from './findTime.ts';

const CONTEXT = { referenceDate: '2026-08-24' };

describe('normalizeFindTime', () => {
  it('passes a full parse through', () => {
    const result = normalizeFindTime(
      {
        daysOfWeek: [1, 2],
        durationMinutes: 90,
        earliestTime: '8:00',
        latestTime: '12:00',
        title: 'focus',
        windowEndDate: '2026-08-30',
        windowStartDate: '2026-08-24',
      },
      CONTEXT,
    );
    expect(result).toEqual({
      constraints: {
        daysOfWeek: [1, 2],
        durationMinutes: 90,
        earliestTime: '08:00',
        latestTime: '12:00',
        windowEndDate: '2026-08-30',
        windowStartDate: '2026-08-24',
      },
      kind: 'parsed',
      title: 'focus',
    });
  });

  it('defaults the window to the coming week', () => {
    const result = normalizeFindTime({ durationMinutes: 60 }, CONTEXT);
    expect(result).toMatchObject({
      constraints: { windowEndDate: '2026-08-30', windowStartDate: '2026-08-24' },
      kind: 'parsed',
    });
  });

  it('rejects a missing or absurd duration', () => {
    expect(normalizeFindTime({}, CONTEXT).kind).toBe('rejected');
    expect(normalizeFindTime({ durationMinutes: 0 }, CONTEXT).kind).toBe('rejected');
    expect(normalizeFindTime({ durationMinutes: 13 * 60 }, CONTEXT).kind).toBe('rejected');
  });

  it('repairs an inverted or fake date window', () => {
    const result = normalizeFindTime(
      { durationMinutes: 60, windowEndDate: '2026-08-20', windowStartDate: '2026-08-24' },
      CONTEXT,
    );
    expect(result).toMatchObject({
      constraints: { windowEndDate: '2026-08-30', windowStartDate: '2026-08-24' },
    });
    const fake = normalizeFindTime({ durationMinutes: 60, windowStartDate: '2026-02-30' }, CONTEXT);
    expect(fake).toMatchObject({ constraints: { windowStartDate: '2026-08-24' } });
  });

  it('rejects an inverted time window and drops invalid weekdays', () => {
    expect(
      normalizeFindTime(
        { durationMinutes: 60, earliestTime: '14:00', latestTime: '09:00' },
        CONTEXT,
      ).kind,
    ).toBe('rejected');
    const result = normalizeFindTime({ daysOfWeek: [0, 3, 9], durationMinutes: 60 }, CONTEXT);
    expect(result).toMatchObject({ constraints: { daysOfWeek: [3] } });
  });

  it('strips placeholder titles', () => {
    const result = normalizeFindTime({ durationMinutes: 60, title: 'unknown' }, CONTEXT);
    expect(result).toMatchObject({ kind: 'parsed' });
    expect((result as { title?: string }).title).toBeUndefined();
  });

  it('searches the length on show where the answer gives none', () => {
    expect(normalizeFindTime({}, { ...CONTEXT, fallbackDurationMinutes: 45 })).toMatchObject({
      constraints: { durationMinutes: 45 },
    });
    expect(
      normalizeFindTime({ durationMinutes: 90 }, { ...CONTEXT, fallbackDurationMinutes: 45 }),
    ).toMatchObject({ constraints: { durationMinutes: 90 } });
  });

  it('reads a timestamp in a date field for its day', () => {
    // Observed: "2026-08-26T08:00:00+01:00" as a window start.
    expect(
      normalizeFindTime(
        { durationMinutes: 60, windowStartDate: '2026-08-26T08:00:00+01:00' },
        CONTEXT,
      ),
    ).toMatchObject({ constraints: { windowStartDate: '2026-08-26' } });
  });
});
