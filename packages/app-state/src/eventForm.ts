import {
  addDaysToPlainDate,
  buildRecurrenceRule,
  canonicalReminders,
  daysBetweenPlainDates,
  draftMinutes,
  editorDatesOf,
  emailKey,
  geoMatches,
  isCalendarWritable,
  meetingUrl,
  placeDefaultCalendar,
  shiftEditorTimes,
  slotTimes,
  switchesKindAsWhole,
  taskRecurrenceFromLines,
  toZonedDateTime,
  type Account,
  type Attendee,
  type AttendeeInput,
  type CalendarInfo,
  type DraftShift,
  type EditorTimeFields,
  type EventConvertValues,
  type EventRecord,
  EventReminders,
  type EventVisibility,
  type FreeSlot,
  type GeoLocation,
  MAX_REMINDER_OVERRIDES,
  type NewEventSettings,
  type RecurringScope,
  ReminderOverride,
  type RsvpResponse,
  type TaskConvertValues,
  type TaskProvider,
  type TaskRecurrence,
} from '@calendar/core';
import { keptAsSaid, locationToLookUp, pinOfPick } from './editorLocation.ts';
import type { EventEditorPrefill, EventEditorSeed } from './editorModel.ts';
import { type EventEditorValues, remindersKey } from './eventEditorChanges.ts';
import type { useEventMaster } from './hooks.ts';
import {
  editRepeat,
  repeatChangedSince,
  type RepeatEdit,
  type RepeatSeed,
  repeatSpecFrom,
  type RepeatState,
  seedRepeat,
} from './repeatState.ts';
import { keepTyping, withTypedGuest } from './typedGuest.ts';
import { unlessSame } from './unlessSame.ts';

/**
 * The event editor's form as one value, and one function from what
 * happens to it to what it is next (`eventFormReducer`). Desktop and iOS
 * share it, so the two can't drift apart in behaviour. What Save writes of
 * it is `eventSave.ts`'s, and `useEventEditorModel` is the hook over both.
 *
 * What the form does not hold but is read with, the calendars and the
 * stored event among them, comes along as `EventFormFacts`.
 */
export interface EventForm {
  /** The text kept as said (`as-said`): no place for it, none looked up, until the field reads something else. */
  readonly asSaid: string;
  /** The guest list as the editor shows it, rooms left out (`mergeAttendees` carries them over). */
  readonly attendees: ReadonlyArray<AttendeeInput>;
  readonly calendarKey: string;
  /** The URL a task carried in: the form has no control for it, so it goes out with a create as it came. */
  readonly carriedUrl: string | undefined;
  readonly date: string;
  readonly description: string;
  readonly endDate: string;
  readonly endTime: string;
  readonly error: string | null;
  /**
   * Coordinates for the location text, from the event (server-mirrored) or
   * a picked suggestion. Never cleared on typing: they count only while
   * `geoMatches`, so retyping the original text brings the map back.
   */
  readonly geo: GeoLocation | undefined;
  /** The text the editor opened with, or a phrase set: the one text that is looked up without a pick. */
  readonly givenLocation: string;
  /**
   * The invitee field's text. Whatever reads the form counts a whole
   * address still in it as a guest (`withTypedGuest`).
   */
  readonly guestText: string;
  readonly isAllDay: boolean;
  readonly landed: LandedSave | undefined;
  readonly location: string;
  readonly opened: OpenedForm;
  /**
   * A typeahead row picked whose coordinates are on their way, while that
   * is the last word on the place: a late answer for another pick, or once
   * a chip or "As said" was pressed since (the same text, maybe, but no
   * pin), counts for nothing.
   */
  readonly pick: symbol | undefined;
  /** Notifications as the editor shows them, a deferring event's not resolved yet (`shownReminders`). */
  readonly reminders: EventReminders;
  readonly repeat: RepeatState;
  /** The user's reply as last chosen here, or as the record has it since (`followRecord`). */
  readonly rsvp: Attendee['responseStatus'] | undefined;
  /** The record's reply as the form last saw it. */
  readonly rsvpStored: Attendee['responseStatus'] | undefined;
  readonly scope: RecurringScope;
  /** Opening on one occurrence is a default, not permission to drop a series on conversion. */
  readonly scopeChosen: boolean;
  /**
   * How many days the end follows the start, as last seen whole: a start
   * field cleared mid-edit (desktop) still carries the end to the next date.
   */
  readonly spanDays: number;
  readonly startTime: string;
  /** The to-do form a conversion left: fields typed there the stored task lacks (`formEventLoss`). */
  readonly taskForm: TaskConvertValues | undefined;
  readonly timeSource: TimeSource;
  readonly title: string;
  /**
   * The private mark a copy came with (`askActCopy`): no control for it
   * either. It stays while another calendar is picked, for a pick back.
   */
  readonly visibility: EventVisibility | undefined;
}

