import type { AppUpdateCheckOutcome, AppUpdateOffReason, AppUpdateState } from '@calendar/core';

/**
 * The desktop app's update of itself, one state at a time, over Electron's
 * `autoUpdater` (Squirrel.Mac). What it guards against is what Squirrel
 * does on macOS 27 (docs/platform-notes.md → Electron):
 *
 * - one check at a time: a second `checkForUpdates()` while one runs fails
 *   ("The command is disabled"), so a scheduled check while one runs is
 *   skipped and Check for Updates… joins the running one;
 * - `ready` lasts until the app quits: a check with the update staged makes
 *   Squirrel forget it, and `quitAndInstall()` then refuses (a plain quit
 *   still installs), so nothing is checked once an update is ready;
 * - a download that failed is not tried again every hour (a non-admin
 *   cancelling ShipIt's password prompt would repeat it forever): the
 *   scheduled checks pause until the next launch or a manual check.
 *
 * Pure: the driver (Squirrel, or the e2e fixture) and the log come in.
 */

/** What the updater reports; the driver turns its events into these calls. */
export interface UpdateEvents {
  readonly available: () => void;
  readonly checking: () => void;
  readonly downloaded: (version: string) => void;
  readonly failed: (message: string) => void;
  readonly notAvailable: () => void;
}

export interface UpdateDriver {
  /** Starts one check; its outcome arrives through the events. */
  readonly check: () => void;
  /** Quits, installs the downloaded version and opens it. */
  readonly install: () => void;
  /**
   * Listens, then points the updater at its feed, once. The listeners
   * come first: Electron reports an unsigned app with an `error` event
   * inside `setFeedURL`, and an `error` nobody hears is an uncaught
   * exception.
   */
  readonly start: (events: UpdateEvents) => void;
}

export interface UpdateStore {
  /** Check for Updates…: joins a check that is running; resolves with what it found. */
  readonly checkNow: () => Promise<AppUpdateCheckOutcome>;
  /** A scheduled check (launch, every hour, wake): only from `idle`, and not after a failed download. */
  readonly checkScheduled: () => void;
  readonly getState: () => AppUpdateState;
  /** Restart to Update: installs the update that is ready. */
  readonly restart: () => void;
  readonly subscribe: (listener: (state: AppUpdateState) => void) => () => void;
}

/**
 * Squirrel's words for an app it cannot read a code signature of: it
 * says so once, from `setFeedURL`, and then ignores every check. A
 * downloaded update that fails the signature check says "Code signature
 * at URL … did not pass validation" instead: a failed download, not this.
 */
const UNSIGNED = /code signature for running application/iu;

export const createUpdateStore = ({
  driver,
  log,
  off,
}: {
  readonly driver: UpdateDriver;
  readonly log: (message: string) => void;
  /** Why this app does not update itself, or undefined when it does. */
  readonly off: AppUpdateOffReason | undefined;
}): UpdateStore => {
  const listeners = new Set<(state: AppUpdateState) => void>();
  let state: AppUpdateState = off === undefined ? { kind: 'idle' } : { kind: 'off', reason: off };
  /** Whether scheduled checks run: they pause after a failed download. */
  let scheduled: 'on' | 'paused' = 'on';
  /** Check for Updates… calls waiting for what the running check finds. */
  let waiting: Array<(outcome: AppUpdateCheckOutcome) => void> = [];

  const set = (next: AppUpdateState): void => {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  };
  const answer = (outcome: AppUpdateCheckOutcome): void => {
    const answered = waiting;
    waiting = [];
    for (const resolve of answered) {
      resolve(outcome);
    }
  };

  const events: UpdateEvents = {
    available: () => {
      if (state.kind === 'checking') {
        set({ kind: 'downloading' });
        answer({ kind: 'downloading' });
      }
    },
    checking: () => {
      if (state.kind === 'idle') {
        set({ kind: 'checking' });
      }
    },
    downloaded: (version) => {
      log(`downloaded ${version}; it installs on the next quit`);
      set({ kind: 'ready', version });
      answer({ kind: 'ready', version });
    },
    failed: (message) => {
      log(`failed: ${message}`);
      if (state.kind === 'off' || state.kind === 'ready') {
        return;
      }
      if (UNSIGNED.test(message)) {
        // Squirrel has no updater for this app: no check would ever answer.
        set({ kind: 'off', reason: 'notSigned' });
        answer({ kind: 'off', reason: 'notSigned' });
        return;
      }
      if (state.kind === 'downloading') {
        scheduled = 'paused';
      }
      set({ kind: 'idle' });
      answer({ kind: 'failed', message });
    },
    // Also after `available`: Squirrel answers a zip it already holds
    // (an ETag 304) with available, then not available.
    notAvailable: () => {
      if (state.kind === 'checking' || state.kind === 'downloading') {
        set({ kind: 'idle' });
        answer({ kind: 'upToDate' });
      }
    },
  };

  if (state.kind === 'idle') {
    driver.start(events);
  }

  const begin = (): void => {
    set({ kind: 'checking' });
    driver.check();
  };

  return {
    checkNow: () => {
      switch (state.kind) {
        case 'off':
          return Promise.resolve({ kind: 'off', reason: state.reason });
        case 'ready':
          return Promise.resolve({ kind: 'ready', version: state.version });
        case 'downloading':
          return Promise.resolve({ kind: 'downloading' });
        case 'checking':
          return new Promise((resolve) => waiting.push(resolve));
        case 'idle': {
          scheduled = 'on';
          const outcome = new Promise<AppUpdateCheckOutcome>((resolve) => waiting.push(resolve));
          begin();
          return outcome;
        }
      }
    },
    checkScheduled: () => {
      if (state.kind === 'idle' && scheduled === 'on') {
        begin();
      }
    },
    getState: () => state,
    restart: () => {
      if (state.kind === 'ready') {
        driver.install();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
