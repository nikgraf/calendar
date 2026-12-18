import { Temporal } from '@calendar/core';
import {
  saidDate,
  WEEKDAY_CODES,
  type WeekdayCode,
  worked,
  writesWeekday,
  writtenAmount,
} from '@calendar/ai';

/**
 * How a practice phrase gave its day and its times, asked of the teacher
 * a second time, and the answer to learn written that way. The teacher's
 * first answer holds a whole date and clock times; whether the words
 * said "the 14th", "in two weeks" or no day at all, "half an hour later"
 * or "for 45 minutes" cannot be told from it, so a short second question
 * asks only that, which weekdays a repeat rules out, and how the last
 * day of several was given; a later turn's day may also be a stretch
 * counted from the entry it is said to ("two weeks later", written
 * "draft+2w"). What it says is used where it agrees with
 * the first answer, and left out where it does not: the teacher decides
 * what was said, the code in `said.ts` which day and which clock time
 * that is.
 */

export const SAID_SCHEMA = {
  additionalProperties: false,
  properties: {
    amount: { type: 'number' },
    dayOfMonth: { type: 'number' },
    end: { enum: ['clock', 'length', 'longer', 'shorter', 'other'], type: 'string' },
    endMinutes: { type: 'number' },
    except: { items: { enum: [...WEEKDAY_CODES], type: 'string' }, type: 'array' },
    how: {
      enum: ['number', 'offset', 'later', 'earlier', 'weekday', 'other', 'none'],
      type: 'string',
    },
    last: { enum: ['number', 'length', 'other', 'none'], type: 'string' },
    lastDayOfMonth: { type: 'number' },
    lastMonth: { type: 'number' },
    lastYear: { type: 'number' },
    month: { type: 'number' },
    noAlert: { type: 'boolean' },
    start: { enum: ['clock', 'later', 'earlier', 'other'], type: 'string' },
    startMinutes: { type: 'number' },
    unit: { enum: ['day', 'week', 'month', 'year'], type: 'string' },
    weekday: { enum: [...WEEKDAY_CODES], type: 'string' },
    year: { type: 'number' },
  },
  required: ['except', 'how', 'start', 'end', 'noAlert', 'last'],
  type: 'object',
} as const;

const DAY_QUESTIONS: ReadonlyArray<string> = [
  '1. how: the way the words give the day it is on (for a span of days, its first day).',
  '- "number": as a calendar date by its number: a day of the month, with or without the month and the year ("on the 22nd", "March 3", "12.3.", "am zwölften Juni", "Thursday the 6th", "by the 20th"). Give dayOfMonth, and month and year only when the words say them. A holiday that falls on the same date every year, said by its name, is a date by its number too ("on Christmas Eve", "an Silvester", "on New Year\'s Day", "am Stefanitag"): give its dayOfMonth and month (Christmas Eve is 24 and 12), and a year only when the words say one.',
  '- "offset": as an amount of time counted from today ("in three days", "in two weeks", "in einem halben Jahr", "heute in einer Woche"). Give amount and unit; half a year is 6 months.',
];

/** Only a later turn has an entry to count from. */
const STRETCH_QUESTION =
  '- "later" or "earlier": as an amount of time counted from the day the entry is on, or the amount it moves by ("two weeks later", "a week after that", "push it back two weeks", "move it out by a month", "three days earlier", "eine Woche später", "um zwei Wochen verschieben", "drei Tage früher"). Give amount and unit.';

