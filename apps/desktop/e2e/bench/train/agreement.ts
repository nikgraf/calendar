import { Temporal } from '@calendar/core';
import {
  CAPTURE_TEXT_MARKER,
  type DraftTimes,
  LENGTH_KEY,
  TUNED_ASK_LINE,
  TUNED_CAPTURE_LINE,
  TUNED_FINDER_LINE,
  timesOf,
  tunedCaptureDrafts,
  worked,
  workedTimes,
} from '@calendar/ai';
import { TUNED_DRAFT_MARKER } from '../tuned.ts';

/**
 * How a trained model's answer to a held-back turn compares with the
 * answer it was to learn. Both are worked out first (`said.ts`), so a
 * day written "14" and the same day written whole agree, and a model
 * trained on whole dates can be held against one trained on days as
 * said. This says how well a model learned its teacher, not how well it
 * reads people: the bench does that.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A value with its keys in one order, so two answers can be compared as text. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(ordered);
  }
  return isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, ordered(value[key])]),
      )
    : value;
};

const textOf = (value: unknown): string => JSON.stringify(ordered(value)) ?? '';

/** A finder sentence's prompt (`tunedFinder.ts`): its answer has nothing to work out. */
export const isFinderPrompt = (prompt: string): boolean => prompt.startsWith(TUNED_FINDER_LINE);

/**
 * A question's prompt (`tunedAsk.ts`): it shows no today, and its answer
 * has nothing to work out, the code reads the days from the words.
 */
export const isAskPrompt = (prompt: string): boolean => prompt.startsWith(TUNED_ASK_LINE);

/** A capture prompt (`tunedCapture.ts`): its answer is a list of events, held as the app reads it. */
export const isCapturePrompt = (prompt: string): boolean => prompt.startsWith(TUNED_CAPTURE_LINE);

/**
 * A capture answer as the app reads it (`tunedCaptureDrafts`): the parts
 * of its drafts, each a list in the drafts' order, so two answers agree
 * on a part when every event does. An answer that is no list of events
 * stays as written.
 */
const capturedParts = (answer: unknown, prompt: string, referenceDate: string): unknown => {
  const at = prompt.indexOf(CAPTURE_TEXT_MARKER);
  const sourceText = at < 0 ? '' : prompt.slice(at + CAPTURE_TEXT_MARKER.length);
  const drafts = tunedCaptureDrafts(answer, {
    referenceDate,
    sourceText,
    timeZone: 'Europe/Vienna',
  });
  return drafts === undefined
    ? answer
    : {
        date: drafts.map((draft) => draft.date),
        endDate: drafts.map((draft) => draft.endDate ?? null),
        events: drafts.length,
        location: drafts.map((draft) => draft.location ?? null),
        times: drafts.map((draft) => (draft.isAllDay ? null : [draft.startTime, draft.endTime])),
        title: drafts.map((draft) => draft.title),
      };
};

/**
 * A draft prompt that lists the person's calendars or to-do lists
 * (`tuned.ts`, model v5): counted apart, since names in the prompt are
 * what a model may start writing into answers that say none.
 */
