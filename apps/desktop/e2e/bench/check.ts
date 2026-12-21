import { Effect } from 'effect';
import type { QuickAddResult, RefineResult, ReminderChange } from '@calendar/ai';
import {
  alertMinutesOf,
  applyAlarmChange,
  applyNotesChange,
  applyReminderChange,
} from '@calendar/app-state/draftExtras';
import {
  applyGuestChange,
  type InviteeChoice,
  resolveInvitees,
} from '@calendar/app-state/draftInvitees';
import { copyAfterTurn, type CopyWait } from '@calendar/app-state/copyWait';
import { convertQuickAddItem, type QuickAddItem } from '@calendar/app-state/quickAddItem';
import {
  type AttendeeInput,
  type Contact,
  contactsNamed,
  emailKey,
  EventReminders,
  foldSearchText,
  ReminderOverride,
  Temporal,
} from '@calendar/core';
import type { Expectation } from './cases.ts';
import type { PlaceOutcome } from './places.ts';

/**
 * What the bench holds between turns and checks after each: the thread's
 * draft without the UI. The item is the editor's own prefill; guests and
 * choices are what the thread's `guestsOf` would make of the names, over
 * the fixture address book; notes and notifications are what the words
 * added, as the thread folds them in (`draftExtras.ts`).
 */
export interface BenchDraft {
  /** The calendar the words put an event in, by its name as the prompt listed it: none said, none. */
  readonly calendar?: string | undefined;
  readonly choices: ReadonlyArray<InviteeChoice>;
  /**
   * A copy of an entry, as Ask hands it over (`Draft.copyOf` in
   * app-state): the entry's day and the day the copy waits on, until a
   * turn gives it a day (`copyAfterTurn`). While it waits, a stretch said
   * of the entry counts from the entry's day (`turnDraftOf` in `plain.ts`).
   */
  readonly copyOf?: CopyWait | undefined;
  readonly guests: ReadonlyArray<AttendeeInput>;
  readonly item: QuickAddItem;
  /** The to-do list the words put a to-do on, by its name as the prompt listed it. */
  readonly list?: string | undefined;
  readonly notes?: string | undefined;
  /**
   * What the app's lookup made of the turn's location, against the place
   * its expectation means: only where the run asked MapKit for it.
   */
  readonly place?: PlaceOutcome | undefined;
  /** Minutes before the start. */
  readonly reminders?: ReadonlyArray<number> | undefined;
}

export type Outcome =
  | { readonly draft: BenchDraft; readonly kind: 'draft' }
  | { readonly kind: 'rejected'; readonly reason: string };

/** What an expectation can be about; the score counts each apart. */
export type Field =
  | 'allDay'
  /** The calendar or the to-do list the words named. */
  | 'container'
  | 'date'
  | 'guests'
  | 'kind'
  | 'location'
  | 'notes'
  | 'rejected'
  | 'reminders'
  | 'repeat'
  | 'time'
  | 'title'
  /** A later turn left every field it was not about as it was. */
  | 'unchanged'
  /** A first phrase put nothing in the draft that the expectation does not name. */
  | 'unsaid';

/** In the order the score prints them. */
export const FIELDS: ReadonlyArray<Field> = [
  'kind',
  'title',
  'date',
  'time',
  'allDay',
  'location',
  'repeat',
  'guests',
  'notes',
  'reminders',
  'container',
  'unsaid',
  'unchanged',
  'rejected',
];

export interface TurnCheck {
  /** Every field the expectation (and the unchanged rule) covered. */
  readonly checked: ReadonlyArray<Field>;
  readonly failed: ReadonlyArray<Field>;
  /** One line per failure, for the table. */
  readonly notes: ReadonlyArray<string>;
}

/** Case, accents, ß and runs of spaces folded away: what text is compared as. */
export const fold = (text: string): string =>
  foldSearchText(text).replaceAll('ß', 'ss').replaceAll(/\s+/gu, ' ').trim();

/** The popup offsets of the form's notifications, the way an expectation names them. */
const minutesOf = (reminders: EventReminders | undefined): ReadonlyArray<number> | undefined =>
  reminders === undefined
    ? undefined
    : reminders.overrides
        .filter((override) => override.method === 'popup')
        .map((override) => override.minutes);

