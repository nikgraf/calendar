import type { AppUpdateOffReason, AppUpdateState } from '@calendar/core';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type MenuItemConstructorOptions,
  powerMonitor,
} from 'electron';
import { setUpdateMenuItem } from '../menu.ts';
import { APP_NAMES } from '../variant.ts';
import { isOwnPage } from '../windows.ts';
import { checkAlert, updateMenuItem } from './copy.ts';
import { fixtureDriver, squirrelDriver } from './drivers.ts';
import { createUpdateStore, type UpdateStore } from './store.ts';

/**
 * The packaged app updates itself from GitHub Releases: production from
 * the release marked latest, Beta from the rolling `beta` prerelease
 * (variantNames.ts names each feed). A check a minute after launch, then
 * every hour and on wake; a new version downloads in the background and
 * installs when the app quits. Until then the App menu says Restart to
 * Update and the main window's sidebar shows an "Update ready" card with Restart
 * (`update:*` IPC); nothing interrupts.
 *
 * CALENDAR_UPDATER=off leaves it out (the e2e harness's default), and
 * CALENDAR_UPDATER=fixture answers from the profile instead of GitHub
 * (drivers.ts). A run from source has no feed and never updates.
 */

const FIRST_CHECK_MS = 60_000;
const CHECK_EVERY_MS = 60 * 60_000;

type Switch = 'auto' | 'fixture' | 'off';

const switchOf = (value: string | undefined): Switch =>
  value === 'fixture' || value === 'off' ? value : 'auto';

const offReason = (setting: Switch): AppUpdateOffReason | undefined => {
  if (setting === 'fixture') {
    return undefined;
  }
  if (setting === 'off' || !app.isPackaged || APP_NAMES.updateFeed === undefined) {
    return 'notPackaged';
  }
  // Squirrel replaces the app where it is: from Downloads or a mounted
  // image that fails, or puts the update where the person won't look.
  return app.isInApplicationsFolder() ? undefined : 'notInApplications';
};

const log = (message: string): void => {
  console.warn(`[updates] ${message}`);
};

const broadcast = (state: AppUpdateState): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('update:changed', state);
  }
};

/** Check for Updates…: says what it found in an alert, also with no window open. */
const checkAndTell = async (store: UpdateStore): Promise<void> => {
  const outcome = await store.checkNow();
  const { detail, message } = checkAlert(outcome, {
    name: app.name,
    version: app.getVersion(),
  });
  const options = { detail, message, type: 'info' as const };
  const window = BrowserWindow.getFocusedWindow();
  await (window === null ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options));
};

const menuItemOf = (
  state: AppUpdateState,
  store: UpdateStore,
): MenuItemConstructorOptions | undefined => {
  const item = updateMenuItem(state);
  switch (item?.kind) {
    case undefined:
      return undefined;
    case 'busy':
      return { enabled: false, label: item.label };
    case 'check':
      return { click: () => void checkAndTell(store), label: item.label };
    case 'restart':
      return { click: () => store.restart(), label: item.label };
  }
};

export const registerUpdater = (): void => {
  const setting = switchOf(process.env['CALENDAR_UPDATER']);
  const profile = app.getPath('userData');
  const store = createUpdateStore({
    driver:
      setting === 'fixture' ? fixtureDriver(profile) : squirrelDriver(APP_NAMES.updateFeed ?? ''),
    log,
    off: offReason(setting),
  });

  const follow = (state: AppUpdateState): void => {
    setUpdateMenuItem(menuItemOf(state, store));
  };
  follow(store.getState());
  store.subscribe((state) => {
    follow(state);
    broadcast(state);
  });

  ipcMain.handle('update:state', () => store.getState());
  ipcMain.handle('update:restart', (event) => {
    if (!event.senderFrame || !isOwnPage(event.senderFrame.url)) {
      throw new Error('update:restart from an unknown page');
    }
    store.restart();
  });

  if (store.getState().kind === 'off') {
    return;
  }
  setTimeout(store.checkScheduled, setting === 'fixture' ? 0 : FIRST_CHECK_MS);
  setInterval(store.checkScheduled, CHECK_EVERY_MS);
  powerMonitor.on('resume', store.checkScheduled);
};
