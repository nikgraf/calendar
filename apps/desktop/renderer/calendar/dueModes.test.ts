import { describe, expect, it } from 'vite-plus/test';
import { dueModeOf, dueModes } from './dueModes.ts';

describe('dueModes', () => {
  it('offers None, Date and Date & time on a reminder that can lose its day', () => {
    expect(dueModes({ canClear: true, dated: true, withTime: true })).toEqual([
      'none',
      'date',
      'time',
    ]);
  });

  it('offers None and Date on a Google task', () => {
    expect(dueModes({ canClear: true, dated: false, withTime: false })).toEqual(['none', 'date']);
  });

  it('leaves None out where the model keeps the day', () => {
    expect(dueModes({ canClear: false, dated: true, withTime: true })).toEqual(['date', 'time']);
    expect(dueModes({ canClear: false, dated: true, withTime: false })).toEqual(['date']);
  });

  it('keeps None on an undated task that cannot change (a read-only reminder), so the chosen mode is offered', () => {
    const modes = dueModes({ canClear: false, dated: false, withTime: true });
    expect(modes).toContain(dueModeOf({ dated: false, timed: false, withTime: true }));
  });
});

describe('dueModeOf', () => {
  it('reads None, Date or Date & time from the form', () => {
    expect(dueModeOf({ dated: false, timed: true, withTime: true })).toBe('none');
    expect(dueModeOf({ dated: true, timed: false, withTime: true })).toBe('date');
    expect(dueModeOf({ dated: true, timed: true, withTime: true })).toBe('time');
  });

  it('ignores a time a Google list keeps for a flip back to Reminders', () => {
    expect(dueModeOf({ dated: true, timed: true, withTime: false })).toBe('date');
  });
});
