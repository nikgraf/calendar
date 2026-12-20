import { errorMessage } from '@calendar/core';
import { useEffect, useEffectEvent, useReducer, useRef } from 'react';
import { useLatest } from './latest.ts';

/**
 * What a screen's reads of one thing have brought so far. The value and
 * the error can both be there: a read that fails after one that worked
 * keeps what is known, with why it may be out of date beside it.
 */
export interface LoadState<A> {
  /** The number of the newest read that has ended, as `runLoad` gave it. */
  readonly answered: number;
  /** Why the newest read failed; null while none did, or the last one worked. */
  readonly error: string | null;
  /** The last value read; null until a read worked. */
  readonly value: A | null;
}

export type LoadEvent<A> =
  | { readonly kind: 'failed'; readonly message: string; readonly read: number }
  | { readonly kind: 'loaded'; readonly read: number; readonly value: A };

export const NOTHING_LOADED: LoadState<never> = { answered: 0, error: null, value: null };

/**
 * Takes a read's end in, unless a later read has ended already: two reads
 * can answer out of order, and neither an older value nor an older failure
 * may replace what came after it.
 */
export const loadReducer = <A>(state: LoadState<A>, event: LoadEvent<A>): LoadState<A> => {
  if (event.read <= state.answered) {
    return state;
  }
  return event.kind === 'loaded'
    ? { answered: event.read, error: null, value: event.value }
    : { answered: event.read, error: event.message, value: state.value };
};

/**
 * One read, numbered as it starts (`reads` counts them) and told to
 * `dispatch` as it ends. What `read` throws becomes the `failed` event,
 * never a rejection.
 */
export const runLoad = async <A>(
  reads: { current: number },
  dispatch: (event: LoadEvent<A>) => void,
  read: () => Promise<A>,
  describe: (error: unknown) => string = errorMessage,
): Promise<void> => {
  reads.current += 1;
  const number = reads.current;
  try {
    dispatch({ kind: 'loaded', read: number, value: await read() });
  } catch (error) {
    dispatch({ kind: 'failed', message: describe(error), read: number });
  }
};

/** A value that came by itself (a push, a write's answer): newer than every read under way. */
export const takeLoaded = <A>(
  reads: { current: number },
  dispatch: (event: LoadEvent<A>) => void,
  value: A,
): void => {
  reads.current += 1;
  dispatch({ kind: 'loaded', read: reads.current, value });
};

export interface LoadSource<A> {
  /** Reads again; the promise ends with the read and never rejects. */
  readonly reload: () => Promise<void>;
  /** Takes a value that came without a read: what a write answered, what a push carried. */
  readonly take: (value: A) => void;
}

export interface LoadOptions<A> {
  /** Reads again when this changes. The last value stays on show meanwhile. */
  readonly again?: unknown;
  /** Turns a throw into the line a person reads. */
  readonly describe?: (error: unknown) => string;
  /** Follows changes while the screen is there, and answers how to stop. */
  readonly subscribe?: (source: LoadSource<A>) => () => void;
}

/**
 * Something a screen reads into its own state as it opens: a permission,
 * a file's status, a setting another process holds. For data the shared
 * atoms hold, read the atom instead.
 *
 * Every caller has `error` to show with a way to `reload`: a failed read
 * that shows nothing looks like a screen with nothing on it.
 */
export const useLoaded = <A>(
  read: () => Promise<A>,
  { again, describe, subscribe }: LoadOptions<A> = {},
): LoadSource<A> & Pick<LoadState<A>, 'error' | 'value'> => {
  const [{ error, value }, dispatch] = useReducer(loadReducer<A>, NOTHING_LOADED);
  const reads = useRef(0);
  // A subscription outlives the render that made it: it reads with the latest.
  const latest = useLatest({ describe, read });
  const reload = () => runLoad(reads, dispatch, latest.current.read, latest.current.describe);
  const take = (next: A) => takeLoaded(reads, dispatch, next);
  const open = useEffectEvent(() => {
    // Followed first: a change that lands while the read runs is not missed.
    const stop = subscribe?.({ reload, take });
    void reload();
    return stop;
  });
  useEffect(() => open(), [again]);
  return { error, reload, take, value };
};
