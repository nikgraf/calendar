import { errorMessage } from '@calendar/core';
import { autoUpdater } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UpdateDriver, UpdateEvents } from './store.ts';

/**
 * Electron's `autoUpdater` (Squirrel.Mac) on a JSON feed: a
 * `RELEASES.json` on GitHub that names the newest version and its zip
 * (CI writes it, `scripts/desktopRelease.ts`). The zip is downloaded in
 * the background, checked against this app's code signature, and
 * installed by ShipIt once the app quits.
 */
export const squirrelDriver = (feedUrl: string): UpdateDriver => {
  let events: UpdateEvents | undefined;
  /** Electron reports most trouble as `error`; whatever it throws instead becomes one too. */
  const guarded = (step: () => void): void => {
    try {
      step();
    } catch (error) {
      events?.failed(errorMessage(error));
    }
  };
  return {
    check: () => guarded(() => autoUpdater.checkForUpdates()),
    install: () => guarded(() => autoUpdater.quitAndInstall()),
    start: (given) => {
      events = given;
      autoUpdater.on('error', (error) => given.failed(error.message));
      autoUpdater.on('checking-for-update', given.checking);
      autoUpdater.on('update-available', given.available);
      autoUpdater.on('update-not-available', given.notAvailable);
      // The release's name is its version (RELEASES.json's `name`).
      autoUpdater.on('update-downloaded', (_event, _notes, name) => given.downloaded(name));
      guarded(() => autoUpdater.setFeedURL({ serverType: 'json', url: feedUrl }));
    },
  };
};

/** In the profile: the version the fixture offers, when there is one. */
export const UPDATE_FIXTURE_FILE = 'update-fixture';
/** In the profile: written instead of quitting when the fixture's update restarts the app. */
export const UPDATE_RESTARTED_FILE = 'update-restarted';

/**
 * `CALENDAR_UPDATER=fixture` (the e2e harness's `updater: 'fixture'`): a
 * check finds the version named in the profile's `update-fixture` file,
 * downloaded at once, and Restart to Update leaves a marker instead of
 * quitting.
 */
export const fixtureDriver = (profile: string): UpdateDriver => {
  let events: UpdateEvents | undefined;
  return {
    check: () => {
      events?.checking();
      const offered = join(profile, UPDATE_FIXTURE_FILE);
      const version = existsSync(offered) ? readFileSync(offered, 'utf8').trim() : '';
      if (version === '') {
        events?.notAvailable();
        return;
      }
      events?.available();
      events?.downloaded(version);
    },
    install: () => writeFileSync(join(profile, UPDATE_RESTARTED_FILE), ''),
    start: (given) => {
      events = given;
    },
  };
};