const remindersOf = (minutes: ReadonlyArray<number> | undefined): EventReminders | undefined =>
  minutes === undefined
    ? undefined
    : EventReminders.make({
        overrides: minutes.map((offset) =>
          ReminderOverride.make({ method: 'popup', minutes: offset }),
        ),
        useDefault: false,
      });

/**
 * A to-do's alerts after a turn, as minutes before its due time: the
 * thread's own rule (`applyAlarmChange`) on its Reminders alarms.
 */
const alertsAfter = (
  minutes: ReadonlyArray<number> | undefined,
  change: ReminderChange | undefined,
): ReadonlyArray<number> | undefined =>
  change === undefined
    ? minutes
    : alertMinutesOf(
        applyAlarmChange(
          (minutes ?? []).map((offset) => (offset === 0 ? 0 : -offset)),
          change,
        ).alarms,
      );

/**
 * The draft after a turn's result: the first turn makes it, a later one
 * changes it as the thread would — the kind kept, the guests the words
 * invite looked up in the address book (`resolveInvitees`, every match
 * of `contactsNamed`), the ones they take off removed, a note added to
 * the notes, the notifications said added to the draft's (a to-do's as
 * its alerts, `applyAlarmChange`), a calendar or a list the words name
 * in place of the one named before.
 */
export const applyResult = async (
  previous: BenchDraft | undefined,
  result: QuickAddResult | RefineResult,
  book: ReadonlyArray<Contact>,
): Promise<Outcome> => {
  if (result.kind === 'rejected') {
    return { kind: 'rejected', reason: result.reason };
  }
  const notes =
    result.notes === undefined
      ? previous?.notes
      : applyNotesChange(previous?.notes ?? '', result.notes);
  // A turn that gives a copy its day ends its wait, as the thread's does.
  const copyOf = copyAfterTurn(previous?.copyOf, {
    date: result.prefill.date,
    saidDay: result.kind === 'parsed' && result.saidDay === true,
  });
  if (result.kind === 'task') {
    return {
      draft: {
        choices: [],
        copyOf,
        guests: [],
        item: { kind: 'task', prefill: result.prefill },
        list: result.list,
        notes,
        reminders: alertsAfter(previous?.reminders, result.reminders),
      },
      kind: 'draft',
    };
  }
  const parsed: QuickAddItem = { kind: 'event', prefill: result.prefill };
  const item = previous === undefined ? parsed : convertQuickAddItem(parsed, previous.item.kind);
  const invite = result.invite ?? [];
  const uninvite = result.uninvite ?? [];
  let guests = previous?.guests ?? [];
  let choices = previous?.choices ?? [];
  if (item.kind === 'event' && (invite.length > 0 || uninvite.length > 0)) {
    const found = await Effect.runPromise(
      resolveInvitees(invite, (name) => Effect.succeed(contactsNamed(name, book))),
    );
    const applied = applyGuestChange(guests, choices, {
      ...found,
      invited: invite,
      remove: uninvite,
    });
    guests = applied.attendees;
    choices = applied.choices;
  }
  const reminders =
    item.kind === 'task'
      ? alertsAfter(previous?.reminders, result.reminders)
      : result.reminders === undefined
        ? previous?.reminders
        : minutesOf(
            applyReminderChange(remindersOf(previous?.reminders), result.reminders).reminders,
          );
  return {
    draft: {
      calendar: result.calendar ?? previous?.calendar,
      choices,
      copyOf,
      guests,
      item,
      list: result.list ?? previous?.list,
      notes,
      reminders,
    },
    kind: 'draft',
  };
};

/**
 * The entry as Ask hands on a copy of it (`askActCopy` in app-state):
 * on `today`, its days, times, place and calendar kept, and none of its
 * guests, notes, notifications or repeat; an all-day entry's times are
 * the form's own. It remembers the entry's day, which a stretch said of
 * the entry counts from while the copy waits. `check.test.ts` holds it
 * equal to the app's copy.
 */
