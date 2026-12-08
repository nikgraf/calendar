import { searchWords, Temporal, validateEventDraft } from '@calendar/core';
import {
  CAPTURE_TEXT_MARKER,
  MAX_CAPTURE_EVENTS,
  orderedCaptureDrafts,
  PAST_GRACE_DAYS,
  resolveUnstatedYear,
} from './capture.ts';
import type { QuickAddPrefill } from './normalizeQuickAdd.ts';
import { saidDate, worked, workedTimes } from './said.ts';
import { upcomingDays } from './shared.ts';
import { answerResult } from './tunedResult.ts';

/**
 * Capture on the Assistant's own model: the same model as the Assistant
 * (`tuned.ts`), told the job by the prompt's first line. The prompt is
 * that line, the days and the text; the answer is every event the text
 * holds, each written as the Assistant writes a draft (short, in one
 * order, its day as the text gives it: `said.ts` works out the year of
 * "14 March"). The code after that reads each event as a first phrase's
 * answer (`answerResult`) and holds it to the text: an event without a
 * day is none, and a place is kept only where the text has its words.
 * The prompt's bytes are the ones the model was trained on: a change here
 * needs a model trained again.
 */

export const TUNED_CAPTURE_LINE = 'Events from a text as JSON.';

/**
 * Characters of text the prompt holds. A row the model is trained on ends
 * with its answer and is cut at a length (`train/lora.yaml`), so the text
 * a prompt may hold is the text the training rows held: the same on both
 * platforms, whatever the context a runtime has. The notes keep more of
 * the text than this (`captureNotes`).
 */
export const TUNED_CAPTURE_TEXT_CHARS = 4000;

export const buildTunedCapturePrompt = ({
  referenceDate,
  text,
}: {
  /** `YYYY-MM-DD` — "today" from the user's point of view. */
  readonly referenceDate: string;
  /** The text as `prepareCaptureText` leaves it. */
  readonly text: string;
}): string =>
  [
    TUNED_CAPTURE_LINE,
    `Days: ${upcomingDays(referenceDate)}`,
    `${CAPTURE_TEXT_MARKER}${text}`,
  ].join('\n');