/**
 * Where the times came from. A stored event, a drawn slot, a phrase or the
 * fields themselves chose them; the clicked hour and the 09:00 fallback
 * are the editor's own `default`. Only a chosen time follows the draft
 * into a task. `assumed` was chosen by a phrase's meal or part-of-day word,
 * not a clock time it stated: the form says so until the times are set.
 */
type TimeSource = 'assumed' | 'chosen' | 'default';

/**
 * The form as it opened: an update sends only what differs from it
 * (`eventEditorChanges`). Captured once, never re-read from the record, so
 * an edit made elsewhere meanwhile survives a Save that did not touch it.
 */
interface OpenedForm {
  readonly times: EditorTimeFields & { readonly endDate: string };
  readonly values: EventEditorValues;
}

/** What the form is read with and does not hold: it changes under an open form. */
export interface EventFormFacts {
  readonly accounts: ReadonlyArray<Account>;
  readonly calendars: ReadonlyArray<CalendarInfo>;
  /** The stored event the editor is on, as its row is now; undefined for a new one. */
  readonly existing: EventRecord | undefined;
  /** Its series, as far as it is read. */
  readonly master: ReturnType<typeof useEventMaster>;
  readonly timeZone: string;
}

/**
 * What a Save wrote whose calendar move then failed, the form still open.
 * Kept beside the form as it opened, not in its place: a field set back is
 * a change from this, and one that a series edit left alone on an
 * occurrence with a value of its own still is one from the opening.
 */
export interface LandedSave {
  /**
   * Where a series edit put this occurrence. The backend shifts a series by
   * the hours between the slot it is given and the new start: a Save again
   * is measured from here, or it would shift the series twice.
   */
  readonly slot: number | undefined;
  readonly times: EditorTimeFields & { readonly endDate: string };
  readonly values: EventEditorValues;
}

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

/** The popup reminders a calendar's "calendar default" stands for (Google only). */
const popupDefaults = (calendar: CalendarInfo | undefined) =>
  (calendar?.defaultReminders ?? []).filter((override) => override.method === 'popup');

/** The popup offsets the picked calendar's default resolves to (Google only). */
const defaultPopupMinutes = (
  { calendarKey }: EventForm,
  { calendars }: EventFormFacts,
): ReadonlyArray<number> =>
  popupDefaults(calendarOf(calendars, calendarKey)).map((override) => override.minutes);

/**
 * The user's own row in an existing event's guest list: the one marked as
 * them, or the one with their account's email.
 */
const ownAttendeeOf = ({ accounts, existing }: EventFormFacts): Attendee | undefined => {
  const ownEmail = accounts
    .find((account) => account.id === existing?.accountId)
    ?.email.toLowerCase();
  return existing?.attendees?.find(
    (attendee) => attendee.isSelf === true || attendee.email.toLowerCase() === ownEmail,
  );
};

const calendarOf = (
  calendars: ReadonlyArray<CalendarInfo>,
  key: string | undefined,
): CalendarInfo | undefined =>
  calendars.find((calendar) => `${calendar.accountId}:${calendar.id}` === key);

/** Where the stored event lives now. */
export const storedCalendarKey = ({ existing }: EventFormFacts): string | undefined =>
  existing ? `${existing.accountId}:${existing.calendarId}` : undefined;

/** Whether the stored event belongs to a series, or is one. */
export const isRecurringEvent = ({ existing }: EventFormFacts): boolean =>
  Boolean(existing && (existing.recurrence || existing.recurringEventId));

/** The provider of the picked calendar: what a create (or conversion) writes to. */
export const targetProviderOf = (
  { calendarKey }: EventForm,
  { calendars }: EventFormFacts,
): TaskProvider => calendarOf(calendars, calendarKey)?.provider ?? 'google';

/** What the form lets the user do, in the picked calendar and scope. */
export const capabilitiesOf = (form: EventForm, facts: EventFormFacts) =>
  editorCapabilities({
    hasOwnAttendee: ownAttendeeOf(facts) !== undefined,
    isExisting: facts.existing !== undefined,
    isRecurring: isRecurringEvent(facts),
    scope: form.scope,
    sourceCalendar: calendarOf(facts.calendars, storedCalendarKey(facts)),
    targetCalendar: calendarOf(facts.calendars, form.calendarKey),
  });

/**
 * What the picked calendar will actually get. An Apple calendar cannot
 * hold "calendar default", so a deferring event shows the popup defaults
 * of the calendar it came from as explicit alarms — the same resolution a
 * move applies — without touching the stored value until the user edits a
 * row or saves onto that calendar.
 */
