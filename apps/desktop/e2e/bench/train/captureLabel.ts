import {
  buildTunedCapturePrompt,
  CAPTURE_TEXT_MARKER,
  capturedDay,
  saidDate,
  textGivesYear,
  tunedCaptureAnswer,
  tunedCaptureDrafts,
} from '@calendar/ai';
import { lastUpcomingDay, upcomingDays } from '@calendar/ai/shared';
import { Temporal } from '@calendar/core';
import type { TunedExample } from '../tuned.ts';

/**
 * Capture as the teacher is asked it: the job spelled out (the tuned
 * prompt only names it, `buildTunedCapturePrompt`), today and the days
 * after it, and the text. The teacher answers in the short form the
 * Assistant's model writes, its days as whole dates: the export writes
 * them as the text says them (`capturedLabel`), so the model learns to
 * copy a day, never to work out its year.
 *
 * The readings it states (what is an event, a moved one, a span, a trip,
 * a show's start) are the bench's: `capture/` holds a case for each.
 */
const JOB = [
  'You read a text a person pasted or shared with their calendar app: a mail, a chat, a',
  'booking, or what text recognition read off a poster or a screenshot (its lines broken where',
  'the picture broke them, with stray words from the screen around them). You list the events',
  'they would put in their calendar from it, as one JSON object: {"events":[…]}, each event',
  'with these fields, in this order, each one only when the text gives it:',
  '',
  '- title: what the event is, short, in the language of the text, as the text names it',
  '  ("Dinner at Lea\'s", "Elternabend", "OS 211 Vienna → Berlin"). No day, time or place',
  '  unless they are part of its name.',
  '- date: its day, YYYY-MM-DD. Work out weekdays and words like "tomorrow" from the days',
  '  listed; a day written without its year is the next such day, or one in the last few weeks',
  '  where the text speaks of it as coming.',
  '- endDate: its last day, YYYY-MM-DD, only for one thing over several days.',
  '- startTime: when it starts, HH:MM on a 24-hour clock ("7:30 pm" is 19:30). Left out for',
  '  an event that has no time: then it is all day.',
  '- endTime: when it ends, HH:MM, only when the text says when it ends or how long it lasts.',
  '- location: where the person goes, as the text writes it: a venue, an address, a room.',
  '  None for a meeting held online (a video call, Teams, Zoom), and none for a place said from',
  '  the writer\'s side ("bei uns", "at mine"): in the reader\'s calendar it would name their own.',
  '',
  'What is an event: an appointment, a meeting, a party, a show, a course date, a trip, a stay,',
  'holidays, and a deadline the text sets the person themselves (to hand something in, to pay) —',
  'that one all day unless the text gives its time. A single time proposed to the person ("can we',
  'move it to Thursday at 2?") is an event at that time. What is not: opening hours, the day an',
  'order was placed or a mail was sent, a delivery estimate, the last day to cancel a booking, a',
  'date a poster or a programme sets for others (sellers signing up, performers entering),',
  'something that already happened and is only mentioned, a choice of times nobody has picked',
  'yet, and something called off ("training is cancelled").',
  '',
  'An event that moved is listed once, on its new day and time. One thing over several days (a',
  'stay from check-in to check-out, holidays, a ski week, a festival) is one event from its first',
  'day to its last, all day. One thing on several separate days (course evenings, two',
  'performances, the way out and back) is one event for each day. A show starts when the',
  'programme starts, not when the doors open. A flight or a train starts at departure, ends at',
  'arrival, and is at the place it departs from. A reply that quotes an earlier mail: only what',
  'the reply settles.',
  '',
  'A schedule (a conference, a festival, fixtures, a programme): every row with a time is an',
  'event, a talk, a set, a match, a break, a meal or a check-in alike, each on its day at its',
  'start; the conference or the festival itself is none beside its rows. Its title is the',
  "row's own, without the speaker unless the row is only a name (a band, a film, a match's two",
  'teams). Its location is the room, hall or stage the row names, else the venue the text names',
  'for the whole schedule. Its endTime only where the row says when it ends or how long it',
  'lasts: the app ends a row where the next one starts. Two rows at one time (two rooms) are two',
  'events. A day that names nothing yet ("Schedule coming soon") is none.',
  '',
  'A long text or a schedule comes in pieces. A piece after the first starts with the',
  'text\'s first lines, then a line "…", then the day heading its rows fall under (after the',
  'last dated heading, where it names its day without a date: "Day 2"): list the events of',
  "the piece's own rows only; the lines before them say its title, place, year and day.",
  '',
  'At most 16 events. A text with no event in it is {"events":[]}. Answer with the JSON object',
  'only.',
].join('\n');

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export const buildCaptureLabelPrompt = ({
  referenceDate,
  text,
}: {
  /** `YYYY-MM-DD`: the day the text is read on. */
  readonly referenceDate: string;
  /** The text as `prepareCaptureText` leaves it. */
  readonly text: string;
}): string => {
  const weekday = WEEKDAYS[Temporal.PlainDate.from(referenceDate).dayOfWeek - 1];
  return [
    JOB,
    '',
    `Today is ${weekday}, ${referenceDate}.`,
    `Days: ${upcomingDays(referenceDate)}`,
    `${CAPTURE_TEXT_MARKER}${text}`,
  ].join('\n');
};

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
