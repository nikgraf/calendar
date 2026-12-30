import { encodeSettingsCode } from '@calendar/core/settingsCode';
import { describe, expect, it } from 'vite-plus/test';
import { pastedCode } from './pastedCode.ts';

const codeOf = (email: string) =>
  encodeSettingsCode({ accounts: [{ calendars: [], email, kind: 'google' }], version: 1 });
const first = codeOf('one@example.com');
const second = codeOf('two@example.com');

describe('pastedCode', () => {
  it('reads a code pasted into an empty field, or over all of it', () => {
    expect(pastedCode('', first)).toEqual({ code: first, text: first });
    expect(pastedCode(first, second)).toEqual({ code: second, text: second });
    expect(pastedCode('', `Here: ${first} — thanks`).code).toBe(first);
  });

  it('reads the code just pasted, wherever the cursor stood in the one before', () => {
    for (let at = 0; at <= first.length; at++) {
      const value = first.slice(0, at) + second + first.slice(at);
      expect(pastedCode(first, value)).toEqual({ code: second, text: second });
    }
  });

  it('reads the same code pasted again', () => {
    expect(pastedCode(first, first + first)).toEqual({ code: first, text: first });
  });

  it('reads a code pasted against other text, or with text around it', () => {
    expect(pastedCode('HELLO', `HELLO${first}`)).toEqual({ code: first, text: first });
    expect(pastedCode('HELLO', `${first}HELLO`)).toEqual({ code: first, text: first });
    expect(pastedCode(first, `${first}Here: ${second} — thanks`)).toEqual({
      code: second,
      text: second,
    });
  });

  it('lands nothing while typing around a code, or without one', () => {
    expect(pastedCode(first, `${first} `)).toEqual({ code: null, text: `${first} ` });
    expect(pastedCode(first, `a ${first}`)).toEqual({ code: null, text: `a ${first}` });
    expect(pastedCode('HELL', 'HELLO')).toEqual({ code: null, text: 'HELLO' });
    expect(pastedCode(first, '')).toEqual({ code: null, text: '' });
  });
});
