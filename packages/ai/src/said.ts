import { isRecord, Temporal } from '@calendar/core';

/**
 * A day and a repeat as the words gave them, and the code that works
 * them out. A model trained for the tuned arm writes a date it cannot
 * look up in the days it is shown the way it was said ("14" for "on the
 * 14th", "03-14" for "March 14", "+2w" for "in two weeks", "draft+2w"
 * for "two weeks after that", "TH" for a weekday named on that same
 * weekday) and a repeat
 * with the weekdays the words ruled out beside it, and a time as an
 * amount where the words gave one ("+30m" for "half an hour later",
 * "45m" for "for 45 minutes"); which year a date falls in, which weekdays
 * are left and which clock time an amount comes to is arithmetic, done
 * here. Nothing in this file reads a phrase.
 */

export const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

const FULL = /^\d{4}-\d{2}-\d{2}$/u;
const MONTH_DAY = /^(\d{1,2})-(\d{1,2})$/u;
const DAY = /^\d{1,2}$/u;
const OFFSET = /^\+(\d{1,3})([dmwy])$/u;
/** A stretch counted from the entry's own day: "draft+2w" for "two weeks later", "draft-3d" for "three days earlier". */
const FROM_ENTRY = /^draft([+-])(\d{1,3})([dmwy])$/u;

/**
 * Whether a model wrote a day as a stretch from the entry ("draft+2w"):
 * only a turn said to an entry has the day it counts from.
 */
export const countsFromEntry = (value: unknown): boolean =>
  typeof value === 'string' && FROM_ENTRY.test(value.trim());

/** How far ahead a date without its year is looked for: a 29 February is at most eight years off. */
const YEARS_AHEAD = 8;
const MONTHS_AHEAD = 12;

const dateAt = (year: number, month: number, day: number): Temporal.PlainDate | undefined => {
  try {
    return Temporal.PlainDate.from({ day, month, year }, { overflow: 'reject' });
  } catch {
    return undefined;
  }
};

const fullDate = (text: string): string | undefined => {
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' }).toString();
  } catch {
    return undefined;
  }
};

const onOrAfter = (date: Temporal.PlainDate | undefined, from: Temporal.PlainDate): boolean =>
  date !== undefined && Temporal.PlainDate.compare(date, from) >= 0;

/** The next such day of a year on or after `from`. */
const nextMonthDay = (month: number, day: number, from: Temporal.PlainDate): string | undefined =>
  Array.from({ length: YEARS_AHEAD + 1 }, (_, index) => dateAt(from.year + index, month, day))
    .find((date) => onOrAfter(date, from))
    ?.toString();

/**
 * The next such day of a month on or after `from`. A draft's own month
 * comes first: "actually the 15th" said to a wedding in March stays in
 * March.
 */
const nextDay = (
  day: number,
  from: Temporal.PlainDate,
  near: Temporal.PlainDate | undefined,
): string | undefined => {
  const inDraftMonth = near === undefined ? undefined : dateAt(near.year, near.month, day);
  if (inDraftMonth !== undefined && onOrAfter(inDraftMonth, from)) {
    return inDraftMonth.toString();
  }
  const first = from.with({ day: 1 });
  return Array.from({ length: MONTHS_AHEAD + 1 }, (_, index) => {
    const month = first.add({ months: index });
    return dateAt(month.year, month.month, day);
  })
    .find((date) => onOrAfter(date, from))
    ?.toString();
};

const UNITS: Readonly<Record<string, 'days' | 'months' | 'weeks' | 'years'>> = {
  d: 'days',
  m: 'months',
  w: 'weeks',
  y: 'years',
};

const unitOf = (code: string | undefined) => (code === undefined ? undefined : UNITS[code]);

/** A weekday written by its code ("TH"): the model writes one only for today's weekday. */
const CODES: ReadonlyArray<string> = WEEKDAY_CODES;

const weekdayOf = (written: string): number | undefined => {
  const index = CODES.indexOf(written.toUpperCase());
  return index < 0 ? undefined : index + 1;
};

/** The next such weekday on or after `from`, `from` itself included. */
const nextWeekday = (weekday: number, from: Temporal.PlainDate): string =>
  from.add({ days: (weekday - from.dayOfWeek + 7) % 7 }).toString();

/** Whether a model wrote the day as a weekday's code. */
export const writesWeekday = (value: unknown): boolean =>
  typeof value === 'string' && weekdayOf(value.trim()) !== undefined;

