import {
  type AttendeeInput,
  canonicalReminders,
  emailKey,
  type EventReminders,
  nameWithAddress,
  reminderLabel,
  Temporal,
} from '@calendar/core';
import { reminderAlarmLabel } from './draftExtras.ts';
import { remindersKey, vouchedGeo } from './eventEditorChanges.ts';
import type { Draft } from './draftThread.ts';
import type { QuickAddItem } from './quickAddItem.ts';
import { recurrenceKey } from './repeatState.ts';

/**
 * What differs between two states of a draft, field by field and in
 * words. A turn's summary names the fields of the item (`summarizeChange`);
 * a step's card, the marks in the form and the trace on the calendar read
 * every field with what it was and what it is (`draftChanges`). Values are
 * compared as what they mean — a rule by its values, guests by address,
 * notifications in their stored form — so a draft that went through the
 * form and came back the same reads as unchanged.
 */

/**
 * "Fri, Aug 28". A day the form holds mid-edit ('' or half typed) is no
 * date: it reads as typed, so a comparison made on every keystroke never
 * throws.
 */
const dayLabel = (date: string): string => {
  try {
    return Temporal.PlainDate.from(date).toLocaleString('en-US', {
      day: 'numeric',
      month: 'short',
      weekday: 'short',
    });
  } catch {
    return date;
  }
};

/** The day an event draft ends on, when it is not the day it starts. */
export const lastDayOf = (item: QuickAddItem): string | undefined =>
  item.kind === 'event' &&
  item.prefill.endDate !== undefined &&
  item.prefill.endDate !== item.prefill.date
    ? item.prefill.endDate
    : undefined;

/**
 * "Fri, Aug 28 · 19:00–20:00", "Fri, Aug 28" for an all-day event, "Tue,
 * Aug 25 · 09:30" for a to-do; a draft over several days names both
 * ("Fri, Aug 28 – Sun, Aug 30", "Fri, Aug 28 · 23:00 – Sat, Aug 29 · 01:00").
 */
export const describeDraftItem = (item: QuickAddItem): string => {
  const day = dayLabel(item.prefill.date);
  if (item.kind === 'task') {
    return item.prefill.time === undefined ? day : `${day} · ${item.prefill.time}`;
  }
  const last = lastDayOf(item);
  if (last !== undefined) {
    return item.prefill.isAllDay
      ? `${day} – ${dayLabel(last)}`
      : `${day} · ${item.prefill.startTime} – ${dayLabel(last)} · ${item.prefill.endTime}`;
  }
  return item.prefill.isAllDay ? day : `${day} · ${item.prefill.startTime}–${item.prefill.endTime}`;
};

/** An item's hours as a summary says them: "19:00–20:00", "all day", a to-do's time. */
export const timesOf = (item: QuickAddItem): string =>
  item.kind === 'task'
    ? (item.prefill.time ?? 'no time')
    : item.prefill.isAllDay
      ? 'all day'
      : `${item.prefill.startTime}–${item.prefill.endTime}`;

const dayOf = (item: QuickAddItem): string => {
  const last = lastDayOf(item);
  return last === undefined
    ? dayLabel(item.prefill.date)
    : `${dayLabel(item.prefill.date)} – ${dayLabel(last)}`;
};

/** "repeats weekly": an event's rule, or a to-do's (only a Reminders list keeps one). */
const repeatOf = (item: QuickAddItem): string | undefined =>
  item.prefill.recurrence ? `repeats ${item.prefill.recurrence.freq}` : undefined;

const placeOf = (item: QuickAddItem): string | undefined =>
  item.kind === 'event' ? item.prefill.location : undefined;

/** An item's repeat rule by its values (`recurrenceKey`), an event's or a to-do's. */
const ruleOf = (item: QuickAddItem): string => recurrenceKey(item.prefill.recurrence);

/** A part of the form a turn can change: what the summary names and the form flashes. */
export type DraftField = 'date' | 'kind' | 'location' | 'repeat' | 'time' | 'title';

/** The fields that differ between two items, in the order the summary names them. */
export const changedDraftFields = (
  before: QuickAddItem,
  after: QuickAddItem,
): ReadonlyArray<DraftField> => [
  ...(before.kind === after.kind ? [] : ['kind' as const]),
  ...(before.prefill.title === after.prefill.title ? [] : ['title' as const]),
  ...(before.prefill.date === after.prefill.date && lastDayOf(before) === lastDayOf(after)
    ? []
    : ['date' as const]),
  ...(timesOf(before) === timesOf(after) ? [] : ['time' as const]),
  ...(placeOf(before) === placeOf(after) ? [] : ['location' as const]),
  ...(ruleOf(before) === ruleOf(after) ? [] : ['repeat' as const]),
];

