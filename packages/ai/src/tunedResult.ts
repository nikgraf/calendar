import { type ByDay, byDayError, isRecord, Temporal, Weekday } from '@calendar/core';
import { Schema } from 'effect';
import { namedAmong, shownNames, type TunedContainers } from './containerNames.ts';
import type { NotesChange, ReminderChange } from './extras.ts';
import { LENGTH_KEY } from './said.ts';
import {
  addHour,
  type QuickAddPrefill,
  type QuickAddResult,
  recurrenceFromModel,
  type RefineResult,
  startOnRule,
} from './normalizeQuickAdd.ts';

/**
 * A draft as a turn of the tuned path sees it, whoever holds it: the app's
 * draft thread (`turnDraftOf` in app-state) or the bench's. An item is
 * seen as an event, a to-do with its due day and time as one; guests are
 * the addresses already on it.
 */
export interface TurnDraft {
  /**
   * The calendar's default notifications (minutes before the start), where
   * an event draft keeps to them instead of its own (`reminders` then
   * absent). Shown as the draft's, so a turn can change them or take them
   * off. A to-do has none: a list has no default alerts.
   */
  readonly defaultReminders?: ReadonlyArray<number> | undefined;
  /**
   * The day a stretch said of the entry counts from ("two weeks after
   * that", written `draft+2w`: `said.ts`) where it is not the draft's own:
   * the day of the entry a copy was made of, while the copy waits on
   * today (`askActCopy` in app-state).
   */
  readonly entryDate?: string | undefined;
  readonly guests: ReadonlyArray<string>;
  readonly kind: 'event' | 'task';
  readonly notes?: string | undefined;
  readonly prefill: QuickAddPrefill;
  /**
   * Minutes before the start, as the draft's notifications are said: an
   * event's popups, a to-do's alerts before its due time.
   */
  readonly reminders?: ReadonlyArray<number> | undefined;
  /**
   * A to-do without a due day: its prefill's day is a placeholder, today.
   * The tuned prompt shows it as the model learnt it, and the model writes
   * a day only where the words give one; a general model is shown no day
   * (`buildGeneralChangePrompt`), so one it writes is the words' too.
   */
  readonly undated?: true | undefined;
}

/** The notifications the draft will have: its own, or the calendar's default it keeps to. */
const remindersOf = (draft: TurnDraft | undefined): ReadonlyArray<number> | undefined =>
  draft?.reminders ?? draft?.defaultReminders;

/**
 * The draft as a model reads it and writes it back: every part optional
 * but the kind, the title and the day.
 */
export interface DraftState {
  readonly date: string;
  /**
   * The last day of a draft that runs over several days: an all-day one's,
   * or a timed one's that is longer than a night. One that only runs past
   * midnight has none: its end before its start says so.
   */
  readonly endDate?: string;
  readonly endTime?: string;
  readonly guests?: ReadonlyArray<string>;
  readonly kind: 'event' | 'task';
  readonly location?: string;
  readonly notes?: string;
  readonly reminders?: ReadonlyArray<number>;
  readonly repeat?: {
    readonly byDay?: ReadonlyArray<string>;
    readonly count?: number;
    readonly freq: string;
    readonly interval?: number;
    readonly untilDate?: string;
  };
  readonly startTime?: string;
  readonly timeAssumed?: boolean;
  readonly title: string;
}

const DAY_MINUTES = 24 * 60;

const minutesOf = (time: string): number => {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return hour * 60 + minute;
};

/**
 * The end day a draft shows: its own where it runs over several days (all
 * day, or timed for a day and longer), none where it ends on the day it
 * starts or only runs past midnight.
 */
const shownEndDate = (
  prefill: Pick<QuickAddPrefill, 'date' | 'endDate' | 'endTime' | 'isAllDay' | 'startTime'>,
): string | undefined => {
  if (prefill.endDate === undefined) {
    return undefined;
  }
  const days = Temporal.PlainDate.from(prefill.date).until(prefill.endDate).days;
  if (days <= 0) {
    return undefined;
  }
  const length = minutesOf(prefill.endTime) + days * DAY_MINUTES - minutesOf(prefill.startTime);
  return prefill.isAllDay || length >= DAY_MINUTES ? prefill.endDate : undefined;
};

