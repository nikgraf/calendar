import { attempt, changes, type Handlers } from './host.ts';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { failureText } from '@calendar/core';
import { DeviceSettingsRepo } from '@calendar/db';
import { buildSettingsDocument, importSettings } from '@calendar/sync';
import { app, BrowserWindow, dialog, webContents } from 'electron';
import { Effect, Schema } from 'effect';
import type { BackendHost } from './backendHost.ts';
import { subscribePrivacy } from './privacy.ts';
import { nodeSettingsFileFs } from './settingsFileFs.ts';
import {
  makeSettingsFileSync,
  SETTINGS_FILE_KEY,
  type SettingsFileApplied,
  settingsFilePath,
} from './settingsFileSync.ts';
import { APP_VARIANT } from './variant.ts';

const AppliedRow = Schema.Struct({ appliedAt: Schema.Finite, hash: Schema.String });
const decodeApplied = Schema.decodeUnknownOption(AppliedRow);

/**
 * The watched settings file. Default `~/.solunivo/solunivo.jsonc`
 * (`solunivo-beta.jsonc` for Beta, `solunivo-dev.jsonc` for a dev build); the e2e harness points
 * CALENDAR_SETTINGS_FILE under its temp profile so a test never reads or
 * writes a developer's real file. Desktop RPC handles file dialogs and status.
 */
export const startSettingsFile = (host: BackendHost) => {
  const path = settingsFilePath({ env: process.env, home: homedir(), variant: APP_VARIANT });
  const sync = makeSettingsFileSync(path, {
    exportDocument: buildSettingsDocument,
    fs: nodeSettingsFileFs,
    importDocument: importSettings,
    log: (message, meta) => console.log(`[settings-file] ${message}`, meta ?? ''),
    readLastApplied: Effect.map(
      Effect.flatMap(DeviceSettingsRepo, (repo) => repo.get(SETTINGS_FILE_KEY)),
      (raw): SettingsFileApplied | null => {
        const decoded = decodeApplied(raw);
        return decoded._tag === 'Some' ? decoded.value : null;
      },
    ),
    run: host.run,
    writeLastApplied: (applied) =>
      Effect.flatMap(DeviceSettingsRepo, (repo) => repo.set(SETTINGS_FILE_KEY, applied)),
  });

  // Opening Settings re-checks the disk first, so the status line is never
  // older than the last look.
  const handlers = {
    onSettingsFileChanged: () => changes(sync.subscribeStatus),
    settingsFileCreate: () =>
      attempt(async () => {
        await sync.createFromState();
        return sync.status();
      }),
    settingsFileOpen: (_, { client }) =>
      attempt(async () => {
        const sender = webContents.fromId(client.id);
        if (!sender) {
          return { canceled: true as const };
        }
        const window = BrowserWindow.fromWebContents(sender);
        const options = {
          filters: [{ extensions: ['jsonc', 'json'], name: 'Solunivo settings' }],
          properties: ['openFile' as const],
        };
        const result = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options);
        const filePath = result.filePaths[0];
        if (result.canceled || !filePath) {
          return { canceled: true as const };
        }
        return { path: filePath, text: readFileSync(filePath, 'utf8') };
      }),
    settingsFileSave: ({ text }, { client }) =>
      attempt(async () => {
        const sender = webContents.fromId(client.id);
        if (!sender) {
          return { canceled: true as const };
        }
        const window = BrowserWindow.fromWebContents(sender);
        const options = {
          defaultPath: join(app.getPath('downloads'), 'solunivo.jsonc'),
          filters: [{ extensions: ['jsonc', 'json'], name: 'Solunivo settings' }],
        };
        const result = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) {
          return { canceled: true as const };
        }
        nodeSettingsFileFs.writeTextAtomic(result.filePath, String(text));
        return { path: result.filePath };
      }),
    settingsFileStatus: () =>
      attempt(async () => {
        await sync.checkNow();
        return sync.status();
      }),
  } satisfies Handlers;

  host.ready
    .then(async () => {
      host.subscribeInvalidations(sync.onInvalidation);
      subscribePrivacy(() => sync.onPlatformChange());
      await sync.start();
    })
    .catch((error: unknown) => {
      console.error('[settings-file] start failed:', error);
    });
  // Coming back to the app after running a setup script or editing the
  // file elsewhere: check right away instead of waiting for the next poll.
  app.on('browser-window-focus', () => {
    void sync
      .checkNow()
      .catch((error: unknown) => console.warn('[settings-file] check failed', failureText(error)));
  });
  app.on('will-quit', () => sync.stop());
  return handlers;
};
