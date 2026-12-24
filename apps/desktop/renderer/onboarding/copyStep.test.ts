import type { SettingsImportSummary } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import type { PendingImport } from '../settingsTransfer.ts';
import { COPY_STEP_START, copyStepReducer, type CopyStepEvent } from './copyStep.ts';

const SUMMARY: SettingsImportSummary = {
  appleAccountsPending: [],
  googleAccountsToAdd: [],
  notes: [],
  settingsChanged: [],
  visibilityChanges: 0,
  visibilityPending: 0,
};
const pending = (source: string): PendingImport => ({
  document: { accounts: [], version: 1 },
  source,
  summary: SUMMARY,
});
const FILE = pending('settings.json');
const CODE = pending('these settings');

const after = (...events: ReadonlyArray<CopyStepEvent>) =>
  events.reduce(copyStepReducer, COPY_STEP_START);
const codeRead: CopyStepEvent = { code: 'A', pending: CODE, type: 'codeRead' };
const cancelled: CopyStepEvent = { type: 'cancelled' };
const started: CopyStepEvent = { type: 'started' };
const failed: CopyStepEvent = { message: 'broken', type: 'failed' };
const picked = (file: PendingImport | null): CopyStepEvent => ({ pending: file, type: 'picked' });

describe('copyStepReducer', () => {
  it('shows the chosen file, whichever of file and code comes first', () => {
    const file = { ...COPY_STEP_START, preview: { code: null, pending: FILE } };
    expect(after(started, picked(FILE), codeRead)).toEqual(file);
    expect(after(started, codeRead, picked(FILE))).toEqual(file);
  });

  it('keeps a code read behind the panel when the panel is cancelled', () => {
    expect(after(started, codeRead).busy).toBe(true);
    expect(after(started, codeRead, picked(null))).toEqual({
      ...COPY_STEP_START,
      preview: { code: 'A', pending: CODE },
    });
  });

  it('drops an error with the next good read, try or Cancel', () => {
    expect(after(started, failed)).toEqual({ ...COPY_STEP_START, notice: 'broken' });
    expect(after(started, failed, codeRead).notice).toBeNull();
    expect(after(started, failed, started).notice).toBeNull();
    expect(after(codeRead, started, failed, cancelled).notice).toBeNull();
  });

  it('keeps the preview and why when the import fails, also past a late code', () => {
    const shown = {
      ...COPY_STEP_START,
      notice: 'broken',
      preview: { code: null, pending: FILE },
    };
    expect(after(started, picked(FILE), started, failed)).toEqual(shown);
    expect(after(started, picked(FILE), started, failed, codeRead)).toEqual(shown);
  });

  it('declines a cancelled code, and keeps it declined past a cancelled file', () => {
    expect(after(codeRead, cancelled)).toEqual({ ...COPY_STEP_START, declined: 'A' });
    expect(after(codeRead, cancelled, started, picked(FILE), cancelled)).toEqual({
      ...COPY_STEP_START,
      declined: 'A',
    });
  });
});
