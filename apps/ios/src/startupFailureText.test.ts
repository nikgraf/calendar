import { DatabaseMismatchError } from '@calendar/db';
import { describe, expect, it } from 'vite-plus/test';
import { startupFailureText } from './startupFailureText.ts';

describe('startupFailureText', () => {
  it('offers the latest build and a fresh start when a different build saved the data', () => {
    const text = startupFailureText(DatabaseMismatchError.make({ message: 'refused' }));
    expect(text.message).toBe("Solunivo can't open the data on this iPhone");
    expect(text.detail).toContain('a different build');
    expect(text.detail).toContain('install the latest build');
    expect(text.detail).toContain('delete Solunivo and install it again');
    expect(text.detail).not.toContain('pnpm');
    expect(text.detail).not.toContain('refused');
  });

  it('knows the refusal after it crossed a runtime as a defect', () => {
    const crossed = Object.assign(new Error('refused'), { name: 'DatabaseMismatchError' });
    expect(startupFailureText(crossed).message).toBe("Solunivo can't open the data on this iPhone");
  });

  it('names any other failure and how to try again', () => {
    const text = startupFailureText({ _tag: 'SqlError', reason: 'disk I/O error' });
    expect(text.message).toBe("Solunivo couldn't start");
    expect(text.detail).toContain('disk I/O error');
    expect(text.detail).not.toContain('[object Object]');
    expect(text.detail).toContain('open it again');
  });
});
