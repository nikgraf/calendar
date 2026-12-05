import type { SearchQuery } from '@calendar/core';
import { useSyncExternalStore } from 'react';

/**
 * What an answer of Ask your calendar looked for, handed to Search: the
 * Ask screen sets it and goes back, the Search screen (under it in the
 * stack, so still mounted) takes its words and tokens. Each hand-over is
 * new (`at`), so the same query twice is two.
 */
export interface SearchHandoff {
  readonly at: number;
  readonly query: SearchQuery;
}

let handed: SearchHandoff | null = null;
const listeners = new Set<() => void>();

export const handToSearch = (query: SearchQuery): void => {
  handed = { at: Date.now(), query };
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The latest hand-over, for the Search screen to take once. */
export const useSearchHandoff = (): SearchHandoff | null =>
  useSyncExternalStore(subscribe, () => handed);
