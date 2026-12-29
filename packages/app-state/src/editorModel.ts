import {
  appendLink,
  byDayError,
  repeatUntilError,
  isCalendarWritable,
  isLossy,
  isTaskToEventLossy,
  moveLossSummary,
  seriesEditLossSummary,
  placeDefaultCalendar,
  taskRecurrenceFromLines,
  taskToEventLossSummary,
  timeFieldsChanged,
  addDaysToPlainDate,
  buildRecurrenceRule,
  buildEventTimes,
  canonicalReminders,
  daysBetweenPlainDates,
  draftMinutes,
  editorDatesOf,
  emailKey,
  geoMatches,
  meetingUrl,
  newEventLossSummary,
  openInMapsUrl,
  placeSuggestionLabel,
  shiftEditorTimes,
  slotTimes,
  switchesKindAsWhole,
  toZonedDateTime,
  validateEventDraft,
  type Account,
  type Attendee,
  type AttendeeInput,
  type ByDay,
  type CalendarInfo,
  type DraftEventTimes,
  type DraftShift,
  type EditorTimeFields,
  type EventConvertValues,
  type EventDraft,
  type EventRecord,
  EventReminders,
  type EventVisibility,
  type FreeSlot,
  type GeoLocation,
  type ItemKind,
  MAX_REMINDER_OVERRIDES,
  type PlaceSuggestion,
  type RecurrenceFrequency,
  type RecurringScope,
  ReminderOverride,
  type RsvpResponse,
  type TaskConvertValues,
  type TaskListInfo,
  type TaskRecord,
  type TaskRecurrence,
  type Temporal,
} from '@calendar/core';
import { useCallback, useRef, useState } from 'react';
import { errorMessage } from './action.ts';
import { runAskedSave, type SaveAsk, type SavedForm } from './askedSave.ts';
import { deleteQuestion, deleteScope } from './deleteQuestion.ts';
import { keptAsSaid, latestWord, locationToLookUp, pinOfPick } from './editorLocation.ts';
import {
  eventEditorChanges,
  type EventEditorValues,
  remindersKey,
  vouchedGeo,
} from './eventEditorChanges.ts';
import {
  useAccounts,
  useBackendMutations,
  useEventMaster,
  useLocationGeo,
  useNewEventSettings,
} from './hooks.ts';
import { useLatest } from './latest.ts';
import { useOneWrite } from './oneWrite.ts';
import { repeatEndError, useRepeatState } from './repeatState.ts';
import { formEventLoss } from './taskFormLoss.ts';
import { keepTyping, withTypedGuest } from './typedGuest.ts';
import type { CreatedItem } from './createdItem.ts';

/**
 * Fields a parsed phrase can prefill. Structural on purpose so app-state
 * stays independent of the AI package.
 */
export interface EventEditorPrefill {
  /** The times came from a meal or part-of-day word, not a stated clock time: shown as assumed until set. */
  readonly assumedTime?: boolean | undefined;
  readonly date: string;
  /** The day it ends on, when not `date` (see `EditorTimeFields`): only the form sets one. */
  readonly endDate?: string | undefined;
  readonly endTime: string;
  readonly isAllDay: boolean;
  readonly location?: string | undefined;
  readonly recurrence?:
    | {
        readonly byDay?: ReadonlyArray<ByDay> | undefined;
        readonly count?: number | undefined;
        readonly freq: RecurrenceFrequency;
        readonly interval?: number | undefined;
        readonly untilDate?: string | undefined;
      }
    | undefined;
  readonly startTime: string;
  readonly title: string;
}

/** What an editor is opened with: an existing event, or a prefilled slot. */
export interface EventEditorSeed {
  /** `accountId:calendarId` to create in; wins over the remembered calendar. */
  readonly calendarKey?: string | undefined;
  /**
   * The task this (otherwise new) event replaces: Save converts it — the
   * event is created from the form, then the task is deleted — after
   * confirming what the task holds that an event cannot.
   */
  readonly convertFromTask?: TaskRecord | undefined;
  readonly event?: EventRecord;
  /**
   * Days drawn in the all-day lane, from `initialDate` to this last one:
   * the event opens as all-day over them.
   */
  readonly initialAllDay?: { readonly endDate: string };
  readonly initialDate: Temporal.PlainDate;
  readonly initialHour?: number;
  /**
   * The scope an existing series opens in ('instance' by default). The
   * detail views pass the one Convert was pressed at: it decides whether
   * the series converts or the one occurrence.
   */
  readonly initialScope?: RecurringScope | undefined;
  /** A slot drawn on the time grid (`HH:MM`); wins over `initialHour`. */
  readonly initialTimes?: { readonly endTime: string; readonly startTime: string };
  /** Quick-add result: the user reviews it before anything is written. */
  readonly prefill?: EventEditorPrefill;
}

/**
 * The calendar the last new event was saved in, kept by the editor's JS
 * context (until the app quits on iOS; until the calendar window closes
 * on the Mac, which reopens it with a new renderer): where a new event
 * starts while Settings chooses no default calendar
 * ("Last used"), so a user whose primary calendar is not first need not
 * keep re-picking it. Add all ends in the form's own save: the event on
 * show counts.
 */
let lastUsedCalendarKey: string | null = null;
export const rememberCalendar = (calendarKey: string): void => {
  lastUsedCalendarKey = calendarKey;
};

/**
 * The calendar a new event opens in: the one its seed names, then the
 * default calendar of Settings, then the one used last this session, then
 * the first writable one — each only while a new event can go there.
 * `''` when no calendar can take one.
 */
export const initialCalendarKey = ({
  defaultKey,
  lastUsedKey,
  seedKey,
  writableKeys,
}: {
  readonly defaultKey: string | undefined;
  readonly lastUsedKey: string | null;
  readonly seedKey: string | undefined;
  readonly writableKeys: ReadonlyArray<string>;
}): string =>
  [seedKey, defaultKey, lastUsedKey].find(
    (key): key is string => key !== undefined && key !== null && writableKeys.includes(key),
  ) ??
  writableKeys[0] ??
  '';

/**
 * `key` while it names a calendar a new event can go to, else `fallback`:
 * a calendar remembered for a draft may have gone, or turned read-only,
 * since it was picked.
 */
export const writableCalendarKey = (
  calendars: ReadonlyArray<CalendarInfo>,
  key: string | undefined,
  fallback: string,
): string =>
  key !== undefined &&
  calendars.some(
    (calendar) => isCalendarWritable(calendar) && `${calendar.accountId}:${calendar.id}` === key,
  )
    ? key
    : fallback;

/**
 * The start and end a new event opens with: a quick-add result first, then
 * a slot drawn on the grid, then the clicked hour (one hour long; the last
 * hour ends at 23:59, since `24:00` is no valid time), then 09:00.
 */
export const seedTimeFields = (seed: EventEditorSeed): { endTime: string; startTime: string } => {
  const hour = seed.initialHour ?? 9;
  const clicked = slotTimes({ endMinute: (hour + 1) * 60, startMinute: hour * 60 });
  return {
    endTime: seed.prefill?.endTime ?? seed.initialTimes?.endTime ?? clicked.endTime,
    startTime: seed.prefill?.startTime ?? seed.initialTimes?.startTime ?? clicked.startTime,
  };
};

/**
 * The days a new event opens on when nothing is read from a phrase: the
 * ones drawn in the all-day lane, else the seed's one day with its times.
 */
const seedDayFields = (
  seed: EventEditorSeed,
): { date: string; endDate: string; isAllDay: boolean } => {
  const date = seed.initialDate.toString();
  return {
    date,
    endDate: seed.initialAllDay?.endDate ?? date,
    isAllDay: seed.initialAllDay !== undefined,
  };
};

