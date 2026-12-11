import {
  buildTunedCapturePrompt,
  capturedDay,
  saidDate,
  textGivesYear,
  tunedCaptureAnswer,
  tunedCaptureDrafts,
} from '@calendar/ai';
import { lastUpcomingDay } from '@calendar/ai/shared';
import type { TunedExample } from '../tuned.ts';

/**
 * The teacher's capture answers as training rows. The teacher is asked
 * the general capture prompt (`buildGeneralCapturePrompt` in
 * `@calendar/ai`) and answers with whole dates: the export writes each
 * day as the text says it (`capturedLabel`), so the model learns to copy
 * a day, never to work out its year.
 */
const WHOLE = /^\d{4}-\d{2}-\d{2}$/u;
const CLOCK = /^\d{2}:\d{2}$/u;

/** Whether the day of the month stands in the text as a number of its own ("15", "15.", "15th"). */
const dayInText = (day: string, text: string): boolean => {
  const number = Number(day.slice(8));
  return new RegExp(`(?<!\\d)0?${String(number)}(?!\\d)`, 'u').test(text);
};

/**
 * A day as the model writes it: whole where it is one of the days the
 * prompt lists or the text gives its year (`textGivesYear`, as the app
 * reads a whole day), else its month and day — but
 * only where that reads back as the same day (`read`), and, for a first
 * day (`numbered`), where the text has the day's number at all: a day it
 * counts to ("in three weeks") is left to no label. Undefined for a day
 * no label can hold.
 */
const saidDay = (
  day: unknown,
  {
    numbered,
    read,
    referenceDate,
    text,
  }: {
    readonly numbered: boolean;
    readonly read: (written: string) => string | undefined;
    readonly referenceDate: string;
    readonly text: string;
  },
): string | undefined => {
  if (typeof day !== 'string' || !WHOLE.test(day) || saidDate(day, { from: day }) !== day) {
    return undefined;
  }
  const listed = day >= referenceDate && day <= lastUpcomingDay(referenceDate);
  if (listed || textGivesYear(day, text)) {
    return day;
  }
  const monthDay = day.slice(5);
  return read(monthDay) === day && (!numbered || dayInText(day, text)) ? monthDay : undefined;
};

/** The drafts the app makes of two answers come out the same, part by part (`captureVoteKey`). */
const readsAlike = (
  one: unknown,
  other: unknown,
  context: { readonly referenceDate: string; readonly text: string },
): boolean =>
  JSON.stringify(captureVoteKey(one, context)) === JSON.stringify(captureVoteKey(other, context));

/**
 * Whether an event's last day goes without saying: the app makes the
 * same draft without it, as of a night's end before its start
 * (`timesOf`, a night of 12 hours at most), so a label leaves it out. A
 * longer night keeps it: without it the app would end the event an hour
 * after its start.
 */
const lastDayImplied = (
  event: Readonly<Record<string, unknown>>,
  context: { readonly referenceDate: string; readonly text: string },
): boolean => {
  const { endDate: _last, ...withoutLast } = event;
  return readsAlike({ events: [withoutLast] }, { events: [event] }, context);
};

/**
 * The teacher's capture answer as a training label: the short form
 * (`tunedCaptureAnswer`), each day written as the text says it
 * (`saidDay`), a time only as a clock time. Undefined for an answer no
 * label can be made of: no events list, or an event whose day or time
 * cannot be written so that the app reads it back the same.
 */
export const capturedLabel = (
  answer: unknown,
  { referenceDate, text }: { readonly referenceDate: string; readonly text: string },
): { readonly events: ReadonlyArray<Record<string, unknown>> } | undefined => {
  const short = tunedCaptureAnswer(answer);
  if (short === undefined) {
    return undefined;
  }
  const events: Array<Record<string, unknown>> = [];
  for (const event of short.events) {
    const first = event['date'];
    const date = saidDay(first, {
      numbered: true,
      read: (written) => capturedDay(written, { referenceDate, sourceText: text }),
      referenceDate,
      text,
    });
    const last =
      event['endDate'] === undefined || lastDayImplied(event, { referenceDate, text })
        ? undefined
        : event['endDate'];
    const endDate =
      last === undefined || typeof first !== 'string'
        ? undefined
        : saidDay(last, {
            numbered: false,
            read: (written) => saidDate(written, { from: first, near: first }),
            referenceDate,
            text,
          });
    const times = [event['startTime'], event['endTime']].filter((time) => time !== undefined);
    if (
      typeof event['title'] !== 'string' ||
      date === undefined ||
      (last !== undefined && endDate === undefined) ||
      times.some((time) => typeof time !== 'string' || !CLOCK.test(time))
    ) {
      return undefined;
    }
    const { endDate: _written, ...rest } = event;
    events.push({ ...rest, date, ...(endDate === undefined ? {} : { endDate }) });
  }
  // The keys in the draft order again, the days in their places.
  return tunedCaptureAnswer({ events });
};

/** The zone a captured draft is checked in: the one the training data is written for. */
const TIME_ZONE = 'Europe/Vienna';

/**
 * What a teacher's answers to one text are compared on (`agreedAnswer`):
 * the drafts the app would make of each, part by part: how many, their
 * days, their times and their places. Titles are left out, since two
 * answers name the same event in other words.
 */
export const captureVoteKey = (
  answer: unknown,
  { referenceDate, text }: { readonly referenceDate: string; readonly text: string },
): Readonly<Record<string, unknown>> => {
  const drafts = tunedCaptureDrafts(answer, {
    referenceDate,
    sourceText: text,
    timeZone: TIME_ZONE,
  });
  return drafts === undefined
    ? { count: 'none' }
    : {
        count: drafts.length,
        days: drafts.map((draft) => [draft.date, draft.endDate ?? null]),
        places: drafts.map((draft) => draft.location ?? null),
        times: drafts.map((draft) => (draft.isAllDay ? null : [draft.startTime, draft.endTime])),
      };
};

/**
 * Whether a stored capture label still holds a prompt the app would ask
 * of its text (`capturePieces` of it): the piece at its index, or, for a
 * text labelled whole, the text itself where the app does not cut it. A
 * change to the cut leaves the others behind: `captureLabel` asks their
 * text again, and the export leaves them out.
 */
export const isCurrentLabel = (
  label: { readonly piece?: number | undefined; readonly text: string },
  pieces: ReadonlyArray<string>,
): boolean =>
  label.piece === undefined
    ? pieces.length === 1 && pieces[0] === label.text
    : pieces[label.piece] === label.text;

/**
 * A labelled text as a training row: the capture prompt the app sends,
 * and the teacher's answer written as the text says it (`capturedLabel`).
 * Undefined for an answer no label can be made of.
 */
export const captureExample = ({
  answer,
  referenceDate,
  text,
}: {
  readonly answer: unknown;
  readonly referenceDate: string;
  /** The text as the prompt holds it (`prepareCaptureText`). */
  readonly text: string;
}): TunedExample | undefined => {
  const label = capturedLabel(answer, { referenceDate, text });
  // The label must read back as the teacher's answer does, or it teaches another event.
  return label === undefined || !readsAlike(label, answer, { referenceDate, text })
    ? undefined
    : {
        messages: [
          { content: buildTunedCapturePrompt({ referenceDate, text }), role: 'user' },
          { content: JSON.stringify(label), role: 'assistant' },
        ],
      };
};
