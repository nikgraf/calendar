import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { assistantModelManifest, parseSessions, sessionExportName } from '@calendar/ai';
import { Temporal } from '@calendar/core';
import { app, BrowserWindow, dialog, webContents } from 'electron';
import type { SessionsState } from '../hostRpcs.ts';
import { sessionsFile } from './assistantSessionsFile.ts';
import { attempt, feed, type Handlers } from './host.ts';

/**
 * Keep Assistant Sessions on the Mac (Settings › AI Model): the switch,
 * the count, Export and Delete All share a desktop RPC contract. Main
 * stamps each session with the app version and broadcasts the new count.
 * The test harness sets CALENDAR_SESSIONS_EXPORT to a file in its temp profile
 * so the test runs without opening a save dialog.
 */

/**
 * The Assistant's model as a record names it: the one main serves (the
 * fixture, a file a run from source names, or the manifest's release).
 */
const modelName = (): string => {
  if (process.env['CALENDAR_MODEL'] === 'fixture') {
    return 'fixture';
  }
  const file = process.env['CALENDAR_ASSISTANT_MODEL_FILE']?.trim();
  return file
    ? `file:${basename(file)}`
    : `solunivo-assistant-${assistantModelManifest(process.env['CALENDAR_ASSISTANT_MANIFEST']).version}`;
};

/** A record this big is no thread of the Assistant's. */
const MAX_SESSION_CHARS = 2_000_000;

export const registerAssistantSessions = (userDataDir: string) => {
  const file = sessionsFile(userDataDir);
  const sessions = feed<SessionsState>();
  const tell = (state: SessionsState) => {
    sessions.publish(state);
    return state;
  };
  return {
    onSessions: () => sessions.stream(file.state),
    sessionsDelete: () => attempt(() => tell(file.delete())),
    sessionsExport: (_, { client }) =>
      attempt(async () => {
        const text = file.read();
        const fixed = process.env['CALENDAR_SESSIONS_EXPORT'];
        if (fixed) {
          writeFileSync(fixed, text, { mode: 0o600 });
          return { path: fixed };
        }
        const sender = webContents.fromId(client.id);
        if (!sender) {
          return { canceled: true as const };
        }
        const window = BrowserWindow.fromWebContents(sender);
        const options = {
          defaultPath: join(
            app.getPath('downloads'),
            sessionExportName(Temporal.Now.plainDateISO().toString()),
          ),
          filters: [{ extensions: ['jsonl'], name: 'Assistant sessions' }],
        };
        const result = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) {
          return { canceled: true as const };
        }
        writeFileSync(result.filePath, text, { mode: 0o600 });
        return { path: result.filePath };
      }),
    sessionsKeep: ({ line }) =>
      attempt(() => {
        // The log's own reader says what a session is: one it would skip is not kept.
        const [session] =
          line.length > MAX_SESSION_CHARS || line.includes('\n')
            ? []
            : parseSessions(line).sessions;
        if (!session) {
          return file.state();
        }
        const stamped = {
          ...session,
          app: { platform: 'Mac' as const, version: app.getVersion() },
          model: modelName(),
        };
        return tell(file.keep(stamped));
      }),
    sessionsSetOn: ({ on }) => attempt(() => tell(file.setOn(on))),
  } satisfies Handlers;
};
