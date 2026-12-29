import {
  type Attendee,
  type AttendeeInput,
  type ByDay,
  type CalendarInfo,
  type DraftShift,
  emailKey,
  type EventConvertValues,
  type EventRecord,
  type FreeSlot,
  type GeoLocation,
  type ItemKind,
  openInMapsUrl,
  type PlaceSuggestion,
  placeSuggestionLabel,
  type RecurrenceFrequency,
  type RecurringScope,
  type RsvpResponse,
  type TaskConvertValues,
  type TaskListInfo,
  type TaskRecord,
  type Temporal,
} from '@calendar/core';
import { useCallback, useReducer, useRef, useState } from 'react';
import { runAskedSave, type SavedForm } from './askedSave.ts';
import type { CreatedItem } from './createdItem.ts';
import {
  convertValuesOf,
  type EventFormEdit,
  type EventFormExtras,
  type EventFormFacts,
  eventFormReading,
  eventFormReducer,
  eventFormView,
  extrasOf,
  followRecord,
  mapGeoOf,
  openEventForm,
  placeToLookUp,
  prefillOf,
  withGuest,
  withPopup,
} from './eventForm.ts';
import { deleteEventForm, replyToEvent, saveEventForm } from './eventSave.ts';
import {
  useAccounts,
  useBackendMutations,
  useEventMaster,
  useLocationGeo,
  useNewEventSettings,
} from './hooks.ts';
import { useLatest } from './latest.ts';
import { useOneWrite } from './oneWrite.ts';
import { repeatControls } from './repeatState.ts';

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

