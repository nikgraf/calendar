import { Temporal } from '@calendar/core';
import {
  drawn,
  type Language,
  type Names,
  referenceDateOf,
  seeded,
  sortedKeys,
} from './phrases.ts';

/**
 * The texts capture is trained on: what the generator is asked to write
 * for each brief, and how its answer is read. As for the phrases, the
 * generator is shown no case of the capture bench, and a text that reads
 * like one is left out (`nearBench`, its words against each case's). A brief is a kind of text,
 * a language, a length and a round; each round of a kind draws other
 * names, another today and other things to cover, so no two batches ask
 * for the same texts.
 */

/** The kinds of text a person pastes, shares or photographs, as the generator is told them. */
const CAPTURE_SOURCES = {
  booking:
    'confirmations of a booking: a flight, a train or a coach, a hotel or a holiday flat, a table at a restaurant, an appointment at a doctor, a dentist, a hairdresser or a garage, tickets for a show or a match. With what such mails carry: booking numbers, prices, seats, rules for cancelling, the date the booking was made',
  chat: 'a few chat messages copied out of a messaging app between friends, family, neighbours or a team settling a plan, the names and times of the messages as the app copies them, some of it about other things; the plan may change on the way',
  invitation:
    'invitations by mail or message: a birthday, a wedding or its save-the-date, a dinner, a meeting or a workshop, a school, club or parish event, a farewell at work, an opening',
  letter:
    'letters and notices from a school, a kindergarten, a landlord or the house management, an authority, an insurance, a bank, an employer or a club: dates to keep, deadlines to meet, days something happens in the house, among the usual formal text',
  newsletter:
    'newsletters and announcement mails: a shop, a museum, a theatre, a sports club, a city, a software product. Some announce one or two events among offers and news, many announce none',
  none: 'texts that hold no event at all, though most have dates or times: an order confirmation, a receipt, a delivery notice, opening hours, a news snippet, a recipe, a chat about something already done, a mail about a payment already made, a newsletter with only offers',
  poster:
    'what text recognition reads off a photo of a poster, a flyer or a notice: a concert, a play, a reading, an exhibition, a flea market, a sports event, a course, a parish fair, a notice in a house (the water off, the lift serviced). Its lines broken where the poster broke them, big words first, a sponsor or a web address at the bottom',
  programme:
    'programmes and schedules with several dates: a course of evenings, a season of a choir or a club, a festival, a conference agenda, a school term with its days off, a training plan, a series of guided tours',
  reply:
    'replies in a mail thread: the new text on top, then the quoted earlier mail or mails ("On … wrote:", "Am … schrieb …:"), a signature with a phone number and an address, now and then a legal footer. The reply settles, moves or cancels what the quoted mail proposed',
  screenshot:
    'what text recognition reads off a screenshot of a phone or a computer: a calendar invitation, a ticket in a wallet, an event page, a booking app, a chat. The lines broken where the screen broke them, with the words of the screen around them (the time and the battery at the top, buttons like "Add to calendar", "Teilen", "Reply", tab names), and now and then a letter misread',
} as const;

/** How long the texts of a brief are, as the generator is told it, and how many it writes. */
const CAPTURE_LENGTHS = {
  long: {
    count: 4,
    text: 'long: 1,500 to 3,800 characters each, the events somewhere inside, among everything else such a text holds',
  },
  medium: { count: 10, text: 'of middle length: 500 to 1,500 characters each' },
  short: { count: 15, text: 'short: one to six lines, 80 to 500 characters each' },
} as const;

/**
 * Things a batch's texts cover between them, three drawn for each brief:
 * the ways a text gives a day and a time, and the things that are hard to
 * read right.
 */
const CAPTURE_TRAITS: ReadonlyArray<string> = [
  'one thing over several days: a stay, a trip, holidays, a festival, a course week',
  'an event moved to another day or time, the old day or time still mentioned',
  'a deadline: something to hand in, register for or pay by a day',
  'days said as weekdays, "tomorrow", "next Friday", "this Saturday", "übermorgen", "nächsten Dienstag"',
  'days counted from today: "in two weeks", "in drei Tagen"',
  'a date with its year, or one in the next year',
  'doors that open at another time than the show starts',
  'a length instead of an end time: "two hours", "90 Minuten"',
  'a link to a video call, with a meeting id',
  'several separate dates of one thing: course evenings, performances, the way out and back',
  'a day already past that is only mentioned, beside the one coming',
  'times written in many ways: "7.30pm", "19:30 Uhr", "halb acht", "ab 18h", "8-10"',
  'only days, no times at all',
  'an address with a floor or a room, or a venue with its hall',
  'a time someone only proposes, beside the one agreed',
  'an event that is called off, beside one that stays',
  'more events than usual, five to eight',
  'dates written as numbers: "14.3.", "03/14", "14/03/2027", "2027-03-14"',
];