export const shownReminders = (form: EventForm, facts: EventFormFacts): EventReminders =>
  form.reminders.useDefault && !capabilitiesOf(form, facts).canUseDefaultReminders
    ? EventReminders.make({
        overrides: popupDefaults(calendarOf(facts.calendars, storedCalendarKey(facts))),
        useDefault: false,
      })
    : form.reminders;

/**
 * The notifications are not the ones the form opened with: a new event
 * sends them instead of leaving them to its calendar's default.
 */
export const remindersTouched = (form: EventForm): boolean =>
  remindersKey(form.reminders) !== remindersKey(form.opened.values.reminders);

/** A new event's notifications: its calendar's default, which an Apple calendar has none of. */
const newReminders = (calendar: CalendarInfo | undefined): EventReminders =>
  EventReminders.make({ overrides: [], useDefault: calendar?.provider !== 'apple' });

/** The guests the form holds, one still typed in the field included. */
export const guestsOf = (form: EventForm): ReadonlyArray<AttendeeInput> =>
  withTypedGuest(form.attendees, form.guestText);

/** The rule the repeat fields make, or undefined while repeat is off. */
export const ruleOf = (form: EventForm): TaskRecurrence | undefined =>
  repeatSpecFrom(form.repeat.fields, form.date);

/**
 * A rule that is still the one the form was seeded with is never re-sent
 * (resending a series' rule drops its exceptions): only another rule puts
 * `recurrence` on the update. Measured against the fields as they were
 * seeded, never against the stored rule read again: that reading follows
 * the start time being edited.
 */
export const ruleChanged = ({ date, repeat }: EventForm): boolean =>
  repeatChangedSince(repeat.seeded, repeat.fields, date);

/** The form beyond its times and rule, as an update compares and sends it. */
export const shownValues = (form: EventForm): EventEditorValues => ({
  attendees: guestsOf(form),
  description: form.description.trim(),
  geo: form.geo,
  location: form.location.trim(),
  reminders: form.reminders,
  title: form.title.trim(),
});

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
 * The occurrence of a stored series as the form opened it: what its times
 * may change to depends on it (`recurringTimesError`).
 */
export const openedOccurrenceOf = (
  { landed, opened }: EventForm,
  facts: EventFormFacts,
): OpenedOccurrence | undefined => {
  const { existing, master, timeZone } = facts;
  return existing && isRecurringEvent(facts)
    ? {
        date: opened.times.date,
        endDate: opened.times.endDate,
        // The series' kind: what a series or following save switches from.
        isAllDay: master.isAllDay ?? existing.isAllDay,
        otherDayInOwnZone: otherDayInOwnZone(existing, master, timeZone, landed?.slot),
        switchesByOccurrence: !switchesKindAsWhole(master.recurrence ?? existing.recurrence ?? []),
      }
    : undefined;
};

/** Names the rule a stored event's repeat fields are seeded with: another one once its series' lines arrive or change. */
const ruleKeyOf = ({ existing, master }: EventFormFacts): string | undefined =>
  existing ? (master.recurrence?.join('\n') ?? '') : undefined;

/**
 * The rule a stored event's repeat fields are seeded with, once its
 * series' lines are here. It is the series': read in its kind, and a timed
 * one's end at its own start time, also from an occurrence switched on its
 * own.
 */
const storedRuleOf = (
  { existing, master, timeZone }: EventFormFacts,
  startTime: string,
): RepeatSeed | undefined => {
  const isAllDay = master.isAllDay ?? existing?.isAllDay ?? false;
  return taskRecurrenceFromLines(existing ? master.recurrence : undefined, {
    isAllDay,
    startTime:
      !isAllDay && existing?.isAllDay && master.startUtc !== undefined
        ? timeString(master.startUtc, timeZone)
        : startTime,
    timeZone,
  });
};