export const askCopy = (entry: BenchDraft, today: string): BenchDraft => {
  const { item } = entry;
  const day = item.prefill.date;
  let copied: QuickAddItem;
  if (item.kind === 'task') {
    const { time, title } = item.prefill;
    copied = {
      kind: 'task',
      prefill: { date: today, ...(time === undefined ? {} : { time }), title },
    };
  } else {
    const { endDate, endTime, isAllDay, location, startTime, title } = item.prefill;
    const span = endDate === undefined ? 0 : Temporal.PlainDate.from(day).until(endDate).days;
    copied = {
      kind: 'event',
      prefill: {
        date: today,
        ...(span > 0
          ? { endDate: Temporal.PlainDate.from(today).add({ days: span }).toString() }
          : {}),
        endTime: isAllDay ? '10:00' : endTime,
        isAllDay,
        ...(location ? { location } : {}),
        startTime: isAllDay ? '09:00' : startTime,
        title,
      },
    };
  }
  return {
    calendar: entry.calendar,
    choices: [],
    copyOf: { day, waits: today },
    guests: [],
    item: copied,
    list: entry.list,
  };
};

const sortedNumbers = (values: ReadonlyArray<number>): string =>
  [...values].sort((a, b) => a - b).join(',');

const sortedText = (values: ReadonlyArray<string>): string => [...values].sort().join(',');

const describeRepeat = (
  repeat: Extract<QuickAddItem, { kind: 'event' }>['prefill']['recurrence'],
): string =>
  repeat === undefined
    ? '-'
    : [
        repeat.freq,
        repeat.byDay === undefined || repeat.byDay.length === 0
          ? undefined
          : `on ${repeat.byDay.map((day) => `${String(day.ordinal ?? '')}${day.weekday}`).join(',')}`,
        repeat.interval === undefined ? undefined : `every ${String(repeat.interval)}`,
        repeat.count === undefined ? undefined : `${String(repeat.count)}x`,
        repeat.untilDate === undefined ? undefined : `until ${repeat.untilDate}`,
      ]
        .filter(Boolean)
        .join(' ');

const describeGuests = (draft: BenchDraft): string =>
  `guests=${draft.guests.map((guest) => emailKey(guest.email)).join(',') || '-'}; choices=${
    draft.choices.map((choice) => choice.name).join(',') || '-'
  }`;

/**
 * The draft as the unchanged rule sees it: one string per part, so a
 * later turn's draft can be held against the one before. Times and
 * all-day-ness are one part — a turn that sets a time on an all-day
 * draft changes both, and an expectation about either covers it.
 */
const VIEW_KEYS = [
  'container',
  'date',
  'guests',
  'kind',
  'location',
  'notes',
  'reminders',
  'repeat',
  'time',
  'title',
] as const;
type ViewKey = (typeof VIEW_KEYS)[number];

/** Days from the day a draft starts to the day it ends: 0 for a to-do and for one day. */
const spanDaysOf = (item: QuickAddItem): number =>
  item.kind !== 'event' || item.prefill.endDate === undefined
    ? 0
    : Temporal.PlainDate.from(item.prefill.date).until(item.prefill.endDate).days;

/** The span as the time view writes it: nothing for one day, so a day moved keeps the view. */
const spanText = (item: QuickAddItem): string => {
  const days = spanDaysOf(item);
  return days === 0 ? '' : ` +${String(days)}d`;
};

/** The calendar or list a draft was put in by words, as the rules compare it: none said, nothing. */
const containerText = (draft: BenchDraft): string => {
  if (draft.calendar !== undefined) {
    return `calendar ${fold(draft.calendar)}`;
  }
  return draft.list === undefined ? '' : `list ${fold(draft.list)}`;
};

const viewOf = (draft: BenchDraft): Readonly<Record<ViewKey, string>> => {
  const { item } = draft;
  return {
    container: containerText(draft),
    date: item.prefill.date,
    guests: `${sortedText(draft.guests.map((guest) => emailKey(guest.email)))}|${sortedText(
      draft.choices.map((choice) => fold(choice.name)),
    )}`,
    kind: item.kind,
    location: item.kind === 'event' ? fold(item.prefill.location ?? '') : '',
    notes: fold(draft.notes ?? ''),
    reminders: sortedNumbers(draft.reminders ?? []),
    repeat: describeRepeat(item.prefill.recurrence),
    time:
      item.kind === 'event'
        ? item.prefill.isAllDay
          ? `all day${spanText(item)}`
          : `${item.prefill.startTime}-${item.prefill.endTime}${spanText(item)}`
        : (item.prefill.time ?? 'no time'),
    title: fold(item.prefill.title),
  };
};

