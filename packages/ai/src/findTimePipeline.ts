import { Clock, Effect } from 'effect';
import {
  type EventRecord,
  findFreeSlots,
  plainDateToUtcMs,
  type BackendClient,
  type FindSlotsConstraints,
  type FreeSlot,
} from '@calendar/core';

/**
 * The search half of find-a-time, no model involved: the backend supplies
 * the assembled event window and the pure solver lists the free slots.
 * The event form's finder runs this from its presets; a sentence read
 * by a model (a `FinderReader`) feeds the same constraints.
 */
export const findSlotsFor = (
  backend: BackendClient,
  constraints: FindSlotsConstraints,
  timeZone: string,
  {
    exclude,
    maxSlots,
    preferredTime,
  }: {
    /** Rows that are not busy time: the event being rescheduled (its own occurrences). */
    readonly exclude?: ((event: EventRecord) => boolean) | undefined;
    /** How many slots to list; the solver's own ten by default. */
    readonly maxSlots?: number | undefined;
    /** Each gap's slot placed as near this wall-clock time as the gap allows. */
    readonly preferredTime?: string | undefined;
  } = {},
): Effect.Effect<ReadonlyArray<FreeSlot> | { readonly reason: string }> =>
  Effect.gen(function* () {
    // The zone-exact day bounds matter to the solver, not the fetch; a
    // UTC-day fetch window padded by a day on each side always covers the
    // local window.
    const rangeStartUtc = plainDateToUtcMs(constraints.windowStartDate) - 24 * 60 * 60 * 1000;
    const rangeEndUtc = plainDateToUtcMs(constraints.windowEndDate) + 2 * 24 * 60 * 60 * 1000;
    const result = yield* Effect.result(
      Effect.all(
        [backend.getEventsInRange({ rangeEndUtc, rangeStartUtc }), backend.listAccounts(undefined)],
        {
          concurrency: 'unbounded',
        },
      ),
    );
    if (result._tag === 'Failure') {
      return { reason: "Couldn't load your calendar — try again." };
    }
    const [events, accounts] = result.success;
    return findFreeSlots(
      exclude ? events.filter((event) => !exclude(event)) : events,
      constraints,
      {
        accountEmails: new Map(accounts.map((account) => [account.id, account.email])),
        maxSlots,
        nowUtc: yield* Clock.currentTimeMillis,
        preferredTime,
        timeZone,
      },
    );
  });