/** The form as the editor opens it. */
export const openEventForm = (
  seed: EventEditorSeed,
  facts: EventFormFacts,
  {
    lastUsedKey,
    settings,
  }: {
    /** The calendar the last new event was saved in, this session. */
    readonly lastUsedKey: string | null;
    /** Read once, as the form opens: a default chosen meanwhile in Settings leaves an open form alone. */
    readonly settings: NewEventSettings | null;
  },
): EventForm => {
  const { accounts, calendars, existing, timeZone } = facts;
  const { prefill } = seed;
  const text = openingTextFields(seed);
  const times = openingTimeFields(seed, timeZone);
  const place =
    settings === null ? undefined : placeDefaultCalendar({ accounts, calendars, settings });
  const calendarKey =
    storedCalendarKey(facts) ??
    initialCalendarKey({
      defaultKey: place?.kind === 'here' ? place.calendarKey : undefined,
      lastUsedKey,
      seedKey: seed.calendarKey,
      writableKeys: calendars
        .filter(isCalendarWritable)
        .map((calendar) => `${calendar.accountId}:${calendar.id}`),
    });
  const attendees = (existing?.attendees ?? [])
    .filter((attendee) => !attendee.isResource)
    .map((attendee) => ({ displayName: attendee.displayName, email: attendee.email }));
  // A Google event without the field (Google sent none) defers to its
  // calendar; an Apple one never can.
  const reminders = existing?.reminders ?? newReminders(calendarOf(calendars, calendarKey));
  const rsvp = ownAttendeeOf(facts)?.responseStatus;
  return {
    ...text,
    ...times,
    asSaid: '',
    attendees,
    calendarKey,
    carriedUrl: undefined,
    error: null,
    geo: existing?.geo,
    givenLocation: text.location,
    guestText: '',
    landed: undefined,
    opened: {
      times,
      values: {
        attendees,
        description: text.description.trim(),
        geo: existing?.geo,
        location: text.location.trim(),
        reminders,
        title: text.title.trim(),
      },
    },
    pick: undefined,
    reminders,
    repeat: seedRepeat(
      existing ? storedRuleOf(facts, times.startTime) : prefill?.recurrence,
      ruleKeyOf(facts),
    ),
    rsvp,
    rsvpStored: rsvp,
    scope: seed.initialScope ?? 'instance',
    scopeChosen: seed.initialScope !== undefined,
    spanDays: daysFrom(times.date, times.endDate) ?? 0,
    taskForm: undefined,
    timeSource:
      prefill?.assumedTime === true
        ? 'assumed'
        : existing !== undefined || seed.initialTimes !== undefined || prefill !== undefined
          ? 'chosen'
          : 'default',
    visibility: undefined,
  };
};

/** What a thread keeps of the form beyond the prefill, the calendar with it. */
export interface EventFormExtras {
  readonly attendees: ReadonlyArray<AttendeeInput>;
  readonly calendarKey?: string | undefined;
  readonly description: string;
  readonly geo?: GeoLocation | undefined;
  readonly locationAsSaid?: string | undefined;
  readonly reminders: EventReminders | undefined;
  readonly url?: string | undefined;
  readonly visibility?: EventVisibility | undefined;
}

export type EventFormEdit =
  /**
   * A task's fields take the form over (a create-mode flip or a
   * conversion); guests, location and a copy's mark stay, and with
   * `keepTimes` the days and times: the task came from here, and its day
   * and time are still the same.
   */
  | { readonly keepTimes: boolean; readonly kind: 'adopted'; readonly values: EventConvertValues }
  | { readonly isAllDay: boolean; readonly kind: 'all-day' }
  /**
   * The location text as said, no place for it: the pin a taken or picked
   * place left goes (a past place with that very text would otherwise
   * keep it), and the text is not looked up — now, or when a turn or a
   * draft switch gives it to the form again (it travels in the extras).
   */
  | { readonly kind: 'as-said'; readonly text: string }
  | { readonly calendarKey: string; readonly kind: 'calendar' }
  | { readonly date: string; readonly kind: 'date' }
  | { readonly kind: 'description'; readonly text: string }
  /**
   * Another draft's extras take the form over (undefined: a draft the form
   * never held, which starts clean), so nothing typed for one draft shows
   * on the next — its calendar too, while it can still take events; a
   * draft never given one keeps the form's. `typing`: the draft on show
   * changed under someone who may be typing a guest (`keepTyping`).
   */
  | {
      readonly extras: EventFormExtras | undefined;
      readonly kind: 'draft';
      readonly typing: boolean;
    }
  | { readonly date: string; readonly kind: 'end-date' }
  | { readonly kind: 'end-time'; readonly time: string }
  | { readonly kind: 'error'; readonly message: string | null }
  | { readonly attendee: AttendeeInput; readonly kind: 'guest-added' }
  | { readonly email: string; readonly kind: 'guest-removed' }
  | { readonly kind: 'guest-text'; readonly text: string }
  /** An update went through whose calendar move may still fail. */
  | { readonly kind: 'landed'; readonly landed: LandedSave }
  | { readonly kind: 'location'; readonly text: string }
  /**
   * A parsed phrase over the fields a phrase can say: the title, the day,
   * the times or all-day, the location and the repeat rule — all of them,
   * since the thread's draft is the whole understanding (what the form
   * held and a first phrase left out is in it: `withFormFields`). The
   * calendar, guests, notes and notifications are not a phrase's to change.
   */
  | { readonly kind: 'phrase'; readonly prefill: EventEditorPrefill }
  /** A typeahead row was picked: its label is the location while its place is looked up. */
  | { readonly kind: 'picked'; readonly label: string; readonly pick: symbol }
  /** The picked row's place, or null: none, and the text is still a perfectly good location. */
  | {
      readonly kind: 'pick-answered';
      readonly pick: symbol;
      readonly resolved: GeoLocation | null;
    }
  /**
   * A place picked among a turn's candidates, coordinates in hand: its
   * text becomes the location and its pin counts as a pick (`source` is
   * that text), so Save sends the coordinates.
   */
  | { readonly kind: 'place'; readonly place: GeoLocation }
  /** The stored event or its series says something else than the form last saw (`followRecord`). */
  | { readonly kind: 'record' }
  | { readonly kind: 'reminder-added'; readonly minutes: number }
  | { readonly index: number; readonly kind: 'reminder-moved'; readonly minutes: number }
  | { readonly index: number; readonly kind: 'reminder-removed' }
  | { readonly kind: 'reminders-default'; readonly useDefault: boolean }
  | { readonly edit: RepeatEdit; readonly kind: 'repeat' }
  | { readonly kind: 'rsvp'; readonly response: RsvpResponse }
  | { readonly kind: 'scope'; readonly scope: RecurringScope | undefined }
  /** A drag of the draft on the calendar: its days and times follow, as if typed. */
  | { readonly kind: 'shifted'; readonly shift: DraftShift }
  /** A free slot the finder found: the event moves to its day and times. */
  | { readonly kind: 'slot'; readonly slot: FreeSlot }
  | { readonly kind: 'start-time'; readonly time: string }
  | { readonly kind: 'task-form'; readonly values: TaskConvertValues }
  | { readonly kind: 'title'; readonly title: string };

