import { EventRecord } from '../types.ts';
import { type EventInstance, expandRecurringEvent, type RecurrenceMaster } from './expand.ts';

const masterKey = (accountId: string, calendarId: string, masterId: string): string =>
  `${accountId}\u0000${calendarId}\u0000${masterId}`;

/** What the expander reads of a stored master. */
export const recurrenceMasterOf = (master: EventRecord): RecurrenceMaster => ({
  endDate: master.endDate,
  endUtc: master.endUtc,
  id: master.id,
  isAllDay: master.isAllDay,
  recurrence: master.recurrence ?? [],
  startDate: master.startDate,
  startTimeZone: master.startTimeZone ?? 'UTC',
  startUtc: master.startUtc,
});

/**
 * The slots each series' overrides (cancelled ones included) take over:
 * the original starts its own expansion leaves out. Keyed by account +
 * calendar + master id. Two accounts subscribed to one shared calendar
 * see the same master id. An override in one account must leave the
 * other's occurrence visible.
 */
export const overriddenSlots = (
  overrides: ReadonlyArray<EventRecord>,
): ((master: EventRecord) => ReadonlySet<number> | undefined) => {
  const slots = new Map<string, Set<number>>();
  for (const override of overrides) {
    if (override.recurringEventId !== undefined && override.originalStartUtc !== undefined) {
      const key = masterKey(override.accountId, override.calendarId, override.recurringEventId);
      let set = slots.get(key);
      if (!set) {
        set = new Set();
        slots.set(key, set);
      }
      set.add(override.originalStartUtc);
    }
  }
  return (master) => slots.get(masterKey(master.accountId, master.calendarId, master.id));
};

/**
 * A generated occurrence as the views carry it: the master's fields with
 * the instance's times, an `id` of `<masterId>__<originalStartUtc>`, and
 * `recurringEventId` + `originalStartUtc` naming its slot in the series.
 */
export const occurrenceRecord = (master: EventRecord, instance: EventInstance): EventRecord =>
  EventRecord.make({
    ...master,
    endDate: instance.endDate,
    endUtc: instance.endUtc,
    id: drawnOccurrenceId(master.id, instance.originalStartUtc),
    originalStartUtc: instance.originalStartUtc,
    recurrence: undefined,
    recurringEventId: master.id,
    startDate: instance.startDate,
    startUtc: instance.startUtc,
  });

/** The id of a generated occurrence: its slot in the series. */
export const drawnOccurrenceId = (masterId: string, originalStartUtc: number): string =>
  `${masterId}__${originalStartUtc}`;

/**
 * Checks for the id the window gives a generated occurrence. For Google
 * this distinguishes it from a stored exception with its own id. Apple
 * uses the same slot-based id even for an occurrence edited on its own.
 */
export const isDrawnOccurrence = (
  event: Pick<EventRecord, 'id' | 'originalStartUtc' | 'recurringEventId'>,
): boolean =>
  event.recurringEventId !== undefined &&
  event.originalStartUtc !== undefined &&
  event.id === drawnOccurrenceId(event.recurringEventId, event.originalStartUtc);

/**
 * Assembles the renderable events for a range from a DB window: concrete
 * events pass through; recurring masters are expanded, with occurrences
 * shadowed by overrides (including cancelled ones) dropped. Expanded
 * instances are materialized as EventRecords carrying instance times and an
 * `id` of `<masterId>__<originalStartUtc>`.
 */
export const assembleWindow = (
  window: {
    readonly masters: ReadonlyArray<EventRecord>;
    readonly overrides: ReadonlyArray<EventRecord>;
    readonly singles: ReadonlyArray<EventRecord>;
  },
  rangeStartUtc: number,
  rangeEndUtc: number,
  /** Called for a master whose rule could not be expanded (it is left out). */
  onSkip?: (master: EventRecord, error: unknown) => void,
): Array<EventRecord> => {
  const slotsOf = overriddenSlots(window.overrides);
  const results: Array<EventRecord> = [...window.singles];

  for (const master of window.masters) {
    if (!master.recurrence || master.recurrence.length === 0) {
      continue;
    }
    let instances: ReadonlyArray<EventInstance>;
    try {
      instances = expandRecurringEvent(
        recurrenceMasterOf(master),
        rangeStartUtc,
        rangeEndUtc,
        slotsOf(master),
      );
    } catch (error) {
      // One unparseable or runaway rule must not blank the whole window;
      // the rest of the calendar still renders and the caller can log it.
      onSkip?.(master, error);
      continue;
    }
    for (const instance of instances) {
      results.push(occurrenceRecord(master, instance));
    }
  }

  return results.sort((a, b) => a.startUtc - b.startUtc);
};