/**
 * The date a model wrote, as a real day: a whole date as it is, a month
 * and day ("03-14") or a day alone ("14") as the next one on or after
 * `from`, an amount ("+2w", "+6m") counted from `from`, a stretch said of
 * the entry ("draft+2w", "draft-3d") counted from `entry`, a weekday's
 * code ("TH") as the next such day on or after `from`. Undefined for
 * anything else, for a day no calendar has, and for a stretch said of the
 * entry where there is none (a first phrase).
 */
export const saidDate = (
  value: unknown,
  {
    entry,
    from,
    near,
  }: {
    /**
     * The day the entry a turn is said to is on: the draft's own, or the
     * day of the entry a copy was made of while the copy waits on today.
     */
    readonly entry?: string | undefined;
    readonly from: string;
    readonly near?: string | undefined;
  },
): string | undefined => {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  const written = text.trim();
  if (FULL.test(written)) {
    return fullDate(written);
  }
  const start = Temporal.PlainDate.from(from);
  const monthDay = MONTH_DAY.exec(written);
  if (monthDay !== null) {
    return nextMonthDay(Number(monthDay[1]), Number(monthDay[2]), start);
  }
  if (DAY.test(written)) {
    return nextDay(
      Number(written),
      start,
      near === undefined ? undefined : Temporal.PlainDate.from(near),
    );
  }
  const weekday = weekdayOf(written);
  if (weekday !== undefined) {
    return nextWeekday(weekday, start);
  }
  const offset = OFFSET.exec(written);
  const offsetUnit = unitOf(offset?.[2]);
  if (offset !== null && offsetUnit !== undefined) {
    return start.add({ [offsetUnit]: Number(offset[1]) }).toString();
  }
  const stretch = FROM_ENTRY.exec(written);
  const unit = unitOf(stretch?.[3]);
  if (stretch !== null && unit !== undefined && entry !== undefined) {
    const amount = Number(stretch[2]) * (stretch[1] === '-' ? -1 : 1);
    return Temporal.PlainDate.from(entry)
      .add({ [unit]: amount })
      .toString();
  }
  return undefined;
};

const codesIn = (value: unknown): ReadonlyArray<WeekdayCode> => {
  const said = Array.isArray(value) ? value.map((day) => String(day).trim().toUpperCase()) : [];
  return WEEKDAY_CODES.filter((code) => said.includes(code));
};

/**
 * A repeat with its ruled-out weekdays taken off: every day but some is
 * a weekly rule on the days left, a weekly rule loses the days named.
 * Where nothing would be left, or the rule has no days to take from, the
 * rule stands as it was written.
 */
export const withoutRuledOut = (
  repeat: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const { except, ...rule } = repeat;
  const ruledOut = codesIn(except);
  if (ruledOut.length === 0) {
    return rule;
  }
  const listed = Array.isArray(rule['byDay']) ? rule['byDay'].map(String) : [];
  const base = rule['freq'] === 'daily' && listed.length === 0 ? [...WEEKDAY_CODES] : listed;
  const left = base.filter((day) => !ruledOut.some((code) => code === day.trim().toUpperCase()));
  if (left.length === 0 || left.length === base.length) {
    return rule;
  }
  if (rule['freq'] !== 'daily' && rule['freq'] !== 'weekly') {
    return rule;
  }
  return { ...rule, byDay: left, freq: 'weekly' };
};

/**
 * A tuned model's answer with its day, its end day and its repeat worked
 * out: what the plain arm's code takes. `draftDate` is the day of the
 * draft a later turn changes, `entryDate` the day a stretch said of it
 * counts from where that is another (a copy waiting on today counts from
 * the entry it copies). A date that cannot be read is left as written:
 * the reader then keeps the draft's day, or today for a first phrase
 * (`answerResult`). A weekday named on that same weekday ("TH" said on a
 * Thursday) is today while its start is still to come at `clock`, and a
 * week later once it has passed (Nik, 2026-12-18).
 */