/** A turn's draft in the model's terms. */
export const draftState = (draft: TurnDraft): DraftState => {
  const { prefill } = draft;
  const reminders = remindersOf(draft) ?? [];
  const repeat = prefill.recurrence;
  const byDay = (repeat?.byDay ?? []).map((day) => `${String(day.ordinal ?? '')}${day.weekday}`);
  const endDate = shownEndDate(prefill);
  return {
    date: prefill.date,
    ...(endDate === undefined ? {} : { endDate }),
    ...(prefill.isAllDay ? {} : { endTime: prefill.endTime }),
    ...(draft.guests.length > 0 ? { guests: draft.guests } : {}),
    kind: draft.kind,
    ...(prefill.location ? { location: prefill.location } : {}),
    ...(draft.notes ? { notes: draft.notes } : {}),
    ...(reminders.length > 0 ? { reminders } : {}),
    ...(repeat === undefined
      ? {}
      : {
          repeat: {
            ...(byDay.length > 0 ? { byDay } : {}),
            ...(repeat.count === undefined ? {} : { count: repeat.count }),
            freq: repeat.freq,
            ...(repeat.interval === undefined ? {} : { interval: repeat.interval }),
            ...(repeat.untilDate === undefined ? {} : { untilDate: repeat.untilDate }),
          },
        }),
    ...(prefill.isAllDay ? {} : { startTime: prefill.startTime }),
    ...(prefill.assumedTime ? { timeAssumed: true } : {}),
    title: prefill.title,
  };
};

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** A date as an answer is read: a whole `YYYY-MM-DD` that a calendar has. */
export const dateOf = (value: unknown): string | undefined => {
  const text = textOf(value);
  if (text === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(text)) {
    return undefined;
  }
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' }).toString();
  } catch {
    return undefined;
  }
};

const timeOf = (value: unknown): string | undefined => {
  const match = /^(\d{1,2}):(\d{2})$/u.exec(textOf(value) ?? '');
  if (match === null) {
    return undefined;
  }
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  return hour < 24 && minute < 60
    ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    : undefined;
};

const namesOf = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.flatMap((name) => textOf(name) ?? []) : [];

const FREQS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
const BY_DAY = /^(-?\d)?(MO|TU|WE|TH|FR|SA|SU)$/u;

const byDayOf = (value: unknown): ReadonlyArray<ByDay> => {
  const match = BY_DAY.exec((textOf(value) ?? '').toUpperCase());
  const [, ordinal, weekday] = match ?? [];
  if (!Schema.is(Weekday)(weekday)) {
    return [];
  }
  return [ordinal === undefined ? { weekday } : { ordinal: Number(ordinal), weekday }];
};

/**
 * The repeat as the editor holds it, and the day it starts on. The rule
 * is validated as the app validates a model's (`recurrenceFromModel`):
 * a real frequency, "repeats once" being none, an end
 * on or after the day. Days the editor would refuse on Save are not kept
 * ("monthly on Wednesday" without saying which). A new rule starts on the
 * first day it falls on; the draft's own (`held`), written back as it
 * was shown, is kept whole on the answer's day.
 */
