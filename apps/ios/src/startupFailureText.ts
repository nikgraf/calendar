import { errorMessage } from '@calendar/core';
import { isDatabaseMismatchError } from '@calendar/db';

/**
 * What the calendar says in place of its loading orb when the backend
 * did not start. Without it the iPhone waits for reads that never answer.
 * The Mac says the same on its startup failure dialog
 * (`apps/desktop/electron/startupFailureText.ts`).
 */
export interface StartupFailureText {
  readonly detail: string;
  readonly message: string;
}

export const startupFailureText = (error: unknown): StartupFailureText => {
  if (isDatabaseMismatchError(error)) {
    return {
      detail:
        'It was saved by a different build of Solunivo. If a later build ran ' +
        'on this iPhone, install the latest build and open that one instead.\n\n' +
        'Your Google calendars and tasks and your Apple data are not affected: ' +
        'only the copy kept on this iPhone is. To start fresh, delete Solunivo ' +
        'and install it again. You then connect your accounts again, and ' +
        'changes this iPhone had not synced yet are lost.',
      message: "Solunivo can't open the data on this iPhone",
    };
  }
  return {
    // The runtime keeps a failed start: only a new launch tries again.
    detail: `${errorMessage(error)}\n\nClose Solunivo and open it again.`,
    message: "Solunivo couldn't start",
  };
};
