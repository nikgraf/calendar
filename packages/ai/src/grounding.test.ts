import { FINDER_BOUNDS } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { isRenamePhrase, namedWeekdays, periodOf, periodTimes, quantityOf } from './grounding.ts';

describe('periodOf', () => {
  it('names the meal or part of the day, meals first', () => {
    expect(periodOf('Dinner with Teo')).toBe('dinner');
    expect(periodOf('dinner tonight')).toBe('dinner');
    expect(periodOf('Abendessen mit Teo')).toBe('dinner');
    expect(periodOf('heute abend Kino')).toBe('evening');
    expect(periodOf('Mittagessen')).toBe('lunch');
    expect(periodOf('Frühstück mit Anna')).toBe('breakfast');
    expect(periodOf('lunchtime run')).toBe('lunch');
    expect(periodOf('drinks after work')).toBe('evening');
    expect(periodOf('Standup every weekday morning')).toBe('morning');
    expect(periodOf('movie night')).toBe('night');
    expect(periodOf('Call with Anna')).toBeUndefined();
    // German "morgen" is tomorrow as often as morning.
    expect(periodOf('Zahnarzt morgen')).toBeUndefined();
  });

  it('shares the finder presets for the parts of the day', () => {
    for (const [period, preset] of [
      ['morning', 'mornings'],
      ['afternoon', 'afternoons'],
      ['evening', 'evenings'],
    ] as const) {
      const { earliestTime, latestTime } = periodTimes(period);
      expect(FINDER_BOUNDS.find((option) => option.value === preset)?.times).toEqual({
        earliestTime,
        latestTime,
      });
    }
  });
});

describe('namedWeekdays', () => {
  it('lists the weekdays named, in week order, in English and German', () => {
    expect(namedWeekdays('Wednesdays and Mondays')).toEqual([1, 3]);
    expect(namedWeekdays('Montagabend oder Freitag')).toEqual([1, 5]);
    expect(namedWeekdays('Standup every weekday morning')).toEqual([]);
  });
});

describe('quantityOf', () => {
  it('reads digits, number words, compounds and an article for one', () => {
    expect(quantityOf('90')).toBe(90);
    expect(quantityOf('1,5')).toBe(1.5);
    expect(quantityOf('thirty')).toBe(30);
    expect(quantityOf('twenty-five')).toBe(25);
    expect(quantityOf('funfundzwanzig')).toBe(25);
    expect(quantityOf('an')).toBe(1);
  });
});

describe('isRenamePhrase', () => {
  it('knows a new name from words that move the event', () => {
    expect(isRenamePhrase('call it team dinner')).toBe(true);
    expect(isRenamePhrase('nenn es Teamessen')).toBe(true);
    expect(isRenamePhrase('dinner on Friday instead')).toBe(false);
  });
});