const repeatOf = (
  raw: unknown,
  date: string,
  held?: QuickAddPrefill['recurrence'],
): { readonly date: string; readonly recurrence: QuickAddPrefill['recurrence'] } => {
  if (!isRecord(raw)) {
    return { date, recurrence: undefined };
  }
  const written = {
    count: typeof raw['count'] === 'number' ? raw['count'] : undefined,
    freq: FREQS.find((known) => known === raw['freq']),
    interval: typeof raw['interval'] === 'number' ? raw['interval'] : undefined,
    untilDate: dateOf(raw['untilDate']),
  };
  const said = Array.isArray(raw['byDay']) ? raw['byDay'].flatMap(byDayOf) : [];
  // The draft's own rule written back stays as it is, on the answer's
  // day: a reminder due on a Tuesday that repeats on Mondays stays due
  // Tuesday through a rename, and an end it echoes is not moved a year on
  // for a day past it (Save then says the end comes first). Compared as
  // written, before the checks below change it.
  if (
    held !== undefined &&
    written.freq !== undefined &&
    ruleKey({ ...written, byDay: said, freq: written.freq }) === ruleKey(held)
  ) {
    return { date, recurrence: held };
  }
  const rule = recurrenceFromModel(written, date);
  if (rule === undefined) {
    return { date, recurrence: undefined };
  }
  const byDay = byDayError({ byDay: said, freq: rule.freq }) === undefined ? said : [];
  const asked = { ...rule, ...(byDay.length > 0 ? { byDay } : {}) };
  const placed = startOnRule(date, asked);
  const kept = placed.recurrence;
  // One weekday of a weekly rule is the date's own: the editor lists none.
  if (kept?.freq === 'weekly' && kept.byDay?.length === 1) {
    const { byDay: _single, ...rest } = kept;
    return { date: placed.date, recurrence: rest };
  }
  return placed;
};

/**
 * A rule by what it repeats, as the editor compares two (`recurrenceKey`
 * in app-state): an interval of one is the default, the weekdays a set.
 */
const ruleKey = (rule: NonNullable<QuickAddPrefill['recurrence']>): string =>
  JSON.stringify([
    rule.freq,
    rule.interval ?? 1,
    rule.count ?? null,
    rule.untilDate ?? null,
    (rule.byDay ?? []).map((day) => `${String(day.ordinal ?? '')}${day.weekday}`).sort(),
  ]);

const sameNumbers = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean =>
  [...a].sort((x, y) => x - y).join(',') === [...b].sort((x, y) => x - y).join(',');

/** What the answer's notes do to the draft's: nothing when they read the same. */
const notesChange = (answer: unknown, before: string | undefined): NotesChange | undefined => {
  const now = textOf(answer);
  if (now === (before?.trim() || undefined)) {
    return undefined;
  }
  if (now === undefined) {
    return { kind: 'clear' };
  }
  return before === undefined ? { kind: 'add', text: now } : { kind: 'replace', text: now };
};

/**
 * What the answer's notifications do to the draft's: the answer is the
 * list after the turn (the model writes back the ones it was shown), so
 * what it lacks is taken off and what is new is added. An answer with
 * none takes them all off, an email one too; a draft that kept to the
 * calendar's default gets the answer's list in its place. A first
 * phrase's empty list ("no reminder") gives up the calendar's default,
 * where no list at all keeps to it.
 */
const remindersChange = (
  answer: unknown,
  draft: TurnDraft | undefined,
): ReminderChange | undefined => {
  const before = remindersOf(draft);
  const now = Array.isArray(answer)
    ? answer.filter(
        (minutes): minutes is number =>
          typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 0,
      )
    : [];
  const had = before ?? [];
  // Only a list written empty says "none": one whose every entry was unreadable says nothing.
  if (draft === undefined && Array.isArray(answer) && answer.length === 0) {
    return { add: [], clear: true, remove: [] };
  }
  if (sameNumbers(now, had)) {
    return undefined;
  }
  if (now.length === 0) {
    return { add: [], clear: true, remove: [] };
  }
  if (draft?.reminders === undefined && draft?.defaultReminders !== undefined) {
    return { add: now, clear: true, remove: [] };
  }
  return {
    add: now.filter((minutes) => !had.includes(minutes)),
    clear: false,
    remove: had.filter((minutes) => !now.includes(minutes)),
  };
};

/** At most this long past midnight reads as one night: "2 to 1" is no 23-hour event. */
const NIGHT_MINUTES = 12 * 60;

