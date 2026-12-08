import type { AppUpdateState } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { createUpdateStore, type UpdateDriver, type UpdateEvents } from './store.ts';

/** A driver that records calls and lets the test play Squirrel's events. */
const fakeDriver = () => {
  const calls: Array<string> = [];
  let events: UpdateEvents | undefined;
  const driver: UpdateDriver = {
    check: () => calls.push('check'),
    install: () => calls.push('install'),
    start: (given) => {
      calls.push('start');
      events = given;
    },
  };
  const emit = (): UpdateEvents => {
    if (events === undefined) {
      throw new Error('not started');
    }
    return events;
  };
  return { calls, driver, emit };
};

const setUp = (off?: 'notInApplications' | 'notPackaged') => {
  const fake = fakeDriver();
  const log: Array<string> = [];
  const store = createUpdateStore({
    driver: fake.driver,
    log: (message) => log.push(message),
    off,
  });
  const states: Array<AppUpdateState['kind']> = [];
  store.subscribe((state) => states.push(state.kind));
  return { ...fake, log, states, store };
};

describe('createUpdateStore', () => {
  it('starts the driver once and checks only when asked', () => {
    const { calls, store } = setUp();
    expect(calls).toEqual(['start']);
    expect(store.getState()).toEqual({ kind: 'idle' });
  });

  it('never starts the driver of an app that does not update itself', async () => {
    const { calls, store } = setUp('notInApplications');
    store.checkScheduled();
    expect(calls).toEqual([]);
    expect(store.getState()).toEqual({ kind: 'off', reason: 'notInApplications' });
    await expect(store.checkNow()).resolves.toEqual({ kind: 'off', reason: 'notInApplications' });
  });

  it('downloads a new version and is ready until the app quits', () => {
    const { calls, emit, states, store } = setUp();
    store.checkScheduled();
    emit().checking();
    emit().available();
    emit().downloaded('0.2.0-beta.531');
    expect(states).toEqual(['checking', 'downloading', 'ready']);
    expect(store.getState()).toEqual({ kind: 'ready', version: '0.2.0-beta.531' });
    // A check with the update staged would make Squirrel forget it.
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check']);
    store.restart();
    expect(calls).toEqual(['start', 'check', 'install']);
  });

  it('restarts only with an update ready', () => {
    const { calls, store } = setUp();
    store.restart();
    expect(calls).toEqual(['start']);
  });

  it('skips a scheduled check while one runs: Squirrel would fail the second', () => {
    const { calls, emit, store } = setUp();
    store.checkScheduled();
    store.checkScheduled();
    emit().available();
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check']);
  });

  it('lets Check for Updates… join the check that is running', async () => {
    const { calls, emit, store } = setUp();
    store.checkScheduled();
    const outcome = store.checkNow();
    emit().notAvailable();
    await expect(outcome).resolves.toEqual({ kind: 'upToDate' });
    expect(calls).toEqual(['start', 'check']);
    expect(store.getState()).toEqual({ kind: 'idle' });
  });

  it('answers Check for Updates… as soon as a download starts', async () => {
    const { emit, store } = setUp();
    const outcome = store.checkNow();
    emit().available();
    await expect(outcome).resolves.toEqual({ kind: 'downloading' });
    await expect(store.checkNow()).resolves.toEqual({ kind: 'downloading' });
    emit().downloaded('0.2.1');
    await expect(store.checkNow()).resolves.toEqual({ kind: 'ready', version: '0.2.1' });
  });

  it('goes back to idle when a zip it already holds answers available, then not available', () => {
    const { emit, store } = setUp();
    store.checkScheduled();
    emit().available();
    emit().notAvailable();
    expect(store.getState()).toEqual({ kind: 'idle' });
  });

  it('keeps checking every hour after a failed check', async () => {
    const { calls, emit, log, store } = setUp();
    const outcome = store.checkNow();
    emit().failed('Update check failed. The server sent an invalid response. Try again later.');
    await expect(outcome).resolves.toEqual({
      kind: 'failed',
      message: 'Update check failed. The server sent an invalid response. Try again later.',
    });
    expect(log).toEqual([
      'failed: Update check failed. The server sent an invalid response. Try again later.',
    ]);
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check', 'check']);
  });

  it('pauses the scheduled checks after a failed download, until a manual check', () => {
    const { calls, emit, store } = setUp();
    store.checkScheduled();
    emit().available();
    emit().failed('An update is ready to install, but the password prompt was cancelled.');
    expect(store.getState()).toEqual({ kind: 'idle' });
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check']);
    void store.checkNow();
    emit().notAvailable();
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check', 'check', 'check']);
  });

  it('turns off when Squirrel cannot read the app’s code signature', async () => {
    const { calls, emit, store } = setUp();
    const outcome = store.checkNow();
    emit().failed('Could not get code signature for running application');
    await expect(outcome).resolves.toEqual({ kind: 'off', reason: 'notSigned' });
    expect(store.getState()).toEqual({ kind: 'off', reason: 'notSigned' });
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check']);
  });

  it('treats a downloaded update that fails the signature check as a failed download', () => {
    const { calls, emit, store } = setUp();
    store.checkScheduled();
    emit().checking();
    emit().available();
    emit().failed(
      'Code signature at URL file:///tmp/update/Solunivo.app/ did not pass validation: invalid',
    );
    expect(store.getState()).toEqual({ kind: 'idle' });
    store.checkScheduled();
    expect(calls).toEqual(['start', 'check']);
  });

  it('keeps an update that is ready when a later error arrives', () => {
    const { emit, store } = setUp();
    store.checkScheduled();
    emit().downloaded('0.2.1');
    emit().failed('No update available, can’t quit and install');
    expect(store.getState()).toEqual({ kind: 'ready', version: '0.2.1' });
  });
});
