import { describe, expect, it } from 'vite-plus/test';
import { agreedAnswer } from './votes.ts';

const pickUp = {
  date: '2026-11-26',
  endTime: '18:30',
  kind: 'event',
  location: 'Praterstern',
  startTime: '17:30',
  title: 'Pick up David',
};

describe('agreedAnswer', () => {
  it('takes the answer two of three give, wherever it stands', () => {
    const morning = { ...pickUp, endTime: '06:30', startTime: '05:30' };
    expect(agreedAnswer([pickUp, pickUp, morning])).toEqual({ agreed: 2, index: 0 });
    expect(agreedAnswer([morning, pickUp, pickUp])).toEqual({ agreed: 2, index: 1 });
    expect(agreedAnswer([pickUp, morning, pickUp])).toEqual({ agreed: 2, index: 0 });
  });

  it('reads the same answer written in another order of keys as the same', () => {
    const reordered = Object.fromEntries(Object.entries(pickUp).toReversed());
    expect(agreedAnswer([{ ...pickUp, title: 'David' }, pickUp, reordered])).toEqual({
      agreed: 2,
      index: 1,
    });
  });

  it('takes the answer nearest the others where no two are the same', () => {
    // The last shares its times with the second and its title and place with the first.
    const morning = { ...pickUp, endTime: '06:30', startTime: '05:30' };
    const renamed = { ...pickUp, location: 'Praterstern station', title: 'David abholen' };
    expect(agreedAnswer([morning, renamed, pickUp])).toEqual({ agreed: 1, index: 2 });
  });

  it('counts a part two answers both leave out as agreed', () => {
    const { location: _none, ...nowhere } = pickUp;
    expect(agreedAnswer([pickUp, nowhere, nowhere])).toEqual({ agreed: 2, index: 1 });
  });

  it('takes the first of answers that are all apart, the one there is, and none of none', () => {
    expect(agreedAnswer([{ title: 'a' }, { title: 'b' }, { title: 'c' }])).toEqual({
      agreed: 1,
      index: 0,
    });
    expect(agreedAnswer([pickUp])).toEqual({ agreed: 1, index: 0 });
    expect(
      agreedAnswer([{ nothingToSchedule: true }, pickUp, { nothingToSchedule: true }]),
    ).toEqual({ agreed: 2, index: 0 });
    expect(agreedAnswer([])).toBeUndefined();
  });
});