const pastMidnight = (start: string, end: string): boolean =>
  minutesOf(end) + DAY_MINUTES - minutesOf(start) <= NIGHT_MINUTES;

const clockOf = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The end of a draft whose answer wrote its last day, taken at its word.
 *
 * - A day after the first is the draft's last, whatever the draft had:
 *   all day the end time is not shown (the draft's, or a form's); with
 *   times it is the end written, or an hour after the start.
 * - The first day itself says one day ("just Tuesday" to a week), where
 *   the draft ran over several: the way an answer takes a draft's days
 *   away, since one without a last day keeps them.
 *
 * Undefined where the answer wrote no last day, one before its first, or
 * one day for a draft that is one already (a night past midnight too):
 * `timesOf`'s other rules then say what the draft keeps.
 */
const throughDay = (
  before:
    | Pick<QuickAddPrefill, 'date' | 'endDate' | 'endTime' | 'isAllDay' | 'startTime'>
    | undefined,
  {
    date,
    end,
    endDay,
    start,
  }: {
    readonly date: string;
    readonly end: string | undefined;
    readonly endDay: string | undefined;
    readonly start: string | undefined;
  },
): { readonly endDate?: string; readonly endTime: string } | undefined => {
  if (endDay === undefined || endDay < date) {
    return undefined;
  }
  if (endDay > date) {
    return start === undefined
      ? { endDate: endDay, endTime: before?.endTime ?? addHour('00:00') }
      : { endDate: endDay, endTime: end ?? addHour(start) };
  }
  if (before === undefined || shownEndDate(before) === undefined) {
    return undefined;
  }
  if (start === undefined) {
    return { endTime: before.endTime };
  }
  return { endTime: end !== undefined && end > start ? end : addHour(start) };
};

/**
 * The draft's times after the turn, and its end day where it has one of
 * its own.
 *
 * - A span of days the form gave the draft (a weekend trip, an overnight
 *   event) moves with its start while the answer leaves its times and its
 *   all-day as they were; the end time then stands as it is.
 * - A start that moved while the end stayed as the draft had it (or was
 *   left out) keeps the draft's length, across midnight too.
 * - A draft that spans days keeps its span when the turn gives both times
 *   anew (an hour later on Friday 09:00 – Saturday 10:00); one that only
 *   runs past midnight (Friday 23:30 – Saturday 00:30) is no span of days:
 *   it runs past midnight again where its new end is before its new start
 *   (a night shift an hour later), and ends on its day where it is not.
 * - An end before the start reads as past midnight for a night of up to
 *   twelve hours (a party "10pm to 2am"): the next day.
 * - Without an end, or one that reads as no night, an hour.
 * - A length said (`LENGTH_KEY`, from `workedTimes`) is kept over all of
 *   these: the end is that long after the start, on whatever day.
 * - A last day the answer wrote (`endDay`) is the draft's last day,
 *   whatever the draft had: "until Friday", "from the 3rd to the 5th".
 *   All day it runs through that day; with times it ends at the end
 *   written, on that day; written as the first day, the draft is one day
 *   again (`throughDay`). An answer without one says nothing of the
 *   span, and the rules above keep or drop it: a model writes a last
 *   day only where the turn gives one (v2 was never shown one, v3 is
 *   shown the draft's and trained to leave it unwritten), and its other
 *   turns must not cut a draft of several days down to one.
 *
 * Exported for the held-back agreement, which compares ends as the app
 * makes them.
 */