/**
 * Everything the event editors do that isn't JSX: the form (`eventForm.ts`),
 * and the create/update/delete/RSVP calls it is written with
 * (`eventSave.ts`). Desktop and iOS share it so the two UIs can't drift
 * apart in behaviour. Here is only what those two need of React and the
 * backend.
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
  onClose: () => void | Promise<void>;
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
  const settings = useNewEventSettings();
  const existing = seed.event;
  // The series' rule: a master row carries it, an occurrence's arrives by id.
  const master = useEventMaster(existing);
  const facts: EventFormFacts = { accounts, calendars, existing, master, timeZone };
  const [form, dispatch] = useReducer(eventFormReducer, undefined, () =>
    openEventForm(seed, facts, { lastUsedKey: lastUsedCalendarKey, settings }),
  );
  const edit = (next: EventFormEdit): void => dispatch({ edit: next, facts });
  if (followRecord(form, facts) !== form) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    edit({ kind: 'record' });
  }
  const view = eventFormView(form, facts);
  const lookupLocation = placeToLookUp(form);
  const lookup = useLocationGeo(lookupLocation);
  const mapGeo = mapGeoOf(form, lookup.geo);
  const write = useOneWrite();
  const saved = useLatest<SavedForm>({
    form: eventFormReading(form, facts),
    save: (ask) =>
      saveEventForm(form, facts, {
        ask,
        convertFromTask: seed.convertFromTask,
        edit,
        onClose,
        onSaved,
        remember: rememberCalendar,
        writes: mutations,
      }),
  });

  /**
   * A typeahead row was picked: its label becomes the location text and
   * MapKit resolves that exact place. A slow answer for an older pick is
   * harmless — coordinates only count while they match the current text —
   * unless "As said" put that very text back meanwhile, or the field reads
   * a text with a pin of its own by then: then it is dropped (`pinOfPick`).
   */
  const pickPlace = async (suggestion: PlaceSuggestion) => {
    const label = placeSuggestionLabel(suggestion);
    const pick = Symbol(label);
    edit({ kind: 'picked', label, pick });
    const resolved = await mutations
      .resolveLocation({ location: label, suggestion })
      // No coordinates: the text is still a perfectly good location.
      .catch(() => null);
    edit({ kind: 'pick-answered', pick, resolved });
  };

  return {
    ...view,
    ...repeatControls(form.repeat, form.date, (change) => edit({ edit: change, kind: 'repeat' })),
    /** Adds a guest; false (and no change) for no address, or one that is there already. */
    addAttendee: (attendee: AttendeeInput): boolean => {
      edit({ attendee, kind: 'guest-added' });
      return withGuest(form.attendees, attendee) !== undefined;
    },
    /** Adds a popup reminder; false (and no change) when it is already there or at Google's maximum. */
    addReminder: (minutes: number): boolean => {
      edit({ kind: 'reminder-added', minutes });
      return withPopup(view.reminders, minutes) !== undefined;
    },
    adopt: (
      values: EventConvertValues,
      { keepTimes = false }: { readonly keepTimes?: boolean } = {},
    ) => edit({ keepTimes, kind: 'adopted', values }),
    applyPlace: (place: GeoLocation) => edit({ kind: 'place', place }),
    applyPrefill: (prefill: EventEditorPrefill) => edit({ kind: 'phrase', prefill }),
    applySlot: (slot: FreeSlot) => edit({ kind: 'slot', slot }),
    /** Server facts for a chip (response, organizer) — only for guests already on the event. */
    attendeeStatus: (email: string): Attendee | undefined =>
      existing?.attendees?.find((attendee) => emailKey(attendee.email) === emailKey(email)),
    /** A save or delete is running: Save and Delete are dimmed (a press does nothing). */
    busy: write.busy,
    /** Guests, notes, edited notifications and a copy's private mark, for a thread to keep with its draft. */
    extras: () => extrasOf(form, facts),
    keepLocationText: (text: string) => edit({ kind: 'as-said', text }),
    /** Coordinates to map for the current text, if known. */
    mapGeo,
    mapLoading: form.resolving || (lookupLocation !== '' && lookup.loading),
    /** Apple Maps link for the mapped place (https: routes to Maps on macOS and iOS). */
    mapsUrl: mapGeo ? openInMapsUrl(mapGeo) : undefined,
    pickPlace,
    remove: () =>
      write.run(() => deleteEventForm(form, facts, { confirm, edit, onClose, writes: mutations })),
    removeAttendee: (email: string) => edit({ email, kind: 'guest-removed' }),
    removeReminder: (index: number) => edit({ index, kind: 'reminder-removed' }),
    respond: (response: RsvpResponse) => replyToEvent(facts, response, { edit, writes: mutations }),
    restoreExtras: (extras: EventFormExtras | undefined, typing = false) =>
      edit({ extras, kind: 'draft', typing }),
    save: () => write.run(() => runAskedSave({ confirm, latest: () => saved.current })),
    setCalendarKey: (calendarKey: string) => edit({ calendarKey, kind: 'calendar' }),
    setDate: (date: string) => edit({ date, kind: 'date' }),
    setDescription: (text: string) => edit({ kind: 'description', text }),
    setEndDate: (date: string) => edit({ date, kind: 'end-date' }),
    setEndTime: (time: string) => edit({ kind: 'end-time', time }),
    setGuestText: (text: string) => edit({ kind: 'guest-text', text }),
    setIsAllDay: (isAllDay: boolean) => edit({ isAllDay, kind: 'all-day' }),
    setLocation: (text: string) => edit({ kind: 'location', text }),
    setReminderMinutes: (index: number, minutes: number) =>
      edit({ index, kind: 'reminder-moved', minutes }),
    setScope: (scope: RecurringScope) => edit({ kind: 'scope', scope }),
    setStartTime: (time: string) => edit({ kind: 'start-time', time }),
    /** The to-do form a conversion left, for Save to name what was typed there (`switchEditorMode`). */
    setTaskForm: (values: TaskConvertValues) => edit({ kind: 'task-form', values }),
    setTitle: (title: string) => edit({ kind: 'title', title }),
    setUseDefaultReminders: (useDefault: boolean) =>
      edit({ kind: 'reminders-default', useDefault }),
    shiftTimes: (shift: DraftShift) => edit({ kind: 'shifted', shift }),
    /**
     * Says on the event form why something outside it did not happen (a
     * conversion the stored event refused); null takes the message away.
     */
    showError: (message: string | null): void => edit({ kind: 'error', message }),
    toPrefill: () => prefillOf(form),
    values: () => convertValuesOf(form, facts),
  };
};