/**
 * What an expectation's keys are about: the field the score counts, and
 * the part of the draft the unchanged rule then leaves to it. Times and
 * all-day-ness share a part.
 */
const ABOUT: ReadonlyArray<{
  readonly field: Field;
  readonly keys: ReadonlyArray<keyof Expectation>;
  readonly view: ViewKey;
}> = [
  { field: 'kind', keys: ['kind'], view: 'kind' },
  { field: 'title', keys: ['title', 'titleIncludes'], view: 'title' },
  {
    field: 'date',
    keys: ['weekday', 'dayOffset', 'dayOfMonth', 'month', 'monthStart', 'afterEntry'],
    view: 'date',
  },
  {
    field: 'time',
    keys: ['startTime', 'endTime', 'endWeekday', 'assumedTime', 'spanDays'],
    view: 'time',
  },
  { field: 'allDay', keys: ['isAllDay'], view: 'time' },
  { field: 'location', keys: ['location', 'locationIs', 'place'], view: 'location' },
  { field: 'repeat', keys: ['repeat'], view: 'repeat' },
  { field: 'guests', keys: ['guests'], view: 'guests' },
  { field: 'notes', keys: ['notes'], view: 'notes' },
  { field: 'reminders', keys: ['reminders'], view: 'reminders' },
  { field: 'container', keys: ['calendar', 'list'], view: 'container' },
];

const about = (expectation: Expectation) =>
  ABOUT.filter((entry) => entry.keys.some((key) => expectation[key] !== undefined));

/** The parts an expectation is about, which the unchanged rule leaves to it. */
const coveredViews = (expectation: Expectation): ReadonlySet<ViewKey> =>
  new Set(about(expectation).map((entry) => entry.view));

/** The fields an expectation scores. */
export const fieldsOf = (expectation: Expectation): ReadonlyArray<Field> =>
  expectation.rejected ? ['rejected'] : about(expectation).map((entry) => entry.field);

/** Counts a field as failed, with its line for the table. */
type Fail = (field: Field, note: string) => void;

/** Whether the draft is the kind the expectation names. */
const checkKind = (expectation: Expectation, item: QuickAddItem, fail: Fail): void => {
  if (expectation.kind !== undefined && item.kind !== expectation.kind) {
    fail('kind', `kind=${item.kind}`);
  }
};

/** Whether the title is one the expectation accepts and holds the words it must include. */
const checkTitle = (expectation: Expectation, item: QuickAddItem, fail: Fail): void => {
  const title = fold(item.prefill.title);
  if (expectation.title !== undefined) {
    const accepted =
      typeof expectation.title === 'string' ? [expectation.title] : expectation.title;
    if (!accepted.map(fold).includes(title)) {
      fail('title', `title=${item.prefill.title}`);
    }
  }
  if (expectation.titleIncludes !== undefined && !title.includes(fold(expectation.titleIncludes))) {
    fail('title', `title=${item.prefill.title}`);
  }
};

/** How far ahead the next such day is looked for: a 29th of February is eight years off at most. */
const DAYS_AHEAD = 366 * 8;

/**
 * The days a date said by its number may land on. From today on, the
 * first day that is the said day of the said month: one day, or with a
 * month said alone every day of that month. A later turn may also keep
 * the month of the draft it changes, as the app does ("the 14th instead"
 * said in November to a draft in December stays in December); a first
 * phrase has no draft, so a month late is a miss.
 */
