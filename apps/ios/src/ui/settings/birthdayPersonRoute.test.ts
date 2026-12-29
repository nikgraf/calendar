import { describe, expect, it } from 'vite-plus/test';
import { birthdayPersonOfParams, birthdayPersonParams } from './birthdayPersonRoute.ts';

describe('the route to one person’s birthday page', () => {
  it('carries a person there and back, with and without a year', () => {
    for (const person of [
      { day: 16, displayName: 'Mom', month: 3, year: 1961 },
      { day: 29, displayName: 'Ben Okafor', month: 2 },
    ]) {
      expect(birthdayPersonOfParams(birthdayPersonParams(person))).toEqual(person);
    }
  });

  it('carries a stored exception whose date no calendar has, so its page can reset it', () => {
    // The settings file takes any number for an exception's month and day.
    for (const person of [
      { day: 16, displayName: 'Mom', month: 13 },
      { day: 0, displayName: 'Mom', month: 0 },
      { day: 1.5, displayName: 'Mom', month: 3 },
      { day: 40, displayName: 'Mom', month: -2 },
    ]) {
      expect(birthdayPersonOfParams(birthdayPersonParams(person))).toEqual(person);
    }
  });

  it('names nobody without a name, a day and a month that are numbers, or with a year that is none', () => {
    expect(birthdayPersonOfParams({ day: '16', month: '3' })).toBeNull();
    expect(birthdayPersonOfParams({ day: '16', month: '3', name: '' })).toBeNull();
    expect(birthdayPersonOfParams({ month: '3', name: 'Mom' })).toBeNull();
    expect(birthdayPersonOfParams({ day: '', month: '3', name: 'Mom' })).toBeNull();
    expect(birthdayPersonOfParams({ day: '16', month: ' ', name: 'Mom' })).toBeNull();
    expect(birthdayPersonOfParams({ day: 'soon', month: '3', name: 'Mom' })).toBeNull();
    expect(birthdayPersonOfParams({ day: '16', month: 'Infinity', name: 'Mom' })).toBeNull();
    expect(birthdayPersonOfParams({ day: '16', month: '3', name: 'Mom', year: '19.5' })).toBeNull();
    expect(birthdayPersonOfParams({})).toBeNull();
  });
});
