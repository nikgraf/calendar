import { decodeSettingsCode, encodeSettingsCode } from '@calendar/core/settingsCode';
import { Effect } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { pastedCode } from './pastedCode.ts';

const codeOf = (email: string) =>
  encodeSettingsCode({ accounts: [{ calendars: [], email, kind: 'google' }], version: 1 });
const remindingAt = (time: string) =>
  encodeSettingsCode({
    birthdayReminders: { enabled: true, reminders: [{ leadDays: 0, time }] },
    version: 1,
  });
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
    for (const pasted of [first, second]) {
      const wanted = settings(pasted);
      // Two letters into a code's own start, the same code twice still counts as one.
      const starts = pasted === first ? [10, 40, 90, first.length] : [0, 3, 10, 40, 90, 126, 138];
      for (const from of starts) {
        for (let to = from; to <= first.length; to++) {
          const value = first.slice(0, from) + pasted + first.slice(to);
          if (value !== first) {
            expect(settings(pastedCode(first, value).code ?? '')).toEqual(wanted);
          }
        }
      }
    }
  });

  it('reads the right code over one that lacks a letter, or differs by one', () => {
    expect(pastedCode(first.slice(0, -1), first).code).toBe(first);
    expect(pastedCode(first.slice(0, 30) + first.slice(31), first).code).toBe(first);
    for (let hour = 10; hour < 20; hour++) {
      expect(pastedCode(remindingAt('09:00'), remindingAt(`${hour}:00`)).code).toBe(
        remindingAt(`${hour}:00`),
      );
    }
  });

  it('hands on a damaged code that was pasted, never the one before it', () => {
    const damaged = `${second.slice(0, 40)}${second.slice(60)}`;
    for (const value of [damaged, first + damaged, damaged + first]) {
      expect(pastedCode(first, value).code).toBe(damaged);
    }
    expect(pastedCode('', damaged).code).toBe(damaged);
    expect(pastedCode(damaged, damaged + damaged).code).toBe(damaged);
  });

  it('lands nothing while typing, deleting or pasting words beside a code', () => {
    for (const beside of [' ', 'A', ' thanks', 'Thanks', ' Meeting at 3', 'HELLO']) {
      const value = first + beside;
      expect(pastedCode(first, value)).toEqual({ code: null, text: value });
      expect(pastedCode(value, first)).toEqual({ code: null, text: first });
    }
    for (const value of [`a${first}`, first.slice(0, -1), first.slice(0, 40), '']) {
      expect(pastedCode(first, value)).toEqual({ code: null, text: value });
    }
    expect(pastedCode('HELL', 'HELLO')).toEqual({ code: null, text: 'HELLO' });
  });
});