/** The blank form a new event opened as, whatever a phrase made of it since. */
export const blankPrefill = (seed: EventEditorSeed): EventEditorPrefill => {
  const { prefill: _phrase, ...drawn } = seed;
  return { ...seedDayFields(drawn), ...seedTimeFields(drawn), title: '' };
};

/**
 * Calendars bucketed for a picker, in first-appearance order: per Google
 * account, and per EventKit source for Apple ones (`labelOf` names the
 * bucket, so each platform keeps its own wording).
 */
export const calendarGroups = (
  calendars: ReadonlyArray<CalendarInfo>,
  labelOf: (calendar: CalendarInfo) => string,
): ReadonlyArray<{ readonly calendars: ReadonlyArray<CalendarInfo>; readonly label: string }> =>
  groupsBy(calendars, labelOf).map(({ items, label }) => ({ calendars: items, label }));

/** Task lists bucketed for the task editor's picker, per account, in first-appearance order. */
export const taskListGroups = (
  lists: ReadonlyArray<TaskListInfo>,
  labelOf: (list: TaskListInfo) => string,
): ReadonlyArray<{ readonly label: string; readonly lists: ReadonlyArray<TaskListInfo> }> =>
  groupsBy(lists, labelOf).map(({ items, label }) => ({ label, lists: items }));

