import type {
  Account,
  AccountSyncStatus,
  MirrorView,
  BackendPayload,
  BirthdayOccurrence,
  BirthdayPeople,
  BirthdayRecord,
  BirthdayReminder,
  BirthdayReminderOverrides,
  BirthdayReminderSettings,
  BackendSuccess,
  CalendarInfo,
  Contact,
  EventNotificationSettings,
  EventRecord,
  GeoLocation,
  GeoPoint,
  Invitation,
  NewEventSettings,
  OnboardingState,
  PendingOpSummary,
  PlaceMap,
  PlaceSuggestion,
  RejectedChange,
  TaskListInfo,
  TaskRecord,
  TimeZoneSettings,
  ViewPreferences,
} from '@calendar/core';
import {
  awaitsReply,
  birthdayMergeKey,
  canonicalBirthdayReminders,
  findBirthdayOverride,
  isCalendarWritable,
  placeMapLayout,
  resolveTimeZones,
  TaskNotificationSettings,
  Temporal,
} from '@calendar/core';
import { RegistryContext, useAtomValue } from '@effect/atom-react';
import { Effect, Option } from 'effect';
import { AsyncResult, type Atom, AtomRegistry } from 'effect/reactivity';
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { pendingOpsRead } from './accountRemoval.ts';
import {
  type BackendAtoms,
  currentEventKey,
  type MapSnapshotParams,
  mapSnapshotKey,
  type MutationName,
  rangeKey,
  runMutation,
} from './atoms.ts';
import {
  overrideFailed,
  overrideSaved,
  type OverrideSaves,
  pendingOverride,
} from './birthdayOverrideSaves.ts';
import { settingsEditorView } from './settingsEditor.ts';
import { watchToday } from './wallClock.ts';

const AtomsContext = createContext<BackendAtoms | null>(null);

export const BackendProvider = ({
  atoms,
  children,
}: {
  atoms: BackendAtoms;
  children: ReactNode;
}) => createElement(AtomsContext.Provider, { value: atoms }, children);

export const useBackendAtoms = (): BackendAtoms => {
  const atoms = useContext(AtomsContext);
  if (!atoms) {
    throw new Error('useBackendAtoms requires a BackendProvider');
  }
  return atoms;
};

/**
 * Binds backend-side invalidation keys into the atom runtime for the lifetime
 * of the component (mount once near the app root).
 */
export const useBackendInvalidations = (
  subscribe: (listener: (keys: ReadonlyArray<unknown>) => void) => () => void,
): void => {
  const atoms = useBackendAtoms();
  const registry = useContext(RegistryContext);
  useEffect(() => atoms.bindInvalidations(registry, subscribe), [atoms, registry, subscribe]);
};

/** Unwraps AsyncResult list atoms: previous success during refetch, [] initially. */
const unwrapList = <A>(
  result: AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>,
): ReadonlyArray<A> => Option.getOrElse(AsyncResult.value(result), (): ReadonlyArray<A> => []);

export const useAccounts = (): ReadonlyArray<Account> =>
  unwrapList(useAtomValue(useBackendAtoms().accounts));

export const useCalendars = (): ReadonlyArray<CalendarInfo> =>
  unwrapList(useAtomValue(useBackendAtoms().calendars));

/** Queue of local changes not yet acknowledged by Google. */
export const usePendingOps = (): ReadonlyArray<PendingOpSummary> =>
  unwrapList(useAtomValue(useBackendAtoms().pendingOps));

/**
 * The queue, or 'loading' / 'failed' until a read succeeded: for a
 * question that counts what would be lost, where `usePendingOps`'s empty
 * fallback would read as "nothing unsynced". A failed refresh counts as
 * failed too — the last good read may be stale.
 */
export const usePendingOpsRead = (): ReadonlyArray<PendingOpSummary> | 'failed' | 'loading' =>
  pendingOpsRead(useAtomValue(useBackendAtoms().pendingOps));

/**
 * The changes Google turned down for good that are still kept, newest
 * first. Undefined until a read succeeded: the toast that tells of a new
 * one reads "nothing kept yet" apart from "not read yet"
 * (`useRejectedNotice`). A refresh keeps the last list.
 */
export const useRejectedChangesRead = (): ReadonlyArray<RejectedChange> | undefined =>
  Option.getOrUndefined(AsyncResult.value(useAtomValue(useBackendAtoms().rejectedChanges)));

