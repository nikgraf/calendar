import { join } from 'node:path';
import { failureText } from '@calendar/core';
import { isDatabaseMismatch } from '@calendar/db';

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
  'only the copy kept on this Mac is.\n\n' +
  'To start fresh, quit Solunivo, delete calendar.db and the files beside it ' +
  'that start with calendar.db- in this folder, and open Solunivo again:\n' +
  `${userDataDir}\n\n` +
  'You then sign in to Google again. Changes this Mac had not synced yet are lost.';

export const startupFailureText = (error: unknown, userDataDir: string): StartupFailureText => {
  if (isDatabaseMismatch(error)) {
    const message = "Solunivo can't open the data on this Mac";
    switch (error.madeBy) {
      case 'earlier': {
        return {
          detail:
            'It was saved by an earlier build of Solunivo, before the way it is ' +
            `stored changed. ${startFresh(userDataDir)}`,
          message,
        };
      }
      case 'later': {
        return {
          detail:
            'It was saved by a later build of Solunivo. Install the latest build ' +
            'and open that one instead.',
          message,
        };
      }
      case 'other': {
        return {
          detail: `It was saved by a different build of Solunivo. ${startFresh(userDataDir)}`,
          message,
        };
      }
    }
  }
  return {
    detail: `${failureText(error)}\n\nThe log is in ${join(userDataDir, 'logs', 'main.log')}.`,
    message: "Solunivo couldn't start",
  };
};
