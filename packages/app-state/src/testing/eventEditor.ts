import {
  Account,
  Attendee,
  CalendarInfo,
  type EventRecord,
  EventRecord as EventRow,
  type GeoLocation,
  type NewEventSettings,
  NO_SERIES_EDIT_LOSS,
  ReminderOverride,
  type RsvpResponse,
  Temporal,
} from '@calendar/core';
import { runAskedSave } from '../askedSave.ts';
import type { CreatedItem } from '../createdItem.ts';
import type {
  EditorConfirmAnswer,
  EditorConfirmRequest,
  EventEditorPrefill,
  EventEditorSeed,
} from '../editorModel.ts';
import {
  convertValuesOf,
  type EventFormEdit,
  type EventFormFacts,
  eventFormReading,
  eventFormReducer,
  eventFormView,
  extrasOf,
  mapGeoOf,
  openEventForm,
  placeToLookUp,
  prefillOf,
} from '../eventForm.ts';
import { deleteEventForm, replyToEvent, saveEventForm } from '../eventSave.ts';
import type { useBackendMutations } from '../hooks.ts';

export const TIME_ZONE = 'Europe/Vienna';

/** An instant of the form's own zone. */
export const at = (local: string): number =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(TIME_ZONE).epochMilliseconds;

const account = (id: string, email: string, provider: 'apple' | 'google' = 'google') =>
  Account.make({
    contactsEnabled: false,
    createdAt: 0,
    email,
    id,
    provider,
    status: 'ok',
    tasksEnabled: false,
  });

const calendar = (
  accountId: string,
  id: string,
  more: Partial<Pick<CalendarInfo, 'accessRole' | 'defaultReminders' | 'provider'>> = {},
) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId,
    colorHex: '#1badf8',
    id,
    isPrimary: false,
    isVisible: true,
    provider: 'google',
    summary: id,
    timeZone: TIME_ZONE,
    ...more,
  });

/**
 * Two Google accounts and the Mac's calendars. `home`'s default is a popup
 * ten minutes before, and an email; `shared` is read-only.
 */
export const accounts = [
  account('ada', 'ada@example.com'),
  account('work', 'Ada.Work@example.com'),
  account('mac', '', 'apple'),
];
export const calendars = [
  calendar('ada', 'home', {
    defaultReminders: [
      ReminderOverride.make({ method: 'popup', minutes: 10 }),
      ReminderOverride.make({ method: 'email', minutes: 60 }),
    ],
  }),
  calendar('ada', 'side'),
  calendar('work', 'team'),
  calendar('work', 'shared', { accessRole: 'reader' }),
  calendar('mac', 'local', { provider: 'apple' }),
];

export const event = (more: Partial<EventRecord> = {}): EventRecord =>
  EventRow.make({
    accountId: 'ada',
    calendarId: 'home',
    endUtc: at('2027-03-10T11:00'),
    etag: null,
    id: 'review',
    isAllDay: false,
    startUtc: at('2027-03-10T10:00'),
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: 'Review',
    updatedAt: 0,
    ...more,
  });

/** One occurrence of a weekly series, on 10 March 2027. */
export const occurrence = (more: Partial<EventRecord> = {}): EventRecord =>
  event({
    id: 'weekly__1',
    originalStartUtc: at('2027-03-10T10:00'),
    recurringEventId: 'weekly',
    startTimeZone: TIME_ZONE,
    ...more,
  });

export const guest = (email: string, more: Partial<Attendee> = {}): Attendee =>
  Attendee.make({ email, responseStatus: 'needsAction', ...more });

export const phrase = (more: Partial<EventEditorPrefill> = {}): EventEditorPrefill => ({
  date: '2027-03-12',
  endTime: '13:00',
  isAllDay: false,
  startTime: '12:00',
  title: 'Lunch',
  ...more,
});

type Writes = Pick<
  ReturnType<typeof useBackendMutations>,
  | 'convertTaskToEvent'
  | 'createEvent'
  | 'deleteEvent'
  | 'deleteRecurring'
  | 'moveEvent'
  | 'previewMove'
  | 'previewSeriesEdit'
  | 'previewTaskToEvent'
  | 'respondToEvent'
  | 'updateEvent'
  | 'updateRecurring'
>;

/** Previews that name no loss. */
export const NO_MOVE_LOSS = {
  attendees: 0,
  emailReminders: 0,
  freeMark: false,
  meetingLink: false,
  modifiedOccurrences: 0,
  privateMark: false,
  unsupportedRuleParts: [],
};
export const NO_TASK_LOSS = {
  alarmsAfterDue: 0,
  completed: false,
  locationAlarms: 0,
  priority: false,
  recurrence: false,
  subtasks: 0,
};

/** What a test sets beside the editor's seed. */
interface World {
  /** Answers a question; yes to all unless given. */
  readonly answer?: (request: EditorConfirmRequest) => EditorConfirmAnswer;
  /** What the backend answers, for the calls that do more than go through. */
  readonly backend?: Partial<Writes>;
  readonly facts?: Partial<Omit<EventFormFacts, 'existing'>>;
  readonly lastUsedKey?: string | null;
  readonly settings?: NewEventSettings | null;
}

/** The series of `occurrence`, read: weekly on Wednesdays from 3 March. */
export const weekly = (more: Partial<EventFormFacts['master']> = {}): EventFormFacts['master'] => ({
  answered: true,
  isAllDay: false,
  loaded: true,
  recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=1'],
  startTimeZone: TIME_ZONE,
  startUtc: at('2027-03-03T10:00'),
  ...more,
});

/** A series not read yet. */
export const UNREAD: EventFormFacts['master'] = {
  answered: false,
  isAllDay: undefined,
  loaded: false,
  recurrence: undefined,
  startTimeZone: undefined,
  startUtc: undefined,
};

