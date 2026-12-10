import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createParakeetStore,
  type ParakeetChoice,
  type ParakeetPort,
  type ParakeetStore,
  readParakeetChoice,
  readsWithParakeet,
} from '@calendar/ai';
import { type DictationVocabulary, isRecord } from '@calendar/core';
import { BrowserWindow, ipcMain } from 'electron';
import { callHelper, helperAvailable, onHelperEvent } from './helperProcess.ts';

/**
 * Parakeet on the Mac (`createParakeetStore`, shared with the iPhone): its
 * files under the profile's `parakeet/` folder, kept by the helper
 * (`parakeet.*`, ParakeetBridge.swift), the switch and the download asked
 * for in `parakeet.json` beside them. Dictation in the helper reads each
 * phrase with it once it is here and the switch is on; as a phrase starts
 * the renderer says so (`parakeet:vocabulary`), and main reads the names to
 * listen for from the backend it hosts (`readNames`): calendar and contact
 * names never cross IPC.
 *
 * Switches: CALENDAR_PARAKEET=off leaves it out (the e2e harness: nothing
 * fetched, nothing loaded); CALENDAR_PARAKEET=fixture keeps it in memory,
 * with a download that is done at once and nothing loaded (the specs of
 * Settings › Dictation and the Create lesson).
 */
const SWITCH = process.env['CALENDAR_PARAKEET'];

const fixturePort = (): ParakeetPort => {
  let here = false;
  let choice: ParakeetChoice | undefined;
  return {
    cancel: () => undefined,
    download: async (onProgress) => {
      onProgress(1);
      here = true;
    },
    files: async () => ({ bytes: here ? 712_000_000 : 0, here }),
    readChoice: async () => choice,
    remove: async () => {
      here = false;
    },
    use: async () => undefined,
    writeChoice: async (next) => {
      choice = next;
    },
  };
};

const helperPort = (userDataDir: string): ParakeetPort => {
  const folder = join(userDataDir, 'parakeet');
  const choiceFile = join(userDataDir, 'parakeet.json');
  const call = (method: string, params: Record<string, unknown> = {}) =>
    callHelper(method, { folder, ...params });
  return {
    cancel: () => {
      call('parakeet.cancel').catch(() => undefined);
    },
    download: async (onProgress) => {
      const off = onHelperEvent('parakeet.progress', (body) => {
        const { fraction } = body;
        if (typeof fraction === 'number') {
          onProgress(fraction);
        }
      });
      try {
        await call('parakeet.download');
      } finally {
        off();
      }
    },
    files: async () => {
      const found = await call('parakeet.state');
      const bytes = isRecord(found) ? found['bytes'] : undefined;
      return {
        bytes: typeof bytes === 'number' ? bytes : 0,
        here: isRecord(found) && found['here'] === true,
      };
    },
    prepare: async () => {
      await call('parakeet.prepare');
    },
    readChoice: async () => {
      try {
        return readParakeetChoice(JSON.parse(readFileSync(choiceFile, 'utf8')));
      } catch {
        return undefined;
      }
    },
    remove: async () => {
      await call('parakeet.remove');
    },
    use: async (on, vocabulary, people) => {
      await call('parakeet.use', { on, people, vocabulary });
    },
    writeChoice: async (choice) => {
      mkdirSync(userDataDir, { recursive: true });
      writeFileSync(choiceFile, JSON.stringify(choice));
    },
  };
};

const storeOf = (userDataDir: string): ParakeetStore => {
  if (SWITCH === 'off') {
    return createParakeetStore({ reason: 'off', supported: false });
  }
  if (SWITCH === 'fixture') {
    return createParakeetStore({ port: fixturePort(), supported: true });
  }
  return helperAvailable()
    ? createParakeetStore({ port: helperPort(userDataDir), supported: true })
    : createParakeetStore({ reason: 'module', supported: false });
};

const isNetwork = (value: unknown): value is 'any' | 'wifi' => value === 'any' || value === 'wifi';

export const registerParakeetModel = (
  userDataDir: string,
  /** The names dictation listens for, from the backend (`dictationVocabulary`). */
  readNames: () => Promise<DictationVocabulary>,
): void => {
  const store = storeOf(userDataDir);
  store.subscribe(() => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('parakeet:changed', store.getState());
    }
  });
  // A helper that started again holds no model until told: each phrase's
  // names (`parakeet:vocabulary`) tell it again whether to read with it.
  void store.boot();

  ipcMain.handle('parakeet:state', () => store.getState());
  ipcMain.handle('parakeet:download', (_event, network: unknown) => {
    void store.download(isNetwork(network) ? network : 'any');
  });
  ipcMain.handle('parakeet:retry', () => {
    void store.retry();
  });
  ipcMain.handle('parakeet:remove', () => store.remove());
  ipcMain.handle('parakeet:set-on', (_event, on: unknown) => {
    if (typeof on === 'boolean') {
      return store.setOn(on);
    }
    return undefined;
  });
  // A phrase starts: the names, and the models loaded while it is said. A
  // failed read leaves the names handed on last.
  ipcMain.handle('parakeet:vocabulary', async () => {
    if (!readsWithParakeet(store.getState())) {
      return;
    }
    const names = await readNames().catch(() => undefined);
    if (names !== undefined) {
      await store.vocabulary([...names.people, ...names.places], names.people);
    }
  });
};