/** Another day for the start: the end day moves with it, so the event keeps its length. */
const movedTo = (form: EventForm, date: string): EventForm => {
  const spanDays = daysFrom(form.date, form.endDate) ?? form.spanDays;
  return { ...form, date, endDate: shiftDate(date, spanDays) ?? form.endDate, spanDays };
};

/** Days and times from elsewhere than their own fields. */
const withTimes = (
  form: EventForm,
  { date, endDate, endTime, isAllDay, startTime }: EditorTimeFields & { readonly endDate: string },
): EventForm => ({
  ...form,
  date,
  endDate,
  endTime,
  isAllDay,
  spanDays: daysFrom(date, endDate) ?? 0,
  startTime,
});

/** Notifications from the user or a draft, in their stored form. */
const withReminders = (
  form: EventForm,
  reminders: ConstructorParameters<typeof EventReminders>[0],
): EventForm => ({ ...form, reminders: canonicalReminders(EventReminders.make(reminders)) });

const withRepeat = (form: EventForm, edit: RepeatEdit, anchorIso = form.date): EventForm => ({
  ...form,
  repeat: { ...form.repeat, fields: editRepeat(form.repeat.fields, edit, anchorIso) },
});

/** A popup notification as another one of the list, or undefined: it is there already, or the list is at Google's maximum. */
export const withPopup = (
  { overrides }: EventReminders,
  minutes: number,
): ReadonlyArray<ReminderOverride> | undefined =>
  overrides.length >= MAX_REMINDER_OVERRIDES ||
  overrides.some((override) => override.method === 'popup' && override.minutes === minutes)
    ? undefined
    : [...overrides, ReminderOverride.make({ method: 'popup', minutes })];

/** The guests with one more, or undefined: no address, or one that is there already. */
export const withGuest = (
  attendees: ReadonlyArray<AttendeeInput>,
  { displayName, email }: AttendeeInput,
): ReadonlyArray<AttendeeInput> | undefined => {
  const key = emailKey(email);
  return key === '' || attendees.some((attendee) => emailKey(attendee.email) === key)
    ? undefined
    : [...attendees, { displayName, email: email.trim() }];
};

const adoptTask = (
  form: EventForm,
  { keepTimes, values }: Extract<EventFormEdit, { kind: 'adopted' }>,
  { timeZone }: EventFormFacts,
): EventForm => {
  const { date, endTime, isAllDay, startTime } = values;
  const timed: EventForm = keepTimes
    ? form
    : {
        // A task has one day.
        ...withTimes(form, { date, endDate: date, endTime, isAllDay, startTime }),
        timeSource: values.timeChosen ? 'chosen' : 'default',
      };
  return {
    // A task's rule comes as the form holds it; lines are parsed back only
    // when that is all there is.
    ...withRepeat(withReminders(timed, values.reminders), {
      kind: 'rule',
      rule:
        values.repeat ??
        taskRecurrenceFromLines(values.recurrence, { isAllDay, startTime, timeZone }),
    }),
    carriedUrl: values.url,
    description: values.description ?? '',
    title: values.title,
  };
};

