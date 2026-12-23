import { describe, expect, it } from 'vite-plus/test';
import {
  overrideFailed,
  overrideSaved,
  type OverrideSaves,
  pendingOverride,
} from './birthdayOverrideSaves.ts';

const ann = 'ann example:03-04';
const first = [{ leadDays: 0, time: '09:00' }] as const;
const both = [...first, { leadDays: 7, time: '09:00' }] as const;

/** Two quick changes, neither answered yet. */
const two: OverrideSaves = [
  { key: ann, reminders: first, saved: false, seq: 1 },
  { key: ann, reminders: both, saved: false, seq: 2 },
];
const shown = (saves: OverrideSaves, waiting: boolean) =>
  pendingOverride(saves, ann, waiting)?.reminders;

describe('the saves of a person’s own birthday reminders', () => {
  it('shows the latest until it is acknowledged and read back', () => {
    expect(shown(two, false)).toBe(both);
    expect(shown(overrideSaved(two, 1), false)).toBe(both);
    expect(shown(overrideSaved(two, 2), true)).toBe(both);
    expect(shown(overrideSaved(two, 2), false)).toBeUndefined();
  });

  it('shows the change before a failed one while that one is still out', () => {
    expect(shown(overrideFailed(two, 2), false)).toBe(first);
  });

  it('shows the change before a failed one until the stored list holds it', () => {
    const saves = overrideFailed(overrideSaved(two, 1), 2);
    expect(shown(saves, true)).toBe(first);
    expect(shown(saves, false)).toBeUndefined();
  });

  it('keeps the latest when an earlier one fails', () => {
    expect(shown(overrideFailed(two, 1), false)).toBe(both);
  });

  it('falls back to the stored list when the only save fails', () => {
    expect(shown(overrideFailed(two.slice(0, 1), 1), false)).toBeUndefined();
  });

  it('shows a reset as sent, and nothing of another person’s', () => {
    const reset: OverrideSaves = [{ key: ann, reminders: null, saved: false, seq: 1 }];
    expect(shown(reset, false)).toBeNull();
    expect(pendingOverride(reset, 'bob example:03-04', false)).toBeUndefined();
  });
});