/** The order an event is written in: the Assistant's draft order, the parts a capture has. */
const CAPTURE_ORDER = ['title', 'date', 'endDate', 'startTime', 'endTime', 'location'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** The events of an answer; undefined for an answer that lists none at all. */
const eventsOf = (answer: unknown): ReadonlyArray<unknown> | undefined =>
  isRecord(answer) && Array.isArray(answer['events']) ? answer['events'] : undefined;

/**
 * A capture answer as the tuned model is trained to write it: each event
 * with the parts it has, in one order, empty ones left out, and no more
 * events than a capture makes. Undefined for an answer that lists none
 * at all.
 */
export const tunedCaptureAnswer = (
  answer: unknown,
): { readonly events: ReadonlyArray<Record<string, unknown>> } | undefined => {
  const events = eventsOf(answer);
  return events === undefined
    ? undefined
    : {
        events: events
          .filter(isRecord)
          .slice(0, MAX_CAPTURE_EVENTS)
          .map((event) =>
            Object.fromEntries(
              CAPTURE_ORDER.flatMap((key) => (isBlank(event[key]) ? [] : [[key, event[key]]])),
            ),
          ),
      };
};

const WHOLE_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MONTH_DAY = /^\d{1,2}-\d{1,2}$/u;

/**
 * The day an event is on, from how the answer wrote it. A month and day
 * ("03-14") is the next one counted from a month back, so a mail about
 * last week stays in this year; a whole date the text does not give the
 * year of is held to the same rule (`resolveUnstatedYear`); a day of the
 * month or an amount ("14", "+2w") counts from today. Undefined for
 * anything else: an event without a day is none.
 */
export const capturedDay = (
  value: unknown,
  { referenceDate, sourceText }: { readonly referenceDate: string; readonly sourceText: string },
): string | undefined => {
  const written =
    typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (MONTH_DAY.test(written)) {
    const from = Temporal.PlainDate.from(referenceDate)
      .subtract({ days: PAST_GRACE_DAYS })
      .toString();
    return saidDate(written, { from });
  }
  const day = saidDate(written, { from: referenceDate });
  return day !== undefined && WHOLE_DATE.test(written)
    ? resolveUnstatedYear(day, { referenceDate, sourceText })
    : day;
};

/**
 * A whole last day moved by the years its event's first day was moved
 * (`resolveUnstatedYear`), so a span keeps its days; anything else as
 * written.
 */
const lastDayAlong = (
  value: unknown,
  { first, written }: { readonly first: string; readonly written: unknown },
): unknown => {
  if (
    typeof value !== 'string' ||
    typeof written !== 'string' ||
    !WHOLE_DATE.test(value.trim()) ||
    !WHOLE_DATE.test(written.trim())
  ) {
    return value;
  }
  const years = Temporal.PlainDate.from(first).year - Number(written.trim().slice(0, 4));
  try {
    return years === 0
      ? value
      : Temporal.PlainDate.from(value.trim(), { overflow: 'reject' }).add({ years }).toString();
  } catch {
    return value;
  }
};

/** `place` when the text has every word of it, however they are written there. */
const placeInText = (place: string | undefined, words: ReadonlySet<string>): string | undefined => {
  const own = place === undefined ? [] : searchWords(place);
  return own.length > 0 && own.every((word) => words.has(word)) ? place : undefined;
};

/** One event of the answer as an editor prefill; undefined for one that cannot be put in a calendar. */
const capturedDraft = (
  event: unknown,
  {
    referenceDate,
    sourceText,
    timeZone,
    words,
  }: {
    readonly referenceDate: string;
    readonly sourceText: string;
    readonly timeZone: string;
    readonly words: ReadonlySet<string>;
  },
): QuickAddPrefill | undefined => {
  if (!isRecord(event)) {
    return undefined;
  }
  const date = capturedDay(event['date'], { referenceDate, sourceText });
  if (date === undefined) {
    return undefined;
  }
  // Only what a capture writes is read: a kind, a repeat or a guest some answer holds is not.
  const written = Object.fromEntries(
    CAPTURE_ORDER.flatMap((key) => (isBlank(event[key]) ? [] : [[key, event[key]]])),
  );
  const endDate = lastDayAlong(written['endDate'], { first: date, written: event['date'] });
  const day = workedTimes(
    worked({ ...written, date, ...(endDate === undefined ? {} : { endDate }) }, { referenceDate }),
    { draft: undefined },
  );
  if (!isRecord(day)) {
    return undefined;
  }
  // `day` holds a length said for the end too (`workedTimes`), which the result ends by.
  const result = answerResult(day, { draft: undefined, referenceDate });
  if (result.kind !== 'parsed') {
    return undefined;
  }
  const { location: place, ...prefill } = result.prefill;
  const location = placeInText(place, words);
  const draft = { ...prefill, ...(location === undefined ? {} : { location }) };
  const invalid = validateEventDraft(
    { ...draft, calendarKey: 'placeholder:placeholder' },
    timeZone,
  );
  return invalid === null ? draft : undefined;
};

/**
 * The tuned model's capture answer as the editor's drafts: every event
 * that has a title and a day, each read as a first phrase's answer, with
 * a place only where the text has its words; then without duplicates, in
 * order and no more than a capture makes (`orderedCaptureDrafts`).
 * Undefined for an answer that lists no events at all, which is no
 * reading; an empty list is a text without events.
 */
export const tunedCaptureDrafts = (
  answer: unknown,
  {
    referenceDate,
    sourceText,
    timeZone,
  }: {
    readonly referenceDate: string;
    /** The text the model was given: what a year and a place are held to. */
    readonly sourceText: string;
    readonly timeZone: string;
  },
): ReadonlyArray<QuickAddPrefill> | undefined => {
  const events = eventsOf(answer);
  if (events === undefined) {
    return undefined;
  }
  const words = new Set(searchWords(sourceText));
  return orderedCaptureDrafts(
    events.flatMap((event) => {
      const draft = capturedDraft(event, { referenceDate, sourceText, timeZone, words });
      return draft === undefined ? [] : [draft];
    }),
  );
};