const nextSuchDays = (
  { dayOfMonth, month }: Pick<Expectation, 'dayOfMonth' | 'month'>,
  today: string,
  draftDate: string | undefined,
): ReadonlyArray<string> => {
  const from = Temporal.PlainDate.from(today);
  const days: Array<string> = [];
  for (let ahead = 0; ahead <= DAYS_AHEAD; ahead += 1) {
    const day = from.add({ days: ahead });
    if (
      (dayOfMonth === undefined || day.day === dayOfMonth) &&
      (month === undefined || day.month === month)
    ) {
      days.push(day.toString());
      // One day where a day was said; the rest of the month where only the month was.
      if (dayOfMonth !== undefined || day.day === day.daysInMonth) {
        break;
      }
    } else if (days.length > 0) {
      break;
    }
  }
  if (dayOfMonth !== undefined && month === undefined && draftDate !== undefined) {
    const draft = Temporal.PlainDate.from(draftDate);
    if (dayOfMonth <= draft.daysInMonth) {
      days.push(draft.with({ day: dayOfMonth }).toString());
    }
  }
  return days;
};

const UNITS = { d: 'days', m: 'months', w: 'weeks', y: 'years' } as const;

/**
 * The day a stretch said of the entry lands on: from the day of the
 * draft a turn changes, or of the entry a copy still waits for. None
 * without a draft.
 */
const afterEntryDay = (stretch: string, previous: BenchDraft | undefined): string | undefined => {
  const match = /^(-?\d+)([dwmy])$/u.exec(stretch);
  if (match === null || previous === undefined) {
    return undefined;
  }
  const { copyOf } = previous;
  const from =
    copyOf !== undefined && previous.item.prefill.date === copyOf.waits
      ? copyOf.day
      : previous.item.prefill.date;
  const unit = UNITS[match[2] as keyof typeof UNITS];
  return Temporal.PlainDate.from(from)
    .add({ [unit]: Number(match[1]) })
    .toString();
};

/**
 * Whether the date falls on the expected weekday, that many days after
 * today, that far from the entry's day, and on the day of the month and
 * in the month that were said: a date said by its number is the next
 * such day, never one that has passed and never the same day a month or
 * a year on. `previous` is the draft a later turn changes, whose month
 * such a turn may keep.
 */
const checkDate = (
  expectation: Expectation,
  item: QuickAddItem,
  { previous, today }: { readonly previous: BenchDraft | undefined; readonly today: string },
  fail: Fail,
): void => {
  const date = Temporal.PlainDate.from(item.prefill.date);
  if (expectation.weekday !== undefined && date.dayOfWeek !== expectation.weekday) {
    fail('date', `weekday=${String(date.dayOfWeek)} (${item.prefill.date})`);
  }
  if (
    expectation.dayOffset !== undefined &&
    Temporal.PlainDate.from(today).until(date).days !== expectation.dayOffset
  ) {
    fail('date', `day=${item.prefill.date}`);
  }
  if (
    expectation.afterEntry !== undefined &&
    afterEntryDay(expectation.afterEntry, previous) !== item.prefill.date
  ) {
    fail('date', `day=${item.prefill.date} (${expectation.afterEntry} after the entry)`);
  }
  if (expectation.monthStart === true && expectation.month !== undefined) {
    const from = Temporal.PlainDate.from(today);
    const want =
      from.month === expectation.month
        ? today
        : nextSuchDays({ dayOfMonth: 1, month: expectation.month }, today, undefined)[0];
    if (item.prefill.date !== want) {
      fail('date', `day=${item.prefill.date} (not the month's first day to come)`);
    }
    return;
  }
  if (expectation.dayOfMonth === undefined && expectation.month === undefined) {
    return;
  }
  if (
    (expectation.dayOfMonth !== undefined && date.day !== expectation.dayOfMonth) ||
    (expectation.month !== undefined && date.month !== expectation.month)
  ) {
    fail('date', `day=${item.prefill.date}`);
  } else if (Temporal.PlainDate.compare(date, Temporal.PlainDate.from(today)) < 0) {
    fail('date', `day=${item.prefill.date} (passed)`);
  } else if (
    !nextSuchDays(expectation, today, previous?.item.prefill.date).includes(date.toString())
  ) {
    fail('date', `day=${item.prefill.date} (not the next)`);
  }
};

/**
 * Whether the start, the end and an assumed time are the expected ones,
 * and the draft all-day as expected: a task's time is its start, and one
 * without a time is all-day.
 */
