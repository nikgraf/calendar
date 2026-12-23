import type { BirthdayReminder } from '@calendar/core';

/** One save of a person's own birthday reminders, as `useBirthdayOverrideEditor` sent it. */
export interface OverrideSave {
  /** The person (`birthdayMergeKey`). */
  readonly key: string;
  /** `null` sent "use the general ones". */
  readonly reminders: ReadonlyArray<BirthdayReminder> | null;
  /** The backend acknowledged it; its refetch was already under way. */
  readonly saved: boolean;
  readonly seq: number;
}

/** The saves not yet read back, in the order sent. */
export type OverrideSaves = ReadonlyArray<OverrideSave>;

/**
 * The save to show for this person in place of the stored list: the latest
 * one, until stored data has caught up with it. A save's invalidation runs
 * before the save resolves, so once it is acknowledged a list that is no
 * longer `waiting` already holds it.
 */
export const pendingOverride = (
  saves: OverrideSaves,
  key: string,
  waiting: boolean,
): OverrideSave | undefined => {
  const latest = saves.at(-1);
  return latest?.key === key && !(latest.saved && !waiting) ? latest : undefined;
};

export const overrideSaved = (saves: OverrideSaves, seq: number): OverrideSaves =>
  saves.map((save) => (save.seq === seq ? { ...save, saved: true } : save));

/**
 * Without the save that failed. The one sent before it shows again: the
 * stored list may not hold that one yet, and a change made on the older
 * list would overwrite it.
 */
export const overrideFailed = (saves: OverrideSaves, seq: number): OverrideSaves =>
  saves.filter((save) => save.seq !== seq);
