import { Option } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { describe, expect, it } from 'vite-plus/test';
import { isSettingRead, settingsEditorView } from './settingsEditor.ts';

const morning = { enabled: true, reminders: [{ leadDays: 0, time: '08:00' }] };
const evening = { enabled: true, reminders: [{ leadDays: 0, time: '20:00' }] };
const both = {
  enabled: true,
  reminders: [
    { leadDays: 0, time: '08:00' },
    { leadDays: 1, time: '08:00' },
  ],
};

describe('isSettingRead', () => {
  it('only an answered read counts: not one under way, not a failed one with the value from before', () => {
    const before = AsyncResult.success(evening);
    expect(isSettingRead(before)).toBe(true);
    expect(isSettingRead(AsyncResult.initial())).toBe(false);
    expect(isSettingRead(AsyncResult.waiting(before))).toBe(false);
    expect(
      isSettingRead(AsyncResult.failWithPrevious('gone', { previous: Option.some(before) })),
    ).toBe(false);
  });
});

describe('settingsEditorView', () => {
  it('shows the stored value until something is sent', () => {
    expect(settingsEditorView(null, morning, false)).toEqual({ current: morning, landed: false });
    expect(settingsEditorView(null, null, false)).toEqual({ current: null, landed: false });
  });

  it('keeps the last value sent while the stored one lags, so two quick saves both show', () => {
    // Sent `both` on top of `evening`; the re-read of the first save is back.
    expect(settingsEditorView(both, evening, true)).toEqual({ current: both, landed: false });
    expect(settingsEditorView(both, null, true)).toEqual({ current: both, landed: false });
  });

  it('lands on what the read after the saves brings, another editor’s change included', () => {
    expect(settingsEditorView(both, both, false)).toEqual({ current: both, landed: true });
    expect(settingsEditorView(both, evening, false)).toEqual({ current: evening, landed: true });
  });

  it('after landing, another editor’s change to the key shows', () => {
    // The Settings page saved `morning` and it landed (the editor dropped it);
    // the Alerts lesson then saved `evening`.
    expect(settingsEditorView(null, evening, false).current).toBe(evening);
  });

  it('holds an undone change until every save is back', () => {
    // Ticked (sent `both`), then unticked at once (sent `morning` again)
    // while `morning` is still stored: matching, but the tick's re-read
    // is yet to come and would show it ticked.
    expect(settingsEditorView(morning, morning, true)).toEqual({ current: morning, landed: false });
    expect(settingsEditorView(morning, both, true)).toEqual({ current: morning, landed: false });
    expect(settingsEditorView(morning, morning, false)).toEqual({ current: morning, landed: true });
  });
});