const checkTime = (expectation: Expectation, item: QuickAddItem, fail: Fail): void => {
  const allDay = item.kind === 'event' ? item.prefill.isAllDay : item.prefill.time === undefined;
  const start =
    item.kind === 'event' ? (allDay ? undefined : item.prefill.startTime) : item.prefill.time;
  const end = item.kind === 'event' && !allDay ? item.prefill.endTime : undefined;
  if (expectation.startTime !== undefined && start !== expectation.startTime) {
    fail('time', `start=${start ?? '-'}`);
  }
  if (expectation.endTime !== undefined && end !== expectation.endTime) {
    fail('time', `end=${end ?? '-'}`);
  }
  if (expectation.spanDays !== undefined && spanDaysOf(item) !== expectation.spanDays) {
    fail('time', `span=${String(spanDaysOf(item))}d`);
  }
  const lastDay = Temporal.PlainDate.from(item.prefill.date).add({ days: spanDaysOf(item) });
  if (expectation.endWeekday !== undefined && lastDay.dayOfWeek !== expectation.endWeekday) {
    fail('time', `ends weekday=${String(lastDay.dayOfWeek)} (${lastDay.toString()})`);
  }
  const assumed = item.kind === 'event' && item.prefill.assumedTime === true;
  if (expectation.assumedTime !== undefined && assumed !== expectation.assumedTime) {
    fail('time', `assumed=${String(assumed)}`);
  }
  if (expectation.isAllDay !== undefined && allDay !== expectation.isAllDay) {
    fail('allDay', `allDay=${String(allDay)}`);
  }
};

/** Whether the lookup a run made for a turn's location took or offered the place meant. */
export const placeFound = (place: PlaceOutcome | undefined): boolean =>
  place !== undefined && (place.taken || place.offered !== undefined);

const locationOf = (draft: BenchDraft | undefined): string | undefined =>
  draft?.item.kind === 'event' ? draft.item.prefill.location : undefined;

/**
 * Whether the draft has no location when none is expected, or the one
 * expected: the place meant, taken or offered by the app's lookup where
 * the run asked MapKit (the draft is right there whatever the text
 * reads: a taken place replaces it, an offered one is a tap away), else
 * a text holding (or being) the expected one. A later turn that left the
 * location's text as it was is held to the text: the lookup then found
 * the place the draft already had, which says nothing of the turn.
 */
const checkLocation = (
  expectation: Expectation,
  draft: BenchDraft,
  previous: BenchDraft | undefined,
  fail: Fail,
): void => {
  const location = locationOf(draft);
  if (expectation.location === null && location !== undefined) {
    fail('location', `location=${location}`);
  }
  const kept = previous !== undefined && fold(location ?? '') === fold(locationOf(previous) ?? '');
  if (expectation.place !== undefined && !kept && placeFound(draft.place)) {
    return;
  }
  const looked =
    expectation.place === undefined || draft.place === undefined
      ? ''
      : placeFound(draft.place)
        ? ', kept as it was'
        : ', the place not offered';
  if (
    typeof expectation.location === 'string' &&
    !fold(location ?? '').includes(fold(expectation.location))
  ) {
    fail('location', `location=${location ?? '-'}${looked}`);
  }
  if (
    expectation.locationIs !== undefined &&
    fold(location ?? '') !== fold(expectation.locationIs)
  ) {
    fail('location', `location=${location ?? '-'}${looked}`);
  }
};

/**
 * Whether the draft has no repeat when none is expected, or the expected
 * one: its frequency and gap, and its weekdays (a monthly rule's with
 * their place in the month), count and end month where the expectation
 * names them.
 */
const checkRepeat = (expectation: Expectation, item: QuickAddItem, fail: Fail): void => {
  // An event's or a to-do's: the app keeps both (a to-do's on a Reminders list).
  const repeat = item.prefill.recurrence;
  if (expectation.repeat === null && repeat !== undefined) {
    fail('repeat', `repeat=${describeRepeat(repeat)}`);
  }
  if (expectation.repeat) {
    const wanted = expectation.repeat;
    const untilMonth =
      repeat?.untilDate === undefined ? undefined : Temporal.PlainDate.from(repeat.untilDate).month;
    const matches =
      repeat !== undefined &&
      repeat.freq === wanted.freq &&
      (repeat.interval ?? 1) === (wanted.interval ?? 1) &&
      (wanted.byDay === undefined ||
        // Each weekday with its place in the month, where the rule has one: "1TU", "-1FR".
        sortedText(
          (repeat.byDay ?? []).map((day) => `${String(day.ordinal ?? '')}${day.weekday}`),
        ) === sortedText(wanted.byDay)) &&
      (wanted.count === undefined || repeat.count === wanted.count) &&
      (wanted.untilMonth === undefined || untilMonth === wanted.untilMonth);
    if (!matches) {
      fail('repeat', `repeat=${describeRepeat(repeat)}`);
    }
  }
};

