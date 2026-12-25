import { describeConflict, type ParkedOpSummary, type RejectedChange } from '@calendar/core';
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { type MutationNotice, subscribeMutationNotices } from './mutationGuard.ts';

/**
 * How long a failed write's notice stays on screen. The conflict banner
 * is not transient: it stays until the change is resolved.
 */
export const NOTICE_MS = 6000;

/** A failed write's toast, first line; the notice's detail is the second. */
export const mutationNoticeText = (notice: MutationNotice): string =>
  `Couldn’t ${notice.action} — the change was not applied.`;

/** A transient notice on screen, with the number of the publish that raised it. */
export interface ShownNotice<T> {
  readonly id: number;
  readonly value: T;
}

/**
 * The latest failed write, gone NOTICE_MS after it arrived; a newer one
 * replaces it and starts the clock again. The same refusal published twice
 * comes back with a new id, so a toast keyed by it mounts (and is
 * announced) again.
 */
export const useMutationNotice = (): ShownNotice<MutationNotice> | null => {
  const [shown, setShown] = useState<ShownNotice<MutationNotice> | null>(null);
  useEffect(() => subscribeMutationNotices((value, id) => setShown({ id, value })), []);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const timer = setTimeout(() => setShown((now) => (now === shown ? null : now)), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  return shown;
};

/**
 * How long the toast for a change Google rejected stays: longer than the
 * others, since it holds a button to press and two lines to read first.
 * What it says is on the list it opens for as long as the person keeps it.
 */
export const REJECTED_NOTICE_MS = 10_000;

/** What `useRejectedNotice` keeps between renders (`rejectedNoticeStep`). */
export interface RejectedNoticeState {
  /** The ids of the rejected changes already told of; null until the kept list was first read. */
  readonly seen: ReadonlySet<string> | null;
  readonly shown: ShownNotice<ReadonlyArray<RejectedChange>> | null;
}

export const NO_REJECTED_NOTICE: RejectedNoticeState = { seen: null, shown: null };

/**
 * The toast's state after the kept list of rejected changes was read
 * (`changes`; undefined while it has not been). The first read only
 * notes what is there: what was rejected before this toast was mounted
 * is on the list, not news. From then on a change it has not seen raises
 * the toast, beside the ones it is still showing, so three rejected in a
 * row read "3 changes" and not the last one's name. The notice's number
 * is when the newest of them was rejected: every toast on a phone's
 * screens reads the same list and so offers the same number
 * (`firstToTell`). A notice numbered `hidden` or lower has had its
 * button pressed, on this screen or another (`hideRejectedThrough`): it
 * goes, and a later change does not bring its changes back with it.
 * Returns `state` itself when nothing changes.
 */
export const rejectedNoticeStep = (
  state: RejectedNoticeState,
  changes: ReadonlyArray<RejectedChange> | undefined,
  hidden = 0,
): RejectedNoticeState => {
  const up = state.shown !== null && state.shown.id <= hidden ? { ...state, shown: null } : state;
  if (changes === undefined) {
    return up;
  }
  const { seen } = up;
  if (seen === null) {
    return { seen: new Set(changes.map((change) => change.id)), shown: null };
  }
  const fresh = changes.filter((change) => !seen.has(change.id));
  if (fresh.length === 0) {
    return up;
  }
  return {
    seen: new Set([...seen, ...fresh.map((change) => change.id)]),
    shown: {
      id: Math.max(...fresh.map((change) => change.at)),
      value: [...fresh, ...(up.shown?.value ?? [])],
    },
  };
};

// The number of the last rejected-change notice whose button was pressed.
// One value for the app: a phone has a toast on every screen, and the one
// under Settings would still be up when the person comes back from the
// list its twin opened.
let hiddenThrough = 0;
const hiddenListeners = new Set<() => void>();
const subscribeHidden = (listener: () => void): (() => void) => {
  hiddenListeners.add(listener);
  return () => {
    hiddenListeners.delete(listener);
  };
};
const readHidden = (): number => hiddenThrough;

/** The notice numbered `id` had its button pressed: every toast showing it, or an older one, goes. */
const hideRejectedThrough = (id: number): void => {
  if (id <= hiddenThrough) {
    return;
  }
  hiddenThrough = id;
  for (const listener of hiddenListeners) {
    listener();
  }
};

/** `shown` without the changes taken off the list meanwhile; itself when all are still kept. */
const stillKept = (
  shown: ShownNotice<ReadonlyArray<RejectedChange>> | null,
  changes: ReadonlyArray<RejectedChange> | undefined,
): ShownNotice<ReadonlyArray<RejectedChange>> | null => {
  if (shown === null || changes === undefined) {
    return shown;
  }
  const kept = shown.value.filter((change) => changes.some((entry) => entry.id === change.id));
  if (kept.length === shown.value.length) {
    return shown;
  }
  return kept.length === 0 ? null : { id: shown.id, value: kept };
};

/**
 * The toast for changes Google rejected: the ones that joined the kept
 * list (`useRejectedChangesRead`) since this toast was mounted, newest
 * first, gone REJECTED_NOTICE_MS after the latest or when `hide` is called
 * (its button was pressed), on every screen that shows it. One the person
 * takes off the list leaves the toast too.
 */
export const useRejectedNotice = (
  changes: ReadonlyArray<RejectedChange> | undefined,
): {
  readonly hide: () => void;
  readonly shown: ShownNotice<ReadonlyArray<RejectedChange>> | null;
} => {
  const [state, setState] = useState(NO_REJECTED_NOTICE);
  // The list is this hook's input, so what it shows follows in the same
  // render: an effect would draw the list's new state without its toast first.
  const hidden = useSyncExternalStore(subscribeHidden, readHidden, readHidden);
  const next = rejectedNoticeStep(state, changes, hidden);
  if (next !== state) {
    setState(next);
  }
  const { shown } = next;
  useEffect(() => {
    if (shown === null) {
      return;
    }
    const timer = setTimeout(
      () => setState((now) => (now.shown === shown ? { ...now, shown: null } : now)),
      REJECTED_NOTICE_MS,
    );
    return () => clearTimeout(timer);
  }, [shown]);
  return {
    hide: () => {
      if (shown !== null) {
        hideRejectedThrough(shown.id);
      }
    },
    shown: stillKept(shown, changes),
  };
};

const lastTold = new Map<string, number>();

/**
 * Whether this offer is the first for a notice of `kind` numbered `id`:
 * every toast mounted on a phone's screens receives the same publish, and
 * only the first to offer it may announce it — an older or equal number
 * has been told already.
 */
export const firstToTell = (kind: string, id: number): boolean => {
  if (id <= (lastTold.get(kind) ?? 0)) {
    return false;
  }
  lastTold.set(kind, id);
  return true;
};

/**
 * Parked changes a screen reader has not been told about yet. `told` holds
 * the ids already announced that are still parked; a change that leaves the
 * queue is forgotten, so the set never outgrows the queue.
 */
export const freshConflicts = (
  told: ReadonlySet<string>,
  parked: ReadonlyArray<ParkedOpSummary>,
): { readonly fresh: ReadonlyArray<ParkedOpSummary>; readonly told: ReadonlySet<string> } => ({
  fresh: parked.filter((op) => !told.has(op.id)),
  told: new Set(parked.map((op) => op.id)),
});

/**
 * What a screen reader hears when changes park: the first new one's
 * headline, as the banner and the conflict alert word it, and how many more
 * arrived with it. Undefined when nothing is new.
 */
export const conflictAnnouncement = (
  fresh: ReadonlyArray<ParkedOpSummary>,
  timeZone: string,
): string | undefined => {
  const first = fresh[0];
  if (!first) {
    return undefined;
  }
  const { headline } = describeConflict(first, timeZone);
  const more = fresh.length - 1;
  return more === 0
    ? `Sync conflict: ${headline}`
    : `Sync conflict: ${headline} ${String(more)} more ${more === 1 ? 'change also conflicts' : 'changes also conflict'}.`;
};

/**
 * Tells a screen reader about each change that parks, once: on mount for
 * what is already parked, then whenever a new one joins the queue — never
 * for a re-render of the same queue, nor for a change being resolved.
 */
export const useConflictAnnouncement = (
  parked: ReadonlyArray<ParkedOpSummary>,
  timeZone: string,
  announce: (text: string) => void,
): void => {
  const told = useRef<ReadonlySet<string>>(new Set());
  const update = useEffectEvent(() => {
    const next = freshConflicts(told.current, parked);
    told.current = next.told;
    const text = conflictAnnouncement(next.fresh, timeZone);
    if (text !== undefined) {
      announce(text);
    }
  });
  const ids = parked.map((op) => op.id).join('\n');
  useEffect(() => update(), [ids]);
};
