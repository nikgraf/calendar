import { execFile } from 'node:child_process';
import { Effect } from 'effect';
import { ipcMain } from 'electron';
import { desktopAppleCalendarClient } from './appleCalendarClient.ts';
import { calendarOpenArgs } from './calendarLink.ts';

/**
 * Calendar permission *status* over plain preload IPC, like Reminders: a
 * system-access concern. The ask goes through the `connectAppleCalendar`
 * rpc (it also creates the account and syncs); events only ever cross the
 * typed rpc seam.
 *
 * `appleCalendar:open` brings Calendar.app forward — the editor's way to
 * the invitees EventKit cannot write. Given an event's EventKit
 * identifier it opens that event, through Calendar's
 * `ical://ekevent/<eventIdentifier>?method=show&options=more` (probed on
 * macOS 27: the full `eventIdentifier`, not the external one, and a
 * series opens at its first occurrence) — where an invitation on an Apple
 * calendar is answered, since EventKit cannot write the reply. Only with
 * the real EventKit: under the e2e fixture (or off) it answers false and
 * opens nothing, so a run never raises a developer's Calendar.
 */

export const registerAppleCalendarIpc = (): void => {
  ipcMain.handle('appleCalendar:status', () =>
    Effect.runPromise(
      desktopAppleCalendarClient.status.pipe(Effect.orElseSucceed(() => 'unavailable' as const)),
    ),
  );
  ipcMain.handle('appleCalendar:open', (_event, eventId: unknown) => {
    const mode = process.env['CALENDAR_APPLE_CALENDAR'];
    if (mode === 'fixture' || mode === 'off') {
      return false;
    }
    const args = calendarOpenArgs(eventId);
    return new Promise<boolean>((resolve) => {
      execFile('/usr/bin/open', args, (error) => resolve(error === null));
    });
  });
};
