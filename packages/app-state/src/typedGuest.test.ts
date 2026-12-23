import { describe, expect, it } from 'vite-plus/test';
import { typedGuest, unfinishedGuest, withTypedGuest } from './typedGuest.ts';

describe('typedGuest', () => {
  it('reads a whole address, spaces and a closing comma aside', () => {
    expect(typedGuest(' anna@example.com ')).toEqual({ email: 'anna@example.com' });
    expect(typedGuest('anna@example.com,')).toEqual({ email: 'anna@example.com' });
    expect(typedGuest('anna@example.com , ')).toEqual({ email: 'anna@example.com' });
  });

  it('is nobody for a name, half an address or nothing', () => {
    for (const text of ['', ',', 'Anna', 'anna@', 'anna@example']) {
      expect(typedGuest(text)).toBeUndefined();
    }
  });
});

describe('unfinishedGuest', () => {
  it('keeps a name half typed and lets go of a whole address', () => {
    expect(unfinishedGuest('Ann')).toBe('Ann');
    expect(unfinishedGuest('anna@example.com')).toBe('');
  });
});

describe('withTypedGuest', () => {
  const bob = { displayName: 'Bob', email: 'bob@example.com' };

  it('puts a whole address still in the field after the guests', () => {
    expect(withTypedGuest([bob], 'anna@example.com')).toEqual([bob, { email: 'anna@example.com' }]);
  });

  it('leaves the list as it is for unfinished text and for a guest already on it', () => {
    const guests = [bob];
    expect(withTypedGuest(guests, 'ann')).toBe(guests);
    expect(withTypedGuest(guests, 'BOB@example.com')).toBe(guests);
  });
});
