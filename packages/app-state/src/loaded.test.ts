import { describe, expect, it } from 'vite-plus/test';
import {
  type LoadEvent,
  loadReducer,
  type LoadState,
  NOTHING_LOADED,
  runLoad,
  takeLoaded,
} from './loaded.ts';

/** A screen's side of `useLoaded`, without React: the state its reads fold into. */
const screen = <A>() => {
  const reads = { current: 0 };
  let state: LoadState<A> = NOTHING_LOADED;
  const dispatch = (event: LoadEvent<A>) => {
    state = loadReducer(state, event);
  };
  return {
    load: (read: () => Promise<A>, describeError?: (error: unknown) => string) =>
      runLoad(reads, dispatch, read, describeError),
    shown: () => ({ error: state.error, value: state.value }),
    take: (value: A) => takeLoaded(reads, dispatch, value),
  };
};

/** A read that waits to be answered by the test. */
const deferred = <A>() => {
  let resolve!: (value: A) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<A>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
};

describe('a screen’s own reads', () => {
  it('have nothing to show until the first one ends', async () => {
    const status = screen<string>();
    const first = deferred<string>();
    const loading = status.load(() => first.promise);
    expect(status.shown()).toEqual({ error: null, value: null });
    first.resolve('denied');
    await loading;
    expect(status.shown()).toEqual({ error: null, value: 'denied' });
  });

  it('say why the first one failed, without rejecting, and a retry that works clears it', async () => {
    const status = screen<string>();
    await status.load(() => Promise.reject(new Error('The helper stopped.')));
    expect(status.shown()).toEqual({ error: 'The helper stopped.', value: null });
    await status.load(() => Promise.resolve('fullAccess'));
    expect(status.shown()).toEqual({ error: null, value: 'fullAccess' });
  });

  it('turn a throw before the first await into a failure too', async () => {
    const status = screen<string>();
    await status.load(() => {
      throw new Error('No bridge.');
    });
    expect(status.shown()).toEqual({ error: 'No bridge.', value: null });
  });

  it('word a failure the way the caller asks', async () => {
    const status = screen<string>();
    await status.load(() => Promise.reject(new Error('Offline.')), String);
    expect(status.shown().error).toBe('Error: Offline.');
  });

  it('keep the last value when a later one fails', async () => {
    const status = screen<string>();
    await status.load(() => Promise.resolve('fullAccess'));
    await status.load(() => Promise.reject(new Error('The helper stopped.')));
    expect(status.shown()).toEqual({ error: 'The helper stopped.', value: 'fullAccess' });
  });

  it('keep the newest answer when two end out of order', async () => {
    const status = screen<string>();
    const older = deferred<string>();
    const newer = deferred<string>();
    const reads = [status.load(() => older.promise), status.load(() => newer.promise)];
    newer.resolve('fullAccess');
    await reads[1];
    older.resolve('notDetermined');
    await reads[0];
    expect(status.shown()).toEqual({ error: null, value: 'fullAccess' });
  });

  it('show each answer as it comes when they end in order', async () => {
    const status = screen<string>();
    const older = deferred<string>();
    const newer = deferred<string>();
    const reads = [status.load(() => older.promise), status.load(() => newer.promise)];
    older.resolve('notDetermined');
    await reads[0];
    expect(status.shown().value).toBe('notDetermined');
    newer.resolve('fullAccess');
    await reads[1];
    expect(status.shown().value).toBe('fullAccess');
  });

  it('drop an older failure that ends after a newer answer', async () => {
    const status = screen<string>();
    const older = deferred<string>();
    const reads = [status.load(() => older.promise), status.load(() => Promise.resolve('denied'))];
    await reads[1];
    older.reject(new Error('Timed out.'));
    await reads[0];
    expect(status.shown()).toEqual({ error: null, value: 'denied' });
  });

  it('count a pushed value as newer than a read still under way', async () => {
    const status = screen<string>();
    const opening = deferred<string>();
    const loading = status.load(() => opening.promise);
    status.take('watching');
    opening.resolve('no file yet');
    await loading;
    expect(status.shown()).toEqual({ error: null, value: 'watching' });
  });

  it('clear a failure with a pushed value, and read on from there', async () => {
    const status = screen<string>();
    await status.load(() => Promise.reject(new Error('Timed out.')));
    status.take('watching');
    expect(status.shown()).toEqual({ error: null, value: 'watching' });
    await status.load(() => Promise.resolve('no file yet'));
    expect(status.shown()).toEqual({ error: null, value: 'no file yet' });
  });
});