/**
 * What a refinement changed, field by field ("→ 20:00–21:00 · → Thu, Aug
 * 27"), or "no change" when the words changed nothing the form holds.
 */
export const summarizeChange = (before: QuickAddItem, after: QuickAddItem): string => {
  const said: Record<DraftField, () => string> = {
    date: () => `→ ${dayOf(after)}`,
    kind: () => `→ ${after.kind === 'task' ? 'a to-do' : 'an event'}`,
    location: () => {
      const place = placeOf(after);
      return place === undefined ? '→ no place' : `→ ${place}`;
    },
    repeat: () => `→ ${repeatOf(after) ?? 'does not repeat'}`,
    time: () => `→ ${timesOf(after)}`,
    title: () => `→ “${after.prefill.title}”`,
  };
  const parts = changedDraftFields(before, after).map((field) => said[field]());
  return parts.length === 0 ? 'no change' : parts.join(' · ');
};

/**
 * A part of a draft a step can change: the item's own fields, and what
 * the form holds beyond them.
 */
export type StepField =
  | DraftField
  | 'alert'
  | 'calendar'
  | 'guests'
  | 'list'
  | 'notes'
  | 'priority'
  | 'reminders'
  | 'scope'
  | 'url';

const FIELD_NAMES: Record<StepField, string> = {
  alert: 'Alert',
  calendar: 'Calendar',
  date: 'Day',
  guests: 'Guests',
  kind: 'Kind',
  list: 'List',
  location: 'Place',
  notes: 'Notes',
  priority: 'Priority',
  reminders: 'Notifications',
  repeat: 'Repeat',
  scope: 'Events',
  time: 'Time',
  title: 'Title',
  url: 'URL',
};

/** A field as a step names it: "Time", "Place", "Guests". */
export const fieldName = (field: StepField): string => FIELD_NAMES[field];

/** One field a step changed, in words: what it read before and what it reads now. */
export interface FieldChange {
  /** The guests the step invited, as the card shows them (`nameWithAddress`). */
  readonly added?: ReadonlyArray<string> | undefined;
  readonly field: StepField;
  /** Undefined: there was nothing (no place, no draft yet). */
  readonly from: string | undefined;
  /** The guests the step took off, as the card shows them (`nameWithAddress`). */
  readonly removed?: ReadonlyArray<string> | undefined;
  /** Undefined: there is nothing now (the place was cleared). */
  readonly to: string | undefined;
}

/** How a calendar or a list is named in a change; its key when nothing names it. */
export interface ChangeLabels {
  readonly calendar?: ((key: string) => string) | undefined;
  readonly list?: ((key: string) => string) | undefined;
}

const kindLabel = (item: QuickAddItem): string => (item.kind === 'task' ? 'To-do' : 'Event');

const scopeLabel = (draft: Draft) =>
  ({
    following: 'This and following events',
    instance: 'This event only',
    series: 'Entire series',
  })[draft.extras?.series?.scope ?? 'instance'];

/** A to-do the form let go of the day of has none; everything else is on its day. */
const isUndated = (draft: Draft): boolean =>
  draft.item.kind === 'task' && draft.extras?.undated === true;

const dayText = (draft: Draft): string => (isUndated(draft) ? 'No due date' : dayOf(draft.item));

/**
 * What of a draft is saved where it goes — its calendar or list. A card
 * or a row shows only that: guests on a calendar that takes no guest
 * list, or a to-do's time, repeat or alerts on a list that keeps a due
 * day only, would be shown and then not written.
 */
export interface DraftKeeps {
  /** A to-do's alerts: only a Reminders list holds them. */
  readonly alerts: boolean;
  readonly guests: boolean;
  /** A to-do's repeat: only a Reminders list holds one. */
  readonly repeat: boolean;
  readonly time: boolean;
}

const KEEPS_ALL: DraftKeeps = { alerts: true, guests: true, repeat: true, time: true };

/** A to-do as the list it goes to holds it: without a time or a repeat it keeps none of. */
const keptOf = (item: QuickAddItem, keeps: DraftKeeps): QuickAddItem => {
  if (item.kind !== 'task') {
    return item;
  }
  const { recurrence, time, ...prefill } = item.prefill;
  return {
    kind: 'task',
    prefill: {
      ...prefill,
      ...(keeps.repeat && recurrence !== undefined ? { recurrence } : {}),
      ...(keeps.time && time !== undefined ? { time } : {}),
    },
  };
};