/** The same for English only: how Americans write a date. */
const ENGLISH_TRAITS: ReadonlyArray<string> = [
  'dates the American way: the month first ("3/14", "March 14th") and a 12-hour clock',
];

export interface CaptureBrief {
  readonly language: Language;
  readonly length: keyof typeof CAPTURE_LENGTHS;
  readonly round: number;
  readonly source: keyof typeof CAPTURE_SOURCES;
}

/** How many times each kind of text, language and length is asked for. */
const CAPTURE_ROUNDS = 4;

/** Every kind of text, language, length and round once. */
export const CAPTURE_BRIEFS: ReadonlyArray<CaptureBrief> = Array.from(
  { length: CAPTURE_ROUNDS },
  (_, round) => round,
).flatMap((round) =>
  (['en', 'de'] as const).flatMap((language) =>
    sortedKeys(CAPTURE_LENGTHS).flatMap((length) =>
      sortedKeys(CAPTURE_SOURCES).map((source) => ({ language, length, round, source })),
    ),
  ),
);

/** How many texts a brief asks for. */
export const captureCount = (brief: Pick<CaptureBrief, 'length'>): number =>
  CAPTURE_LENGTHS[brief.length].count;

/** The "today" a brief's texts are written around and read on: apart from every other job's. */
export const captureDateOf = (briefIndex: number): string => referenceDateOf(90_000 + briefIndex);

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export const CAPTURE_GENERATOR_SCHEMA = {
  additionalProperties: false,
  properties: { texts: { items: { type: 'string' }, type: 'array' } },
  required: ['texts'],
  type: 'object',
} as const;

/** What the generator is asked for one capture brief. It is shown no case of the capture bench. */
export const buildCaptureGeneratorPrompt = (
  brief: CaptureBrief,
  index: number,
  names: Names,
): string => {
  // Drawn apart from the other jobs' briefs, so the same index does not draw the same names.
  const random = seeded(40_000 + index);
  const people = drawn(names.people, 10, random).map(([first, last]) => `${first} ${last}`);
  const places = drawn(names.places, 5, random);
  const traits = drawn(
    brief.language === 'en' ? [...CAPTURE_TRAITS, ...ENGLISH_TRAITS] : CAPTURE_TRAITS,
    3,
    random,
  );
  const today = captureDateOf(index);
  const weekday = WEEKDAYS[Temporal.PlainDate.from(today).dayOfWeek - 1];
  const none = brief.source === 'none';
  return [
    'You are writing practice texts for a calendar app. A person pastes a text into it, shares',
    'one with it, or lets it read a photo or a screenshot, and the app finds the events in it and',
    'offers them as drafts for the calendar.',
    '',
    `Write ${String(captureCount(brief))} texts: ${CAPTURE_SOURCES[brief.source]}.`,
    `Their length: ${CAPTURE_LENGTHS[brief.length].text}.`,
    `Language: ${brief.language === 'de' ? 'German, as people in Austria and Germany write it; now and then a text in English, as German speakers also get' : 'English'}.`,
    '',
    `The person reads them on ${String(weekday)}, ${today}. Most dates in them are in the coming days,`,
    'weeks and months, a few in the year after; written as such texts write them: with or without',
    'the year, with the weekday or without, as words or as numbers.',
    ...(none
      ? []
      : [
          '',
          `Between them, the texts should cover: ${traits.join('; ')}. The rest can be anything such a`,
          'text holds. One text in eight holds no event at all.',
        ]),
    '',
    'Make them sound like real texts, not like test data: different senders, different lives',
    '(work, family, health, sport, travel, school, hobbies, the house), different layouts. No two',
    'texts may be about the same thing.',
    '',
    `When a text needs a person, use these or make up others: ${people.join(', ')}; an email`,
    'address is of the form first.last@example.com, a phone number made up. When it needs a place,',
    `use these or make up others: ${places.join(', ')}. Companies, airlines, hotels and venues are`,
    'made up, beside well-known cities, stations and airports.',
    '',
    'Write each text as it is, with its line breaks. Do not number them and do not explain them.',
  ].join('\n');
};

/** The longest text kept: more than the prompt reads, so a cut text is trained as the app cuts it. */
const LONGEST_TEXT = 6000;

/** The texts in a generator's answer: their own line breaks kept, none empty or past the longest. */
export const captureTextsOf = (answer: unknown): ReadonlyArray<string> => {
  const texts =
    typeof answer === 'object' && answer !== null && 'texts' in answer ? answer.texts : [];
  return Array.isArray(texts)
    ? texts
        .filter((text): text is string => typeof text === 'string')
        .map((text) => text.replaceAll('\r\n', '\n').trim())
        .filter((text) => text.length > 0 && text.length <= LONGEST_TEXT)
    : [];
};