/** The kept rejected changes for a list: empty until they are read. */
export const useRejectedChanges = (): ReadonlyArray<RejectedChange> =>
  unwrapList(useAtomValue(useBackendAtoms().rejectedChanges));

/**
 * The invitations awaiting the user's reply on shown calendars (Google's
 * primary ones, Apple Calendar's), soonest first: a series once, by its
 * next occurrence, with what each collides with.
 */
export const useInvitations = (timeZone: string): ReadonlyArray<Invitation> => {
  const atom = useBackendAtoms().invitations(timeZone);
  const registry = useContext(RegistryContext);
  // Read again each minute too: one ends, or a series moves on to its
  // next occurrence, with no write to say so. The list keeps its rows
  // while it is read.
  const minute = useNow();
  useEffect(() => {
    registry.refresh(atom);
  }, [atom, minute, registry]);
  return unwrapList(useAtomValue(atom));
};

/**
 * Whether a drawn event is an invitation awaiting the user's reply
 * (`awaitsReply`): a Google one on its account's primary calendar, by the
 * account's address; an Apple one by EventKit's mark of the current user.
 * The grids draw such an event paler, with an envelope.
 */
export const useAwaitingReply = (): ((
  event: Pick<EventRecord, 'accountId' | 'attendees' | 'calendarId' | 'organizerEmail' | 'status'>,
) => boolean) => {
  const calendars = useCalendars();
  const accounts = useAccounts();
  return useMemo(() => {
    const primary = new Set(
      calendars
        .filter((calendar) => calendar.isPrimary)
        .map((calendar) => `${calendar.accountId}/${calendar.id}`),
    );
    const emails = new Map(accounts.map((account) => [account.id, account.email] as const));
    return (event) =>
      awaitsReply(event, {
        accountEmail: emails.get(event.accountId),
        primary: primary.has(`${event.accountId}/${event.calendarId}`),
      });
  }, [accounts, calendars]);
};

/** Every calendar mirror with its state on this device. */
export const useMirrors = (): ReadonlyArray<MirrorView> =>
  unwrapList(useAtomValue(useBackendAtoms().mirrors));

/** Events history import progress per account. */
export const useSyncStatus = (): ReadonlyArray<AccountSyncStatus> =>
  unwrapList(useAtomValue(useBackendAtoms().syncStatus));

/**
 * Returns a range's events, keeping the previous range's events on screen
 * while a brand-new range atom is still loading — continuous navigation
 * (panning across days) never flashes an empty grid between ranges.
 */
export const useEventsInRangeStable = (
  rangeStartUtc: number,
  rangeEndUtc: number,
): ReadonlyArray<EventRecord> => {
  const atoms = useBackendAtoms();
  const result = useAtomValue(atoms.eventsInRange(rangeKey(rangeStartUtc, rangeEndUtc)));
  const value = AsyncResult.value(result);
  const [previous, setPrevious] = useState<ReadonlyArray<EventRecord>>([]);
  if (Option.isSome(value) && value.value !== previous) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setPrevious(value.value);
  }
  return Option.isSome(value) ? value.value : previous;
};

/**
 * Whether what the grid draws is being read again — a range's events and
 * tasks, and the open to-dos due before `today` that stand on today —
 * the stable hooks holding the rows they had meanwhile. A write
 * invalidates them before its reply resolves, so once the reply is back
 * and this is false, the rows hold the write.
 */
export const useGridRefreshing = (
  rangeStartUtc: number,
  rangeEndUtc: number,
  startDate: string,
  endDate: string,
  today: string,
): boolean => {
  const atoms = useBackendAtoms();
  const events = useAtomValue(atoms.eventsInRange(rangeKey(rangeStartUtc, rangeEndUtc)));
  const tasks = useAtomValue(atoms.tasksInRange(`${startDate}:${endDate}`));
  const overdue = useAtomValue(atoms.overdueTasks(today));
  return events.waiting || tasks.waiting || overdue.waiting;
};

/**
 * Typeahead rows for a query, holding the previous list while the next
 * one loads so a dropdown never flickers empty between keystrokes. An
 * empty query yields [] without asking the backend. `stale` = the rows
 * belong to an earlier query: show them, never select them.
 */