/**
 * A draft in one line, for a row that only names it (`describeDraftItem`).
 * A to-do the form holds without a due day says so: its item's day is a
 * placeholder, not a day to name. A time that is not kept is left out.
 */
export const describeDraft = (draft: Draft, keeps: DraftKeeps = KEEPS_ALL): string =>
  isUndated(draft) ? 'No due date' : describeDraftItem(keptOf(draft.item, keeps));

const dayKey = (draft: Draft): string =>
  isUndated(draft) ? 'undated' : `${draft.item.prefill.date}|${lastDayOf(draft.item) ?? ''}`;

/** An event's guests; a to-do has none. */
export const guestsOf = (draft: Draft | undefined): ReadonlyArray<AttendeeInput> =>
  draft?.item.kind === 'event' ? (draft.extras?.attendees ?? []) : [];

/** The notes the form holds for the draft as the kind it is. */
const notesOf = (draft: Draft | undefined): string =>
  (draft?.item.kind === 'task'
    ? (draft.extras?.taskNotes ?? '')
    : (draft?.extras?.description ?? '')
  ).trim();

const remindersText = (reminders: EventReminders | undefined, isAllDay: boolean): string => {
  if (reminders === undefined || reminders.useDefault) {
    return 'Calendar default';
  }
  const { overrides } = canonicalReminders(reminders);
  return overrides.length === 0
    ? 'None'
    : overrides.map((override) => reminderLabel(override.minutes, isAllDay)).join(', ');
};

/** A reminder's alerts, every one ("10 minutes before, 1 hour before"), or "None". */
const alertsText = (alarms: ReadonlyArray<number> | undefined): string =>
  alarms === undefined || alarms.length === 0 ? 'None' : alarms.map(reminderAlarmLabel).join(', ');

const priorityText = (priority: string | undefined): string =>
  priority === undefined ? 'None' : priority.charAt(0).toUpperCase() + priority.slice(1);

/** One change when the values differ by `key`, none when they do not. */
const differs = (
  field: StepField,
  keys: readonly [unknown, unknown],
  from: string | undefined,
  to: string | undefined,
): ReadonlyArray<FieldChange> => (keys[0] === keys[1] ? [] : [{ field, from, to }]);

/**
 * The pin a draft's place text has: the coordinates Save would write for
 * it (`vouchedGeo`), as a key; '' for a text without one.
 */
const pinOf = (draft: Draft | undefined): string => {
  const geo =
    draft?.item.kind === 'event'
      ? vouchedGeo(draft.extras?.geo, draft.item.prefill.location ?? '')
      : undefined;
  return geo === undefined ? '' : `${String(geo.lat)},${String(geo.lng)}`;
};

/**
 * A place is its text and its pin: another place picked under the same
 * text, or the pin let go of ("as said"), is a change of place too — Save
 * writes or clears the coordinates. With the text as it was there is no
 * old reading to show beside it.
 */
const placeChange = (before: Draft | undefined, after: Draft): ReadonlyArray<FieldChange> => {
  const was = before ? placeOf(before.item) : undefined;
  const now = placeOf(after.item);
  if ((was ?? '') !== (now ?? '')) {
    return [{ field: 'location', from: was, to: now }];
  }
  return before !== undefined && pinOf(before) !== pinOf(after)
    ? [{ field: 'location', from: undefined, to: now }]
    : [];
};

/** The item's own fields: what a phrase can say. */
const itemChanges = (before: Draft | undefined, after: Draft): ReadonlyArray<FieldChange> => {
  const was = before?.item;
  const now = after.item;
  return [
    ...(was === undefined
      ? []
      : differs('kind', [was.kind, now.kind], kindLabel(was), kindLabel(now))),
    ...differs(
      'title',
      [was?.prefill.title ?? '', now.prefill.title],
      was?.prefill.title || undefined,
      now.prefill.title || undefined,
    ),
    ...differs(
      'date',
      [before ? dayKey(before) : undefined, dayKey(after)],
      before ? dayText(before) : undefined,
      dayText(after),
    ),
    ...differs(
      'time',
      [was ? timesOf(was) : undefined, timesOf(now)],
      was ? timesOf(was) : undefined,
      timesOf(now),
    ),
    ...placeChange(before, after),
    ...differs(
      'repeat',
      [was ? ruleOf(was) : 'none', ruleOf(now)],
      was ? repeatOf(was) : undefined,
      repeatOf(now),
    ),
  ];
};