const QUESTIONS: ReadonlyArray<string> = [
  '- "weekday": as a weekday by its name, alone or with "on" or "this" ("Thursday", "on Friday", "this Monday", "am Donnerstag", "diesen Freitag", "Mittwoch"). Give weekday as MO TU WE TH FR SA SU. A weekday with "next" or another word that moves it ("next Thursday", "nächsten Donnerstag", "Thursday after next") is "other".',
  '- "other": any other way: a weekday with "next", today, tomorrow, "next week", "this weekend", "end of the month", a day counted from another day ("two days before the 22nd", "a week from Friday"), or the days of a repeat ("every first Friday").',
  '- "none": the words say nothing about which day: no date, no weekday, no "today" or "tomorrow". A number that is only a time, the end of a repeat or the day of a notification says no day.',
  '2. except: the weekdays the words take out of a repeat with a word for it (except, but not, without, skip, drop, just not, außer, ohne, nur … nicht), as MO TU WE TH FR SA SU ("weekdays but not Wednesday" is WE; "täglich außer am Wochenende" is SA and SU). A repeat that only names its days takes none out: "weekdays", "Monday to Friday", "werktags" and "every Tuesday" give an empty list. Empty too when nothing repeats.',
  '3. start: the way the words give the start time.',
  '- "later" or "earlier": as an amount the start moves by ("half an hour later", "push it back 20 minutes", "eine Stunde früher"). Give startMinutes, the amount in minutes.',
  '- "clock": as a time of day ("at 5", "um halb acht", "from 9", "noon"), or a meal or part of the day.',
  '- "other": no start time in the words.',
  '4. end: the way the words give the end.',
  '- "length": as how long it lasts ("for 45 minutes", "two hours long", "make it 90 minutes", "eine halbe Stunde lang"). Give endMinutes, the length in minutes.',
  '- "longer" or "shorter": as an amount the end moves by while the start stays ("ten minutes longer", "eine Viertelstunde kürzer"). Give endMinutes, the amount in minutes.',
  '- "clock": as a time of day ("until 6", "to 11", "bis 17 Uhr").',
  '- "other": no end in the words, also when the whole thing moves later or earlier.',
  '5. noAlert: true only when the words ask for no notification or reminder at all, or to turn them all off ("without an alert", "keine Benachrichtigung"). False otherwise, also when they say nothing about notifications.',
  '6. last: for something that runs over several days, the way the words give its last day.',
  '- "number": as a calendar date by its number: a day of the month, with or without the month and the year ("until the 9th", "bis 14. März", "through June 2"; "from the 3rd to the 6th" gives the 6th). Give lastDayOfMonth, and lastMonth and lastYear only when the words say them.',
  '- "length": as how long it runs in all, in days or weeks ("for three days", "four days in Prague", "two weeks long", "eine Woche lang").',
  '- "other": any other way: a weekday ("until Friday"), "the weekend", tomorrow, a day counted from another day, or an amount it gets longer or shorter by ("a day longer").',
  '- "none": the words say nothing about a last day, or it is over within a day. The end of a repeat is no last day.',
];

export const SAID_PHRASE_MARKER = 'Phrase: ';
export const SAID_CHANGE_MARKER = 'Now: ';

/**
 * The second question for a turn: the first phrase, or what is said to a
 * draft (`toDraft`): one words made before, or an entry made before the
 * thread — a saved one or a copy — which nothing was said to yet.
 */
export const buildSaidPrompt = ({
  earlier,
  text,
  toDraft,
}: {
  readonly earlier: ReadonlyArray<string>;
  readonly text: string;
  readonly toDraft: boolean;
}): string =>
  toDraft
    ? [
        'Someone is adding something to their calendar by talking. Below are what they said',
        'before and what they say now. Do not work out any date or time. Answer six things about',
        'the wording of what they say now, and only that: words that say nothing about the day',
        'are "none", a weekday counts as ruled out only when the words said now rule it out, and',
        'a time counts only when the words said now give it.',
        ...DAY_QUESTIONS,
        STRETCH_QUESTION,
        ...QUESTIONS,
        `Said before: ${JSON.stringify(earlier)}`,
        `${SAID_CHANGE_MARKER}${text}`,
      ].join('\n')
    : [
        'Someone typed or dictated one phrase to add something to their calendar. Do not work',
        'out any date or time. Answer six things about the wording.',
        ...DAY_QUESTIONS,
        ...QUESTIONS,
        `${SAID_PHRASE_MARKER}${text}`,
      ].join('\n');

