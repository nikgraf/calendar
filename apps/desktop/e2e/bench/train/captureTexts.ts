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

/**
 * What model v7's round adds to capture: schedules, which the app reads
 * a piece at a time (`capturePieces`), every row an event. A brief names
 * a kind of schedule and how its text reached the app (`SCHEDULE_LAYOUTS`).
 */
const SCHEDULE_SOURCES = {
  conference:
    'the schedule of a conference, a congress, a barcamp or a trade fair over one to three days: talks, workshops, keynotes, panels, check-in, breaks, lunch, an evening event; now and then two or three rooms at the same times',
  course:
    "the dates of a course, a semester or a training: lectures or evenings with their times, a training plan, a series of guided tours, a theatre's performances of a play, a cinema's screenings over a week",
  dayPlan:
    "the plan of one day or a weekend: a wedding, a school's open day, a company offsite, a kids' camp, a retreat, a trip's itinerary, a club's anniversary, a city run with its starts",
  festival:
    "the timetable of a festival over a weekend or a week: music on two or three stages, a city or a street festival, a film festival's screenings, a theatre festival, acts with their start and often their end",
  fixtures:
    "fixtures: a sports club's or a league's matches over a season or half of one, a tournament's games, a race calendar, a swimming club's galas, each with its day and time, home and away",
  season:
    "the dates of a parish, a choir, a school or a club over a few weeks or months: services over Christmas or Easter, a season's concerts, a school year's events and days off, a summer programme",
} as const;

/** How a schedule's text reached the app, as the generator is told it. */
const SCHEDULE_LAYOUTS = {
  copied:
    "as text copied out of a web page or a PDF with the mouse: each time on a line of its own, the title, the speaker or the place on the lines after it, blank lines between rows, each day a heading of its own, some of the page's other lines around it",
  mail: 'inside a mail, a newsletter or a message: some lines before and after it, the schedule as a list of its rows, each day a heading or written in every row',
  poster:
    'as text recognition reads a printed programme, a flyer or a notice board off a photo: lines broken where the print broke them, big headings in capitals, a time and its title on one line or on two, now and then a letter misread',
  rows: 'as the app\'s page reader writes a web page: one line for each row of the schedule, its cells joined by " · " ("09:30 · Opening keynote · Mara Lind · Hall A"), the time now and then twice ("09:30 · 9:30 AM · …"); around it the page\'s other text: its title, navigation words, a line about the venue and the days, table headers, a footer',
  table:
    'copied out of a spreadsheet or a table: one row a line, its columns separated by tabs or by several spaces, a header row first; the day in a column of its own, or as a heading above its rows',
} as const;

/** Things a batch of schedules covers between them, three drawn for each brief. */
const SCHEDULE_TRAITS: ReadonlyArray<string> = [
  'the days as headings ("Day 1 · Friday, 14 May", "SAMSTAG 13.6.", "Wed 9", "Donnerstag, 3. Juni 2027")',
  'the day written in every row instead of as a heading ("Sa 14.08. 17:00 …", "Fri 3/12 7pm …")',
  'a start and an end for each row ("10:00–10:45", "19.30 bis 21 Uhr", "8–9:30pm")',
  'only starts, no ends',
  'a length instead of an end ("45 min", "90 Minuten", "1h")',
  'two or three things at the same time, in different rooms or on different stages',
  'a row without a time between the others: a note, a heading for a part of the day, a whole day ("Free day", "Ausflug")',
  'a day the schedule names with nothing on it yet ("Schedule coming soon", "Programm folgt")',
  'the year written with the dates, or a schedule that crosses into the next year',
  'rows past midnight ("00:30 Closing set", "1 Uhr Ende")',
  'a row cancelled or moved ("entfällt", "moved to 3pm", "neu: 16 Uhr")',
  'many rows: 25 to 40',
  'few rows: 4 to 9',
];

/** The same for English only: a twelve-hour clock. */
const SCHEDULE_ENGLISH_TRAITS: ReadonlyArray<string> = [
  'times on a twelve-hour clock ("2:15 PM", "9am", "7.30pm")',
];

export interface CaptureBrief {
  readonly language: Language;
  /** How a schedule's text reached the app; none for the texts before v7's. */
  readonly layout?: keyof typeof SCHEDULE_LAYOUTS;
  readonly length: keyof typeof CAPTURE_LENGTHS | 'schedule';
  readonly round: number;
  readonly source: keyof typeof CAPTURE_SOURCES | keyof typeof SCHEDULE_SOURCES;
}

/** How many times each kind of text, language and length is asked for. */
const CAPTURE_ROUNDS = 4;

/** How many times each kind of schedule, layout and language is asked for. */
const SCHEDULE_ROUNDS = 3;