/** The guests that joined or left, by address; their order says nothing. */
const guestChanges = (before: Draft | undefined, after: Draft): ReadonlyArray<FieldChange> => {
  const was = guestsOf(before);
  const now = guestsOf(after);
  const had = new Set(was.map((guest) => emailKey(guest.email)));
  const has = new Set(now.map((guest) => emailKey(guest.email)));
  const added = now.filter((guest) => !had.has(emailKey(guest.email))).map(nameWithAddress);
  const removed = was.filter((guest) => !has.has(emailKey(guest.email))).map(nameWithAddress);
  if (added.length === 0 && removed.length === 0) {
    return [];
  }
  return [
    {
      added,
      field: 'guests',
      from: was.length === 0 ? undefined : was.map(nameWithAddress).join(', '),
      removed,
      to: now.length === 0 ? undefined : now.map(nameWithAddress).join(', '),
    },
  ];
};

/** A calendar or list by the name the caller gives it, else by its key. */
const named = (label: ((key: string) => string) | undefined, key: string): string =>
  label?.(key) ?? key;

/** A pick among the form's calendars or lists; a draft the form never held has made none. */
const placeChanges = (
  before: Draft | undefined,
  after: Draft,
  labels: ChangeLabels,
): ReadonlyArray<FieldChange> => {
  const calendars = [before?.extras?.calendarKey, after.extras?.calendarKey] as const;
  const lists = [before?.extras?.listKey, after.extras?.listKey] as const;
  return [
    ...(after.item.kind === 'event' && calendars[0] !== undefined && calendars[1] !== undefined
      ? differs(
          'calendar',
          calendars,
          named(labels.calendar, calendars[0]),
          named(labels.calendar, calendars[1]),
        )
      : []),
    ...(after.item.kind === 'task' && lists[0] !== undefined && lists[1] !== undefined
      ? differs('list', lists, named(labels.list, lists[0]), named(labels.list, lists[1]))
      : []),
  ];
};

/** A reminder's own fields, once the form has held the draft as one on both sides. */
const reminderChanges = (before: Draft | undefined, after: Draft): ReadonlyArray<FieldChange> => {
  const was = before?.extras?.reminder;
  const now = after.extras?.reminder;
  if (after.item.kind !== 'task' || was === undefined || now === undefined) {
    return [];
  }
  return [
    ...differs(
      'priority',
      [was.priority, now.priority],
      priorityText(was.priority),
      priorityText(now.priority),
    ),
    ...differs(
      'alert',
      [was.alarms.join(','), now.alarms.join(',')],
      alertsText(was.alarms),
      alertsText(now.alarms),
    ),
    ...differs(
      'url',
      [was.url.trim(), now.url.trim()],
      was.url.trim() || undefined,
      now.url.trim() || undefined,
    ),
  ];
};

/**
 * Every field that differs between two states of a draft, in the order a
 * card lists them, each with what it read and what it reads. `before`
 * undefined: the step made the draft, so every field it has is new.
 */
export const draftChanges = (
  before: Draft | undefined,
  after: Draft,
  labels: ChangeLabels = {},
): ReadonlyArray<FieldChange> => {
  const isAllDay = after.item.kind === 'event' && after.item.prefill.isAllDay;
  const reminders = [
    before?.item.kind === 'event' ? before.extras?.reminders : undefined,
    after.item.kind === 'event' ? after.extras?.reminders : undefined,
  ] as const;
  return [
    ...itemChanges(before, after),
    ...(before?.extras?.series && after.extras?.series && before.item.kind === after.item.kind
      ? differs(
          'scope',
          [scopeLabel(before), scopeLabel(after)],
          scopeLabel(before),
          scopeLabel(after),
        )
      : []),
    ...guestChanges(before, after),
    ...differs(
      'notes',
      [notesOf(before), notesOf(after)],
      notesOf(before) || undefined,
      notesOf(after) || undefined,
    ),
    ...(after.item.kind === 'event'
      ? differs(
          'reminders',
          [remindersKey(reminders[0]), remindersKey(reminders[1])],
          before === undefined ? undefined : remindersText(reminders[0], isAllDay),
          remindersText(reminders[1], isAllDay),
        )
      : []),
    ...placeChanges(before, after, labels),
    ...reminderChanges(before, after),
  ];
};