export const worked = (
  answer: unknown,
  {
    clock,
    draftDate,
    draftStart,
    entryDate,
    referenceDate,
  }: {
    /** `HH:MM`, the time of day the words are said at. */
    readonly clock?: string | undefined;
    readonly draftDate?: string | undefined;
    /** The timed draft's start (`HH:MM`), which a start written as a shift moves. */
    readonly draftStart?: string | undefined;
    readonly entryDate?: string | undefined;
    readonly referenceDate: string;
  },
): unknown => {
  if (!isRecord(answer)) {
    return answer;
  }
  const entry = entryDate ?? draftDate;
  const day = saidDate(answer['date'], { entry, from: referenceDate, near: draftDate });
  const date =
    day === referenceDate &&
    writesWeekday(answer['date']) &&
    startPassed(answer['startTime'], { clock, draftStart })
      ? Temporal.PlainDate.from(day).add({ days: 7 }).toString()
      : day;
  const starts = date ?? draftDate ?? referenceDate;
  // The last day of several is on or after the first: "until the 5th" is the next 5th from there.
  const endDate = saidDate(answer['endDate'], { entry, from: starts, near: starts });
  const dated = {
    ...answer,
    ...(date === undefined ? {} : { date }),
    ...(endDate === undefined ? {} : { endDate }),
  };
  const { repeat } = answer;
  if (!isRecord(repeat)) {
    return date === undefined && endDate === undefined ? answer : dated;
  }
  const rule = withoutRuledOut(repeat);
  // A repeat's end is on or after the day it starts on.
  const until = saidDate(rule['untilDate'], { from: starts });
  return { ...dated, repeat: until === undefined ? rule : { ...rule, untilDate: until } };
};

const DAY_MINUTES = 24 * 60;
const CLOCK = /^(\d{1,2}):(\d{2})$/u;
/** Hours, minutes or both ("1h", "45m", "1h30m", "45min"); a sign in front makes it a shift. */
const AMOUNT = /^([+-])?(?=\d)(?:(\d{1,2})h)?(?:(\d{1,4})m(?:in)?)?$/u;

/** A time written with a sign: meant as a shift, whether or not it reads as one. */
const signed = (value: unknown): boolean => typeof value === 'string' && /^\s*[+-]/u.test(value);

/** A time an amount says: a shift of the draft's time, or a length from the start. */
interface Amount {
  readonly minutes: number;
  readonly shift: boolean;
}

const amountOf = (value: unknown): Amount | undefined => {
  const match = typeof value === 'string' ? AMOUNT.exec(value.trim()) : null;
  if (match === null) {
    return undefined;
  }
  const minutes = Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return { minutes: match[1] === '-' ? -minutes : minutes, shift: match[1] !== undefined };
};

/** An amount within a day; a length is more than nothing. */
const fits = (amount: Amount | undefined): boolean =>
  amount === undefined ||
  (Math.abs(amount.minutes) < DAY_MINUTES && (amount.shift || amount.minutes > 0));

const clockMinutes = (value: unknown): number | undefined => {
  const match = typeof value === 'string' ? CLOCK.exec(value.trim()) : null;
  if (match === null) {
    return undefined;
  }
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  return hour < 24 && minute < 60 ? hour * 60 + minute : undefined;
};

/**
 * Whether the start of an entry put on today has passed by `clock`: the
 * clock time the answer writes, or the draft's start moved by a shift it
 * writes ("+1h"). An answer that writes no start is all day (a to-do: no
 * time), which has not passed: the answer is the whole entry after the
 * turn, so a start it leaves out is one the entry no longer has.
 */
const startPassed = (
  written: unknown,
  {
    clock,
    draftStart,
  }: { readonly clock?: string | undefined; readonly draftStart?: string | undefined },
): boolean => {
  const now = clockMinutes(clock);
  const amount = amountOf(written);
  const from = clockMinutes(draftStart);
  const start =
    amount === undefined
      ? clockMinutes(written)
      : amount.shift && from !== undefined
        ? from + amount.minutes
        : undefined;
  return now !== undefined && start !== undefined && start <= now;
};

const two = (value: number): string => String(value).padStart(2, '0');

