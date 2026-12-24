import { describe, expect, it } from 'vite-plus/test';
import { keepTyping, typedGuest, withTypedGuest } from './typedGuest.ts';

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

describe('keepTyping', () => {
  const bob = { displayName: 'Bob', email: 'bob@example.com' };
  const typed = { email: 'anna@example.co' };

  it('leaves an address the thread read from the field as text, not a chip', () => {
    const kept = keepTyping({ chips: [bob], restored: [bob, typed], text: 'anna@example.co' });
    expect(kept).toEqual({ attendees: [bob], text: 'anna@example.co' });
    // Saved now, it is still a guest; typed on, only the longer one is.
    expect(withTypedGuest(kept.attendees, kept.text)).toEqual([bob, typed]);
    expect(withTypedGuest(kept.attendees, `${kept.text}m`)).toEqual([
      bob,
      { email: 'anna@example.com' },
    ]);
  });

  it('keeps a name half typed, and a chip the text starts to repeat', () => {
    expect(keepTyping({ chips: [], restored: [bob], text: 'Ann' })).toEqual({
      attendees: [bob],
      text: 'Ann',
    });
    expect(keepTyping({ chips: [typed], restored: [typed], text: 'anna@example.co' })).toEqual({
      attendees: [typed],
      text: 'anna@example.co',
    });
  });

  it('lets go of an address an Undo took off', () => {
    expect(keepTyping({ chips: [bob], restored: [bob], text: 'anna@example.co' })).toEqual({
      attendees: [bob],
      text: '',
    });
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
