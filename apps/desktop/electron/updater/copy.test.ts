import { describe, expect, it } from 'vite-plus/test';
import { checkAlert, updateMenuItem } from './copy.ts';

describe('updateMenuItem', () => {
  it('offers a check, then a restart once a new version is here', () => {
    expect(updateMenuItem({ kind: 'idle' })).toEqual({
      kind: 'check',
      label: 'Check for Updates…',
    });
    expect(updateMenuItem({ kind: 'checking' })?.kind).toBe('busy');
    expect(updateMenuItem({ kind: 'downloading' })).toEqual({
      kind: 'busy',
      label: 'Downloading Update…',
    });
    expect(updateMenuItem({ kind: 'ready', version: '0.2.1' })).toEqual({
      kind: 'restart',
      label: 'Restart to Update',
    });
  });

  it('has no item in a run from source, and a check that explains itself elsewhere', () => {
    expect(updateMenuItem({ kind: 'off', reason: 'notPackaged' })).toBeUndefined();
    expect(updateMenuItem({ kind: 'off', reason: 'notInApplications' })?.kind).toBe('check');
    expect(updateMenuItem({ kind: 'off', reason: 'notSigned' })?.kind).toBe('check');
  });
});

describe('checkAlert', () => {
  const app = { name: 'Solunivo Beta', version: '0.2.0-beta.531' };

  it('names the app and its version when nothing is newer', () => {
    expect(checkAlert({ kind: 'upToDate' }, app)).toEqual({
      detail: 'Version 0.2.0-beta.531 is the newest one.',
      message: 'Solunivo Beta is up to date.',
    });
  });

  it('passes Squirrel’s reason on when a check fails', () => {
    expect(
      checkAlert(
        { kind: 'failed', message: 'The Internet connection appears to be offline.' },
        app,
      ),
    ).toEqual({
      detail: 'The Internet connection appears to be offline.',
      message: 'Solunivo Beta could not check for updates.',
    });
  });

  it('tells an app outside Applications where to go', () => {
    expect(checkAlert({ kind: 'off', reason: 'notInApplications' }, app).detail).toBe(
      'Move Solunivo Beta to the Applications folder and open it from there.',
    );
  });
});