const groupsBy = <T>(
  items: ReadonlyArray<T>,
  labelOf: (item: T) => string,
): ReadonlyArray<{ readonly items: ReadonlyArray<T>; readonly label: string }> => {
  const groups = new Map<string, Array<T>>();
  for (const item of items) {
    const label = labelOf(item);
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return [...groups].map(([label, entries]) => ({ items: entries, label }));
};

/** Whether a calendar takes a guest list: a Google one does, one the app does not know is taken as one. */
const takesGuests = (calendar: CalendarInfo | undefined): boolean =>
  (calendar?.provider ?? 'google') === 'google';

/**
 * EventKit supplies guests and their replies, but only Google lets this
 * editor change them. Guest edits on a stored event need both calendars
 * to accept guests. An RSVP goes to the source calendar.
 *
 * A read-only calendar opens the event in a viewer. Moving a series
 * takes every occurrence, so an edit to one occurrence keeps its calendar.
 */
export const editorCapabilities = ({
  hasOwnAttendee,
  isExisting,
  isRecurring,
  scope,
  sourceCalendar,
  targetCalendar,
}: {
  readonly hasOwnAttendee: boolean;
  readonly isExisting: boolean;
  readonly isRecurring: boolean;
  readonly scope: RecurringScope;
  readonly sourceCalendar: CalendarInfo | undefined;
  readonly targetCalendar: CalendarInfo | undefined;
}) => {
  const readOnly =
    isExisting && sourceCalendar !== undefined && !isCalendarWritable(sourceCalendar);
  return {
    // A stored event's changes are written where it is stored, and a move
    // follows them (`save`): its guests need both calendars to take them.
    canInvite: takesGuests(targetCalendar) && (!isExisting || takesGuests(sourceCalendar)),
    canMoveCalendar: isExisting && !readOnly && (!isRecurring || scope === 'series'),
    canRsvp: (sourceCalendar?.provider ?? 'google') === 'google' && hasOwnAttendee,
    /** "Calendar default" is a Google concept; EventKit alarms are always explicit. */
    canUseDefaultReminders: (targetCalendar?.provider ?? 'google') === 'google',
    readOnly,
  };
};

/** A stored series' occurrence as the editor opened it. */
export interface OpenedOccurrence {
  readonly date: string;
  readonly endDate: string;
  readonly isAllDay: boolean;
  /**
   * A timed series whose occurrence falls on another day in the series'
   * own zone than the user sees: turned all-day it would keep that other
   * day (`kindSwitchedSeries`), so it turns one occurrence at a time.
   */
  readonly otherDayInOwnZone: boolean;
  /**
   * The series' rule names dates or hours of its own, so it switches
   * between timed and all-day one occurrence at a time
   * (`switchesKindAsWhole`). False until the series is read.
   */
  readonly switchesByOccurrence: boolean;
}

/**
 * Why a time edit of an existing repeating event cannot be saved, or
 * undefined. A series switches between timed and all-day on the days it
 * has, and an all-day one moves one occurrence at a time — the rules
 * EventMutations and the agent gateway enforce, checked here so the
 * editor can say so in words. One occurrence takes any change.
 */
export const recurringTimesError = ({
  date,
  endDate,
  isAllDay,
  opened,
  scope,
  timesChanged,
}: {
  /** The editor's date field now. */
  readonly date: string;
  /** The editor's end date field now. */
  readonly endDate: string;
  readonly isAllDay: boolean;
  /** The occurrence as the editor opened it, or where a Save that landed put it (`LandedSave`). */
  readonly opened: OpenedOccurrence;
  readonly scope: RecurringScope;
  /**
   * The time fields differ from how the form opened. Untouched times are
   * not sent, so they switch and move nothing, also where the form shows
   * an occurrence switched on its own, the other kind than its series.
   */
  readonly timesChanged: boolean;
}): string | undefined => {
  if (scope === 'instance' || !timesChanged) {
    return undefined;
  }
  // A switch keeps each occurrence's day (`kindSwitchedSeries`): a new
  // first day would be dropped there. Its length is the edit's.
  if (isAllDay !== opened.isAllDay) {
    if (opened.switchesByOccurrence) {
      return 'This repeating event’s rule names dates or hours of its own, so it switches between all-day and timed one occurrence at a time: choose “This event”.';
    }
    if (isAllDay && opened.otherDayInOwnZone) {
      return 'In its own time zone this repeating event falls on other days than you see, so it turns all-day one occurrence at a time: choose “This event”.';
    }
    return date === opened.date
      ? undefined
      : 'A repeating event switches between all-day and timed on the days it has: keep this date, or choose “This event”.';
  }
  // A series write keeps an all-day master's dates (EventMutations), so a
  // new first or last day would be dropped there.
  if (isAllDay && (date !== opened.date || endDate !== opened.endDate)) {
    return 'An all-day repeating event moves one occurrence at a time: choose “This event”.';
  }
  return undefined;
};

/**
 * A changed rule needs a scope that can hold one: one occurrence cannot
 * repeat on its own (the rule EventMutations enforces, said in words).
 */
export const repeatScopeError = ({
  dirty,
  isRecurring,
  scope,
}: {
  /** The repeat fields were edited since the form opened. */
  readonly dirty: boolean;
  readonly isRecurring: boolean;
  readonly scope: RecurringScope;
}): string | undefined =>
  isRecurring && dirty && scope === 'instance'
    ? 'Choose “All events” or “This and following” to change how it repeats.'
    : undefined;

/**
 * What an editor asks before a write that drops something. The platform
 * words the buttons from `kind` and `subject`: a `move` keeps the item
 * where it is, a `convert` (an existing item changes kind on Save) or a
 * `switch` (a new draft changes kind) keeps it as the `subject`, a
 * `delete` keeps it — its `summary` is the whole question
 * (`deleteQuestion`, `deleteTaskQuestion`) — and `allEvents` (a save for
 * all events that drops occurrences changed on their own,
 * `seriesEditLossSummary`) goes back to the form, as `create` does (a new
 * event whose calendar cannot hold all of it, `newEventLossSummary`).
 */
export interface EditorConfirmRequest {
  readonly kind: 'allEvents' | 'convert' | 'create' | 'delete' | 'move' | 'switch';
  /**
   * A `delete` of a series' occurrence, for a platform that asks which
   * events go in the question itself (the Mac): the question without a
   * scope, and the scope the form holds. Its answer may name another
   * (`EditorConfirmAnswer`).
   */
  readonly series?: { readonly question: string; readonly scope: RecurringScope } | undefined;
  readonly subject: 'event' | 'reminder' | 'task';
  readonly summary: string;
  /** A `switch`: the kind being switched to (the dialog names it). */
  readonly target?: ItemKind | undefined;
}

/**
 * An editor's question answered: yes or no. A series' delete may be
 * answered yes with the scope picked in the question itself, which the
 * delete then runs with in place of the form's.
 */
export type EditorConfirmAnswer = boolean | { readonly scope: RecurringScope };

/** How an editor asks before a write that drops something. */
export type EditorConfirm = (request: EditorConfirmRequest) => Promise<EditorConfirmAnswer>;

/**
 * A promise-shaped yes/no for the move and conversion confirmations, for
 * UIs that render them inline (desktop). `request` resolves once `answer`
 * is called. A question asked over one still open answers that one "no":
 * left unanswered, whoever asked it would wait for good (the editor's
 * thread counts an apply as open until its question is answered).
 */
export const useMoveConfirmation = () => {
  const [pending, setPending] = useState<{
    readonly request: EditorConfirmRequest;
    readonly resolve: (answer: EditorConfirmAnswer) => void;
  } | null>(null);
  const open = useRef<((answer: EditorConfirmAnswer) => void) | null>(null);
  const request = useCallback(
    (question: EditorConfirmRequest) =>
      new Promise<EditorConfirmAnswer>((resolve) => {
        open.current?.(false);
        open.current = resolve;
        setPending({ request: question, resolve });
      }),
    [],
  );
  const answer = (given: EditorConfirmAnswer) => {
    open.current = null;
    pending?.resolve(given);
    setPending(null);
  };
  return { answer, pending: pending?.request ?? null, request };
};

const timeString = (epochMs: number, timeZone: string): string =>
  toZonedDateTime(epochMs, timeZone).toPlainTime().toString({ smallestUnit: 'minute' });

/** Days from one form date to another, or undefined while either field is mid-edit. */
const daysFrom = (from: string, until: string): number | undefined => {
  try {
    return daysBetweenPlainDates(from, until);
  } catch {
    return undefined;
  }
};

const shiftDate = (date: string, days: number): string | undefined => {
  try {
    return addDaysToPlainDate(date, days);
  } catch {
    return undefined;
  }
};

/**
 * Whether an update of an existing event sends its times. Untouched ones
 * stay out (`timeFieldsChanged`), so the stored span is kept exactly —
 * except on a this-and-following split, whose new series starts from the
 * times sent: the occurrence as the form shows it, moved or not.
 */
export const updateSendsTimes = ({
  changed,
  isRecurring,
  scope,
}: {
  readonly changed: boolean;
  readonly isRecurring: boolean;
  readonly scope: RecurringScope;
}): boolean => changed || (isRecurring && scope === 'following');

/**
 * The user's own row in an existing event's guest list: the one marked as
 * them, or the one with their account's email.
 */
const ownAttendeeOf = (
  existing: EventRecord | undefined,
  accounts: ReadonlyArray<Account>,
): Attendee | undefined => {
  const ownEmail = accounts
    .find((account) => account.id === existing?.accountId)
    ?.email.toLowerCase();
  return existing?.attendees?.find(
    (attendee) => attendee.isSelf === true || attendee.email.toLowerCase() === ownEmail,
  );
};

/**
 * The text fields an editor opens with: an existing event's, else the
 * title and location of a quick-add result.
 */
const openingTextFields = (seed: EventEditorSeed) => ({
  description: seed.event?.description ?? '',
  location: seed.event?.location ?? seed.prefill?.location ?? '',
  title: seed.event?.title ?? seed.prefill?.title ?? '',
});

/**
 * The time fields an editor opens with: an existing event's own, else a
 * quick-add result's, else the seed's day and slot (`seedTimeFields`).
 */
export const openingTimeFields = (seed: EventEditorSeed, timeZone: string) => {
  const existing = seed.event;
  const prefill = seed.prefill;
  // An existing event's span in days: a multi-day event ends on a later
  // day, an overnight one on the next.
  const openedDates = existing ? editorDatesOf(existing, timeZone) : undefined;
  const seeded = seedDayFields(seed);
  return {
    date: openedDates?.date ?? prefill?.date ?? seeded.date,
    endDate: openedDates?.endDate ?? prefill?.endDate ?? prefill?.date ?? seeded.endDate,
    endTime:
      existing && !existing.isAllDay
        ? timeString(existing.endUtc, timeZone)
        : seedTimeFields(seed).endTime,
    isAllDay: existing?.isAllDay ?? prefill?.isAllDay ?? seeded.isAllDay,
    startTime:
      existing && !existing.isAllDay
        ? timeString(existing.startUtc, timeZone)
        : seedTimeFields(seed).startTime,
  };
};

/**
 * The coordinates the map shows for the location text: the editor's own
 * while they match it, else the ones the lookup found for that text.
 */
const mapGeoFor = (
  geo: GeoLocation | undefined,
  location: string,
  lookupLocation: string,
  lookupGeo: GeoLocation | null,
): GeoLocation | undefined =>
  geoMatches(geo, location)
    ? geo
    : lookupLocation !== '' && geoMatches(lookupGeo ?? undefined, location)
      ? (lookupGeo ?? undefined)
      : undefined;

/** The popup reminders a calendar's "calendar default" stands for (Google only). */
const popupDefaults = (calendar: CalendarInfo | undefined) =>
  (calendar?.defaultReminders ?? []).filter((override) => override.method === 'popup');

/**
 * What a Save wrote whose calendar move then failed, the form still open.
 * Kept beside the form as it opened, not in its place: a field set back is
 * a change from this, and one that a series edit left alone on an
 * occurrence with a value of its own still is one from the opening.
 */
interface LandedSave {
  /**
   * Where a series edit put this occurrence. The backend shifts a series by
   * the hours between the slot it is given and the new start: a Save again
   * is measured from here, or it would shift the series twice.
   */
  readonly slot: number | undefined;
  readonly times: EditorTimeFields & { readonly endDate: string };
  readonly values: EventEditorValues;
}

/**
 * Whether an occurrence's slot falls on another day in its timed series'
 * own zone than in `timeZone`, the user's (`OpenedOccurrence`).
 */
const otherDayInOwnZone = (
  existing: EventRecord,
  master: { readonly isAllDay: boolean | undefined; readonly startTimeZone: string | undefined },
  timeZone: string,
  /** Where a series edit that landed put it (`LandedSave`). */
  landedSlot: number | undefined,
): boolean => {
  const seriesZone = master.startTimeZone ?? existing.startTimeZone;
  if ((master.isAllDay ?? existing.isAllDay) || seriesZone === undefined) {
    return false;
  }
  const slot = landedSlot ?? existing.originalStartUtc ?? existing.startUtc;
  return !toZonedDateTime(slot, seriesZone)
    .toPlainDate()
    .equals(toZonedDateTime(slot, timeZone).toPlainDate());
};

/**
 * What the repeat form opens with. An existing series seeds it from its
 * master's lines once they are here (keyed, so the form re-seeds when
 * they land); a new event from the quick-add prefill.
 */
const repeatSeedOf = (
  existing: EventRecord | undefined,
  master: {
    readonly isAllDay: boolean | undefined;
    readonly recurrence: ReadonlyArray<string> | undefined;
    readonly startUtc: number | undefined;
  },
  prefill: EventEditorPrefill | undefined,
  startTime: string,
  timeZone: string,
) => {
  const masterLines = existing ? master.recurrence : undefined;
  // The rule is the series': read in its kind, and a timed one's end at
  // its own start time, also from an occurrence switched on its own.
  const isAllDay = master.isAllDay ?? existing?.isAllDay ?? false;
  const seriesTime =
    !isAllDay && existing?.isAllDay && master.startUtc !== undefined
      ? toZonedDateTime(master.startUtc, timeZone).toPlainTime().toString().slice(0, 5)
      : startTime;
  return {
    key: existing ? (masterLines?.join('\n') ?? '') : undefined,
    seed: existing
      ? taskRecurrenceFromLines(masterLines, { isAllDay, startTime: seriesTime, timeZone })
      : prefill?.recurrence,
  };
};

/**
 * Everything the event editors do that isn't JSX: field state, validation,
 * and the create/update/delete/RSVP calls. Desktop and iOS share it so the
 * two UIs can't drift apart in behaviour.
 */
export const useEventEditorModel = ({
  calendars,
  confirm,
  onClose,
  onSaved,
  seed,
  timeZone,
}: {
  calendars: ReadonlyArray<CalendarInfo>;
  /**
   * Asked before a move or conversion that drops something (guests, the
   * meeting link, a task's priority…): the platform shows the summary
   * and resolves whether to go ahead. Writes that lose nothing are not
   * asked about.
   */
  confirm: EditorConfirm;
  /**
   * The editor's own close, once Save or Delete went through. A promise
   * keeps the write in force until it settles: Save and Delete stay taken,
   * and nothing counts as unsaved, while the editor waits to go (the Mac's
   * waits for the grid to hold the write).
   */
  onClose: (deletedScope?: RecurringScope) => void | Promise<void>;
  /**
   * Called when Save went through, right before `onClose` — the only way a
   * caller can tell a saved editor from a dismissed one (capture marks its
   * row as added). Not called for a delete.
   */
  onSaved?: ((created?: CreatedItem) => void) | undefined;
  seed: EventEditorSeed;
  timeZone: string;
}) => {
  const mutations = useBackendMutations();
  const accounts = useAccounts();
  const newEventSettings = useNewEventSettings();
  const existing = seed.event;
  const isRecurring = Boolean(existing && (existing.recurrence || existing.recurringEventId));
  const ownAttendee = ownAttendeeOf(existing, accounts);
  const joinUrl = existing ? meetingUrl(existing) : undefined;
  // The series' rule: a master row carries it, an occurrence's arrives by id.
  const master = useEventMaster(existing);
  const writableCalendars = calendars.filter(isCalendarWritable);

  const prefill = seed.prefill;
  const openingText = openingTextFields(seed);
  const [title, setTitle] = useState(openingText.title);
  const originalCalendarKey = existing ? `${existing.accountId}:${existing.calendarId}` : undefined;
  const calendarOf = (key: string | undefined) =>
    calendars.find((calendar) => `${calendar.accountId}:${calendar.id}` === key);
  const [calendarKey, setCalendarKey] = useState(() => {
    if (existing) {
      return `${existing.accountId}:${existing.calendarId}`;
    }
    // Read once, as the form opens: a default chosen meanwhile in Settings
    // (the desktop's other window) leaves an open form alone.
    const place =
      newEventSettings === null
        ? undefined
        : placeDefaultCalendar({ accounts, calendars, settings: newEventSettings });
    return initialCalendarKey({
      defaultKey: place?.kind === 'here' ? place.calendarKey : undefined,
      lastUsedKey: lastUsedCalendarKey,
      seedKey: seed.calendarKey,
      writableKeys: writableCalendars.map((calendar) => `${calendar.accountId}:${calendar.id}`),
    });
  });
  const openingTimes = openingTimeFields(seed, timeZone);
  const [isAllDay, setIsAllDay] = useState(openingTimes.isAllDay);
  const [date, setDate] = useState(openingTimes.date);
  const [endDate, setEndDate] = useState(openingTimes.endDate);
  const [startTime, setStartTime] = useState(openingTimes.startTime);
  const [endTime, setEndTime] = useState(openingTimes.endTime);
  const [landed, setLanded] = useState<LandedSave>();
  // The time fields as the form opened (`timeFieldsChanged`).
  const [openedTimes] = useState(() => ({
    date,
    endDate,
    endTime,
    isAllDay,
    startTime,
  }));
  const openedOccurrence: OpenedOccurrence | undefined =
    existing && isRecurring
      ? {
          date: openedTimes.date,
          endDate: openedTimes.endDate,
          // The series' kind: what a series or following save switches from.
          isAllDay: master.isAllDay ?? existing.isAllDay,
          otherDayInOwnZone: otherDayInOwnZone(existing, master, timeZone, landed?.slot),
          switchesByOccurrence: !switchesKindAsWhole(
            master.recurrence ?? existing.recurrence ?? [],
          ),
        }
      : undefined;
  // How many days the end follows the start, as last seen whole: a start
  // field cleared mid-edit (desktop) still carries the end to the next date.
  const spanDays = useRef(daysFrom(date, endDate) ?? 0);
  /** A new start day: the end day moves with it, so the event keeps its length. */
  const moveDate = (next: string) => {
    const span = daysFrom(date, endDate) ?? spanDays.current;
    spanDays.current = span;
    const moved = shiftDate(next, span);
    if (moved !== undefined) {
      setEndDate(moved);
    }
    setDate(next);
  };
  const changeEndDate = (next: string) => {
    const span = daysFrom(date, next);
    if (span !== undefined) {
      spanDays.current = span;
    }
    setEndDate(next);
  };
  // A stored event, a drawn slot or a parsed phrase chose the time; the
  // clicked hour and the 09:00 fallback are the editor's own defaults.
  // Only a chosen time follows the draft into a task.
  const [timeChosen, setTimeChosen] = useState(
    existing !== undefined || seed.initialTimes !== undefined || prefill !== undefined,
  );
  // A phrase's meal or part-of-day word set the times, not a clock time it
  // stated: the form says so until the times are set by hand or by a slot.
  const [assumedTime, setAssumedTime] = useState(prefill?.assumedTime === true);
  const [location, setLocation] = useState(openingText.location);
  // The text the editor opened with, or a parsed phrase set (see
  // `applyPrefill`): the one text that is looked up without a pick.
  const [givenLocation, setGivenLocation] = useState(location);
  // The text kept as said (`keepLocationText`): no place for it, none
  // looked up, until the field reads something else.
  const [asSaid, setAsSaid] = useState('');
  // Coordinates for the location text, from the event (server-mirrored) or
  // a picked suggestion. Never cleared on typing: they count only while
  // geoMatches, so retyping the original text brings the map back.
  const [geo, setGeo] = useState<GeoLocation | undefined>(existing?.geo);
  const [picking, setPicking] = useState(false);
  // Text the editor was given and has no coordinates for (an event from
  // before this feature, another client's edit, a quick-add location):
  // geocoded once. Typing never geocodes — the picker does that — so an
  // edit away from the given text stops the lookup.
  const lookupLocation = locationToLookUp({ asSaid, geo, given: givenLocation, location });
  const lookup = useLocationGeo(lookupLocation);
  const mapGeo = mapGeoFor(geo, location, lookupLocation, lookup.geo);
  const mapLoading = picking || (lookupLocation !== '' && lookup.loading);
  // The guest list as the editor shows it. An update sends it only when
  // it is not the list the form opened with (`eventEditorChanges`).
  const [attendees, setAttendees] = useState<ReadonlyArray<AttendeeInput>>(() =>
    (existing?.attendees ?? [])
      // Rooms are not guests: hidden here, carried over by mergeAttendees.
      .filter((attendee) => !attendee.isResource)
      .map((attendee) => ({ displayName: attendee.displayName, email: attendee.email })),
  );
  // The invitee field's text. Whatever reads the form counts a whole
  // address still in it as a guest (`withTypedGuest`).
  const [guestText, setGuestText] = useState('');
  const guests = withTypedGuest(attendees, guestText);
  const latestGuests = useLatest({ chips: attendees, text: guestText });
  // Reminders as the editor shows them. A Google event without the field
  // (Google sent none) defers to its calendar; an
  // Apple one never can. Like the guest list, they go out only when they
  // are not what the form opened with.
  const [reminders, setReminders] = useState<EventReminders>(
    () =>
      existing?.reminders ??
      EventReminders.make({
        overrides: [],
        useDefault: calendarOf(originalCalendarKey ?? calendarKey)?.provider !== 'apple',
      }),
  );
  const [chosenScope, setScopeState] = useState(seed.initialScope);
  const scope = chosenScope ?? 'instance';
  const capabilities = editorCapabilities({
    hasOwnAttendee: ownAttendee !== undefined,
    isExisting: existing !== undefined,
    isRecurring,
    scope,
    sourceCalendar: calendarOf(originalCalendarKey),
    targetCalendar: calendarOf(calendarKey),
  });
  /** An occurrence-scoped edit cannot move: the series moves as a whole. */
  const setScope = (next: RecurringScope) => {
    setScopeState(next);
    if (next !== 'series' && originalCalendarKey) {
      setCalendarKey(originalCalendarKey);
    }
  };
  /** The popup offsets the picked calendar's default resolves to (Google only). */
  const calendarDefaultReminders: ReadonlyArray<number> = popupDefaults(
    calendarOf(calendarKey),
  ).map((override) => override.minutes);
  /**
   * What the picked calendar will actually get. An Apple calendar cannot
   * hold "calendar default", so a deferring event shows the popup
   * defaults of the calendar it came from as explicit alarms — the same
   * resolution a move applies — without touching the stored value until
   * the user edits a row or saves onto that calendar.
   */
  const resolvedReminders: EventReminders =
    reminders.useDefault && !capabilities.canUseDefaultReminders
      ? EventReminders.make({
          overrides: popupDefaults(calendarOf(originalCalendarKey)),
          useDefault: false,
        })
      : reminders;
  const updateReminders = (next: EventReminders) => setReminders(canonicalReminders(next));
  const setUseDefaultReminders = (useDefault: boolean) =>
    updateReminders(EventReminders.make({ ...reminders, useDefault }));
  /** Adds a popup reminder; false (and no change) when it is already there or at Google's maximum. */
  const addReminder = (minutes: number): boolean => {
    const current = resolvedReminders.overrides;
    if (
      current.length >= MAX_REMINDER_OVERRIDES ||
      current.some((override) => override.method === 'popup' && override.minutes === minutes)
    ) {
      return false;
    }
    updateReminders(
      EventReminders.make({
        overrides: [...current, ReminderOverride.make({ method: 'popup', minutes })],
        useDefault: false,
      }),
    );
    return true;
  };
  const setReminderMinutes = (index: number, minutes: number) =>
    updateReminders(
      EventReminders.make({
        overrides: resolvedReminders.overrides.map((override, at) =>
          at === index ? ReminderOverride.make({ method: override.method, minutes }) : override,
        ),
        useDefault: false,
      }),
    );
  const removeReminder = (index: number) =>
    updateReminders(
      EventReminders.make({
        overrides: resolvedReminders.overrides.filter((_, at) => at !== index),
        useDefault: false,
      }),
    );
  // The user's reply as last chosen here. It follows the record's reply
  // whenever that changes: the refresh after this view's own answer, or
  // an answer given elsewhere while a view of the live record (the
  // desktop inspector) stays open.
  const storedRsvp = ownAttendee?.responseStatus;
  const [rsvp, setRsvp] = useState(storedRsvp);
  const [rsvpSeen, setRsvpSeen] = useState(storedRsvp);
  if (storedRsvp !== rsvpSeen) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setRsvpSeen(storedRsvp);
    setRsvp(storedRsvp);
  }
  const [description, setDescription] = useState(openingText.description);
  // The text, coordinates, guests and notifications as the form opened: an
  // update sends only what differs from them (`eventEditorChanges`) —
  // captured once, never re-read from the record, so an edit made
  // elsewhere meanwhile survives a Save that did not touch it.
  const [opened] = useState<EventEditorValues>(() => ({
    attendees,
    description: description.trim(),
    geo,
    location: location.trim(),
    reminders,
    title: title.trim(),
  }));
  // The notifications are not the ones the form opened with: a new event
  // sends them instead of leaving them to its calendar's default.
  const remindersTouched = remindersKey(reminders) !== remindersKey(opened.reminders);
  const repeatSeed = repeatSeedOf(existing, master, prefill, startTime, timeZone);
  const { toSpec: repeatSpec, ...repeatState } = useRepeatState(
    repeatSeed.seed,
    date,
    repeatSeed.key,
  );
  // A rule that is still the one the form was seeded with is never re-sent
  // (resending a series' rule drops its exceptions): only another rule
  // puts `recurrence` on the update. Measured against the fields as they
  // were seeded (`repeatChanged`), never against `repeatSeed` read again:
  // that one follows the start time being edited.
  const ruleChanged = repeatState.repeatChanged;
  // The URL a task carried in: the form has no control for it, so it goes
  // out with the create draft as it came.
  const [carried, setCarried] = useState<{ readonly url?: string | undefined }>({});
  // The private mark a copy came with (`askActCopy`): no control for it
  // either. It stays while another calendar is picked, for a pick back.
  const [visibility, setVisibility] = useState<EventVisibility | undefined>(undefined);
  // The to-do form a conversion left: fields typed there the stored task lacks (`formEventLoss`).
  const [taskForm, setTaskForm] = useState<TaskConvertValues | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const write = useOneWrite();

  /** The form as a conversion source (see core `convert.ts`). */
  const values = (): EventConvertValues => {
    const spec = repeatSpec();
    return {
      attendees: guests,
      date,
      defaultReminderMinutes: calendarDefaultReminders,
      description: description.trim() || undefined,
      endTime,
      hangoutLink: existing?.hangoutLink,
      isAllDay,
      location: location.trim() || undefined,
      // An occurrence never carries its series' lines; the backend preview does.
      recurrence: existing
        ? existing.recurrence
        : spec
          ? [buildRecurrenceRule(spec, isAllDay, timeZone)]
          : undefined,
      reminders,
      startTime,
      startTimeZone: existing?.startTimeZone ?? timeZone,
      timeChosen,
      title: title.trim(),
      url: carried.url,
      visibility,
    };
  };

  /**
   * Takes a task's fields over (a create-mode flip or a conversion); guests,
   * location and a copy's mark stay, and with `keepTimes` the days and
   * times: the task came from here, and its day and time are still the same.
   */
  const adopt = (
    next: EventConvertValues,
    { keepTimes = false }: { readonly keepTimes?: boolean } = {},
  ) => {
    setTitle(next.title);
    if (!keepTimes) {
      setIsAllDay(next.isAllDay);
      setDate(next.date);
      // A task has one day.
      setEndDate(next.date);
      spanDays.current = 0;
      setStartTime(next.startTime);
      setEndTime(next.endTime);
      setTimeChosen(next.timeChosen);
      setAssumedTime(false);
    }
    updateReminders(next.reminders);
    // A task's rule comes as the form holds it; lines are parsed back only
    // when that is all there is.
    repeatState.resetRepeat(
      next.repeat ??
        taskRecurrenceFromLines(next.recurrence, {
          isAllDay: next.isAllDay,
          startTime: next.startTime,
          timeZone,
        }),
    );
    setDescription(next.description ?? '');
    setCarried({ url: next.url });
  };

  /** A free slot the finder found: the event moves to its day and times. */
  const applySlot = (slot: FreeSlot) => {
    setIsAllDay(false);
    setDate(slot.date);
    setEndDate(slot.date);
    spanDays.current = 0;
    setStartTime(slot.startTime);
    setEndTime(slot.endTime);
    setTimeChosen(true);
    setAssumedTime(false);
    setError(null);
  };

  /** A drag of the draft on the calendar: its days and times follow, as if typed. */
  const shiftTimes = (shift: DraftShift) => {
    const next = shiftEditorTimes({ date, endDate, endTime, isAllDay, startTime }, shift);
    if (next === undefined) {
      return;
    }
    setDate(next.date);
    setEndDate(next.endDate);
    spanDays.current = daysFrom(next.date, next.endDate) ?? 0;
    setStartTime(next.startTime);
    setEndTime(next.endTime);
    if (!isAllDay) {
      setTimeChosen(true);
      setAssumedTime(false);
    }
    setError(null);
  };

  /**
   * What the form holds beyond the prefill — guests, notes, notifications
   * (as edited, else undefined), a copy's private mark — for a thread to
   * keep with its draft.
   */
  const extras = () => ({
    attendees: guests,
    description,
    // The picked coordinates, while they still match the text (`geoMatches`).
    geo: geoMatches(geo, location.trim()) ? geo : undefined,
    locationAsSaid: keptAsSaid(asSaid, location) ? location : undefined,
    // A stored event's notifications are its own whether edited or not; a
    // new one's are undefined until they leave the calendar's default.
    reminders: existing !== undefined || remindersTouched ? reminders : undefined,
    url: carried.url,
    visibility,
  });

  /**
   * Another draft's extras take the form over (undefined: a draft the form
   * never held, which starts clean), so nothing typed for one draft shows
   * on the next — its calendar too, while it can still take events; a
   * draft never given one keeps the form's. `typing`: the draft on show
   * changed under someone who may be typing a guest (`keepTyping`).
   */
  const restoreExtras = (
    next:
      | {
          readonly attendees: ReadonlyArray<AttendeeInput>;
          readonly calendarKey?: string | undefined;
          readonly description: string;
          readonly geo?: GeoLocation | undefined;
          readonly locationAsSaid?: string | undefined;
          readonly reminders: EventReminders | undefined;
          readonly url?: string | undefined;
          readonly visibility?: EventVisibility | undefined;
        }
      | undefined,
    typing = false,
  ) => {
    const restored = writableCalendarKey(calendars, next?.calendarKey, calendarKey);
    setCalendarKey(restored);
    // A stored event starts from what it holds, never from nothing: an
    // empty list there would be read as its guests taken off.
    const list = next?.attendees ?? (existing ? opened.attendees : []);
    const kept = typing
      ? keepTyping({ ...latestGuests.current, restored: list })
      : { attendees: list, text: '' };
    setAttendees(kept.attendees);
    setGuestText(kept.text);
    setDescription(next?.description ?? '');
    setGeo(next?.geo);
    setAsSaid(next?.locationAsSaid ?? '');
    setCarried({ url: next?.url });
    setVisibility(next?.visibility);
    if (next?.reminders) {
      updateReminders(next.reminders);
    } else {
      setReminders(
        existing
          ? opened.reminders
          : EventReminders.make({
              overrides: [],
              useDefault: calendarOf(restored)?.provider !== 'apple',
            }),
      );
    }
  };

  /**
   * The form as a prefill: what a thread keeps of the focused draft, and
   * what a refinement starts from. The repeat fields come back as a seed
   * (weekdays included), so a draft round-trips through the form whole.
   */
  const toPrefill = (): EventEditorPrefill => {
    const spec = repeatSpec();
    return {
      ...(assumedTime ? { assumedTime: true } : {}),
      date,
      ...(endDate === date ? {} : { endDate }),
      endTime,
      isAllDay,
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(spec
        ? {
            recurrence: {
              ...(spec.byDay ? { byDay: spec.byDay } : {}),
              ...(spec.count !== undefined ? { count: spec.count } : {}),
              freq: spec.freq,
              ...(spec.interval !== undefined ? { interval: spec.interval } : {}),
              ...(spec.untilDate ? { untilDate: spec.untilDate } : {}),
            },
          }
        : {}),
      startTime,
      title: title.trim(),
    };
  };

  /**
   * Takes a parsed phrase over the fields a phrase can say: the title,
   * the day, the times or all-day, the location and the repeat rule —
   * all of them, since the thread's draft is the whole understanding (what
   * the form held and a first phrase left out is in it: `withFormFields`). The calendar, guests,
   * notes and notifications are not a phrase's to change.
   */
  const applyPrefill = (next: EventEditorPrefill) => {
    setTitle(next.title);
    setIsAllDay(next.isAllDay);
    setDate(next.date);
    setEndDate(next.endDate ?? next.date);
    spanDays.current = daysFrom(next.date, next.endDate ?? next.date) ?? 0;
    setStartTime(next.startTime);
    setEndTime(next.endTime);
    setTimeChosen(true);
    setAssumedTime(next.assumedTime === true);
    setLocation(next.location ?? '');
    setGivenLocation(next.location ?? '');
    repeatState.takeRule(next.recurrence, next.date);
    setError(null);
  };

  const addAttendee = (input: AttendeeInput): boolean => {
    const key = emailKey(input.email);
    if (key === '' || attendees.some((attendee) => emailKey(attendee.email) === key)) {
      return false;
    }
    setAttendees([...attendees, { displayName: input.displayName, email: input.email.trim() }]);
    return true;
  };

  const removeAttendee = (email: string) => {
    const key = emailKey(email);
    setAttendees(attendees.filter((attendee) => emailKey(attendee.email) !== key));
  };

  // The last word on the place: a pick's late answer counts only while
  // no chip or "As said" spoke after it.
  const placeWord = useRef(latestWord()).current;
  const latestPlace = useLatest({ geo, location });
  /**
   * A typeahead row was picked: its label becomes the location text and
   * MapKit resolves that exact place. A slow answer for an older pick is
   * harmless — coordinates only count while they match the current text —
   * unless "As said" put that very text back meanwhile, or the field reads
   * a text with a pin of its own by then: then it is dropped (`pinOfPick`).
   */
  const pickPlace = async (suggestion: PlaceSuggestion) => {
    const label = placeSuggestionLabel(suggestion);
    const word = placeWord.speak();
    setLocation(label);
    setPicking(true);
    try {
      const resolved = await mutations.resolveLocation({ location: label, suggestion });
      const pin = pinOfPick({
        ...latestPlace.current,
        resolved,
        stands: placeWord.stands(word),
      });
      if (pin) {
        setGeo(pin);
      }
    } catch {
      // No coordinates: the text is still a perfectly good location.
    } finally {
      setPicking(false);
    }
  };

  /**
   * A place picked among a turn's candidates, coordinates in hand: its
   * text becomes the location and its pin counts as a pick (`source`
   * is that text), so Save sends the coordinates.
   */
  const applyPlace = (place: GeoLocation) => {
    placeWord.speak();
    setLocation(place.source);
    setGivenLocation(place.source);
    setAsSaid('');
    setGeo(place);
  };

  /**
   * The location text as said, no place for it: the pin a taken or
   * picked place left goes (a past place with that very text would
   * otherwise keep it), and the text is not looked up — now, or when a
   * turn or a draft switch gives it to the form again (`asSaid` travels
   * in the extras).
   */
  const keepLocationText = (text: string) => {
    placeWord.speak();
    setLocation(text);
    setAsSaid(text);
    setGeo(undefined);
  };

  /** Server facts for a chip (response, organizer) — only for guests already on the event. */
  const attendeeStatus = (email: string): Attendee | undefined =>
    existing?.attendees?.find((attendee) => emailKey(attendee.email) === emailKey(email));

  /** The time fields are not the ones the form opened with, or a Save that landed wrote others. */
  const timesChanged = (fields: EditorTimeFields): boolean =>
    timeFieldsChanged(fields, openedTimes) ||
    (landed !== undefined && timeFieldsChanged(fields, landed.times));

  /**
   * Why Save refuses the form, or undefined: the draft's own fields, then
   * the rule being written, then what a repeating event's times and rule
   * may change in the picked scope.
   */
  const saveError = (
    fields: EditorTimeFields & { readonly calendarKey: string; readonly title: string },
    spec: TaskRecurrence | undefined,
  ): string | undefined =>
    validateEventDraft(fields, timeZone) ??
    repeatEndError(repeatState.repeatFields) ??
    // The rule is checked when it is being written: a new event's, or a
    // changed one. An unchanged series rule is not re-sent, and its UNTIL
    // must not pin an occurrence that is being moved past the series end.
    (spec && (!existing || ruleChanged)
      ? (byDayError(spec) ?? repeatUntilError(spec, date))
      : undefined) ??
    // The days it may keep: the ones it opened on, while they are still its own.
    (openedOccurrence
      ? [openedTimes, landed?.times ?? openedTimes]
          .map((times) =>
            recurringTimesError({
              date,
              endDate,
              isAllDay,
              opened: { ...openedOccurrence, date: times.date, endDate: times.endDate },
              scope,
              timesChanged: timesChanged(fields),
            }),
          )
          .find((refusal) => refusal !== undefined)
      : undefined) ??
    repeatScopeError({
      dirty: ruleChanged,
      isRecurring: existing !== undefined && isRecurring,
      scope,
    });

  /**
   * The move a Save ends with, from `accountId`/`calendarId` (where the
   * event lives now), or undefined: only an existing event whose calendar
   * was changed, and only where it can move.
   */
  const calendarMove = (accountId: string, calendarId: string) => {
    const [targetAccountId = '', targetCalendarId = ''] = calendarKey.split(':', 2);
    return existing && calendarKey !== originalCalendarKey && capabilities.canMoveCalendar
      ? {
          accountId,
          calendarId,
          // A series moves as a whole: its master.
          eventId: existing.recurringEventId ?? existing.id,
          target: { accountId: targetAccountId, calendarId: targetCalendarId },
        }
      : undefined;
  };

  /** The form beyond its times and rule, as an update compares and sends it. */
  const shownValues = (): EventEditorValues => ({
    attendees: guests,
    description: description.trim(),
    geo,
    location: location.trim(),
    reminders,
    title: title.trim(),
  });

  /**
   * What an update of the existing event sends: only what differs from the
   * form as it opened, or from what a Save that landed wrote
   * (`eventEditorChanges`), and the rule only when the event belongs to a
   * series and its rule is another one.
   */
  const updateChanges = (
    fields: EditorTimeFields,
    built: DraftEventTimes,
    masterId: string | undefined,
    spec: TaskRecurrence | undefined,
  ) => {
    // A title-only edit must not rebuild the span: untouched times
    // stay out of an update, and the stored ones are kept as they are.
    const sendsTimes = updateSendsTimes({
      changed: timesChanged(fields),
      isRecurring,
      scope,
    });
    // The rule is written for the kind the series ends up: the form's when
    // its times go along (a switch), else the series' own, which an
    // occurrence switched on its own does not show.
    const ruleAllDay = sendsTimes ? isAllDay : (master.isAllDay ?? isAllDay);
    const update = {
      current: shownValues(),
      // The rule only when changed: lines for a new one, null for "does not repeat".
      recurrence:
        masterId && ruleChanged
          ? spec
            ? [buildRecurrenceRule(spec, ruleAllDay, timeZone)]
            : null
          : undefined,
      times: sendsTimes ? { ...built, isAllDay } : undefined,
    };
    return {
      ...(landed ? eventEditorChanges({ ...update, initial: landed.values }) : {}),
      ...eventEditorChanges({ ...update, initial: opened }),
    };
  };

  /**
   * The event a Save creates in `accountId`/`calendarId`: what the picked
   * calendar's provider can hold of the form.
   */
  const createDraft = (
    accountId: string,
    calendarId: string,
    built: DraftEventTimes,
    spec: TaskRecurrence | undefined,
  ): EventDraft => {
    // A carried URL is the event's on Apple; on Google it rides in the description.
    const targetProvider = calendarOf(calendarKey)?.provider ?? 'google';
    const draftDescription =
      targetProvider === 'google'
        ? appendLink(description.trim() || undefined, carried.url)
        : description.trim() || undefined;
    return {
      accountId,
      // Guests typed before switching to a calendar that cannot invite are not sent.
      ...(guests.length > 0 && capabilities.canInvite ? { attendees: guests } : {}),
      calendarId,
      ...(draftDescription ? { description: draftDescription } : {}),
      // Only coordinates the user vouched for reach Google.
      geo: vouchedGeo(geo, location.trim()),
      isAllDay,
      location: location.trim() || undefined,
      // The draft's startTimeZone (buildEventTimes): its UNTIL ends there.
      recurrence: spec ? [buildRecurrenceRule(spec, isAllDay, timeZone)] : undefined,
      // Untouched on a Google calendar means Google's own default; an
      // Apple calendar always gets the explicit (resolved) list.
      ...(remindersTouched || !capabilities.canUseDefaultReminders
        ? { reminders: resolvedReminders }
        : {}),
      title: title.trim(),
      ...built,
      ...(targetProvider === 'apple' && carried.url ? { url: carried.url } : {}),
      // An Apple calendar has no such mark: Save asked before dropping it.
      ...(targetProvider === 'google' && visibility ? { visibility } : {}),
    };
  };

  const slotOf = (event: EventRecord): number =>
    landed?.slot ?? event.originalStartUtc ?? event.startUtc;

  const save = async (ask: SaveAsk) => {
    const fields = { calendarKey, date, endDate, endTime, isAllDay, startTime, title };
    const spec = repeatSpec();
    const invalid = saveError(fields, spec);
    if (invalid) {
      setError(invalid);
      return;
    }
    // Edits land where the event lives now; a move (below) follows them.
    const [accountId = '', calendarId = ''] = (originalCalendarKey ?? calendarKey).split(':', 2);
    const built = buildEventTimes(fields, timeZone);
    let created: CreatedItem | undefined;
    try {
      const move = calendarMove(accountId, calendarId);
      if (move) {
        // Ask before writing anything, so "keep it here" leaves no trace.
        const loss = await mutations.previewMove(move);
        const summary = moveLossSummary(loss, move.accountId === move.target.accountId);
        if (isLossy(loss) && summary && !(await ask({ kind: 'move', subject: 'event', summary }))) {
          return;
        }
      }
      if (existing) {
        const masterId = isRecurring ? existing.recurringEventId : undefined;
        const changes = updateChanges(fields, built, masterId, spec);
        // An untouched Save writes nothing; a move (below) still runs.
        const edited = Object.keys(changes).length > 0;
        if (edited && masterId) {
          const edit = {
            accountId,
            calendarId,
            changes,
            masterId,
            originalStartUtc: slotOf(existing),
            scope,
          };
          // A new start or rule for all events drops the occurrences
          // changed on their own (Google cancels them): ask first, so
          // "keep editing" leaves them as they are.
          const lost =
            scope === 'instance'
              ? null
              : seriesEditLossSummary(await mutations.previewSeriesEdit(edit));
          if (lost && !(await ask({ kind: 'allEvents', subject: 'event', summary: lost }))) {
            return;
          }
          await mutations.updateRecurring(edit);
        } else if (edited) {
          await mutations.updateEvent({ accountId, calendarId, changes, eventId: existing.id });
        }
        if (edited) {
          // For a Save again, should the move below fail and the form stay.
          setLanded({
            slot: scope === 'series' ? (changes.startUtc ?? landed?.slot) : landed?.slot,
            times: { date, endDate, endTime, isAllDay, startTime },
            values: shownValues(),
          });
        }
      } else {
        const draft = createDraft(accountId, calendarId, built, spec);
        const task = seed.convertFromTask;
        if (task) {
          // The backend knows the task's subtasks, which its delete takes along.
          const stored = await mutations.previewTaskToEvent({
            accountId: task.accountId,
            taskId: task.id,
            taskListId: task.listId,
          });
          const loss = formEventLoss(stored, taskForm);
          const summary = taskToEventLossSummary(loss, 'Converting this task to an event');
          // Ask before writing anything, so "keep it a task" leaves no trace.
          if (
            isTaskToEventLossy(loss) &&
            summary &&
            !(await ask({ kind: 'convert', subject: 'task', summary }))
          ) {
            return;
          }
          await mutations.convertTaskToEvent({
            accountId: task.accountId,
            draft,
            taskId: task.id,
            taskListId: task.listId,
          });
        } else {
          const lost = newEventLossSummary(
            { visibility },
            calendarOf(calendarKey)?.provider ?? 'google',
          );
          // Ask before writing anything: "keep editing" can pick another calendar.
          if (lost && !(await ask({ kind: 'create', subject: 'event', summary: lost }))) {
            return;
          }
          await mutations.createEvent(draft);
          created = { event: draft, kind: 'event' };
        }
        rememberCalendar(calendarKey);
      }
      if (move) {
        // Update, then move: the move carries the saved fields along.
        await mutations.moveEvent(move);
      }
      onSaved?.(created);
      await onClose();
    } catch (error) {
      setError(errorMessage(error));
    }
  };

  const saved = useLatest<SavedForm>({
    form: JSON.stringify([toPrefill(), extras(), repeatState.repeatFields, calendarKey, scope]),
    save,
  });

  const respond = async (response: RsvpResponse) => {
    if (!existing) {
      return;
    }
    setRsvp(response);
    try {
      // RSVP applies to the whole series when opened from an instance;
      // an instance invited to alone (its series not stored) to itself.
      await mutations.respondToEvent({
        accountId: existing.accountId,
        calendarId: existing.calendarId,
        eventId: existing.recurringEventId ?? existing.id,
        ...(existing.recurringEventId === undefined ? {} : { occurrenceId: existing.id }),
        response,
      });
    } catch (error) {
      setError(errorMessage(error));
    }
  };

  const remove = async (at = scope) => {
    if (!existing) {
      return;
    }
    const series = isRecurring && existing.recurringEventId !== undefined;
    const answer = await confirm({
      kind: 'delete',
      series: series ? { question: deleteQuestion(existing.title), scope: at } : undefined,
      subject: 'event',
      summary: deleteQuestion(existing.title, series ? at : undefined),
    });
    if (!answer) {
      return;
    }
    const removing = deleteScope(answer, at);
    try {
      if (isRecurring && existing.recurringEventId) {
        await mutations.deleteRecurring({
          accountId: existing.accountId,
          calendarId: existing.calendarId,
          masterId: existing.recurringEventId,
          originalStartUtc: slotOf(existing),
          scope: removing,
        });
      } else {
        await mutations.deleteEvent({
          accountId: existing.accountId,
          calendarId: existing.calendarId,
          eventId: existing.id,
        });
      }
      await onClose(removing);
    } catch (error) {
      setError(errorMessage(error));
    }
  };

  return {
    addAttendee,
    addReminder,
    adopt,
    applyPlace,
    applyPrefill,
    applySlot,
    /** The times came from a phrase's meal or part-of-day word and have not been set since. */
    assumedTime,
    attendees,
    attendeeStatus,
    /** A save or delete is running: Save and Delete are dimmed (a press does nothing). */
    busy: write.busy,
    /**
     * A stored event's repeat as edited, while it is another one than the
     * series': `rule` is undefined once it was taken off. A conversion
     * carries it (`switchEditorMode`).
     */
    changedRule: existing && ruleChanged ? { rule: repeatSpec() } : undefined,
    /** Popup offsets "calendar default" stands for on the picked calendar. */
    calendarDefaultReminders,
    calendarKey,
    ...capabilities,
    date,
    description,
    /** The form's span in minutes, for the finder's starting duration (an hour for all-day). */
    durationMinutes: isAllDay
      ? 60
      : draftMinutes({ date, endDate, endTime, isAllDay, startTime }, timeZone),
    endDate,
    endTime,
    error,
    existing,
    /** Guests, notes, edited notifications and a copy's private mark, for a thread to keep with its draft. */
    extras,
    guestText,
    isAllDay,
    isRecurring,
    joinUrl,
    keepLocationText,
    location,
    /** Coordinates to map for the current text, if known. */
    mapGeo,
    mapLoading,
    /** An existing series' master, once here: its first start and its lines (the finder's exclusion reads them). */
    masterSeries:
      existing?.recurringEventId !== undefined && master.loaded
        ? { recurrence: master.recurrence, startUtc: master.startUtc }
        : undefined,
    /** Apple Maps link for the mapped place (https: routes to Maps on macOS and iOS). */
    mapsUrl: mapGeo ? openInMapsUrl(mapGeo) : undefined,
    /**
     * A stored series' occurrence as the form opened it: what its times
     * may change to depends on it (`recurringTimesError`).
     */
    openedOccurrence,
    ownAttendee,
    pickPlace,
    reminders: resolvedReminders,
    remove: () => write.run(remove),
    removeAt: (at: RecurringScope) => write.run(() => remove(at)),
    removeAttendee,
    removeReminder,
    ...repeatState,
    /** The rule is not the one the form was seeded with: Save sends it. */
    repeatDirty: ruleChanged,
    /**
     * The repeat fields can show: a new event right away, an existing
     * series once its master's lines are here (never for a read-through
     * Apple series, whose rule the app does not hold).
     */
    repeatLoaded: existing === undefined || (isRecurring && master.loaded),
    /**
     * The form holds all it will of a stored event's rule: a series'
     * master has answered, with its lines or without any to give.
     */
    respond,
    restoreExtras,
    rsvp,
    ruleAnswered: existing === undefined || !isRecurring || master.answered,
    /** Names the rule a stored event's repeat fields were seeded with: another one once its master's lines arrive or change. */
    ruleKey: repeatSeed.key,
    save: () => write.run(() => runAskedSave({ confirm, latest: () => saved.current })),
    scope,
    scopeChosen: chosenScope !== undefined,
    setCalendarKey,
    setDate: moveDate,
    setDescription,
    setEndDate: changeEndDate,
    setEndTime: (time: string) => {
      setEndTime(time);
      setTimeChosen(true);
      setAssumedTime(false);
    },
    setGuestText,
    setIsAllDay: (allDay: boolean) => {
      setIsAllDay(allDay);
      setTimeChosen(true);
      setAssumedTime(false);
    },
    setLocation,
    setReminderMinutes,
    setScope,
    setStartTime: (time: string) => {
      setStartTime(time);
      setTimeChosen(true);
      setAssumedTime(false);
    },
    /** The to-do form a conversion left, for Save to name what was typed there (`switchEditorMode`). */
    setTaskForm,
    setTitle,
    setUseDefaultReminders,
    shiftTimes,
    /**
     * Says on the event form why something outside it did not happen (a
     * conversion the stored event refused); null takes the message away.
     */
    showError: (message: string | null): void => setError(message),
    startTime,
    /** The picked calendar's provider: what a create (or conversion) writes to. */
    targetProvider: calendarOf(calendarKey)?.provider ?? 'google',
    /** The primary zone the date/time fields are wall clock in. */
    timeZone,
    title,
    toPrefill,
    values,
    writableCalendars,
  };
};
