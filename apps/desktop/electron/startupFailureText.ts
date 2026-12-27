import { join } from 'node:path';
import { errorMessage } from '@calendar/core';
import { isDatabaseMismatchError } from '@calendar/db';

/**
 * What the startup failure dialog says. Without it a backend that never
 * starts leaves the calendar window empty: the renderer waits for answers
 * that never come.
 */
export interface StartupFailureText {
  readonly detail: string;
  readonly message: string;
}

const startFresh = (userDataDir: string) =>
  'Your Google calendars and tasks and your Apple data are not affected: ' +
  'only the copy kept on this Mac is. To start fresh, quit Maytide, delete ' +
  'calendar.db and the files beside it that start with calendar.db- in this ' +
  'folder, and open Maytide again:\n' +
  `${userDataDir}\n\n` +
  'You then sign in to Google again. Changes this Mac had not synced yet are lost.';

export const startupFailureText = (error: unknown, userDataDir: string): StartupFailureText => {
  if (isDatabaseMismatchError(error)) {
    return {
      detail:
        'It was saved by a different build of Maytide. If a later build ran ' +
        'on this Mac, install the latest build and open that one instead.\n\n' +
        startFresh(userDataDir),
      message: "Maytide can't open the data on this Mac",
    };
  }
  return {
    detail: `${errorMessage(error)}\n\nThe log is in ${join(userDataDir, 'logs', 'main.log')}.`,
    message: "Maytide couldn't start",
  };
};
