import { DatabaseMismatch } from '@calendar/db';
import { describe, expect, it } from 'vite-plus/test';
import { startupFailureText } from './startupFailureText.ts';

const dir = '/Users/someone/Library/Application Support/Solunivo';

describe('startupFailureText', () => {
  it('tells how to start fresh when the data is from before the schema baseline', () => {
    const text = startupFailureText(new DatabaseMismatch('earlier', 'refused'), dir);
    expect(text.message).toBe("Solunivo can't open the data on this Mac");
    expect(text.detail).toContain('an earlier build');
    expect(text.detail).toContain(`delete calendar.db`);
    expect(text.detail).toContain(dir);
    expect(text.detail).not.toContain('pnpm');
  });

  it('asks for the latest build when a later build saved the data', () => {
    const text = startupFailureText(new DatabaseMismatch('later', 'refused'), dir);
    expect(text.detail).toContain('Install the latest build');
    expect(text.detail).not.toContain('delete');
  });

  it('tells how to start fresh when a different build saved the data', () => {
    const text = startupFailureText(new DatabaseMismatch('other', 'refused'), dir);
    expect(text.detail).toContain('a different build');
    expect(text.detail).toContain(dir);
  });

  it('names any other failure and where its log is', () => {
    const text = startupFailureText({ _tag: 'SqlError', reason: 'disk I/O error' }, dir);
    expect(text.message).toBe("Solunivo couldn't start");
    expect(text.detail).toContain('disk I/O error');
    expect(text.detail).not.toContain('[object Object]');
    expect(text.detail).toContain(`${dir}/logs/main.log`);
  });
});
