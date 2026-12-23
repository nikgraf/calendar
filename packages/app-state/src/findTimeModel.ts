import { Effect } from 'effect';
import { type FinderReader, findSlotsFor } from '@calendar/ai';
import {
  type BackendClient,
  defaultFinderConstraints,
  type EventRecord,
  type FinderBounds,
  finderBoundsOf,
  finderCustomNote,
  finderDaysOf,
  type FinderDays,
  type FinderWindow,
  finderWindowOf,
  type FindSlotsConstraints,
  type FreeSlot,
  isDrawnOccurrence,
  isSameEvent,
  type RecurringScope,
  withFinderBounds,
  withFinderDays,
  withFinderWindow,
} from '@calendar/core';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  beginReading,
  endReading,
  type FinderContext,
  finderRequests,
  moveFinderContext,
} from './finderRequests.ts';
import { useToday } from './hooks.ts';
import { beginSearch, endSearch, nextRequest } from './threadRequests.ts';

/** What the finder's exclusion knows of an existing series' master (`useEventMaster`). */
export interface MasterSeries {
  readonly recurrence: ReadonlyArray<string> | undefined;
  readonly startUtc: number | undefined;
}

/**
 * Lines whose occurrences do not follow a shifted master: fixed dates
 * (RDATE) and rules that pin the clock (BYHOUR / BYMINUTE / BYSECOND),
 * which `updateRecurring` keeps as they are.
 */
const hasFixedClock = (recurrence: ReadonlyArray<string> | undefined): boolean =>
  (recurrence ?? []).some((line) => {
    const upper = line.toUpperCase();
    return (
      upper.startsWith('RDATE') ||
      (upper.startsWith('RRULE') && /BY(HOUR|MINUTE|SECOND)=/.test(upper))
    );
  });

/**
 * Rows the finder must not count as busy: what the save will move or
 * drop, read off `updateRecurring`. "This event": the row itself (by
 * identity, not id — an occurrence's drawn id becomes Google's once it
 * is edited on its own, which a sync can land mid-edit). "All events",
 * and "This and following" from the series' first occurrence: the master
 * shifts, so every occurrence drawn from its rule moves. A stored
 * exception goes with the new start only when the series no longer draws
 * its slot (Google cancels it then, verified live), which the slot picked
 * decides: a daily series moved by a whole day keeps it. So it stays
 * busy, the opened row included. "This and following" later in the
 * series: the split drops
 * every row from the split point, drawn or stored, and the earlier ones
 * stay. An occurrence placed by a fixed RDATE, or by a rule that pins
 * the clock (BYHOUR), stays put through either edit, and a drawn row
 * does not say what placed it, so such a series keeps every row busy;
 * so does a series whose master is
 * not here — Google's until it loads, an Apple series always, since its
 * rows are read through EventKit and never stored (a detached Apple
 * occurrence cannot be told apart either). Too busy is the safe side:
 * the finder never offers a slot the save would double-book.
 */
export const rescheduledEventExclusion = (
  existing: EventRecord | undefined,
  scope: RecurringScope,
  /** The series' master, undefined until loaded. */
  master?: MasterSeries,
): ((event: EventRecord) => boolean) | undefined => {
  if (!existing) {
    return undefined;
  }
  const masterId = existing.recurringEventId;
  const from = existing.originalStartUtc ?? existing.startUtc;
  const shiftsSeries =
    scope === 'series' ||
    (scope === 'following' && master?.startUtc !== undefined && from <= master.startUtc);
  const seriesStaysBusy = master === undefined || hasFixedClock(master.recurrence);
  return (event) => {
    if (event.accountId !== existing.accountId || event.calendarId !== existing.calendarId) {
      return false;
    }
    if (masterId === undefined || scope === 'instance') {
      return isSameEvent(event, existing);
    }
    if (event.recurringEventId !== masterId || seriesStaysBusy) {
      return false;
    }
    if (shiftsSeries) {
      return isDrawnOccurrence(event);
    }
    return (event.originalStartUtc ?? event.startUtc) >= from;
  };
};

/** A phrase whose reading was let go of: the days it names are the old zone's. */
const ZONE_MOVED = 'The time zone changed while reading — read it again.';

/**
 * The event form's "Find a time", shared by both shells: a few presets
 * (window, daily bounds, days, duration) over the pure solver, so a free
 * slot is a tap away with no model involved; a phrase, where the model
 * is available, fills the same constraints. The duration starts as the
 * form's own (the times it holds); a picked slot goes back into the form
 * through `applySlot` on the event model.
 */