const useStaleSearch = <A>(
  atomFor: (key: string) => Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>,
  query: string,
  limit: number,
): { readonly rows: ReadonlyArray<A>; readonly stale: boolean } => {
  const trimmed = query.trim();
  const result = useAtomValue(atomFor(`${String(limit)}:${trimmed}`));
  const value = AsyncResult.value(result);
  const [previous, setPrevious] = useState<ReadonlyArray<A>>([]);
  if (Option.isSome(value) && value.value !== previous) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setPrevious(value.value);
  }
  if (trimmed === '') {
    return { rows: [], stale: false };
  }
  return Option.isSome(value)
    ? { rows: value.value, stale: false }
    : { rows: previous, stale: true };
};

/** Invitee suggestions for a query (device + Google contacts, and the people met). */
export const useContactsSearch = (
  query: string,
  limit = 8,
): { readonly contacts: ReadonlyArray<Contact>; readonly stale: boolean } => {
  const { rows, stale } = useStaleSearch(useBackendAtoms().contactsSearch, query, limit);
  return { contacts: rows, stale };
};

/** Location typeahead rows for `query` (MapKit through the backend). */
export const usePlacesSearch = (
  query: string,
  limit = 6,
): { readonly places: ReadonlyArray<PlaceSuggestion>; readonly stale: boolean } => {
  const { rows, stale } = useStaleSearch(useBackendAtoms().placesSearch, query, limit);
  return { places: rows, stale };
};

/**
 * Coordinates for location text ('' asks nothing). A failed lookup reads
 * as "no coordinates" — a map is a nicety, never an error in the editor.
 */
export const useLocationGeo = (
  location: string,
): { readonly geo: GeoLocation | null; readonly loading: boolean } => {
  const result = useAtomValue(useBackendAtoms().locationGeo(location));
  return {
    geo: AsyncResult.isSuccess(result) ? result.value : null,
    loading: AsyncResult.isInitial(result) || (result.waiting && !AsyncResult.isFailure(result)),
  };
};

/**
 * A static map image, base64 PNG; null while loading, failed, or not
 * asked. `fitted`: it is the `rect` asked for (a native side from before
 * rects answers with its own fixed map, which pins drawn over it would
 * not fit).
 */
export const useMapSnapshot = (
  params: MapSnapshotParams | null,
): { readonly fitted: boolean; readonly loading: boolean; readonly pngBase64: string | null } => {
  const result = useAtomValue(useBackendAtoms().mapSnapshot(params ? mapSnapshotKey(params) : ''));
  const value = AsyncResult.isSuccess(result) ? result.value : null;
  return {
    fitted: value?.fitted === true,
    loading: AsyncResult.isInitial(result),
    pngBase64: value?.pngBase64 ?? null,
  };
};

/**
 * The Assistant's map of a few places: where they go (`placeMapLayout`)
 * and the image of exactly that stretch of the world, for the app to draw
 * its own pins over. `loading` until the image is here; `none` with
 * nothing to draw — no place or no room, no map from this platform, or a
 * native side from before rects, whose fixed map the pins would not fit.
 */
export type PlaceMapState =
  | { readonly kind: 'loading'; readonly layout: PlaceMap }
  | { readonly image: string; readonly kind: 'ready'; readonly layout: PlaceMap }
  | { readonly kind: 'none' };

/**
 * A native side from before rects answered with its own fixed map: it
 * always will, so later maps ask nothing, rather than each showing a box
 * that comes and goes.
 */
let rectsUnanswered = false;

export const usePlaceMap = (
  places: ReadonlyArray<GeoPoint>,
  {
    appearance,
    height,
    scale,
    width,
  }: {
    readonly appearance: 'dark' | 'light';
    readonly height: number;
    /** Pixels per point, 1 to 3. */
    readonly scale: number;
    /** Points; 0 until measured. */
    readonly width: number;
  },
): PlaceMapState => {
  const layout =
    width > 0 && !rectsUnanswered ? placeMapLayout(places, { height, width }) : undefined;
  const [first] = places;
  const snapshot = useMapSnapshot(
    layout && first
      ? {
          appearance,
          height,
          lat: first.lat,
          lng: first.lng,
          rect: layout.rect,
          scale: Math.min(Math.max(Math.round(scale), 1), 3),
          width,
        }
      : null,
  );
  const unfitted = !snapshot.loading && snapshot.pngBase64 !== null && !snapshot.fitted;
  useEffect(() => {
    if (unfitted) {
      rectsUnanswered = true;
    }
  }, [unfitted]);
  if (layout === undefined) {
    return { kind: 'none' };
  }
  if (snapshot.loading) {
    return { kind: 'loading', layout };
  }
  return snapshot.fitted && snapshot.pngBase64 !== null
    ? { image: snapshot.pngBase64, kind: 'ready', layout }
    : { kind: 'none' };
};