/** How the words gave the day. */
export type SaidDay =
  | {
      readonly dayOfMonth: number;
      readonly how: 'number';
      readonly month?: number;
      readonly year?: number;
    }
  | { readonly amount: number; readonly how: 'offset'; readonly unit: 'd' | 'm' | 'w' | 'y' }
  /** Counted from the entry's day: earlier ones below zero. */
  | { readonly amount: number; readonly how: 'stretch'; readonly unit: 'd' | 'm' | 'w' | 'y' }
  | { readonly how: 'none' }
  | { readonly how: 'other' }
  /** By its name alone: written as its code where it is today's (`said.ts`). */
  | { readonly how: 'weekday'; readonly weekday: WeekdayCode };

/** How the words gave a time: an amount it moves by (minutes, earlier ones below zero), a length, or neither. */
export type SaidTime =
  | { readonly how: 'length'; readonly minutes: number }
  | { readonly how: 'shift'; readonly minutes: number }
  | { readonly how: 'other' };

/** How the words gave the last day of several: by its number, as how long it runs, another way, or not at all. */
export type SaidLast =
  | {
      readonly dayOfMonth: number;
      readonly how: 'number';
      readonly month?: number;
      readonly year?: number;
    }
  | { readonly how: 'length' }
  | { readonly how: 'none' }
  | { readonly how: 'other' };

