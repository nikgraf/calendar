import { AsyncResult } from 'effect/reactivity';

/**
 * Whether a setting's last read is back and answered. A failed one still
 * carries the value from before it, which says nothing about what a save
 * since then stored.
 */
export const isSettingRead = (result: AsyncResult.AsyncResult<unknown, unknown>): boolean =>
  AsyncResult.isSuccess(result) && !result.waiting;

/**
 * What a settings editor shows (`useSettingsEditor`): the stored value,
 * or the last value sent while saves are in flight or `read`, the
 * setting's read after them, is not back. `landed`: both are, so the
 * editor drops what it sent and shows what is stored, another editor's
 * change included. Not before: a change undone at once (tick, untick)
 * matches the stored value before the first save's re-read brings the
 * ticked one in.
 */
export const settingsEditorView = <A>(
  sent: A | null,
  stored: A | null,
  inFlight: number,
  read: AsyncResult.AsyncResult<unknown, unknown>,
): { readonly current: A | null; readonly landed: boolean } => {
  const landed = sent !== null && stored !== null && inFlight === 0 && isSettingRead(read);
  return { current: landed ? stored : (sent ?? stored), landed };
};