/**
 * The rule lines of the series an event belongs to. An occurrence row
 * never carries them, so its master is read by id; a master (or a single
 * event) answers from the row itself. `loaded` is false while the master
 * is on its way — the repeat fields wait for it. Apple events are read
 * through, not stored: their master reads as null, so the rule stays
 * unknown (and uneditable) for them.
 */
export const useEventMaster = (
  event: EventRecord | undefined,
): {
  /**
   * The read has answered, with the master or without one (an Apple
   * series never has one here): what the form shows of the rule is all
   * there will be.
   */
  readonly answered: boolean;
  /**
   * The series' own kind: an occurrence switched on its own can be the
   * other one. Undefined until read.
   */
  readonly isAllDay: boolean | undefined;
  readonly loaded: boolean;
  readonly recurrence: ReadonlyArray<string> | undefined;
  /** The series' zone: a timed one's days are read there. */
  readonly startTimeZone: string | undefined;
  /** The series' first start: a "following" edit from there is a series edit. */
  readonly startUtc: number | undefined;
} => {
  const masterId = event?.recurringEventId;
  const key = event && masterId ? `${event.accountId}|${event.calendarId}|${masterId}` : '';
  const result = useAtomValue(useBackendAtoms().eventById(key));
  if (key === '') {
    return {
      answered: true,
      isAllDay: event?.isAllDay,
      loaded: true,
      recurrence: event?.recurrence,
      startTimeZone: event?.startTimeZone,
      startUtc: event?.startUtc,
    };
  }
  return AsyncResult.isSuccess(result)
    ? {
        answered: true,
        isAllDay: result.value?.isAllDay,
        loaded: result.value !== null,
        recurrence: result.value?.recurrence,
        startTimeZone: result.value?.startTimeZone,
        startUtc: result.value?.startUtc,
      }
    : {
        answered: false,
        isAllDay: undefined,
        loaded: false,
        recurrence: undefined,
        startTimeZone: undefined,
        startUtc: undefined,
      };
};

/**
 * An event on screen as it is now (`currentEventKey`'s atom, read again
 * whenever events change): its row with any edit made since, or null once
 * it is gone. Until the backend has answered, and while it cannot (a
 * failed read is not "gone"), `shown`. A view that follows its event keeps
 * what this returns as the next `shown`: an occurrence edited on its own
 * has a new id, and a moved event is looked for where it is now.
 */
export const useCurrentEvent = (shown: EventRecord): EventRecord | null => {
  const result = useAtomValue(useBackendAtoms().currentEvent(currentEventKey(shown)));
  return AsyncResult.isSuccess(result) ? result.value : shown;
};

/** A task on screen as it is now; a loading or failed read keeps the last row shown. */
export const useCurrentTask = (shown: TaskRecord): TaskRecord | null => {
  const key = JSON.stringify({
    accountId: shown.accountId,
    listId: shown.listId,
    taskId: shown.id,
  });
  const result = useAtomValue(useBackendAtoms().currentTask(key));
  return AsyncResult.isSuccess(result) ? result.value : shown;
};

/** Task lists across accounts (for visibility toggles + connect rows). */
export const useTaskLists = (): ReadonlyArray<TaskListInfo> => {
  const atoms = useBackendAtoms();
  return unwrapList(useAtomValue(atoms.taskLists));
};

/**
 * Tasks due inside [startDate, endDate] (inclusive 'YYYY-MM-DD' bounds),
 * with the same keep-previous behavior as useEventsInRangeStable.
 */
export const useTasksInRangeStable = (
  startDate: string,
  endDate: string,
): ReadonlyArray<TaskRecord> => {
  const atoms = useBackendAtoms();
  const result = useAtomValue(atoms.tasksInRange(`${startDate}:${endDate}`));
  const value = AsyncResult.value(result);
  const [previous, setPrevious] = useState<ReadonlyArray<TaskRecord>>([]);
  if (Option.isSome(value) && value.value !== previous) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setPrevious(value.value);
  }
  return Option.isSome(value) ? value.value : previous;
};

/**
 * Open tasks due before `before` (today's 'YYYY-MM-DD'), for the overdue
 * chips on today; keep-previous like useTasksInRangeStable.
 */