export const timesOf = (
  before:
    | Pick<QuickAddPrefill, 'date' | 'endDate' | 'endTime' | 'isAllDay' | 'startTime'>
    | undefined,
  {
    date,
    end,
    endDay,
    length,
    start,
  }: {
    readonly date: string;
    readonly end: string | undefined;
    /** The last day the answer wrote; kept only where it is after `date`. */
    readonly endDay?: string | undefined;
    readonly length?: number | undefined;
    readonly start: string | undefined;
  },
): { readonly endDate?: string; readonly endTime: string } => {
  const startTime = start ?? '00:00';
  const span =
    before?.endDate === undefined
      ? 0
      : Temporal.PlainDate.from(before.date).until(before.endDate).days;
  const day = (days: number) => Temporal.PlainDate.from(date).add({ days }).toString();
  if (start !== undefined && length !== undefined && length > 0) {
    const ends = minutesOf(start) + length;
    const days = Math.floor(ends / DAY_MINUTES);
    return { ...(days > 0 ? { endDate: day(days) } : {}), endTime: clockOf(ends % DAY_MINUTES) };
  }
  const through = throughDay(before, { date, end, endDay, start });
  if (through !== undefined) {
    return through;
  }
  const sameTimes =
    (start === undefined) === before?.isAllDay &&
    (start === undefined ||
      (start === before.startTime && (end ?? before.endTime) === before.endTime));
  if (span > 0 && sameTimes) {
    return {
      endDate: day(span),
      endTime: start === undefined ? before.endTime : (end ?? before.endTime),
    };
  }
  if (
    before !== undefined &&
    !before.isAllDay &&
    start !== undefined &&
    start !== before.startTime &&
    (end === undefined || end === before.endTime)
  ) {
    const length = minutesOf(before.endTime) + span * DAY_MINUTES - minutesOf(before.startTime);
    const ends = minutesOf(start) + Math.max(length, 0);
    const days = Math.floor(ends / DAY_MINUTES);
    return { ...(days > 0 ? { endDate: day(days) } : {}), endTime: clockOf(ends % DAY_MINUTES) };
  }
  // A timed draft that spans days keeps its span when the turn gives both times anew.
  const draftLength =
    before === undefined
      ? 0
      : minutesOf(before.endTime) + span * DAY_MINUTES - minutesOf(before.startTime);
  if (span > 0 && before?.isAllDay === false && start !== undefined && end !== undefined) {
    if (draftLength >= DAY_MINUTES) {
      return { endDate: day(span), endTime: end };
    }
    // One that only ran past midnight runs past it again where the new end is before the new start, however long.
    if (end < startTime) {
      return { endDate: day(1), endTime: end };
    }
  }
  if (start !== undefined && end !== undefined && end < startTime && pastMidnight(startTime, end)) {
    return { endDate: day(1), endTime: end };
  }
  return { endTime: end !== undefined && end > startTime ? end : addHour(startTime) };
};

/**
 * The last day an answer wrote, moved with its first: a repeat starts on
 * a day of its rule (`repeatOf`), which may be later than the day the
 * answer wrote, and the days it runs over come along.
 */
const lastDayFrom = (
  endDay: string | undefined,
  { said, starts }: { readonly said: string; readonly starts: string },
): string | undefined =>
  endDay === undefined || starts === said
    ? endDay
    : Temporal.PlainDate.from(endDay)
        .add({ days: Temporal.PlainDate.from(said).until(starts).days })
        .toString();

/**
 * The end an answer wrote and its last day. "24:00" (a poster's "bis 24
 * Uhr") ends its day: 00:00 on the next, after a start (a day with no
 * time has no end to move).
 */
const endOf = (
  answer: Readonly<Record<string, unknown>>,
  { said, start }: { readonly said: string; readonly start: string | undefined },
): { readonly end: string | undefined; readonly endDay: string | undefined } => {
  const endDay = dateOf(answer['endDate']);
  if (start === undefined || textOf(answer['endTime']) !== '24:00') {
    return { end: timeOf(answer['endTime']), endDay };
  }
  return {
    end: '00:00',
    endDay: Temporal.PlainDate.from(endDay ?? said)
      .add({ days: 1 })
      .toString(),
  };
};

const REFUSED = "That couldn't be read — try rephrasing.";

/**
 * The calendar and the list an answer names, each as the prompt listed
 * it: looked up among the names shown, so one that was not listed is
 * none.
 */