/** How many briefs model v6's capture texts had: v7's schedules come after them. */
export const V6_CAPTURE_BRIEFS = CAPTURE_ROUNDS * 2 * 3 * 10;

/** Every kind of text, language, length and round once; then every schedule, layout, language and round. */
export const CAPTURE_BRIEFS: ReadonlyArray<CaptureBrief> = [
  ...Array.from({ length: CAPTURE_ROUNDS }, (_, round) => round).flatMap((round) =>
    (['en', 'de'] as const).flatMap((language) =>
      sortedKeys(CAPTURE_LENGTHS).flatMap((length) =>
        sortedKeys(CAPTURE_SOURCES).map((source) => ({ language, length, round, source })),
      ),
    ),
  ),
  ...Array.from({ length: SCHEDULE_ROUNDS }, (_, round) => round).flatMap((round) =>
    (['en', 'de'] as const).flatMap((language) =>
      sortedKeys(SCHEDULE_LAYOUTS).flatMap((layout) =>
        sortedKeys(SCHEDULE_SOURCES).map((source) => ({
          language,
          layout,
          length: 'schedule' as const,
          round,
          source,
        })),
      ),
    ),
  ),
];

/** Schedules a brief asks for: long texts, a few a batch. */
const SCHEDULE_COUNT = 3;

/** How many texts a brief asks for. */
export const captureCount = (brief: Pick<CaptureBrief, 'length'>): number =>
  brief.length === 'schedule' ? SCHEDULE_COUNT : CAPTURE_LENGTHS[brief.length].count;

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

/** What the generator is asked for one schedule brief (v7's). It is shown no case of the capture bench. */
const buildScheduleGeneratorPrompt = (
  brief: CaptureBrief & { readonly layout: keyof typeof SCHEDULE_LAYOUTS },
  index: number,
  names: Names,
): string => {
  const random = seeded(40_000 + index);
  const people = drawn(names.people, 12, random).map(([first, last]) => `${first} ${last}`);
  const places = drawn(names.places, 5, random);
  const traits = drawn(
    brief.language === 'en' ? [...SCHEDULE_TRAITS, ...SCHEDULE_ENGLISH_TRAITS] : SCHEDULE_TRAITS,
    3,
    random,
  );
  const today = captureDateOf(index);
  const weekday = WEEKDAYS[Temporal.PlainDate.from(today).dayOfWeek - 1];
  const source = SCHEDULE_SOURCES[brief.source as keyof typeof SCHEDULE_SOURCES];
  return [
    'You are writing practice texts for a calendar app. A person pastes a text into it, shares a',
    'web page with it, or lets it read a photo, and the app finds the events in it and offers them',
    'as drafts for the calendar.',
    '',
    `Write ${String(SCHEDULE_COUNT)} texts, each holding ${source}.`,
    `Each text is written ${SCHEDULE_LAYOUTS[brief.layout]}.`,
    'Their length: 1,200 to 7,000 characters each, mostly 10 to 30 rows with a time.',
    `Language: ${brief.language === 'de' ? 'German, as people in Austria and Germany write it; now and then a text in English, as German speakers also get' : 'English'}.`,
    '',
    `The person reads them on ${String(weekday)}, ${today}. The schedules are for the coming weeks and`,
    'months, a few for the year after; their dates written as such texts write them: with or without',
    'the year, with the weekday or without, as words or as numbers.',
    '',
    `Between them, the texts should cover: ${traits.join('; ')}.`,
    '',
    'Make them sound like real schedules, not like test data: different organisers, different',
    'topics, different layouts. No two texts may be about the same thing.',
    '',
    `When a text needs a person, use these or make up others: ${people.join(', ')}. When it needs a`,
    `place, use these or make up others: ${places.join(', ')}. Bands, films, clubs, companies and`,
    'venues are made up, beside well-known cities. An email address is of the form',
    'first.last@example.com.',
    '',
    'Write each text as it is, with its line breaks. Do not number them and do not explain them.',
  ].join('\n');
};

/** What the generator is asked for one capture brief. It is shown no case of the capture bench. */
export const buildCaptureGeneratorPrompt = (
  brief: CaptureBrief,
  index: number,
  names: Names,
): string => {
  if (brief.layout !== undefined) {
    return buildScheduleGeneratorPrompt({ ...brief, layout: brief.layout }, index, names);
  }
  const source = CAPTURE_SOURCES[brief.source as keyof typeof CAPTURE_SOURCES];
  const length = CAPTURE_LENGTHS[brief.length as keyof typeof CAPTURE_LENGTHS];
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
    `Write ${String(captureCount(brief))} texts: ${source}.`,
    `Their length: ${length.text}.`,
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

/**
 * The longest text kept: more than one prompt reads, so a text read in
 * pieces is trained as the app cuts it, and less than a capture reads.
 */
const LONGEST_TEXT = 9000;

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