/** Whether the guests and the names still to choose are exactly the expected ones. */
const checkGuests = (expectation: Expectation, draft: BenchDraft, fail: Fail): void => {
  if (expectation.guests !== undefined) {
    const emails = sortedText(draft.guests.map((guest) => emailKey(guest.email)));
    const wantedEmails = sortedText((expectation.guests.emails ?? []).map(emailKey));
    const choices = sortedText(draft.choices.map((choice) => fold(choice.name)));
    const wantedChoices = sortedText((expectation.guests.choices ?? []).map(fold));
    if (emails !== wantedEmails || choices !== wantedChoices) {
      fail('guests', describeGuests(draft));
    }
  }
};

/** Whether the notes hold the expected text. */
const checkNotes = (expectation: Expectation, draft: BenchDraft, fail: Fail): void => {
  if (
    expectation.notes !== undefined &&
    !fold(draft.notes ?? '').includes(fold(expectation.notes))
  ) {
    fail('notes', `notes=${draft.notes ?? '-'}`);
  }
};

/** Whether the notifications are exactly the expected offsets, in any order. */
const checkReminders = (expectation: Expectation, draft: BenchDraft, fail: Fail): void => {
  if (
    expectation.reminders !== undefined &&
    sortedNumbers(draft.reminders ?? []) !== sortedNumbers(expectation.reminders)
  ) {
    fail('reminders', `reminders=${sortedNumbers(draft.reminders ?? []) || '-'}`);
  }
};

/**
 * Whether the draft is in the calendar or on the list the words named,
 * and in none where they named none (`null`).
 */
const checkContainer = (expectation: Expectation, draft: BenchDraft, fail: Fail): void => {
  const wanted = (name: string | null | undefined, got: string | undefined): boolean =>
    name === undefined || (name === null ? got === undefined : fold(got ?? '') === fold(name));
  if (!wanted(expectation.calendar, draft.calendar) || !wanted(expectation.list, draft.list)) {
    fail('container', containerText(draft) || 'no calendar or list');
  }
};

/**
 * The unchanged rule: whether each part of the draft the expectation is
 * not about reads as it did before the turn.
 */
const checkUnchanged = (
  expectation: Expectation,
  previous: BenchDraft,
  draft: BenchDraft,
  fail: Fail,
): void => {
  const covered = coveredViews(expectation);
  const before = viewOf(previous);
  const after = viewOf(draft);
  for (const key of VIEW_KEYS) {
    if (before[key] !== after[key] && !covered.has(key)) {
      fail('unchanged', `changed ${key}: ${after[key] || '-'}`);
    }
  }
};

/** What each part a phrase may leave out reads as when the draft has none. */
const EMPTY_VIEW: Readonly<Partial<Record<ViewKey, string>>> = {
  container: '',
  guests: '|',
  location: '',
  notes: '',
  reminders: '',
  repeat: '-',
};

/**
 * The unsaid rule: a first phrase makes a place, a repeat, guests, a note
 * or a notification, and names a calendar or a list, only where the
 * expectation names one, and runs over
 * several days only where it names how many (`spanDays`, `endWeekday`)
 * or an end before its start, which is a night. The app's
 * pipeline cannot invent these (the grounding holds them against the
 * words); a model taken at its word can, and a draft at "nichts", every
 * year, with an hour's notice is not the event that was said.
 */
