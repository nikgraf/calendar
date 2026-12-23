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
  // The view takes the value as `stored`; of the read it asks only whether it is back.
  const back = AsyncResult.success(null);
  const underWay = AsyncResult.waiting(back);
  const failed = AsyncResult.failWithPrevious('gone', { previous: Option.some(back) });

  it('shows the stored value until something is sent', () => {
    expect(settingsEditorView(null, morning, 0, back)).toEqual({ current: morning, landed: false });
    expect(settingsEditorView(null, null, 0, underWay)).toEqual({ current: null, landed: false });
  });

  it('keeps the last value sent while a save is out, so two quick saves both show', () => {
    // Sent `both` on top of `evening`; the re-read of the first save is back.
    expect(settingsEditorView(both, evening, 1, back)).toEqual({ current: both, landed: false });
    expect(settingsEditorView(both, null, 1, back)).toEqual({ current: both, landed: false });
  });

  it('keeps it once the saves are back but the read after them is not, or failed', () => {
    // A click here builds on `both`; `evening` is from before the save.
    expect(settingsEditorView(both, evening, 0, underWay)).toEqual({
      current: both,
      landed: false,
    });
    expect(settingsEditorView(both, evening, 0, failed)).toEqual({ current: both, landed: false });
  });

  it('lands on what that read brings, another editor’s change included', () => {
    expect(settingsEditorView(both, both, 0, back)).toEqual({ current: both, landed: true });
    // Another window wrote `evening` while the save of `both` was out.
    expect(settingsEditorView(both, evening, 0, back)).toEqual({ current: evening, landed: true });
  });

  it('after landing, another editor’s change to the key shows', () => {
    // The Settings page saved `morning` and it landed (the editor dropped it);
    // the Alerts lesson then saved `evening`.
    expect(settingsEditorView(null, evening, 0, back).current).toBe(evening);
  });

  it('holds an undone change until every save is back', () => {
    // Ticked (sent `both`), then unticked at once (sent `morning` again)
    // while `morning` is still stored: matching, but the tick's re-read
    // is yet to come and would show it ticked.
    expect(settingsEditorView(morning, morning, 2, back).landed).toBe(false);
    expect(settingsEditorView(morning, both, 1, back)).toEqual({ current: morning, landed: false });
    expect(settingsEditorView(morning, morning, 0, back)).toEqual({
      current: morning,
      landed: true,
    });
  });
});