export const showsContainers = (prompt: string): boolean =>
  /\n(?:Calendars|Lists): \[/u.test(prompt);

/** The "today" a tuned prompt was written for, and the day and times of the draft it shows. */
export const promptDates = (
  prompt: string,
):
  | {
      readonly draftDate?: string;
      readonly draftTimes?: DraftTimes;
      readonly referenceDate: string;
    }
  | undefined => {
  const today = /(\d{4}-\d{2}-\d{2}) \(today\)/u.exec(prompt)?.[1];
  if (today === undefined) {
    return undefined;
  }
  const draftLine = prompt.split('\n').find((line) => line.startsWith(TUNED_DRAFT_MARKER));
  let draft: unknown;
  try {
    draft =
      draftLine === undefined ? undefined : JSON.parse(draftLine.slice(TUNED_DRAFT_MARKER.length));
  } catch {
    draft = undefined;
  }
  const draftDate =
    isRecord(draft) && typeof draft['date'] === 'string' ? draft['date'] : undefined;
  const startTime = isRecord(draft) ? draft['startTime'] : undefined;
  const endTime = isRecord(draft) ? draft['endTime'] : undefined;
  // The last day of several, which the prompt shows since model v3: the days an answer keeps.
  const last =
    isRecord(draft) && typeof draft['endDate'] === 'string' ? draft['endDate'] : undefined;
  const lastDay = last === undefined ? {} : { endDate: last };
  const draftTimes: DraftTimes | undefined =
    draftDate === undefined
      ? undefined
      : typeof startTime === 'string' && typeof endTime === 'string'
        ? { date: draftDate, ...lastDay, endTime, isAllDay: false, startTime }
        : { date: draftDate, ...lastDay, endTime: '00:00', isAllDay: true, startTime: '00:00' };
  return {
    ...(draftDate === undefined ? {} : { draftDate }),
    ...(draftTimes === undefined ? {} : { draftTimes }),
    referenceDate: today,
  };
};

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * A date written whole that the calendar has, as the app reads one
 * (`dateOf`): "2027-02-30" is written like a date and is none, and the
 * span arithmetic throws on it.
 */
const realDate = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !FULL_DATE.test(value)) {
    return undefined;
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    return undefined;
  }
};

/**
 * An answer worked out as the app does: its day and repeat, then its
 * times, the end as the app makes it (`timesOf`: its day too, a length
 * said kept), without the length's note. The last day is the one
 * `timesOf` comes to, all day and with times alike, as `answerResult`
 * takes it from there and nowhere else: an answer that leaves a draft's
 * last day unwritten and one that writes it back are the same draft.
 */
const workedOut = (
  answer: unknown,
  dates: NonNullable<ReturnType<typeof promptDates>>,
  clock: string | undefined,
): unknown => {
  const draftStart = dates.draftTimes?.isAllDay === false ? dates.draftTimes.startTime : undefined;
  const timed = workedTimes(worked(answer, { ...dates, clock, draftStart }), {
    draft: dates.draftTimes,
  });
  if (!isRecord(timed)) {
    return timed;
  }
  const { endDate: written, [LENGTH_KEY]: length, ...rest } = timed;
  const start = typeof rest['startTime'] === 'string' ? rest['startTime'] : undefined;
  const end = typeof rest['endTime'] === 'string' ? rest['endTime'] : undefined;
  const date =
    typeof rest['date'] === 'string' ? rest['date'] : (dates.draftDate ?? dates.referenceDate);
  const lastDay = realDate(written);
  // A day or a last day that is none stays as written, and so apart from every answer to learn:
  // the app would read past it, the model still wrote it.
  if (realDate(date) === undefined || (written !== undefined && lastDay === undefined)) {
    return written === undefined ? rest : { ...rest, endDate: written };
  }
  const times = timesOf(dates.draftTimes, {
    date,
    end,
    // A last day the answer wrote is the app's end day, as `answerResult` takes it.
    endDay: lastDay,
    length: typeof length === 'number' ? length : undefined,
    start,
  });
  // The end as the app makes it, where the answer gives one: a length said and a clock time that
  // only reads the same differ. An hour after a start alone, and an all-day's, are the form's.
  const ends = start !== undefined && (end !== undefined || length !== undefined);
  return {
    ...rest,
    ...(times.endDate === undefined ? {} : { endDate: times.endDate }),
    ...(ends ? { endTime: times.endTime } : {}),
  };
};

/** Where a worked-out date lies from the prompt's today. */
export type DateSpan = 'beyond' | 'listed' | 'none' | 'past';

const LISTED_DAYS = 14;

const spanOf = (date: unknown, referenceDate: string): DateSpan => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    return 'none';
  }
  let days: number;
  try {
    days = Temporal.PlainDate.from(referenceDate).until(Temporal.PlainDate.from(date)).days;
  } catch {
    return 'none';
  }
  if (days < 0) {
    return 'past';
  }
  return days < LISTED_DAYS ? 'listed' : 'beyond';
};