/** A single event answers for itself (`useEventMaster`). */
const masterOf = (existing: EventRecord | undefined): EventFormFacts['master'] =>
  existing?.recurringEventId === undefined
    ? {
        answered: true,
        isAllDay: existing?.isAllDay,
        loaded: true,
        recurrence: existing?.recurrence,
        startTimeZone: existing?.startTimeZone,
        startUtc: existing?.startUtc,
      }
    : weekly();

const done = () => Promise.resolve();

/**
 * The event editor without React: the form takes edits one after another,
 * and Save, Delete and a reply go to a backend that writes down each call.
 */
export const eventEditor = (
  given: Partial<EventEditorSeed> = {},
  {
    answer = () => true,
    backend = {},
    facts: more,
    lastUsedKey = null,
    settings = null,
  }: World = {},
) => {
  const seed: EventEditorSeed = { initialDate: Temporal.PlainDate.from('2027-03-10'), ...given };
  let facts: EventFormFacts = {
    accounts,
    calendars,
    existing: seed.event,
    master: masterOf(seed.event),
    timeZone: TIME_ZONE,
    ...more,
  };
  let form = openEventForm(seed, facts, { lastUsedKey, settings });
  const asked: Array<EditorConfirmRequest> = [];
  const calls: Array<readonly [keyof Writes, unknown]> = [];
  const ended: Array<'closed' | { readonly saved: CreatedItem | undefined }> = [];
  const remembered: Array<string> = [];

  const edit = (next: EventFormEdit): void => {
    form = eventFormReducer(form, { edit: next, facts });
  };
  /** Writes a call down as it is made, then answers it. */
  const log = <Answer>(name: keyof Writes, input: unknown, reply: () => Promise<Answer>) => {
    calls.push([name, input]);
    return reply();
  };
  const writes: Writes = {
    convertTaskToEvent: (input) =>
      log('convertTaskToEvent', input, () =>
        (backend.convertTaskToEvent ?? (() => Promise.resolve(event())))(input),
      ),
    createEvent: (input) =>
      log('createEvent', input, () =>
        (backend.createEvent ?? (() => Promise.resolve(event())))(input),
      ),
    deleteEvent: (input) => log('deleteEvent', input, () => (backend.deleteEvent ?? done)(input)),
    deleteRecurring: (input) =>
      log('deleteRecurring', input, () => (backend.deleteRecurring ?? done)(input)),
    moveEvent: (input) => log('moveEvent', input, () => (backend.moveEvent ?? done)(input)),
    previewMove: (input) =>
      log('previewMove', input, () =>
        (backend.previewMove ?? (() => Promise.resolve(NO_MOVE_LOSS)))(input),
      ),
    previewSeriesEdit: (input) =>
      log('previewSeriesEdit', input, () =>
        (backend.previewSeriesEdit ?? (() => Promise.resolve(NO_SERIES_EDIT_LOSS)))(input),
      ),
    previewTaskToEvent: (input) =>
      log('previewTaskToEvent', input, () =>
        (backend.previewTaskToEvent ?? (() => Promise.resolve(NO_TASK_LOSS)))(input),
      ),
    respondToEvent: (input) =>
      log('respondToEvent', input, () => (backend.respondToEvent ?? done)(input)),
    updateEvent: (input) => log('updateEvent', input, () => (backend.updateEvent ?? done)(input)),
    updateRecurring: (input) =>
      log('updateRecurring', input, () => (backend.updateRecurring ?? done)(input)),
  };
  const confirm = async (request: EditorConfirmRequest) => {
    asked.push(request);
    return answer(request);
  };
  const onClose = () => {
    ended.push('closed');
  };

  return {
    /** The questions asked, in order. */
    asked,
    /** The backend calls made, in order. */
    calls,
    edit: (...edits: ReadonlyArray<EventFormEdit>) => {
      for (const next of edits) {
        edit(next);
      }
    },
    /** `saved` (with what it created), then `closed`. */
    ended,
    /** The place on the map once the lookup found `found` for the form's text. */
    mapped: (found: GeoLocation) => mapGeoOf(form, found),
    /** The calendars, the stored event or its series are others now, the form still open. */
    now: (next: Partial<EventFormFacts>) => {
      facts = { ...facts, ...next };
      edit({ kind: 'record' });
    },
    /** A typeahead row is picked; what is returned answers with its place. */
    pick: (label: string) => {
      const pick = Symbol(label);
      edit({ kind: 'picked', label, pick });
      return async (resolved: GeoLocation | null) =>
        edit({ kind: 'pick-answered', pick, resolved });
    },
    /** All the form shows and says of itself. */
    read: () => ({
      ...eventFormView(form, facts),
      extras: extrasOf(form, facts),
      lookedUp: placeToLookUp(form),
      mapGeo: mapGeoOf(form, null),
      mapLoading: form.pick !== undefined,
      prefill: prefillOf(form),
      repeatFields: form.repeat.fields,
      values: convertValuesOf(form, facts),
    }),
    /** The calendars kept for the next new event. */
    remembered,
    remove: () => deleteEventForm(form, facts, { confirm, edit, onClose, writes }),
    respond: (response: RsvpResponse) => replyToEvent(facts, response, { edit, writes }),
    save: () =>
      runAskedSave({
        confirm,
        latest: () => {
          const shown = form;
          return {
            form: eventFormReading(shown, facts),
            save: (ask) =>
              saveEventForm(shown, facts, {
                ask,
                convertFromTask: seed.convertFromTask,
                edit,
                onClose,
                onSaved: (saved) => {
                  ended.push({ saved });
                },
                remember: (key) => {
                  remembered.push(key);
                },
                writes,
              }),
          };
        },
      }),
  };
};