export const useFindTimeModel = ({
  backend,
  contextKey,
  durationMinutes,
  excludeEvent,
  finder,
  onTitle,
  timeZone,
}: {
  readonly backend: BackendClient;
  /**
   * Names what `excludeEvent` depends on (the series edit's scope): when
   * it changes, slots found under the old exclusion are dropped, and a
   * search still out with them.
   */
  readonly contextKey?: string | undefined;
  /** The form's current duration (its start to its end), the finder's starting one. */
  readonly durationMinutes: number;
  /** Rows that are not busy time: the event being rescheduled (`rescheduledEventExclusion`). */
  readonly excludeEvent?: ((event: EventRecord) => boolean) | undefined;
  /** How a phrase is read: by the model chosen (`AssistantJobs`), the own one's tuned prompt or a server's general one. */
  readonly finder: FinderReader;
  /** A phrase named what the time is for: the form may take it as its title. */
  readonly onTitle?: ((title: string) => void) | undefined;
  readonly timeZone: string;
}) => {
  const today = useToday(timeZone);
  // A search or a read takes a while; a constraint changed, or the finder
  // reopened, meanwhile makes its answer stale. Each change bumps the
  // request, and an answer counts only while it is the latest.
  const requests = useRef(finderRequests({ contextKey, timeZone }));
  // The latest render's callback: the title it checks is the one typed by then.
  const onTitleRef = useRef(onTitle);
  useEffect(() => {
    onTitleRef.current = onTitle;
  }, [onTitle]);
  const [open, setOpen] = useState(false);
  const [constraints, setConstraints] = useState<FindSlotsConstraints>(() =>
    defaultFinderConstraints(durationMinutes, today),
  );
  const [phrase, setPhrase] = useState('');
  const [slots, setSlots] = useState<ReadonlyArray<FreeSlot> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Drops the slots on show and any answer still coming; nothing is busy after it. */
  const invalidate = () => {
    nextRequest(requests.current);
    setSlots(null);
    setError(null);
    setBusy(false);
  };
  /** A changed constraint drops the slots found for the old ones. */
  const update = (next: FindSlotsConstraints) => {
    invalidate();
    setConstraints(next);
  };
  // Gone (the kind flipped to a task): an answer still coming must not
  // touch the form, which stays mounted.
  useEffect(
    () => () => {
      nextRequest(requests.current);
    },
    [],
  );
  // The exclusion changed under the slots (the scope control), or the zone
  // their times are in: they were found with other rows free. A search
  // still out goes with them. A phrase being read still lands under a new
  // scope; in a new zone its days may be others, so it is to be read again.
  const moveContext = useEffectEvent((context: FinderContext) => {
    const dropped = moveFinderContext(requests.current, context);
    if (dropped === 'nothing') {
      return;
    }
    setSlots(null);
    setError(dropped === 'reading' ? ZONE_MOVED : null);
    if (dropped !== 'slots') {
      setBusy(false);
    }
  });
  useEffect(() => moveContext({ contextKey, timeZone }), [contextKey, timeZone]);

  const search = async () => {
    const mine = beginSearch(requests.current);
    setBusy(true);
    setError(null);
    try {
      const found = await Effect.runPromise(
        findSlotsFor(backend, constraints, timeZone, { exclude: excludeEvent }),
      );
      if (mine !== requests.current.latest) {
        return;
      }
      if ('reason' in found) {
        setSlots(null);
        setError(found.reason);
      } else {
        setSlots(found);
        setError(found.length === 0 ? 'No free slots match — widen the window?' : null);
      }
    } finally {
      endSearch(requests.current, mine);
      if (mine === requests.current.latest) {
        setBusy(false);
      }
    }
  };

  /** Reads the phrase into the presets (and the title, when it names one); nothing is searched yet. */
  const readPhrase = async () => {
    if (!phrase.trim()) {
      return;
    }
    const mine = beginReading(requests.current);
    setBusy(true);
    setError(null);
    try {
      // A phrase that does not say how long searches for the duration on show.
      const parsed = await finder({
        fallbackDurationMinutes: constraints.durationMinutes,
        phrase,
        referenceDate: today,
        timeZone,
      });
      if (mine !== requests.current.latest) {
        return;
      }
      if (parsed.kind === 'rejected') {
        setError(parsed.reason);
        return;
      }
      update(parsed.constraints);
      if (parsed.title) {
        onTitleRef.current?.(parsed.title);
      }
    } catch {
      if (mine === requests.current.latest) {
        setError('The Assistant’s model is not available.');
      }
    } finally {
      endReading(requests.current, mine);
      if (mine === requests.current.latest) {
        setBusy(false);
      }
    }
  };

  return {
    bounds: finderBoundsOf(constraints),
    busy,
    close: () => {
      invalidate();
      setOpen(false);
    },
    constraints,
    /** What a phrase set that no preset names, in words; null when the controls say it all. */
    customNote: finderCustomNote(constraints, today),
    days: finderDaysOf(constraints),
    error,
    open,
    /** Opens on the form's duration now, this week, any day and time. */
    openFinder: () => {
      update(defaultFinderConstraints(durationMinutes, today));
      setOpen(true);
    },
    phrase,
    readPhrase,
    search,
    setBounds: (bounds: FinderBounds) => update(withFinderBounds(constraints, bounds)),
    setDays: (days: FinderDays) => update(withFinderDays(constraints, days)),
    setDuration: (minutes: number) => update({ ...constraints, durationMinutes: minutes }),
    setPhrase,
    setWindow: (window: FinderWindow) => update(withFinderWindow(constraints, window, today)),
    slots,
    window: finderWindowOf(constraints, today),
  };
};