export const useOverdueTasksStable = (before: string): ReadonlyArray<TaskRecord> => {
  const atoms = useBackendAtoms();
  const result = useAtomValue(atoms.overdueTasks(before));
  const value = AsyncResult.value(result);
  const [previous, setPrevious] = useState<ReadonlyArray<TaskRecord>>([]);
  if (Option.isSome(value) && value.value !== previous) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setPrevious(value.value);
  }
  return Option.isSome(value) ? value.value : previous;
};

/**
 * Today's ISO date in `timeZone`, looked at again at midnight and once a
 * minute (`watchToday`). React drops a day that is the one it has, so the
 * grid does not re-render every minute.
 */
export const useToday = (timeZone: string): string => {
  const [today, setToday] = useState(() => Temporal.Now.plainDateISO(timeZone).toString());
  // Also looks at once: a zone change (travel) may already be a new day.
  useEffect(() => watchToday(timeZone, setToday), [timeZone]);
  return today;
};

/**
 * Contact birthdays falling inside [startDate, endDate] (inclusive
 * 'YYYY-MM-DD' bounds), with the same keep-previous behavior as
 * useTasksInRangeStable.
 */
export const useBirthdaysInRangeStable = (
  startDate: string,
  endDate: string,
): ReadonlyArray<BirthdayOccurrence> => {
  const atoms = useBackendAtoms();
  const result = useAtomValue(atoms.birthdaysInRange(`${startDate}:${endDate}`));
  const value = AsyncResult.value(result);
  const [previous, setPrevious] = useState<ReadonlyArray<BirthdayOccurrence>>([]);
  if (Option.isSome(value) && value.value !== previous) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setPrevious(value.value);
  }
  return Option.isSome(value) ? value.value : previous;
};

/** The device-local reminder preferences; null until the first read resolves. */
export const useBirthdayReminderSettings = (): BirthdayReminderSettings | null => {
  const result = useAtomValue(useBackendAtoms().birthdayReminderSettings);
  return Option.getOrNull(AsyncResult.value(result));
};

/** Everyone with a birthday and the contacts without one; null until the first read resolves. */
export const useBirthdayPeople = (): BirthdayPeople | null => {
  const result = useAtomValue(useBackendAtoms().birthdayPeople);
  return Option.getOrNull(AsyncResult.value(result));
};

/** People with their own birthday reminders; null until the first read resolves. */
export const useBirthdayReminderOverrides = (): BirthdayReminderOverrides | null => {
  const result = useAtomValue(useBackendAtoms().birthdayReminderOverrides);
  return Option.getOrNull(AsyncResult.value(result));
};

export interface BirthdayOverrideEditor {
  /** Whether birthday reminders are on at all; an override fires only then. */
  readonly enabled: boolean;
  /** false until both settings have been read. */
  readonly loaded: boolean;
  /** Whether this person has their own reminders. */
  readonly overridden: boolean;
  /** The reminders that apply to this person: their own, else the general ones. */
  readonly reminders: ReadonlyArray<BirthdayReminder>;
  /** Back to the general reminders. */
  readonly reset: () => Promise<void>;
  /** Makes `reminders` this person's own (`[]`: none for them). */
  readonly save: (reminders: ReadonlyArray<BirthdayReminder>) => Promise<void>;
}

/**
 * The detail view's per-person reminder editor. A save shows its value at
 * once and keeps showing it until the refetch it set off has landed, so
 * two quick toggles both land; one that fails gives way to the save
 * before it. After that the stored list is the truth
 * again, so a change made elsewhere while the view stays open (Reset in
 * Settings, an import, the settings file) shows up instead of being
 * shadowed by the last value sent.
 *
 * Both settings are re-read as the view opens, and it reports `loaded`
 * only once they are back. On desktop, the first open after the general
 * lead days changed in the Settings window showed the old ones (the
 * main window's copy from an earlier open was still served; a reopen
 * was fresh), and the first toggle would have saved an override built
 * from them.
 */
