import { decodeSettingsCode, encodeSettingsCode } from '@calendar/core/settingsCode';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { pastedCode } from './pastedCode.ts';

const codeOf = (email: string) =>
  encodeSettingsCode({ accounts: [{ calendars: [], email, kind: 'google' }], version: 1 });
const settings = (text: string) => Effect.runSync(decodeSettingsCode(text));
const first = codeOf('one@example.com');
const second = codeOf('two@example.com');

describe('pastedCode', () => {
  it('reads a code pasted into an empty field, or over all of it', () => {
    expect(pastedCode('', first)).toEqual({ code: first, text: first });
    expect(pastedCode(first, second)).toEqual({ code: second, text: second });
    expect(pastedCode('', `Here: ${first} — thanks`).code).toBe(first);
  });

  it('reads the code just pasted, in front of the one before it or behind it', () => {
    expect(pastedCode(first, first + second)).toEqual({ code: second, text: second });
    expect(pastedCode(first, second + first)).toEqual({ code: second, text: second });
  });

  it('reads the same code pasted again', () => {
    expect(pastedCode(first, first + first)).toEqual({ code: first, text: first });
  });

  it('reads a code pasted against other text, or with text around it', () => {
    expect(pastedCode('HELLO', `HELLO${first}`)).toEqual({ code: first, text: first });
    expect(pastedCode(first, `${first}Here: ${second} — thanks`)).toEqual({
      code: second,
      text: second,
    });
  });

  it('reads the code just pasted at any cursor and over any selection', () => {
    const wanted = settings(second);
    for (const held of [first, `Here: ${first} — thanks`, `${first}HELLO`]) {
      for (let from = 0; from <= held.length; from++) {
        // Each cursor, each single letter, then selections in steps.
        for (let to = from; to <= held.length; to += to - from < 2 ? 1 : 7) {
          const { code } = pastedCode(held, held.slice(0, from) + second + held.slice(to));
          expect(settings(code ?? '')).toEqual(wanted);
        }
      }
    }
  });

  it('lands nothing while typing, deleting or pasting words in a field that holds a code', () => {
    for (const value of [
      `${first} `,
      `${first}A`,
      `a${first}`,
      `${first} thanks`,
      first.slice(0, -1),
      '',
    ]) {
      expect(pastedCode(first, value)).toEqual({ code: null, text: value });
    }
    expect(pastedCode(`${first}A`, first)).toEqual({ code: null, text: first });
    expect(pastedCode('HELL', 'HELLO')).toEqual({ code: null, text: 'HELLO' });
  });
});
