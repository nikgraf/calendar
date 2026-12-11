import { Temporal } from '@calendar/core';
import { CAPTURE_TEXT_MARKER } from './capture.ts';
import { upcomingDays } from './shared.ts';

/**
 * Capture as a general model is asked it (the training data's teacher,
 * and a model server the user picked): the job spelled out (the tuned
 * prompt only names it, `buildTunedCapturePrompt`), today and the days
 * after it, and the text. The answer is the short form the Assistant's
 * model writes, its days as whole dates, which the app reads as it reads
 * the Assistant's (`tunedCaptureDrafts`); the training data writes them
 * as the text says them, so the model learns to copy a day, never to
 * work out its year.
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

export const buildGeneralCapturePrompt = ({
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