/** The fields among the changes: what the form marks. */
export const changedFields = (changes: ReadonlyArray<FieldChange>): ReadonlySet<StepField> =>
  new Set(changes.map((change) => change.field));

/** One line of a draft's card: a field as it reads, and what a step did to it. */
export interface CardLine {
  /** The guests the step invited, among `names`: the ones to mark. */
  readonly added?: ReadonlyArray<string> | undefined;
  /** The step the card is of changed this field. */
  readonly changed: boolean;
  readonly field: StepField;
  /** The guests one by one, for a line that lists them. */
  readonly names?: ReadonlyArray<string> | undefined;
  readonly text: string;
  /** What the field read before the step, where it read something. */
  readonly was?: string | undefined;
}

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A notes change that only added under notes that were there
 * (`applyNotesChange`'s `add`, or a line typed below them), as a card and
 * a version's row read it: what was added, after an ellipsis for what
 * stands above it. A card has two lines for notes and a row one, which a
 * capture's text fills, so the notes read from their start would never
 * show it. Undefined for notes written anew or rewritten.
 */
export const addedNotes = (change: FieldChange | undefined): string | undefined => {
  const { from, to } = change ?? {};
  return change?.field === 'notes' && from !== undefined && to?.startsWith(`${from}\n`)
    ? `… ${to.slice(from.length + 1)}`
    : undefined;
};

/**
 * A draft as its card lists it, below the title: the day and the hours,
 * then what it holds beyond them — a place, guests, a repeat, notes,
 * notifications that are not the calendar's default, a reminder's own
 * fields — each only when there is something to say, or when the step the
 * card is of (`changes`) took it away, which is said too ("No place").
 * Notes the step added to read as what it added (`addedNotes`).
 */
export const cardLines = (
  draft: Draft,
  changes: ReadonlyArray<FieldChange> = [],
  /** What is saved where the draft goes: a time or guests that are not are not shown. */
  keeps: DraftKeeps = KEEPS_ALL,
): ReadonlyArray<CardLine> => {
  const { extras } = draft;
  const item = keptOf(draft.item, keeps);
  const line = (
    field: StepField,
    text: string,
    held: boolean,
    names?: ReadonlyArray<string>,
  ): ReadonlyArray<CardLine> => {
    const change = changes.find((each) => each.field === field);
    return held || change !== undefined
      ? [
          {
            ...(change?.added && change.added.length > 0 ? { added: change.added } : {}),
            changed: change !== undefined,
            field,
            ...(names ? { names } : {}),
            text,
            ...(change?.from === undefined ? {} : { was: change.from }),
          },
        ]
      : [];
  };
  const place = placeOf(item);
  const guests = keeps.guests ? guestsOf(draft).map(nameWithAddress) : [];
  const repeat = repeatOf(item);
  const notes = notesOf(draft);
  const added = addedNotes(changes.find((each) => each.field === 'notes'));
  const isAllDay = item.kind === 'event' && item.prefill.isAllDay;
  const reminders = item.kind === 'event' ? extras?.reminders : undefined;
  const reminder = item.kind === 'task' ? extras?.reminder : undefined;
  return [
    ...line('date', dayText(draft), true),
    ...line('scope', scopeLabel(draft), false),
    ...line(
      'time',
      sentence(timesOf(item)),
      item.kind === 'event' || item.prefill.time !== undefined,
    ),
    ...line('location', place ?? 'No place', place !== undefined),
    ...line(
      'guests',
      guests.length > 0 ? guests.join(', ') : 'No guests',
      guests.length > 0,
      guests,
    ),
    ...line(
      'repeat',
      repeat === undefined ? 'Does not repeat' : sentence(repeat),
      repeat !== undefined,
    ),
    ...(item.kind === 'event'
      ? line('reminders', remindersText(reminders, isAllDay), remindersKey(reminders) !== 'default')
      : []),
    ...line('priority', priorityText(reminder?.priority), reminder?.priority !== undefined),
    ...(keeps.alerts
      ? line('alert', alertsText(reminder?.alarms), (reminder?.alarms.length ?? 0) > 0)
      : []),
    ...line('url', reminder?.url.trim() || 'No link', (reminder?.url.trim() ?? '') !== ''),
    ...(added === undefined
      ? line('notes', notes || 'No notes', notes !== '')
      : [{ changed: true, field: 'notes' as const, text: added }]),
  ];
};