export const useBirthdayOverrideEditor = (
  record: Pick<BirthdayRecord, 'day' | 'displayName' | 'month'>,
): BirthdayOverrideEditor => {
  const atoms = useBackendAtoms();
  const registry = useContext(RegistryContext);
  const settings = Option.getOrNull(
    AsyncResult.value(useAtomValue(atoms.birthdayReminderSettings)),
  );
  const overridesResult = useAtomValue(atoms.birthdayReminderOverrides);
  const overrides = Option.getOrNull(AsyncResult.value(overridesResult));
  // Set once the re-read is back, never cleared: a save's own refetch must
  // not unmount the controls.
  const [refreshed, setRefreshed] = useState(false);
  useEffect(() => {
    let active = true;
    const reread = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) => {
      registry.refresh(atom);
      return Effect.exit(AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }));
    };
    void Effect.runPromise(
      Effect.all(
        [reread(atoms.birthdayReminderSettings), reread(atoms.birthdayReminderOverrides)],
        { concurrency: 1 },
      ),
    ).then(() => {
      if (active) {
        setRefreshed(true);
      }
    });
    return () => {
      active = false;
    };
  }, [atoms, registry]);
  const loaded = refreshed && settings !== null && overrides !== null;
  const { setBirthdayReminderOverride } = useBackendMutations();
  const key = birthdayMergeKey(record);
  const [sent, setSent] = useState<OverrideSaves>([]);
  const lastSeq = useRef(0);
  const pending = pendingOverride(sent, key, overridesResult.waiting);
  if (sent.length > 0 && pending === undefined) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setSent([]);
  }
  const stored = overrides ? findBirthdayOverride(overrides, record)?.reminders : undefined;
  const own = pending ? pending.reminders : stored;
  const general = settings?.reminders ?? [];
  const save = (next: ReadonlyArray<BirthdayReminder> | null): Promise<void> => {
    lastSeq.current += 1;
    const seq = lastSeq.current;
    const reminders = next === null ? null : canonicalBirthdayReminders(next);
    setSent((saves) => [...saves, { key, reminders, saved: false, seq }]);
    return setBirthdayReminderOverride({
      day: record.day,
      displayName: record.displayName,
      month: record.month,
      reminders,
    }).then(
      () => setSent((saves) => overrideSaved(saves, seq)),
      (error: unknown) => {
        setSent((saves) => overrideFailed(saves, seq));
        throw error;
      },
    );
  };
  return {
    enabled: settings?.enabled ?? false,
    loaded,
    overridden: own !== undefined && own !== null,
    reminders: own ?? general,
    reset: () => save(null),
    save,
  };
};

/** The device-local event notification preferences; null until the first read resolves. */
export const useEventNotificationSettings = (): EventNotificationSettings | null => {
  const result = useAtomValue(useBackendAtoms().eventNotificationSettings);
  return Option.getOrNull(AsyncResult.value(result));
};

/** The device-local task notification preferences; null until the first read resolves. */
export const useTaskNotificationSettings = (): TaskNotificationSettings | null => {
  const result = useAtomValue(useBackendAtoms().taskNotificationSettings);
  return Option.getOrNull(AsyncResult.value(result));
};

/** The settings atoms an editor reads. */
type SettingAtom =
  | 'birthdayReminderSettings'
  | 'eventNotificationSettings'
  | 'newEventSettings'
  | 'taskNotificationSettings'
  | 'timeZoneSettings'
  | 'viewPreferences';

/**
 * A device-local setting as its editor sees it: the stored value until
 * the first change, then the last value sent until its saves are back and
 * the setting has been read again. Merging a change into the read value instead loses
 * the previous change whenever the second click lands before the re-read
 * (two quick toggles). After that read the stored value is the
 * truth again, whatever it says: other editors write the same keys (the
 * other window, an import, the settings file), and one that wrote while a
 * save was still out (a permission prompt holds it for as long as it is
 * open) would otherwise stay hidden and be written over on the next
 * save. A failed save falls back to the stored one (the last save only:
 * an earlier one failing leaves a later one's value in place).
 */
export const useSettingsEditor = <A extends object, R>(
  setting: SettingAtom,
  stored: A | null,
  persist: (next: A) => Promise<R>,
): readonly [current: A | null, save: (change: Partial<A>) => Promise<R>] => {
  const [sent, setSent] = useState<A | null>(null);
  const [inFlight, setInFlight] = useState(0);
  const lastSeq = useRef(0);
  // A save's invalidation runs before the save resolves, so once it is
  // back a setting that counts as read (`isSettingRead`) holds it.
  const atom: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> = useBackendAtoms()[setting];
  const { current, landed } = settingsEditorView(sent, stored, inFlight, useAtomValue(atom));
  if (landed) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setSent(null);
  }
  const save = (change: Partial<A>): Promise<R> => {
    if (!current) {
      return Promise.reject(new Error('The setting has not loaded yet.'));
    }
    const next = { ...current, ...change };
    lastSeq.current += 1;
    const seq = lastSeq.current;
    setSent(next);
    setInFlight((count) => count + 1);
    return persist(next)
      .catch((error: unknown) => {
        // Back to the stored value, unless a later save holds a newer one.
        if (seq === lastSeq.current) {
          setSent(null);
        }
        throw error;
      })
      .finally(() => setInFlight((count) => count - 1));
  };
  return [current, save];
};

