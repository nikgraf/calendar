import { Schema } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { BackendError } from './backend.ts';
import { errorMessage, failureText } from './failureText.ts';

class Silent extends Schema.TaggedError<Silent, { readonly brand: unique symbol }>()('Silent', {
  id: Schema.String,
}) {}

class Tagged extends Schema.TaggedError<Tagged, { readonly brand: unique symbol }>()('Tagged', {
  message: Schema.String,
}) {}

describe('failureText', () => {
  it('keeps what String() says for errors and strings', () => {
    expect(failureText(new TypeError('fetch failed'))).toBe('TypeError: fetch failed');
    expect(failureText(Tagged.make({ message: 'no token' }))).toBe('Tagged: no token');
    expect(failureText('ECONNRESET')).toBe('ECONNRESET');
    expect(failureText(3)).toBe('3');
    expect(failureText(null)).toBe('null');
  });

  it('spells out a plain object instead of [object Object]', () => {
    expect(failureText({ reason: 'quota', status: 403 })).toBe('{"reason":"quota","status":403}');
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(failureText(loop)).toBe('{"self":[Circular]}');
  });
});

describe('errorMessage', () => {
  it("leaves an error's name out", () => {
    expect(errorMessage(new TypeError('fetch failed'))).toBe('fetch failed');
    expect(errorMessage(Tagged.make({ message: 'no token' }))).toBe('no token');
    expect(errorMessage(BackendError.make({ message: 'No.', tag: 'Tagged' }))).toBe('No.');
  });

  it('never falls back to the name of an error without a message', () => {
    expect(errorMessage(Silent.make({ id: 'x' }))).toBe('Something went wrong.');
    expect(errorMessage(new Error())).toBe('Something went wrong.');
  });

  it('reads anything that is no Error as text', () => {
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage({ status: 403 })).toBe('{"status":403}');
  });
});
