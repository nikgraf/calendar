import { dictationVocabulary, type DictationVocabulary } from '@calendar/core';
import { ContactRepo, EventRepo } from '@calendar/db';
import { Clock, Effect } from 'effect';
import { DeviceContacts } from './deviceContacts.ts';
import { loadRecentEvents, RECENT_TTL_MS } from './recentEvents.ts';

const read = new WeakMap<object, { at: number; vocabulary: DictationVocabulary }>();

/**
 * The names dictation's Parakeet listens for (`dictationVocabulary` in
 * core): read from a year of events (`loadRecentEvents`) and both address
 * books, at most once per `RECENT_TTL_MS`. A store that cannot be read
 * gives no names from it; dictation goes on with the rest, and the next
 * phrase reads again (a failed read is never kept).
 */
export const loadDictationVocabulary = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const store = yield* EventRepo;
  const known = read.get(store);
  if (known && now - known.at < RECENT_TTL_MS) {
    return known.vocabulary;
  }
  const recent = yield* loadRecentEvents;
  let whole = recent.whole;
  const saved = yield* (yield* ContactRepo).listAll().pipe(
    Effect.orElseSucceed(() => {
      whole = false;
      return [];
    }),
  );
  // The device's contacts never fail: the last snapshot stands in for a failed read.
  const device = yield* (yield* DeviceContacts).list();
  const vocabulary = dictationVocabulary(recent.events, [...saved, ...device]);
  if (whole) {
    read.set(store, { at: now, vocabulary });
  }
  return vocabulary;
});
