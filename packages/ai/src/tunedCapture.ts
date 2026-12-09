import { searchWords, Temporal, validateEventDraft } from '@calendar/core';
import {
  CAPTURE_TEXT_MARKER,
  MAX_ANSWER_EVENTS,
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
          .slice(0, MAX_ANSWER_EVENTS)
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

/** A draft read from an answer, and whether the answer said when it ends. */
interface CapturedEvent {
  readonly draft: QuickAddPrefill;
  readonly endSaid: boolean;
}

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
): CapturedEvent | undefined => {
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
  return invalid === null ? { draft, endSaid: written['endTime'] !== undefined } : undefined;
};

/** Minutes since midnight of `HH:MM`. */
const minutesOf = (time: string): number => {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return hour * 60 + minute;
};

/** Timed events on one day it takes to make the day a schedule's (`slotEnds`). */
const SCHEDULE_DAY_EVENTS = 3;
/** The furthest the next row may start for a row to end at it, in minutes. */
const SLOT_GAP_MINUTES = 120;

/**
 * Rows of a schedule end where the next one starts: on a day with three
 * or more timed events, an event whose answer said no end ends at the
 * next later start that day, when that is at most two hours on;
 * otherwise, and for the day's last, it keeps the hour after its start
 * the reading gave it. Two rows at one time (two rooms) both end at the
 * next later start. An event read from two pieces (the text's first
 * lines, which every piece carries) counts once.
 */
export const slotEnds = (events: ReadonlyArray<CapturedEvent>): ReadonlyArray<QuickAddPrefill> => {
  const timed = (event: CapturedEvent): boolean =>
    !event.draft.isAllDay && event.draft.endDate === undefined;
  const startsByDay = new Map<string, Array<number>>();
  const eventsByDay = new Map<string, Set<string>>();
  for (const event of events.filter(timed)) {
    const starts = startsByDay.get(event.draft.date) ?? [];
    starts.push(minutesOf(event.draft.startTime));
    startsByDay.set(event.draft.date, starts);
    const day = eventsByDay.get(event.draft.date) ?? new Set();
    day.add(`${event.draft.title.toLowerCase()}|${event.draft.startTime}`);
    eventsByDay.set(event.draft.date, day);
  }
  return events.map((event) => {
    const starts = startsByDay.get(event.draft.date) ?? [];
    const count = eventsByDay.get(event.draft.date)?.size ?? 0;
    if (event.endSaid || !timed(event) || count < SCHEDULE_DAY_EVENTS) {
      return event.draft;
    }
    const start = minutesOf(event.draft.startTime);
    const next = Math.min(...starts.filter((each) => each > start));
    if (!Number.isFinite(next) || next - start > SLOT_GAP_MINUTES) {
      return event.draft;
    }
    const endTime = `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`;
    return { ...event.draft, endTime };
  });
};

/** What the tuned model made of a text's pieces (`tunedPiecesReading`). */
export interface PiecesReading {
  /**
   * The text may hold more events than were kept: more were read than a
   * capture makes (`MAX_CAPTURE_EVENTS`, the latest left out), or an
   * answer listed as many as one lists (`MAX_ANSWER_EVENTS`), where the
   * model stops whether or not its piece held more.
   */
  readonly capped: boolean;
  /** The drafts, each once, in order, at most `MAX_CAPTURE_EVENTS`. */
  readonly drafts: ReadonlyArray<QuickAddPrefill>;
  /** How many of the answers were no reading of their piece: they list no events at all. */
  readonly unread: number;
}

type PieceReadings = ReadonlyArray<{
  readonly answer: unknown;
  /** The text the model was given: what a year and a place are held to. */
  readonly text: string;
}>;

/**
 * The tuned model's capture answers, one a piece of the text
 * (`capturePieces`), as the editor's drafts: every event that has a
 * title and a day, each read as a first phrase's answer, with a place
 * only where its piece has the words; a schedule's rows ended at the
 * next one (`slotEnds`); then without duplicates and in order
 * (`orderedCaptureDrafts`), no more than a capture makes. An answer that
 * lists no events at all is no reading of its piece. With what may be
 * missing: the cap's cut and the pieces not read.
 */
export const tunedPiecesReading = (
  readings: PieceReadings,
  { referenceDate, timeZone }: { readonly referenceDate: string; readonly timeZone: string },
): PiecesReading => {
  const read = readings.flatMap(({ answer, text }) => {
    const events = eventsOf(answer);
    if (events === undefined) {
      return [];
    }
    const words = new Set(searchWords(text));
    return [
      events.flatMap((event) => {
        const captured = capturedDraft(event, {
          referenceDate,
          sourceText: text,
          timeZone,
          words,
        });
        return captured === undefined ? [] : [captured];
      }),
    ];
  });
  const all = orderedCaptureDrafts(slotEnds(read.flat()));
  const full = readings.some(({ answer }) => (eventsOf(answer)?.length ?? 0) >= MAX_ANSWER_EVENTS);
  return {
    capped: full || all.length > MAX_CAPTURE_EVENTS,
    drafts: all.slice(0, MAX_CAPTURE_EVENTS),
    unread: readings.length - read.length,
  };
};

/**
 * The drafts of `tunedPiecesReading`; undefined when no piece was read.
 * An empty list is a text without events.
 */
export const tunedPiecesDrafts = (
  readings: PieceReadings,
  context: { readonly referenceDate: string; readonly timeZone: string },
): ReadonlyArray<QuickAddPrefill> | undefined => {
  const reading = tunedPiecesReading(readings, context);
  return reading.unread === readings.length ? undefined : reading.drafts;
};

/**
 * The tuned model's capture answer to one prompt as the editor's drafts
 * (`tunedPiecesDrafts`, of a text read whole). Undefined for an answer
 * that lists no events at all, which is no reading; an empty list is a
 * text without events.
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
): ReadonlyArray<QuickAddPrefill> | undefined =>
  tunedPiecesDrafts([{ answer, text: sourceText }], { referenceDate, timeZone });
