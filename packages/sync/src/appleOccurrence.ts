import type {
  AppleCalendarClientShape,
  AppleCalendarError,
  AppleEventJson,
} from '@calendar/apple-calendar';
import { Effect } from 'effect';

/**
 * Whether `event` is the occurrence of series `id` its rule drew at
 * `originalStartUtc`. The slot survives the occurrence being moved or
 * edited on its own, so it names the occurrence wherever it sits now.
 */
export const isAppleOccurrence = (
  event: AppleEventJson,
  ref: { readonly id: string; readonly originalStartUtc: number },
): boolean =>
  event.id === ref.id &&
  event.occurrenceStartUtc === ref.originalStartUtc &&
  event.status !== 'cancelled';

/**
 * One occurrence of an Apple series as EventKit has it now, where a write
 * by its slot reaches it (`AppleCalendarClientShape.occurrence`);
 * undefined when it is gone, cancelled, or out of that reach.
 */
export const findAppleOccurrence = (
  client: Pick<AppleCalendarClientShape, 'occurrence'>,
  ref: { readonly id: string; readonly originalStartUtc: number },
): Effect.Effect<AppleEventJson | undefined, AppleCalendarError> =>
  Effect.map(client.occurrence(ref), (found) =>
    found === undefined || found.status === 'cancelled' ? undefined : found,
  );

/** EventKit matches four years per predicate; a preview looks through the series' first four. */
const MODIFIED_WINDOW_MS = 4 * 365 * 24 * 60 * 60 * 1000;

/** What EventKit draws of a series in the four years from its first slot, cancelled ones left out. */
const firstOccurrences = (
  client: Pick<AppleCalendarClientShape, 'events'>,
  first: AppleEventJson,
): Effect.Effect<ReadonlyArray<AppleEventJson>, AppleCalendarError> => {
  const startUtc = first.occurrenceStartUtc ?? first.startUtc;
  return Effect.map(client.events({ endUtc: startUtc + MODIFIED_WINDOW_MS, startUtc }), (events) =>
    events.filter((event) => event.id === first.id && event.status !== 'cancelled'),
  );
};

/**
 * How many occurrences of a series were changed on their own, among what
 * EventKit draws in the four years from its first slot: what a copy to
 * another account drops. One changed occurrence that was moved to before
 * that slot is not seen; a cancelled one is not drawn and not counted.
 * One range read across every calendar, so only a move or conversion
 * preview asks (`loadSource`). (The bridge's own `detachedCount` compares
 * the series id with identifiers that never equal it; it is 0 on a real
 * store.)
 */
export const countAppleChangedOccurrences = (
  client: Pick<AppleCalendarClientShape, 'events'>,
  first: AppleEventJson,
): Effect.Effect<number, AppleCalendarError> =>
  Effect.map(
    firstOccurrences(client, first),
    (events) => events.filter((event) => event.isDetached).length,
  );

/**
 * Whether an event is marked free, or any occurrence of a series is (each
 * can have its own mark), among the occurrences the count above looks
 * through: what a move to a calendar that keeps no such mark loses.
 */
export const isAppleEventMarkedFree = (
  client: Pick<AppleCalendarClientShape, 'events' | 'series'>,
  id: string,
): Effect.Effect<boolean, AppleCalendarError> =>
  Effect.gen(function* () {
    const { first, rules } = yield* client.series({ id });
    if (first.availability === 'free' || rules.length === 0) {
      return first.availability === 'free';
    }
    const events = yield* firstOccurrences(client, first);
    return events.some((event) => event.availability === 'free');
  });

/**
 * Whether any occurrence of a series was changed on its own, from four
 * years before its first slot (EventKit finds a moved occurrence where it
 * sits now, also before the first) through the four years after
 * `throughUtc` (today, or the edited slot when later), read four years at
 * a time: what refuses a
 * series-wide switch between timed and all-day, which EventKit would
 * draw such an occurrence twice for. A long series is not cut at its
 * first four years, as the preview count is. Stops at the first found.
 */
export const hasAppleChangedOccurrence = (
  client: Pick<AppleCalendarClientShape, 'events'>,
  first: AppleEventJson,
  throughUtc: number,
): Effect.Effect<boolean, AppleCalendarError> =>
  Effect.gen(function* () {
    for (
      let from = (first.occurrenceStartUtc ?? first.startUtc) - MODIFIED_WINDOW_MS;
      from <= throughUtc;
      from += MODIFIED_WINDOW_MS
    ) {
      const events = yield* client.events({ endUtc: from + MODIFIED_WINDOW_MS, startUtc: from });
      if (
        events.some(
          (event) => event.id === first.id && event.isDetached && event.status !== 'cancelled',
        )
      ) {
        return true;
      }
    }
    return false;
  });