const takePhrase = (form: EventForm, prefill: EventEditorPrefill): EventForm => ({
  ...withRepeat(withTimes(form, { ...prefill, endDate: prefill.endDate ?? prefill.date }), {
    anchorIso: prefill.date,
    kind: 'said',
    rule: prefill.recurrence,
  }),
  error: null,
  givenLocation: prefill.location ?? '',
  location: prefill.location ?? '',
  timeSource: prefill.assumedTime === true ? 'assumed' : 'chosen',
  title: prefill.title,
});

const takeDraft = (
  form: EventForm,
  { extras, typing }: Extract<EventFormEdit, { kind: 'draft' }>,
  { calendars, existing }: EventFormFacts,
): EventForm => {
  const calendarKey = writableCalendarKey(calendars, extras?.calendarKey, form.calendarKey);
  // A stored event starts from what it holds, never from nothing: an
  // empty list there would be read as its guests taken off.
  const restored = extras?.attendees ?? (existing ? form.opened.values.attendees : []);
  const { attendees, text } = typing
    ? keepTyping({ chips: form.attendees, restored, text: form.guestText })
    : { attendees: restored, text: '' };
  return {
    ...form,
    asSaid: extras?.locationAsSaid ?? '',
    attendees,
    calendarKey,
    carriedUrl: extras?.url,
    description: extras?.description ?? '',
    geo: extras?.geo,
    guestText: text,
    reminders: extras?.reminders
      ? canonicalReminders(extras.reminders)
      : existing
        ? form.opened.values.reminders
        : newReminders(calendarOf(calendars, calendarKey)),
    visibility: extras?.visibility,
  };
};

const answerPick = (
  form: EventForm,
  { pick, resolved }: Extract<EventFormEdit, { kind: 'pick-answered' }>,
): EventForm =>
  pick === form.pick
    ? {
        ...form,
        geo: pinOfPick({ geo: form.geo, location: form.location, resolved }) ?? form.geo,
        pick: undefined,
      }
    : form;

const shiftBy = (form: EventForm, shift: DraftShift): EventForm => {
  const next = shiftEditorTimes(form, shift);
  return next === undefined
    ? form
    : {
        ...withTimes(form, { ...next, isAllDay: form.isAllDay }),
        error: null,
        timeSource: form.isAllDay ? form.timeSource : 'chosen',
      };
};

/** Changes to the notifications start from the ones shown: a default the calendar cannot hold is a list there. */
const editReminders = (
  form: EventForm,
  edit: Extract<EventFormEdit, { kind: 'reminder-added' | 'reminder-moved' | 'reminder-removed' }>,
  facts: EventFormFacts,
): EventForm => {
  const shown = shownReminders(form, facts);
  switch (edit.kind) {
    case 'reminder-added': {
      const overrides = withPopup(shown, edit.minutes);
      return overrides === undefined ? form : withReminders(form, { overrides, useDefault: false });
    }
    case 'reminder-moved':
      return withReminders(form, {
        overrides: shown.overrides.map((override, at) =>
          at === edit.index
            ? ReminderOverride.make({ method: override.method, minutes: edit.minutes })
            : override,
        ),
        useDefault: false,
      });
    case 'reminder-removed':
      return withReminders(form, {
        overrides: shown.overrides.filter((_, at) => at !== edit.index),
        useDefault: false,
      });
  }
};

/**
 * The form with what its record says now. The reply follows the record's
 * whenever that changes: the refresh after this view's own answer, or an
 * answer given elsewhere while a view of the live record (the desktop
 * inspector) stays open. The repeat fields seed again once the series'
 * lines are here.
 */
export const followRecord = (form: EventForm, facts: EventFormFacts): EventForm => {
  const rsvpStored = ownAttendeeOf(facts)?.responseStatus;
  const key = ruleKeyOf(facts);
  return unlessSame(form, {
    ...form,
    repeat:
      key === form.repeat.seedKey
        ? form.repeat
        : seedRepeat(storedRuleOf(facts, form.startTime), key),
    rsvp: rsvpStored === form.rsvpStored ? form.rsvp : rsvpStored,
    rsvpStored,
  });
};