/** The device-local time zones as stored (the device entry unresolved); null until the first read resolves. For the settings editor. */
export const useTimeZoneSettings = (): TimeZoneSettings | null => {
  const result = useAtomValue(useBackendAtoms().timeZoneSettings);
  return Option.getOrNull(AsyncResult.value(result));
};

/** The IANA zone this device is in right now; changes within a minute of the OS. */
export const useDeviceZone = (): string => useAtomValue(useBackendAtoms().deviceZone);

export interface TimeZones {
  /** false only before the first read; the roots gate on it so the grid never draws in the wrong zone. */
  readonly loaded: boolean;
  /** The zone the grid, "today" and the editors use. */
  readonly primary: string;
  /** The other zones, in settings order: the gutter's second line, chips and the editor helper. */
  readonly secondary: ReadonlyArray<string>;
}

const sameZones = (a: TimeZoneSettings, b: TimeZoneSettings): boolean =>
  a.primary === b.primary &&
  a.zones.length === b.zones.length &&
  a.zones.every((zone, index) => zone === b.zones[index]);

/**
 * The zones the calendar draws, as IANA ids: the stored entries resolved
 * against the device zone, so the grid follows the OS after a flight when
 * the device entry is the primary. Before the first read this is the
 * device zone alone; after it, the last loaded value survives the refetch
 * that follows a write, so a primary never falls back mid-session.
 */
export const useTimeZones = (): TimeZones => {
  const stored = useTimeZoneSettings();
  const deviceZone = useDeviceZone();
  const [last, setLast] = useState<TimeZoneSettings | null>(null);
  // Compared by content: the refetch that follows a write returns an
  // equal copy of what was stored, which must not re-render the grid.
  const unchanged = stored !== null && last !== null && sameZones(stored, last);
  if (stored !== null && !unchanged) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setLast(stored);
  }
  const settings = unchanged ? last : (stored ?? last);
  return useMemo(
    () =>
      settings === null
        ? { loaded: false, primary: deviceZone, secondary: [] }
        : { loaded: true, ...resolveTimeZones(settings, deviceZone) },
    [deviceZone, settings],
  );
};

/** The first run and the Getting started card on this device; null until the first read resolves. */
export const useOnboarding = (): OnboardingState | null => {
  const result = useAtomValue(useBackendAtoms().onboarding);
  return Option.getOrNull(AsyncResult.value(result));
};

/** Where new events start (the default calendar); null before the first read. */
export const useNewEventSettings = (): NewEventSettings | null => {
  const result = useAtomValue(useBackendAtoms().newEventSettings);
  return Option.getOrNull(AsyncResult.value(result));
};

/** The device-local view preferences; null until the first read resolves (treat as the defaults). */
export const useViewPreferences = (): ViewPreferences | null => {
  const result = useAtomValue(useBackendAtoms().viewPreferences);
  return Option.getOrNull(AsyncResult.value(result));
};

/** Reminders lists carry a color; Google lists render neutral. Both lanes need this. */
export const useListColorLookup = (): ((task: TaskRecord) => string | undefined) => {
  const taskLists = useTaskLists();
  return useMemo(() => {
    const colors = new Map(
      taskLists.map((list) => [`${list.accountId}:${list.id}`, list.colorHex]),
    );
    return (task: TaskRecord) => colors.get(`${task.accountId}:${task.listId}`);
  }, [taskLists]);
};

/** Whether a task's list refuses mutations, keyed by account and list id. */
export const useTaskReadOnlyLookup = (): ((task: TaskRecord) => boolean) => {
  const taskLists = useTaskLists();
  return useMemo(() => {
    const readOnlyLists = new Set(
      taskLists
        .filter((list) => list.readOnly === true)
        .map((list) => `${list.accountId}:${list.id}`),
    );
    return (task: TaskRecord) => readOnlyLists.has(`${task.accountId}:${task.listId}`);
  }, [taskLists]);
};