const containersOf = (
  answer: Readonly<Record<string, unknown>>,
  { calendars, lists }: TunedContainers,
): { readonly calendar: string | undefined; readonly list: string | undefined } => ({
  calendar: namedAmong(answer['calendar'], shownNames(calendars)),
  list: namedAmong(answer['list'], shownNames(lists)),
});

/** Where a turn puts the draft it leaves an event or a to-do: an event's calendar, a to-do's list. */
const placedIn = (
  draft: TurnDraft | undefined,
  { calendar, list }: ReturnType<typeof containersOf>,
): { readonly calendar?: string; readonly list?: string } => {
  if (draft?.kind === 'task') {
    return list === undefined ? {} : { list };
  }
  return calendar === undefined ? {} : { calendar };
};

/**
 * A model's answer (the whole draft after the turn) as a turn's result:
 * shapes checked, a form's defaults filled, a repeat held to the editor's
 * rules (an event's and a to-do's alike), and the notes, notifications
 * and guests as changes to the draft before. Nothing here reads the words.
 *
 * A calendar or a list the answer names goes where its kind can be put:
 * an event's calendar, a to-do's list. A first phrase that names a list
 * and no calendar is a to-do, whatever kind it wrote: nothing else goes
 * on a list. A later turn keeps the draft's kind, so the other kind's
 * name is dropped there.
 */
export const answerResult = (
  answer: unknown,
  {
    calendars,
    draft,
    lists,
    referenceDate,
  }: TunedContainers & {
    readonly draft: TurnDraft | undefined;
    readonly referenceDate: string;
  },
): QuickAddResult | RefineResult => {
  if (!isRecord(answer)) {
    return { kind: 'rejected', reason: REFUSED };
  }
  const title = textOf(answer['title']);
  if (answer['nothingToSchedule'] === true || title === undefined) {
    return { kind: 'rejected', reason: 'Nothing to schedule was understood.' };
  }
  const before = draft?.prefill;
  const said = dateOf(answer['date']) ?? before?.date ?? referenceDate;
  const start = timeOf(answer['startTime']);
  const notes = notesChange(answer['notes'], draft?.notes);
  const reminders = remindersChange(answer['reminders'], draft);
  const named = containersOf(answer, { calendars, lists });
  const { list } = named;
  const onList = list !== undefined && named.calendar === undefined;
  const { date, recurrence } = repeatOf(answer['repeat'], said, before?.recurrence);
  if (draft === undefined && (answer['kind'] === 'task' || onList)) {
    return {
      kind: 'task',
      ...(list === undefined ? {} : { list }),
      ...(notes === undefined ? {} : { notes }),
      prefill: {
        date,
        ...(recurrence === undefined ? {} : { recurrence }),
        ...(start === undefined ? {} : { time: start }),
        title,
      },
      ...(reminders === undefined ? {} : { reminders }),
    };
  }
  const { end, endDay } = endOf(answer, { said, start });
  const startTime = start ?? '00:00';
  const length = answer[LENGTH_KEY];
  const { endDate, endTime } = timesOf(before, {
    date,
    end,
    endDay: lastDayFrom(endDay, { said, starts: date }),
    length: typeof length === 'number' ? length : undefined,
    start,
  });
  const location = textOf(answer['location']);
  const invite = namesOf(answer['invite']);
  const uninvite = namesOf(answer['uninvite']);
  return {
    ...placedIn(draft, named),
    ...(invite.length > 0 ? { invite } : {}),
    kind: 'parsed',
    ...(notes === undefined ? {} : { notes }),
    prefill: {
      ...(start !== undefined && answer['timeAssumed'] === true ? { assumedTime: true } : {}),
      date,
      ...(endDate === undefined ? {} : { endDate }),
      endTime,
      isAllDay: start === undefined,
      ...(location === undefined ? {} : { location }),
      ...(recurrence === undefined ? {} : { recurrence }),
      startTime,
      title,
    },
    ...(reminders === undefined ? {} : { reminders }),
    ...(uninvite.length > 0 ? { uninvite } : {}),
  };
};