export interface Said {
  readonly day: SaidDay;
  readonly end?: SaidTime | undefined;
  readonly except: ReadonlyArray<WeekdayCode>;
  /** Absent for an answer to the question as it was before it asked for the last day. */
  readonly last?: SaidLast | undefined;
  /** The words ask for no notification at all. */
  readonly noAlert?: boolean | undefined;
  readonly start?: SaidTime | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const wholeIn = (value: unknown, low: number, high: number): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high
    ? value
    : undefined;

const UNIT_LETTERS = { day: 'd', month: 'm', week: 'w', year: 'y' } as const;

/** A date said by its number, from the three parts an answer gives it in. */
const numbered = (parts: {
  readonly dayOfMonth: unknown;
  readonly month: unknown;
  readonly year: unknown;
}): Extract<SaidDay, { readonly how: 'number' }> | { readonly how: 'other' } => {
  const dayOfMonth = wholeIn(parts.dayOfMonth, 1, 31);
  const month = wholeIn(parts.month, 1, 12);
  const year = wholeIn(parts.year, 1900, 2200);
  return dayOfMonth === undefined
    ? { how: 'other' }
    : {
        dayOfMonth,
        how: 'number',
        ...(month === undefined ? {} : { month }),
        // A year without its month says nothing a date can be written from.
        ...(month === undefined || year === undefined ? {} : { year }),
      };
};

const dayOf = (answer: Readonly<Record<string, unknown>>): SaidDay => {
  if (answer['how'] === 'number') {
    return numbered({
      dayOfMonth: answer['dayOfMonth'],
      month: answer['month'],
      year: answer['year'],
    });
  }
  const { how } = answer;
  if (how === 'offset' || how === 'later' || how === 'earlier') {
    const amount = wholeIn(answer['amount'], how === 'offset' ? 0 : 1, 999);
    const unit = Object.entries(UNIT_LETTERS).find(([name]) => name === answer['unit'])?.[1];
    if (amount === undefined || unit === undefined) {
      return { how: 'other' };
    }
    return how === 'offset'
      ? { amount, how: 'offset', unit }
      : { amount: how === 'earlier' ? -amount : amount, how: 'stretch', unit };
  }
  const weekday = WEEKDAY_CODES.find((code) => code === answer['weekday']);
  if (how === 'weekday' && weekday !== undefined) {
    return { how: 'weekday', weekday };
  }
  return answer['how'] === 'none' ? { how: 'none' } : { how: 'other' };
};

const lastOf = (answer: Readonly<Record<string, unknown>>): SaidLast | undefined => {
  if (answer['last'] === 'number') {
    return numbered({
      dayOfMonth: answer['lastDayOfMonth'],
      month: answer['lastMonth'],
      year: answer['lastYear'],
    });
  }
  if (answer['last'] === 'length' || answer['last'] === 'none' || answer['last'] === 'other') {
    return { how: answer['last'] };
  }
  return undefined;
};

/** Less than a day, more than nothing. */
const DAY_MINUTES = 24 * 60;

const timeOf = (how: unknown, value: unknown): SaidTime => {
  const minutes = wholeIn(value, 1, DAY_MINUTES - 1);
  if (minutes === undefined) {
    return { how: 'other' };
  }
  if (how === 'later' || how === 'longer') {
    return { how: 'shift', minutes };
  }
  if (how === 'earlier' || how === 'shorter') {
    return { how: 'shift', minutes: -minutes };
  }
  return how === 'length' ? { how: 'length', minutes } : { how: 'other' };
};

/** The teacher's second answer, held to what it may say. Undefined for one that is no answer. */
export const saidOf = (answer: unknown): Said | undefined => {
  if (!isRecord(answer)) {
    return undefined;
  }
  const named = Array.isArray(answer['except']) ? answer['except'] : [];
  return {
    day: dayOf(answer),
    end: timeOf(answer['end'], answer['endMinutes']),
    except: WEEKDAY_CODES.filter((code) => named.includes(code)),
    last: lastOf(answer),
    noAlert: answer['noAlert'] === true,
    start: timeOf(answer['start'], answer['startMinutes']),
  };
};

const two = (value: number): string => String(value).padStart(2, '0');

/** The day as the tuned model is to write it, or undefined where it is written whole. */
const writtenDay = (day: SaidDay | SaidLast): string | undefined => {
  if (day.how === 'number') {
    if (day.month === undefined) {
      return two(day.dayOfMonth);
    }
    return day.year === undefined ? `${two(day.month)}-${two(day.dayOfMonth)}` : undefined;
  }
  if (day.how === 'weekday') {
    return day.weekday;
  }
  if (day.how === 'stretch') {
    return `draft${day.amount < 0 ? '-' : '+'}${String(Math.abs(day.amount))}${day.unit}`;
  }
  return day.how === 'offset' ? `+${String(day.amount)}${day.unit}` : undefined;
};

/** What a first day written as said is, for the count of the data. */
const formOf = (day: SaidDay, written: string): SaidForm => {
  if (day.how === 'offset' || day.how === 'stretch' || day.how === 'weekday') {
    return day.how;
  }
  return written.includes('-') ? 'monthDay' : 'day';
};

/** Whether what was said fits the date the teacher gave: the same day, and month where one was said. */
const fitsDate = (
  day: SaidDay,
  written: string,
  {
    clock,
    date,
    draftDate,
    draftTimes,
    entryDate,
    referenceDate,
    startTime,
  }: AsSaidContext & { readonly date: string; readonly startTime: unknown },
): boolean => {
  const given = Temporal.PlainDate.from(date);
  if (day.how === 'weekday') {
    // Written as said only on its own weekday: any other is one of the days the prompt lists.
    const worksOut = worked(
      { date: written, ...(startTime === undefined ? {} : { startTime }) },
      { clock, draftDate, draftStart: draftTimes?.startTime, referenceDate },
    );
    return (
      Temporal.PlainDate.from(referenceDate).dayOfWeek === given.dayOfWeek &&
      isRecord(worksOut) &&
      worksOut['date'] === date
    );
  }
  if (day.how === 'number') {
    return given.day === day.dayOfMonth && (day.month === undefined || given.month === day.month);
  }
  // An amount is exact: the code's sum is the teacher's date, or the amount is not what set it.
  return (
    saidDate(written, { entry: entryDate ?? draftDate, from: referenceDate, near: draftDate }) ===
    date
  );
};

interface AsSaidContext {
  /** `HH:MM`, the time of day the teacher was told the words are said at. */
  readonly clock?: string | undefined;
  readonly draftDate?: string | undefined;
  /** The times of the draft a later turn changes; none where it is all day. */
  readonly draftTimes?: { readonly endTime: string; readonly startTime: string } | undefined;
  /**
   * The day a stretch said of the entry counts from, where it is not the
   * draft's own: the entry a copy was made of, while the copy waits on
   * today (`TurnDraft.entryDate`).
   */
  readonly entryDate?: string | undefined;
  readonly referenceDate: string;
}

interface LastDayContext extends AsSaidContext {
  /** The teacher's first day; none where its answer names no day. */
  readonly teacherDate: string | undefined;
  /** The teacher's last day. */
  readonly teacherLast: string;
}

const realDate = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    ? saidDate(value, { from: value })
    : undefined;

/**
 * The repeat with the ruled-out days beside the rule they are taken
 * from: the teacher's days and the ruled-out ones together are the rule
 * as said ("weekdays" for Monday to Thursday with Friday ruled out), all
 * seven are "daily". Undefined where the teacher's rule has no weekdays
 * to go by.
 */
const repeatAsSaid = (
  repeat: Readonly<Record<string, unknown>>,
  except: ReadonlyArray<WeekdayCode>,
): Record<string, unknown> | undefined => {
  const listed = Array.isArray(repeat['byDay']) ? repeat['byDay'].map(String) : [];
  const plain = listed.every((day) => WEEKDAY_CODES.some((code) => code === day));
  if (!plain || (repeat['freq'] !== 'weekly' && repeat['freq'] !== 'daily')) {
    return undefined;
  }
  if (repeat['freq'] === 'weekly' && listed.length === 0) {
    return undefined;
  }
  const said = WEEKDAY_CODES.filter(
    (code) => repeat['freq'] === 'daily' || listed.includes(code) || except.includes(code),
  );
  const { byDay: _days, ...rest } = repeat;
  return said.length === WEEKDAY_CODES.length
    ? { ...rest, except, freq: 'daily' }
    : { ...rest, byDay: said, except, freq: 'weekly' };
};

/** What `asSaid` changed, for a count of the data. */
export type SaidForm =
  | 'day'
  | 'except'
  | 'lastDay'
  | 'lastLength'
  | 'lastMonthDay'
  | 'length'
  | 'monthDay'
  | 'noAlert'
  | 'noDay'
  | 'offset'
  | 'shift'
  | 'stretch'
  | 'weekday';

/**
 * The notifications as said: none where the words ask for none (an
 * empty list, which a first phrase keeps: `tunedAnswer`), and no empty
 * list where they do not; a teacher writes one for words that say
 * nothing about notifications, and the code would read it as "none".
 * A list the teacher filled stays.
 */
const remindersAsSaid = (
  answer: Readonly<Record<string, unknown>>,
  said: Said | undefined,
): { readonly answer: Record<string, unknown>; readonly noAlert: boolean } => {
  const { reminders } = answer;
  const empty = reminders === undefined || (Array.isArray(reminders) && reminders.length === 0);
  if (!empty) {
    return { answer: { ...answer }, noAlert: false };
  }
  const { reminders: _none, ...rest } = answer;
  return said?.noAlert === true
    ? { answer: { ...rest, reminders: [] }, noAlert: true }
    : { answer: rest, noAlert: false };
};

const clockMinutes = (value: unknown): number | undefined => {
  const match = typeof value === 'string' ? /^(\d{2}):(\d{2})$/u.exec(value) : null;
  return match === null ? undefined : Number(match[1]) * 60 + Number(match[2]);
};

const sameClock = (a: number, b: number): boolean =>
  (((a - b) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES === 0;

/**
 * The times written as said where the second answer fits the first: a
 * start moved by the amount said is the draft's start moved by it (and
 * an end that moved with it is written the same way); an end as a length
 * is that long after the teacher's start; an end moved by an amount, the
 * start kept, is the draft's end moved by it. A start moved past
 * midnight stays a clock time: its day is the teacher's.
 */
const timesAsSaid = (
  answer: Readonly<Record<string, unknown>>,
  said: Said,
  draft: AsSaidContext['draftTimes'],
): { readonly forms: ReadonlyArray<SaidForm>; readonly times: Record<string, string> } => {
  const start = clockMinutes(answer['startTime']);
  const end = clockMinutes(answer['endTime']);
  const draftStart = clockMinutes(draft?.startTime);
  const draftEnd = clockMinutes(draft?.endTime);
  const times: Record<string, string> = {};
  const forms: Array<SaidForm> = [];
  if (said.start?.how === 'shift' && start !== undefined && draftStart !== undefined) {
    const moved = draftStart + said.start.minutes;
    if (moved >= 0 && moved < DAY_MINUTES && moved === start) {
      const written = writtenAmount(said.start.minutes, { shift: true });
      times['startTime'] = written;
      if (
        end !== undefined &&
        draftEnd !== undefined &&
        sameClock(draftEnd + said.start.minutes, end)
      ) {
        times['endTime'] = written;
      }
      forms.push('shift');
    }
  }
  if (said.end?.how === 'length' && start !== undefined && end !== undefined) {
    if (sameClock(start + said.end.minutes, end)) {
      times['endTime'] = writtenAmount(said.end.minutes, { shift: false });
      forms.push('length');
    }
  } else if (
    said.end?.how === 'shift' &&
    end !== undefined &&
    draftEnd !== undefined &&
    start === draftStart &&
    sameClock(draftEnd + said.end.minutes, end)
  ) {
    times['endTime'] = writtenAmount(said.end.minutes, { shift: true });
    forms.push('shift');
  }
  return { forms: [...new Set(forms)], times };
};

const daysBetween = (first: string, last: string): number =>
  Temporal.PlainDate.from(first).until(Temporal.PlainDate.from(last)).days;

/** The first day the code has for an answer: its day worked out, the draft's or today where it names none. */
const startsOn = (
  written: Readonly<Record<string, unknown>>,
  { clock, draftDate, draftTimes, entryDate, referenceDate }: AsSaidContext,
): string => {
  // As `worked` has it: a weekday said on its own weekday moves on once its start has passed.
  const day = worked(
    { date: written['date'], startTime: written['startTime'] },
    { clock, draftDate, draftStart: draftTimes?.startTime, entryDate, referenceDate },
  );
  const date = isRecord(day) ? day['date'] : undefined;
  return realDate(date) ?? draftDate ?? referenceDate;
};

/**
 * The last day of several as said, where the code comes to as many days
 * as the teacher did: a day said by its number is that number ("09",
 * "03-14": the next such day on or after the first day, as `worked` in
 * `said.ts` counts it), and one said as a length is the teacher's count
 * of days after the first ("+2d"), so neither needs a year or a month
 * worked out by the model. `written` is the answer with its first day
 * already as it will be learned: the first day here is the one the code
 * will have, also where it puts a date ahead that the teacher left
 * behind. Undefined where the teacher's last day stays a whole date:
 * said another way, with its year, or a day the code would not come to.
 */
const lastDayAsSaid = (
  written: Readonly<Record<string, unknown>>,
  last: SaidLast | undefined,
  context: LastDayContext,
): string | undefined => {
  if (last === undefined) {
    return undefined;
  }
  const { draftDate, referenceDate, teacherDate, teacherLast } = context;
  const days = daysBetween(teacherDate ?? draftDate ?? referenceDate, teacherLast);
  if (days < 1) {
    return undefined;
  }
  const said = last.how === 'length' ? `+${String(days)}d` : writtenDay(last);
  if (said === undefined) {
    return undefined;
  }
  const starts = startsOn(written, context);
  const ends = saidDate(said, { from: starts, near: starts });
  return ends !== undefined && daysBetween(starts, ends) === days ? said : undefined;
};

/** The most days a last day said by its weekday lies after the first: within the week. */
const WEEKDAY_SPAN = 6;

/**
 * The last day of a span whose first day is written as a weekday code
 * ("Conference Thursday to Saturday" said on a Thursday), as a count of
 * days after the first ("+2d"): the code moves a week on by the clock,
 * which the prompt never shows, so a last day said by its weekday and
 * written whole would be this Saturday at one time of day and next
 * Saturday at another. The count moves with the first day. Only for a
 * last day that may be such a weekday: said another way than a date or
 * a length, within the week. One said by its date ("to the 30th") stays
 * where it is whatever the clock, so whole is right for it. Undefined
 * where the first day is not a code or the count would not come to the
 * teacher's last day.
 */
const lastCounted = (
  written: Readonly<Record<string, unknown>>,
  last: SaidLast | undefined,
  { teacherDate, teacherLast }: { readonly teacherDate: string; readonly teacherLast: string },
  context: AsSaidContext,
): string | undefined => {
  const days = daysBetween(teacherDate, teacherLast);
  if (!writesWeekday(written['date']) || last?.how !== 'other' || days < 1 || days > WEEKDAY_SPAN) {
    return undefined;
  }
  const counted = `+${String(days)}d`;
  const starts = startsOn(written, context);
  return starts === teacherDate && saidDate(counted, { from: starts, near: starts }) === teacherLast
    ? counted
    : undefined;
};

/**
 * The answer's days as said: the first by its number or an amount where
 * that fits the teacher's date, and none where no day was said and the
 * teacher's is the one the code takes (today, or the draft's); then the
 * last day of several. A last day left whole stands where the teacher
 * put it, so where the code would start on another day than the teacher
 * did (a date it left behind), the first day stays whole beside it.
 */
const daysAsSaid = (
  answer: Readonly<Record<string, unknown>>,
  said: Said,
  context: AsSaidContext,
): { readonly answer: Record<string, unknown>; readonly forms: ReadonlyArray<SaidForm> } => {
  const date = realDate(answer['date']);
  const forms: Array<SaidForm> = [];
  let first: Record<string, unknown> = { ...answer };
  const written = writtenDay(said.day);
  if (
    date !== undefined &&
    written !== undefined &&
    fitsDate(said.day, written, { ...context, date, startTime: answer['startTime'] })
  ) {
    first = { ...first, date: written };
    forms.push(formOf(said.day, written));
  }
  if (
    said.day.how === 'none' &&
    date !== undefined &&
    date === (context.draftDate ?? context.referenceDate)
  ) {
    const { date: _unsaid, ...undated } = first;
    first = undated;
    forms.push('noDay');
  }
  const teacherLast = realDate(answer['endDate']);
  if (teacherLast === undefined) {
    return { answer: first, forms };
  }
  const last = lastDayAsSaid(first, said.last, { ...context, teacherDate: date, teacherLast });
  if (last !== undefined) {
    const form = last.startsWith('+')
      ? 'lastLength'
      : last.includes('-')
        ? 'lastMonthDay'
        : 'lastDay';
    return { answer: { ...first, endDate: last }, forms: [...forms, form] };
  }
  const counted =
    date === undefined
      ? undefined
      : lastCounted(first, said.last, { teacherDate: date, teacherLast }, context);
  if (counted !== undefined) {
    return { answer: { ...first, endDate: counted }, forms: [...forms, 'lastLength'] };
  }
  return date !== undefined && startsOn(first, context) !== date
    ? { answer: { ...answer }, forms: [] }
    : { answer: first, forms };
};

/**
 * The teacher's answer with its day, its last day, its times and its
 * repeat written as said, where the second answer fits the first, and
 * what was rewritten.
 * An answer the second one does not fit is returned as it is: a whole
 * date or a clock time the teacher worked out stays one.
 */
export const asSaid = (
  answer: Readonly<Record<string, unknown>>,
  said: Said | undefined,
  context: AsSaidContext,
): { readonly answer: Record<string, unknown>; readonly forms: ReadonlyArray<SaidForm> } => {
  const alerts = remindersAsSaid(answer, said);
  if (said === undefined) {
    return { answer: alerts.answer, forms: [] };
  }
  const days = daysAsSaid(alerts.answer, said, context);
  const forms: Array<SaidForm> = [...(alerts.noAlert ? (['noAlert'] as const) : []), ...days.forms];
  let rewritten: Record<string, unknown> = days.answer;
  const timed = timesAsSaid(answer, said, context.draftTimes);
  rewritten = { ...rewritten, ...timed.times };
  forms.push(...timed.forms);
  const { repeat } = answer;
  if (said.except.length > 0 && isRecord(repeat)) {
    const rule = repeatAsSaid(repeat, said.except);
    if (rule !== undefined) {
      rewritten = { ...rewritten, repeat: rule };
      forms.push('except');
    }
  }
  return { answer: rewritten, forms };
};