export interface RowAgreement {
  /** Each part either answer has, and whether the two agree on it once worked out. */
  readonly parts: Readonly<Record<string, boolean>>;
  /** The answers as written are the same. */
  readonly same: boolean;
  /** The answers worked out are the same. */
  readonly sameWorked: boolean;
  /** Where the day to learn lies. */
  readonly span: DateSpan;
  /** The answer to learn holds a part written as said: its day, its last day, a time or a repeat. */
  readonly writtenAsSaid: boolean;
}

/**
 * One held-back turn: the answer to learn against the answer given, both
 * worked out at the time of day the turn was said at (`clock`, which the
 * prompt never shows: a weekday code moves by it). Undefined for a prompt
 * that is none.
 */
export const rowAgreement = (
  prompt: string,
  want: unknown,
  got: unknown,
  clock?: string,
): RowAgreement | undefined => {
  const ask = isAskPrompt(prompt);
  const dates = promptDates(prompt);
  if (dates === undefined && !ask) {
    return undefined;
  }
  const capture = dates !== undefined && isCapturePrompt(prompt);
  const asWritten = ask || isFinderPrompt(prompt) || dates === undefined;
  const read = (answer: unknown): unknown =>
    asWritten
      ? answer
      : capture
        ? capturedParts(answer, prompt, dates.referenceDate)
        : workedOut(answer, dates, clock);
  const wanted = read(want);
  const given = read(got);
  const wantedParts = isRecord(wanted) ? wanted : {};
  const givenParts = isRecord(given) ? given : {};
  const parts = Object.fromEntries(
    [...new Set([...Object.keys(wantedParts), ...Object.keys(givenParts)])]
      .sort()
      .map((key) => [key, textOf(wantedParts[key]) === textOf(givenParts[key])]),
  );
  return {
    parts,
    same: textOf(want) === textOf(got),
    sameWorked: isRecord(given) && textOf(wanted) === textOf(given),
    span:
      dates === undefined || capture ? 'none' : spanOf(wantedParts['date'], dates.referenceDate),
    // A part it wrote that is another value once worked out, not one the working out added.
    writtenAsSaid:
      !capture &&
      isRecord(want) &&
      Object.keys(want).some(
        (key) => key in wantedParts && textOf(want[key]) !== textOf(wantedParts[key]),
      ),
  };
};

export interface AgreementTotals {
  readonly byPart: Readonly<Record<string, { readonly agree: number; readonly rows: number }>>;
  readonly bySpan: Readonly<Record<DateSpan, { readonly agree: number; readonly rows: number }>>;
  readonly rows: number;
  readonly same: number;
  readonly sameWorked: number;
  /** Among the rows whose answer to learn is written as said. */
  readonly writtenAsSaid: { readonly rows: number; readonly sameWorked: number };
}

/** The rows of a run, counted. `bySpan` counts agreement on the date alone. */
export const totalsOf = (rows: ReadonlyArray<RowAgreement>): AgreementTotals => {
  const byPart: Record<string, { agree: number; rows: number }> = {};
  const bySpan: Record<DateSpan, { agree: number; rows: number }> = {
    beyond: { agree: 0, rows: 0 },
    listed: { agree: 0, rows: 0 },
    none: { agree: 0, rows: 0 },
    past: { agree: 0, rows: 0 },
  };
  for (const row of rows) {
    for (const [part, agrees] of Object.entries(row.parts)) {
      const tally = (byPart[part] ??= { agree: 0, rows: 0 });
      tally.rows += 1;
      tally.agree += agrees ? 1 : 0;
    }
    bySpan[row.span].rows += 1;
    bySpan[row.span].agree += (row.parts['date'] ?? true) ? 1 : 0;
  }
  const asSaid = rows.filter((row) => row.writtenAsSaid);
  return {
    byPart,
    bySpan,
    rows: rows.length,
    same: rows.filter((row) => row.same).length,
    sameWorked: rows.filter((row) => row.sameWorked).length,
    writtenAsSaid: {
      rows: asSaid.length,
      sameWorked: asSaid.filter((row) => row.sameWorked).length,
    },
  };
};