/**
 * Whether an event lives in a calendar we cannot write (a shared calendar
 * with reader access, a subscription, birthdays): its blocks open as a
 * viewer and never start a drag. EventMutations refuses the write too.
 */
export const useEventReadOnlyLookup = (): ((event: EventRecord) => boolean) => {
  const calendars = useCalendars();
  return useMemo(() => {
    const readOnly = new Set(
      calendars
        .filter((calendar) => !isCalendarWritable(calendar))
        .map((calendar) => `${calendar.accountId}:${calendar.id}`),
    );
    return (event: EventRecord) => readOnly.has(`${event.accountId}:${event.calendarId}`);
  }, [calendars]);
};

/**
 * Promise-returning mutation callbacks; each invalidates its reactivity keys.
 *
 * Each call runs on an fn atom of its own (`runMutation`): with one shared
 * atom per mutation a second quick call interrupted the first and both
 * read the second's result. No `useAtomSet` either — that hook mounts its
 * atom in an effect, and a fn atom needs no mount to be set: the registry
 * runs it and the reactivity keys fire on completion.
 */
export const useBackendMutations = () => {
  const atoms = useBackendAtoms();
  const registry = useContext(RegistryContext);
  return useMemo(() => {
    const set =
      <M extends MutationName>(name: M) =>
      (payload: BackendPayload<M>): Promise<BackendSuccess<M>> =>
        runMutation(registry, atoms, name, payload);
    return {
      addAccount: set('addAccount'),
      clearLocationCache: set('clearLocationCache'),
      completeTask: set('completeTask'),
      connectAppleCalendar: set('connectAppleCalendar'),
      connectContacts: set('connectContacts'),
      connectReminders: set('connectReminders'),
      convertEventToTask: set('convertEventToTask'),
      convertTaskToEvent: set('convertTaskToEvent'),
      createCalendar: set('createCalendar'),
      createEvent: set('createEvent'),
      createTask: set('createTask'),
      deleteEvent: set('deleteEvent'),
      deleteMirror: set('deleteMirror'),
      deleteRecurring: set('deleteRecurring'),
      deleteTask: set('deleteTask'),
      discardPendingOp: set('discardPendingOp'),
      dismissRejectedChanges: set('dismissRejectedChanges'),
      exportSettings: set('exportSettings'),
      getGoogleRequestCounts: set('getGoogleRequestCounts'),
      importSettings: set('importSettings'),
      moveEvent: set('moveEvent'),
      moveTask: set('moveTask'),
      previewDeleteTask: set('previewDeleteTask'),
      previewEventToTask: set('previewEventToTask'),
      previewMirror: set('previewMirror'),
      previewMove: set('previewMove'),
      previewMoveTask: set('previewMoveTask'),
      previewSeriesEdit: set('previewSeriesEdit'),
      previewSettingsImport: set('previewSettingsImport'),
      previewTaskToEvent: set('previewTaskToEvent'),
      removeAccount: set('removeAccount'),
      removeCalendar: set('removeCalendar'),
      renameCalendar: set('renameCalendar'),
      reorderTask: set('reorderTask'),
      resolveConflict: set('resolveConflict'),
      resolveLocation: set('resolveLocation'),
      respondToEvent: set('respondToEvent'),
      runMirrorsNow: set('runMirrorsNow'),
      saveMirror: set('saveMirror'),
      setBirthdayReminderOverride: set('setBirthdayReminderOverride'),
      setBirthdayReminderSettings: set('setBirthdayReminderSettings'),
      setCalendarColor: set('setCalendarColor'),
      setCalendarVisible: set('setCalendarVisible'),
      setEventNotificationSettings: set('setEventNotificationSettings'),
      setMirrorEnabled: set('setMirrorEnabled'),
      setNewEventSettings: set('setNewEventSettings'),
      setTaskListVisible: set('setTaskListVisible'),
      setTaskNotificationSettings: set('setTaskNotificationSettings'),
      setTimeZoneSettings: set('setTimeZoneSettings'),
      setViewPreferences: set('setViewPreferences'),
      syncNow: set('syncNow'),
      updateEvent: set('updateEvent'),
      updateOnboarding: set('updateOnboarding'),
      updateRecurring: set('updateRecurring'),
      updateTask: set('updateTask'),
    };
  }, [atoms, registry]);
};

/** The current time, updated every `intervalMs` (drives now-indicators). */
export const useNow = (intervalMs = 60_000): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
};
