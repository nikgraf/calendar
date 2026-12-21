import { execFile } from 'node:child_process';
import { attempt, type Handlers } from './host.ts';
import { desktopAppleCalendarClient } from './appleCalendarClient.ts';
import { calendarOpenArgs, occurrenceId } from './calendarLink.ts';
import { permissionStatus } from './permissionStatus.ts';

/**
 * Calendar permission *status* over desktop RPC, like Reminders: a
 * system-access concern. The ask goes through the `connectAppleCalendar`
 * rpc (it also creates the account and syncs); events only ever cross the
 * typed rpc seam.
 *
 * `appleCalendarOpen` brings Calendar.app forward — the editor's way to
 * the invitees EventKit cannot write. Given an event's EventKit
 * identifier it opens that event, through Calendar's
 * `ical://ekevent/<eventIdentifier>?method=show&options=more` (probed on
 * macOS 27: the full `eventIdentifier`, not the external one, and a
 * series opens at its first occurrence) — where an invitation on an Apple
 * calendar is answered, since EventKit cannot write the reply. Given an
 * occurrence's slot too, it opens the occurrence EventKit has there: one
 * changed on its own has an identifier of its own (`eventKitId`), which
 * the app's records never carry. Only with the real EventKit: under the
 * e2e fixture (or off) it answers false and opens nothing, so a run never
 * raises a developer's Calendar.
 */
export const registerAppleCalendarIpc = () =>
  ({
    appleCalendarOpen: ({ eventId, originalStartUtc: slot }) =>
      attempt(async () => {
        const mode = process.env['CALENDAR_APPLE_CALENDAR'];
        if (mode === 'fixture' || mode === 'off') {
          return false;
        }
        const args = calendarOpenArgs(
          await occurrenceId(desktopAppleCalendarClient, eventId, slot),
        );
        return new Promise<boolean>((resolve) => {
          execFile('/usr/bin/open', args, (error) => resolve(error === null));
        });
      }),
    appleCalendarStatus: () => permissionStatus('Calendar', desktopAppleCalendarClient.status),
  }) satisfies Handlers;