const checkUnsaid = (expectation: Expectation, draft: BenchDraft, fail: Fail): void => {
  const covered = coveredViews(expectation);
  const view = viewOf(draft);
  for (const key of VIEW_KEYS) {
    const empty = EMPTY_VIEW[key];
    if (empty !== undefined && view[key] !== empty && !covered.has(key)) {
      fail('unsaid', `unsaid ${key}: ${view[key]}`);
    }
  }
  const days = spanDaysOf(draft.item);
  const night =
    days === 1 &&
    expectation.startTime !== undefined &&
    expectation.endTime !== undefined &&
    expectation.endTime < expectation.startTime;
  if (
    days > 0 &&
    expectation.spanDays === undefined &&
    expectation.endWeekday === undefined &&
    !night
  ) {
    fail('unsaid', `unsaid days: +${String(days)}d`);
  }
};

/**
 * Which of the expectation the outcome meets. A turn after the first is
 * also held to the unchanged rule: every part of the draft the
 * expectation is not about must read as it did before the turn — the
 * failure a refinement is most prone to is changing what it was not
 * asked to. A first phrase is held to the unsaid rule instead: nothing
 * in the draft that the expectation does not name. A rejection fails
 * every field the expectation named, unless it was the expectation.
 */
export const check = (
  expectation: Expectation,
  outcome: Outcome,
  previous: BenchDraft | undefined,
  today: string,
): TurnCheck => {
  const checked: Array<Field> = [...fieldsOf(expectation)];
  if (!expectation.rejected) {
    checked.push(previous === undefined ? 'unsaid' : 'unchanged');
  }
  if (expectation.rejected) {
    return outcome.kind === 'rejected'
      ? { checked, failed: [], notes: [] }
      : { checked, failed: ['rejected'], notes: ['accepted, a rejection was expected'] };
  }
  if (outcome.kind === 'rejected') {
    return { checked, failed: checked, notes: [`rejected: ${outcome.reason}`] };
  }
  const { draft } = outcome;
  const { item } = draft;
  const failed = new Set<Field>();
  const notes: Array<string> = [];
  const fail = (field: Field, note: string) => {
    failed.add(field);
    notes.push(note);
  };

  checkKind(expectation, item, fail);
  checkTitle(expectation, item, fail);
  checkDate(expectation, item, { previous, today }, fail);
  checkTime(expectation, item, fail);
  checkLocation(expectation, draft, previous, fail);
  checkRepeat(expectation, item, fail);
  checkGuests(expectation, draft, fail);
  checkNotes(expectation, draft, fail);
  checkReminders(expectation, draft, fail);
  checkContainer(expectation, draft, fail);
  if (previous === undefined) {
    checkUnsaid(expectation, draft, fail);
  } else {
    checkUnchanged(expectation, previous, draft, fail);
  }

  return { checked, failed: [...failed], notes };
};

const withoutUnsaid = (fields: ReadonlyArray<Field>): ReadonlyArray<Field> =>
  fields.filter((field) => field !== 'unsaid');

/**
 * A later turn the first phrase left no draft for: it fails what its
 * expectation named. Neither rule is counted, since it is no first phrase
 * and there is no draft it could have changed.
 */
export const checkWithoutDraft = (expectation: Expectation, today: string): TurnCheck => {
  const result = check(expectation, { kind: 'rejected', reason: 'no draft' }, undefined, today);
  return {
    checked: withoutUnsaid(result.checked),
    failed: withoutUnsaid(result.failed),
    notes: result.notes,
  };
};

/** Words as the recogniser is held to them: folded, without the punctuation around them. */
const tokens = (text: string): ReadonlyArray<string> =>
  fold(text)
    .split(' ')
    .map((word) => word.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);

/**
 * Word error rate: the edits (substitutions, insertions, deletions) that
 * turn what was said into what was heard, over the words said. 0 for a
 * perfect transcription; above 1 is possible when far more was heard.
 */
export const wordErrorRate = (said: string, heard: string): number => {
  const reference = tokens(said);
  const hypothesis = tokens(heard);
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, index) => index);
  for (let row = 1; row <= reference.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= hypothesis.length; column += 1) {
      const same = reference[row - 1] === hypothesis[column - 1];
      current.push(
        Math.min(
          previous[column]! + 1,
          current[column - 1]! + 1,
          previous[column - 1]! + (same ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[hypothesis.length]! / Math.max(1, reference.length);
};