const clockOf = (minutes: number): string => {
  const within = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${two(Math.floor(within / 60))}:${two(within % 60)}`;
};

/** An amount as a tuned model is trained to write it: whole hours in hours, else minutes. */
export const writtenAmount = (minutes: number, { shift }: { readonly shift: boolean }): string => {
  const sign = shift ? (minutes < 0 ? '-' : '+') : '';
  const size = Math.abs(minutes);
  return `${sign}${size > 0 && size % 60 === 0 ? `${String(size / 60)}h` : `${String(size)}m`}`;
};

/** Where `workedTimes` keeps a length said in minutes: no key a model writes. */
export const LENGTH_KEY = 'lengthMinutes';

/** The times of the draft a later turn changes. */
export interface DraftTimes {
  readonly date: string;
  /** The day it ends on, where that is a later one. */
  readonly endDate?: string | undefined;
  readonly endTime: string;
  readonly isAllDay: boolean;
  readonly startTime: string;
}

/**
 * How long an event runs once its end is shifted ("+1h"): from its start,
 * as the answer moves it, to the draft's end moved, the draft's days
 * counted, since a clock time alone cannot say on which day the end falls
 * (a 23-hour draft an hour longer ends on the next day); where the answer
 * wrote a last day of its own, the days to that one. Undefined where
 * the answer gives a start or a day of its own, or the end would not come
 * after the start.
 */
const shiftedLength = (
  answer: Readonly<Record<string, unknown>>,
  draft: DraftTimes,
  { end, start }: { readonly end: number; readonly start: number },
): number | undefined => {
  const from = clockMinutes(draft.startTime);
  const to = clockMinutes(draft.endTime);
  const ownStart =
    typeof answer['startTime'] === 'string' &&
    amountOf(answer['startTime']) === undefined &&
    answer['startTime'] !== draft.startTime;
  const ownDay = answer['date'] !== undefined && answer['date'] !== draft.date;
  if (from === undefined || to === undefined || ownStart || ownDay) {
    return undefined;
  }
  // The last day the answer wrote (worked out by now) is the day its end falls on; else the draft's.
  const written = typeof answer['endDate'] === 'string' ? fullDate(answer['endDate']) : undefined;
  const lastDay = written !== undefined && written >= draft.date ? written : draft.endDate;
  const days =
    lastDay === undefined
      ? 0
      : Temporal.PlainDate.from(draft.date).until(Temporal.PlainDate.from(lastDay)).days;
  const length = days * DAY_MINUTES + to + end - (from + start);
  return length > 0 ? length : undefined;
};

/**
 * A tuned model's answer with its times worked out: a start written as a
 * shift ("+30m", "-1h") is the draft's start moved by it, an end written
 * as a shift the draft's end moved, an end written as a length ("45m")
 * that long after the start. A start moved past midnight moves the day
 * with it. An end written as a length or a shift also stays beside it as
 * minutes from the start (`LENGTH_KEY`, `shiftedLength`), so the result
 * ends that long after the start whatever day that is. Clock times and
 * anything else are left as written. Undefined,
 * an answer to turn down, where an amount cannot be worked out: a shift
 * without a timed draft or that reads as none, a length without a start,
 * a start as a length, or a day or more.
 */
export const workedTimes = (
  answer: unknown,
  { draft }: { readonly draft?: DraftTimes | undefined },
): unknown => {
  if (!isRecord(answer)) {
    return answer;
  }
  const start = amountOf(answer['startTime']);
  const end = amountOf(answer['endTime']);
  // A shift that reads as none ("+1.5h") is turned down, not read as no time (all day).
  if (
    (start === undefined && signed(answer['startTime'])) ||
    (end === undefined && signed(answer['endTime']))
  ) {
    return undefined;
  }
  if (start === undefined && end === undefined) {
    return answer;
  }
  const timed = draft !== undefined && !draft.isAllDay ? draft : undefined;
  if (!fits(start) || !fits(end) || (start !== undefined && !start.shift)) {
    return undefined;
  }
  let startMinutes = clockMinutes(answer['startTime']);
  let days = 0;
  if (start !== undefined) {
    const from = clockMinutes(timed?.startTime);
    if (from === undefined) {
      return undefined;
    }
    days = Math.floor((from + start.minutes) / DAY_MINUTES);
    startMinutes = from + start.minutes - days * DAY_MINUTES;
  }
  let endMinutes: number | undefined;
  if (end !== undefined) {
    const from = end.shift ? clockMinutes(timed?.endTime) : startMinutes;
    if (from === undefined) {
      return undefined;
    }
    endMinutes = from + end.minutes;
  }
  const length =
    end === undefined
      ? undefined
      : !end.shift
        ? end.minutes
        : timed === undefined
          ? undefined
          : shiftedLength(answer, timed, { end: end.minutes, start: start?.minutes ?? 0 });
  let date: string | undefined;
  if (days !== 0) {
    const on = answer['date'] === undefined ? timed?.date : answer['date'];
    const day = typeof on === 'string' && FULL.test(on) ? fullDate(on) : undefined;
    if (day === undefined) {
      return undefined;
    }
    date = Temporal.PlainDate.from(day).add({ days }).toString();
  }
  return {
    ...answer,
    ...(date === undefined ? {} : { date }),
    ...(endMinutes === undefined ? {} : { endTime: clockOf(endMinutes) }),
    // How long it runs: a clock time alone cannot say on which day it ends.
    ...(length === undefined ? {} : { [LENGTH_KEY]: length }),
    ...(start === undefined || startMinutes === undefined
      ? {}
      : { startTime: clockOf(startMinutes) }),
  };
};