const edited = (form: EventForm, edit: EventFormEdit, facts: EventFormFacts): EventForm => {
  switch (edit.kind) {
    case 'adopted':
      return adoptTask(form, edit, facts);
    case 'all-day':
      return { ...form, isAllDay: edit.isAllDay, timeSource: 'chosen' };
    case 'as-said':
      return { ...form, asSaid: edit.text, geo: undefined, location: edit.text, pick: undefined };
    case 'calendar':
      return { ...form, calendarKey: edit.calendarKey };
    case 'date':
      return movedTo(form, edit.date);
    case 'description':
      return { ...form, description: edit.text };
    case 'draft':
      return takeDraft(form, edit, facts);
    case 'end-date':
      return {
        ...form,
        endDate: edit.date,
        spanDays: daysFrom(form.date, edit.date) ?? form.spanDays,
      };
    case 'end-time':
      return { ...form, endTime: edit.time, timeSource: 'chosen' };
    case 'error':
      return { ...form, error: edit.message };
    case 'guest-added':
      return { ...form, attendees: withGuest(form.attendees, edit.attendee) ?? form.attendees };
    case 'guest-removed':
      return {
        ...form,
        attendees: form.attendees.filter(
          (attendee) => emailKey(attendee.email) !== emailKey(edit.email),
        ),
      };
    case 'guest-text':
      return { ...form, guestText: edit.text };
    case 'landed':
      return { ...form, landed: edit.landed };
    case 'location':
      return { ...form, location: edit.text };
    case 'phrase':
      return takePhrase(form, edit.prefill);
    case 'pick-answered':
      return answerPick(form, edit);
    case 'picked':
      return { ...form, location: edit.label, pick: edit.pick };
    case 'place':
      return {
        ...form,
        asSaid: '',
        geo: edit.place,
        givenLocation: edit.place.source,
        location: edit.place.source,
        pick: undefined,
      };
    case 'record':
      return followRecord(form, facts);
    case 'reminder-added':
    case 'reminder-moved':
    case 'reminder-removed':
      return editReminders(form, edit, facts);
    case 'reminders-default':
      return withReminders(form, { ...form.reminders, useDefault: edit.useDefault });
    case 'repeat':
      return withRepeat(form, edit.edit);
    case 'rsvp':
      return { ...form, rsvp: edit.response };
    case 'scope': {
      // An occurrence-scoped edit cannot move: the series moves as a whole.
      const own = edit.scope === 'series' ? undefined : storedCalendarKey(facts);
      return {
        ...form,
        calendarKey: own ?? form.calendarKey,
        scope: edit.scope ?? 'instance',
        scopeChosen: edit.scope !== undefined,
      };
    }
    case 'shifted':
      return shiftBy(form, edit.shift);
    case 'slot':
      return {
        ...withTimes(form, { ...edit.slot, endDate: edit.slot.date, isAllDay: false }),
        error: null,
        timeSource: 'chosen',
      };
    case 'start-time':
      return { ...form, startTime: edit.time, timeSource: 'chosen' };
    case 'task-form':
      return { ...form, taskForm: edit.values };
    case 'title':
      return { ...form, title: edit.title };
  }
};

/** The form after `edit`, made while the facts were `facts`; the same value where nothing changed. */
export const eventFormReducer = (
  form: EventForm,
  { edit, facts }: { readonly edit: EventFormEdit; readonly facts: EventFormFacts },
): EventForm => unlessSame(form, edited(form, edit, facts));

/** What the forms show, read from the form and its facts. */
export const eventFormView = (form: EventForm, facts: EventFormFacts) => {
  const { calendars, existing, master, timeZone } = facts;
  const isRecurring = isRecurringEvent(facts);
  const repeatDirty = ruleChanged(form);
  return {
    /** The times came from a phrase's meal or part-of-day word and have not been set since. */
    assumedTime: form.timeSource === 'assumed',
    attendees: form.attendees,
    /** Popup offsets "calendar default" stands for on the picked calendar (Google only). */
    calendarDefaultReminders: defaultPopupMinutes(form, facts),
    calendarKey: form.calendarKey,
    ...capabilitiesOf(form, facts),
    /**
     * A stored event's repeat as edited, while it is another one than the
     * series': `rule` is undefined once it was taken off. A conversion
     * carries it (`switchEditorMode`).
     */
    changedRule: existing && repeatDirty ? { rule: ruleOf(form) } : undefined,
    date: form.date,
    description: form.description,
    /** The form's span in minutes, for the finder's starting duration (an hour for all-day). */
    durationMinutes: form.isAllDay ? 60 : draftMinutes(form, timeZone),
    endDate: form.endDate,
    endTime: form.endTime,
    error: form.error,
    existing,
    guestText: form.guestText,
    isAllDay: form.isAllDay,
    isRecurring,
    joinUrl: existing ? meetingUrl(existing) : undefined,
    location: form.location,
    /** An existing series' master, once here: its first start and its lines (the finder's exclusion reads them). */
    masterSeries:
      existing?.recurringEventId !== undefined && master.loaded
        ? { recurrence: master.recurrence, startUtc: master.startUtc }
        : undefined,
    openedOccurrence: openedOccurrenceOf(form, facts),
    ownAttendee: ownAttendeeOf(facts),
    reminders: shownReminders(form, facts),
    /** The rule is not the one the form was seeded with: Save sends it. */
    repeatDirty,
    /**
     * The repeat fields can show: a new event right away, an existing
     * series once its master's lines are here (never for a read-through
     * Apple series, whose rule the app does not hold).
     */
    repeatLoaded: existing === undefined || (isRecurring && master.loaded),
    rsvp: form.rsvp,
    /**
     * The form holds all it will of a stored event's rule: a series'
     * master has answered, with its lines or without any to give.
     */
    ruleAnswered: existing === undefined || !isRecurring || master.answered,
    ruleKey: ruleKeyOf(facts),
    scope: form.scope,
    scopeChosen: form.scopeChosen,
    startTime: form.startTime,
    targetProvider: targetProviderOf(form, facts),
    /** The primary zone the date/time fields are wall clock in. */
    timeZone,
    title: form.title,
    writableCalendars: calendars.filter(isCalendarWritable),
  };
};

/**
 * The text to look up for the map: the one the editor was given and has no
 * coordinates for (an event from before this feature, another client's
 * edit, a quick-add location), geocoded once. Typing never geocodes — the
 * picker does that — so an edit away from the given text stops the lookup.
 */
export const placeToLookUp = ({ asSaid, geo, givenLocation, location }: EventForm): string =>
  locationToLookUp({ asSaid, geo, given: givenLocation, location });

/**
 * The coordinates the map shows for the location text: the editor's own
 * while they match it, else the ones the lookup found for that text.
 */
export const mapGeoOf = (form: EventForm, found: GeoLocation | null): GeoLocation | undefined =>
  geoMatches(form.geo, form.location)
    ? form.geo
    : placeToLookUp(form) !== '' && geoMatches(found ?? undefined, form.location)
      ? (found ?? undefined)
      : undefined;

/**
 * The form as a prefill: what a thread keeps of the focused draft, and
 * what a refinement starts from. The repeat fields come back as a seed
 * (weekdays included), so a draft round-trips through the form whole.
 */
export const prefillOf = (form: EventForm): EventEditorPrefill => {
  const { date, endDate, endTime, isAllDay, startTime, title } = form;
  const location = form.location.trim();
  const rule = ruleOf(form);
  return {
    ...(form.timeSource === 'assumed' ? { assumedTime: true } : {}),
    date,
    ...(endDate === date ? {} : { endDate }),
    endTime,
    isAllDay,
    ...(location ? { location } : {}),
    ...(rule
      ? {
          recurrence: {
            ...(rule.byDay ? { byDay: rule.byDay } : {}),
            ...(rule.count !== undefined ? { count: rule.count } : {}),
            freq: rule.freq,
            ...(rule.interval !== undefined ? { interval: rule.interval } : {}),
            ...(rule.untilDate ? { untilDate: rule.untilDate } : {}),
          },
        }
      : {}),
    startTime,
    title: title.trim(),
  };
};

/**
 * What the form holds beyond the prefill — guests, notes, notifications
 * (as edited, else undefined), a copy's private mark — for a thread to
 * keep with its draft.
 */
export const extrasOf = (form: EventForm, { existing }: EventFormFacts) => ({
  attendees: guestsOf(form),
  description: form.description,
  // The picked coordinates, while they still match the text (`geoMatches`).
  geo: geoMatches(form.geo, form.location.trim()) ? form.geo : undefined,
  locationAsSaid: keptAsSaid(form.asSaid, form.location) ? form.location : undefined,
  // A stored event's notifications are its own whether edited or not; a
  // new one's are undefined until they leave the calendar's default.
  reminders: existing !== undefined || remindersTouched(form) ? form.reminders : undefined,
  url: form.carriedUrl,
  visibility: form.visibility,
});

/** The form as a conversion source (see core `convert.ts`). */
export const convertValuesOf = (form: EventForm, facts: EventFormFacts): EventConvertValues => {
  const { existing, timeZone } = facts;
  const { date, endTime, isAllDay, reminders, startTime } = form;
  const rule = ruleOf(form);
  return {
    attendees: guestsOf(form),
    date,
    defaultReminderMinutes: defaultPopupMinutes(form, facts),
    description: form.description.trim() || undefined,
    endTime,
    hangoutLink: existing?.hangoutLink,
    isAllDay,
    location: form.location.trim() || undefined,
    // An occurrence never carries its series' lines; the backend preview does.
    recurrence: existing
      ? existing.recurrence
      : rule
        ? [buildRecurrenceRule(rule, isAllDay, timeZone)]
        : undefined,
    reminders,
    startTime,
    startTimeZone: existing?.startTimeZone ?? timeZone,
    timeChosen: form.timeSource !== 'default',
    title: form.title.trim(),
    url: form.carriedUrl,
    visibility: form.visibility,
  };
};

/** The form as one comparable reading: a Save that asked goes on only while it is the same (`runAskedSave`). */
export const eventFormReading = (form: EventForm, facts: EventFormFacts): string =>
  JSON.stringify([
    prefillOf(form),
    extrasOf(form, facts),
    form.repeat.fields,
    form.calendarKey,
    form.scope,
  ]);
