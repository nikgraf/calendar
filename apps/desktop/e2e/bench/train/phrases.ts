import type { TunedContainers } from '@calendar/ai';
import { Contact, foldSearchText, Temporal } from '@calendar/core';
import { namesUnsaid } from '../cases.ts';
import { fold } from '../check.ts';

/**
 * The practice phrases a model is trained on: what a generator is asked
 * to write, and what keeps them apart from the bench's cases. The bench
 * stays the test, so nothing here shows the generator a case (the
 * examples in the prompt are none of the bench's phrases), and a phrase
 * that reads like one is left out (`nearBench`). Follow-ups are short
 * and alike by nature ("make it 9" beside the bench's "make it 8"): the
 * filter keeps those, and a result has to say so.
 */

/**
 * The people and places a batch of phrases may name, and the address book
 * the people are looked up in. The generator writes them itself (`names`
 * step, `NAMES_SCHEMA`), so no name in the data comes from a model whose
 * outputs may not be trained on; a person the bench's books hold is left
 * out (`namesOf`).
 */
export interface Names {
  readonly people: ReadonlyArray<readonly [string, string]>;
  readonly places: ReadonlyArray<string>;
}

export const NAMES_SCHEMA = {
  additionalProperties: false,
  properties: {
    people: {
      items: {
        additionalProperties: false,
        properties: { first: { type: 'string' }, last: { type: 'string' } },
        required: ['first', 'last'],
        type: 'object',
      },
      type: 'array',
    },
    places: { items: { type: 'string' }, type: 'array' },
  },
  required: ['people', 'places'],
  type: 'object',
} as const;

/** What the generator is asked for the names: people and places of ordinary lives. */
export const buildNamesPrompt = (people: number, places: number): string =>
  [
    `Invent ${String(people)} people and ${String(places)} places for practice phrases in a`,
    "calendar app's quick-add box, used by people in Austria, Germany and English-speaking",
    'countries.',
    '- People: a first and a last name each, of many backgrounds (German, Austrian, English,',
    '  Spanish, Turkish, Polish, Japanese, Nigerian, Indian and others), no two alike, none',
    '  famous.',
    '- Places: what people put in a calendar entry: cafés, restaurants, bars, gyms, doctors’',
    '  practices, offices and meeting rooms, schools, stations, parks, a few street addresses',
    '  and cities; in German and in English.',
  ].join('\n');

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replaceAll(/\s+/gu, ' ') : '';

/**
 * The generator's names, held to what a phrase can use: no one twice, no
 * one the bench's books hold (by name or by address), no place twice.
 */
export const namesOf = (answer: unknown, benchBook: ReadonlyArray<Contact>): Names => {
  const record = typeof answer === 'object' && answer !== null ? answer : {};
  const people = 'people' in record && Array.isArray(record.people) ? record.people : [];
  const places = 'places' in record && Array.isArray(record.places) ? record.places : [];
  const taken = new Set(
    benchBook.flatMap((contact) => [fold(contact.displayName ?? ''), contact.email.toLowerCase()]),
  );
  const seen = new Set<string>();
  const kept = people.flatMap((person: unknown): Array<readonly [string, string]> => {
    const first = textOf(
      typeof person === 'object' && person !== null && 'first' in person ? person.first : '',
    );
    const last = textOf(
      typeof person === 'object' && person !== null && 'last' in person ? person.last : '',
    );
    const name = fold(`${first} ${last}`);
    const email = emailOf(first, last);
    if (!first || !last || seen.has(name) || taken.has(name) || taken.has(email)) {
      return [];
    }
    seen.add(name);
    return [[first, last]];
  });
  const placeSeen = new Set<string>();
  const keptPlaces = places.flatMap((place: unknown) => {
    const text = textOf(place);
    if (!text || placeSeen.has(fold(text))) {
      return [];
    }
    placeSeen.add(fold(text));
    return [text];
  });
  return { people: kept, places: keptPlaces };
};

const emailOf = (first: string, last: string): string =>
  `${first}.${last}@example.com`.toLowerCase().replaceAll(/[^a-z0-9.@-]/gu, '');

/** The people as an address book, each at a made-up `first.last@example.com`. */
export const bookOf = (people: Names['people']): ReadonlyArray<Contact> =>
  people.map(([first, last], index) =>
    Contact.make({
      displayName: `${first} ${last}`,
      email: emailOf(first, last),
      id: `device:${String(index)}:${emailOf(first, last)}`,
      source: 'device',
    }),
  );

export type Language = 'de' | 'en';

const REGISTERS = {
  command:
    'said as a command to the app ("add …", "schedule …", "put … on my calendar", "create an event for …", "trag … ein", "erstelle einen Termin …", "neuer Termin: …")',
  dictated:
    'dictated to a speech recogniser: spoken wording, times and numbers as people say them ("half past seven", "halb acht", "the twenty-third"), a filler word now and then, punctuation as a recogniser would put it',
  sentence: 'typed as a short, ordinary sentence or note',
  terse:
    'typed fast on a phone: lowercase, abbreviations, little or no punctuation ("haircut wed 4pm")',
  todo: 'to-dos and reminders to oneself ("remind me to …", "I need to …", "don\'t forget to …", "to-do: …", "ich muss …", "erinnere mich daran, … zu …", "nicht vergessen: …"), mixed with a few ordinary appointments',
} as const;

const FOCUSES = {
  allDay:
    'things without a time of day: birthdays, holidays, deadlines, trips, days off, "all day"',
  chatty:
    'chatty phrases with words that are not the event ("so I think I have", "can you put", "please", "ähm", "also")',
  clock:
    'clock times in every form: 12- and 24-hour, with and without am or pm, "half past", "quarter to", "noon", "midnight", "halb acht", "Viertel nach drei", "um 15 Uhr"',
  days: 'how the day is said: today, tomorrow, the day after tomorrow, a weekday, "next" and "this" weekday, a date with and without the month\'s name, "in three days", "in two weeks", the weekend, and no day at all',
  followUps:
    'the follow-ups. In this batch two thirds of the threads have them. They change the time, the day, the length, the title or the place ("it\'s the one in Porto", "at the gym instead", "no place after all"), add company ("with Maria"), invite someone or take someone off, add or drop a repeat, a note or a notification, or say "the whole day", "two hours later", "a bit earlier, at ten"',
  hard: 'phrases that are easy to misread: a person whose name is also a word or a place, a venue named like a day or a time, an event whose name holds a number, a title in another language than the sentence; and a few that give nothing to schedule at all (a greeting, a question, half a sentence)',
  long: 'long phrases that carry four or more details at once',
  meals:
    'meals and parts of the day said without a clock time: breakfast, brunch, lunch, dinner, "in the morning", "this afternoon", "tonight", "abends", "vormittags"',
  notes:
    'a note to keep with it ("note: bring the charger", "Notiz: …") and notifications ("remind me two hours before", "erinnere mich einen Tag vorher", "alert 15 minutes before")',
  people:
    'who it is with ("lunch with Maria") against whom to invite ("invite Ben", "add Ben as a guest", "lade Ben ein", an email address); some phrases have both',
  places:
    'where it is: a venue, a room, an address, a city, led in by "at", "in", "im", "bei", or simply said last',
  ranges:
    'a start and an end ("from 2 to 4", "von 14 bis 16 Uhr", "9–11") or a length ("for 90 minutes", "eine halbe Stunde lang")',
  repeats:
    'things that repeat: daily, on weekdays, weekly on one or several weekdays, every two weeks, monthly ("every second Tuesday", "last Friday of the month"), yearly, with an end ("until June", "ten times") and without',
  short: 'very short phrases: one to three words',
} as const;

/**
 * What a second round exercises: the two things the first round's model
 * could not do, and the first round's phrases hardly asked for. Their
 * briefs come after the first round's, so a brief keeps its number and a
 * thread its "today".
 */
const LATER_FOCUSES = {
  farDays:
    'days more than two weeks away: a date by its number, with and without the month ("on the 23rd", "March 14", "am 7.9.", "the third of May", "Thursday the 6th"), and an amount of time from today ("in three weeks", "in two months", "in einem halben Jahr", "heute in vier Wochen")',
  ruledOut:
    'things that repeat on all days or on all working days but one or two ("weekdays but not Wednesday", "each day except on weekends", "daily, just not Mondays", "täglich, nur sonntags nicht", "werktags außer mittwochs", "Montag bis Samstag ohne Donnerstag"); among the follow-ups, some that rule a day out of a repeat the draft has ("but not on Tuesdays", "nur dienstags nicht")',
} as const;

/**
 * What the third round (model v2) exercises: what v1 got wrong, mostly
 * follow-ups, and turning notifications off, which no phrase before
 * asked for. Their briefs come after the second round's, so no brief
 * changes its number and no thread its "today".
 */
const V2_FOCUSES = {
  alertEdits:
    'notifications. In this batch two thirds of the threads have one or two follow-ups: a notification added beside the one the draft has, one of two dropped, one moved to another time, all of them turned off. A third of the first phrases ask for no notification at all, in every English and German wording',
  guestEdits:
    'the guest list. In this batch every thread has one or two follow-ups to a draft that invites people: someone taken off the list again, someone swapped for someone else, one more invited. Some first phrases invite several people at once',
  kindSwitch:
    'the whole day against a time of day. In this batch every thread has one or two follow-ups: an event with a time made one that lasts the whole day, or one that lasts the whole day given a time, in every wording',
  renames:
    'new titles. In this batch every thread has one or two follow-ups, and most of them rename the draft: the new name replaces the old one entirely, said as a command or in passing ("Titel: Elternsprechtag", "let\'s call this the budget sync"); some rename and change something else at once',
  repeatEdits:
    'a repeat changed. In this batch every thread starts with something that repeats and has one or two follow-ups: the repeat ended so it happens just once, made more or less frequent, given an end date or a number of times, moved to other weekdays',
  shifts:
    'times moved or resized by an amount instead of a clock time. In this batch every thread has one or two follow-ups to a first phrase with a start time: the whole thing moved later or earlier by an amount, made longer or shorter by an amount while the start stays, or given a new length; amounts in every form (minutes, a quarter of an hour, an hour and a half, "zwanzig Minuten", "anderthalb Stunden"). Some first phrases give a start and a length',
} as const;

/**
 * The way of writing the fourth round (model v3) adds: a phrase as a
 * speech recogniser writes it down. The recognisers the apps listen with
 * write a sentence (a capital, commas, a full stop), and v2 read the same
 * words differently with and without them: "… um acht." with its comma
 * and full stop was 08:00, the words typed bare 20:00. `dictated` asks
 * for spoken wording; this one asks for the recogniser's writing. It is
 * no key of `REGISTERS`, so the earlier rounds' briefs stay where they
 * were.
 */
const V3_REGISTERS = {
  recognised:
    'written down by a speech recogniser from what the person said: one sentence with a capital first letter and a full stop at the end (a question mark after a question), a comma where the speaker paused, names capitalised; times and small numbers mostly as words ("at quarter past four", "um halb neun", "on the twenty-third"), now and then as digits ("from 9 to 12", "am 5. März"); once in a while a name or a place spelt as it sounds, or without its umlaut ("Schoenbrunn", "Muller"). Follow-ups are short sentences of their own, written the same way ("Move it to quarter past four.", "Im Stadtpark.")',
} as const;

/**
 * What the fourth round (model v3) exercises: the five readings decided
 * in #390 (where a journey goes, a to-do's place, days said as a span,
 * something to do at a place at a clock time, an outing's place), each
 * beside the reading it is told from, and what v2 still missed on the
 * bench's open cases (a place narrowed in a later turn, guests changed
 * in one breath, a day or an end counted from the draft, a slip of the
 * keys in the day). Their briefs come after the third round's.
 */
const V3_FOCUSES = {
  errands:
    'something to do at a place at a clock time, said plainly and not as a reminder: fetching or dropping off a person or a thing, handing something in, collecting an order ("collect Mia from the ferry at five", "Auto in die Werkstatt bringen, Dienstag um Viertel nach sieben", "return the drill to Hannes at his workshop at noon"); a third of the threads say the same kind of thing as a to-do instead ("remind me to …", "I need to …", "ich muss …"), and a few have no clock time',
  guestTurns:
    'the guest list changed in one breath. In this batch every thread has one or two follow-ups to a draft that invites people or names company: one person swapped for another in one sentence ("invite Dana instead of Karl", "statt Karl lieber Dana"), someone taken off in passing ("not Karl after all", "Karl doch nicht"), someone the phrase before only named, invited by a pronoun ("invite her as well", "lad ihn auch ein"), two or three people invited at once, joined by "and" or "und". Some first phrases are a short thing at a time with people to invite in the same sentence ("budget review Thursday at eleven, invite Dana and Karl")',
  journeys:
    'travelling somewhere: a train, a flight, a bus, a ferry, a drive, a ride or a trip to a town, a country, a station or an airport, with a day and often a clock time ("bus to Innsbruck Friday at quarter past six", "Flug nach Porto am 12.", "drive up to the lake house Saturday morning"); a third of the threads are instead things that happen in a town or at a venue ("trade show in Hamburg", "Abendessen in Triest"). Among the follow-ups: another destination, another departure time, where it leaves from ("from platform 4", "ab Westbahnhof")',
  laterTurns:
    'follow-ups that count from what the draft has. In this batch every thread has one or two follow-ups to a first phrase with a day and a clock time: the day moved by an amount ("two days later", "drei Tage früher", "push it back a day"), an end said on its own ("it ends at four", "bis halb zehn", "it runs until midnight"), or a new start and end together ("from 9pm to 1am", "von 22 bis 2 Uhr")',
  narrowing:
    'a place said in steps. In this batch every thread has one or two follow-ups to a first phrase that names a venue (a café, a restaurant, a bar, a practice, an office, a gym): where that venue is (its city, its district, its street: "it\'s the one in Graz", "in der Neubaugasse", "that\'s in the ninth district"), another venue in its place ("at the Italian place instead", "doch im Büro"), or no place after all',
  outings:
    'outings named by where they go: a walk, a hike, a run, a bike ride, a ski tour, a swim, a climb, a paddle, led in by any word ("up the Schöckl", "around the reservoir", "along the canal", "auf die Hohe Wand", "durch den Lainzer Tiergarten", "um den Wörthersee"), alone or with company, with a day and sometimes a time; a third of the threads are journeys to a town instead ("a day trip to Bratislava", "Fahrt nach Linz")',
  spans:
    'things that run over several days, said by their last day, by both ends or by how long they are ("holiday until the 9th", "Urlaub von Montag bis Mittwoch", "trade fair from the 3rd to the 5th", "four days in Prague from Thursday", "eine Woche Skifahren ab dem 14.", "from Friday 6pm to Sunday noon"), with clock times and without; a third of the threads are one day or one evening instead. In this batch half the threads have one or two follow-ups to something of several days: a day longer or shorter, another last day ("through Sunday after all"), another first day, the whole thing moved ("push it back by a week"), one day after all ("just the Tuesday"), or a change that leaves the days alone (another name, a place, a note)',
  todoPlaces:
    'to-dos and reminders to oneself that name where the thing is done ("remind me to hand in the forms at the town hall", "ich muss die Schuhe beim Schuster abholen", "don\'t forget to buy stamps at the post office"), with a day, with a day and a time, and with neither; a third of the threads are ordinary appointments at a place instead',
  typos:
    'typed in a hurry, with slips: a misspelt weekday, month or word for a day ("thrusday", "tomorow", "Donerstag", "übermorgn", "nxt friday"), a doubled or a missing letter, a missing space, a wrong case; the meaning still plain to a person',
} as const;

/**
 * What model v5's round exercises: the calendar or the to-do list a
 * phrase names (since v5 the prompt lists the person's own, and the
 * generator writes them with each thread), and an entry that is in the
 * calendar already: another one like it, or a change to it, said with
 * nothing said before (what the app asks about a saved entry, and what
 * Ask your calendar hands on). Their briefs come after the fourth
 * round's.
 */
const V5_FOCUSES = {
  again:
    'an entry that is in the calendar already, and what is said to it later. In this batch every thread has one or two follow-ups to a first phrase that is a plain appointment or to-do with a day (most with a clock time, some with a place). Half the follow-ups ask for another one like it on another day or at another time ("same thing again in two weeks", "book the next one for the 14th at ten", "noch so ein Termin am Dienstag darauf", "das Ganze nächsten Monat nochmal"), now and then with one thing different (another place, another length, another name); the other half change the entry as it stands: another day, another time, a place, a new name, a note',
  calendars:
    'which calendar it goes in. The person has a few calendars of their own; you write them for each thread (below). Half the first phrases say which of them the event goes in, in every wording ("… in my Sport calendar", "put … in Kids", "… in den Kalender Verein", "… kommt in den Schulkalender"), the name said as people say one: in lower case, as one word of a longer name, in a compound, now and then in the person\'s other language. A quarter of the threads say it in a follow-up instead ("that one goes in Kids", "nimm dafür den Vereinskalender", "other calendar: Sport") or move the event to another calendar. In the rest a calendar\'s name occurs only in what the event is (a "Verein summer party" beside a calendar called Verein) or no calendar is said at all, and a few name a calendar the person does not have',
  lists:
    'which to-do list it goes on. The person has a few to-do lists of their own; you write them for each thread (below). Half the first phrases put something on one of them, in every wording ("… on my Packing list", "add … to Garden", "… auf die Baumarktliste", "… in die Liste Schule"), the name said as people say one: in lower case, as one word of a longer name, in a compound, now and then in the person\'s other language; most are a thing to get or to do with no day, some have a day. A quarter of the threads say the list in a follow-up instead ("that belongs on Packing", "setz das auf die Baumarktliste") or move the to-do to another list. In the rest a list\'s name occurs only in what is to do or no list is said at all, and a few name a list the person does not have',
} as const;

/** What a copy's first phrase is: the entry as it stands in the calendar. */
const COPY_ENTRY =
  "another one like an entry, planned from a copy of it. In this batch every thread's first phrase is a plain appointment or to-do with a day (most with a clock time, some with a place): the entry as it is in the calendar. Its one or two follow-ups are said to a copy of that entry, which the app made to plan the next one and which waits for its day.";

/**
 * What model v6's round adds to the draft job (beside capture): a copy
 * of an entry as Ask hands it on, on today, with the next one's day said
 * from the entry, from today or another way; an entry moved by a
 * stretch of time; a holiday on a fixed date said by its name. Their
 * briefs come after v5's.
 */
const V6_FOCUSES = {
  copyAfter: `${COPY_ENTRY} Most follow-ups say the next one's day as a stretch counted from the entry, in days, weeks or months ("two weeks after that", "the same a month later", "zwei Wochen danach", "eine Woche danach noch einmal", "three days after it"); some also change its time or its place`,
  copyFromToday: `${COPY_ENTRY} Most follow-ups say the next one's day as a stretch counted from today, in days, weeks or months ("another one in three weeks", "in einem Monat nochmal", "same again in ten days", "in zwei Wochen wieder"); some also change its time or its place`,
  copyOnDay: `${COPY_ENTRY} Most follow-ups say the next one's day by its weekday or by its date ("next Thursday", "on the 14th", "am 3. März", "Friday week", "next month on the 2nd"); a few say no day and change only its time, its place or its length`,
  holidays:
    'a holiday on a fixed date, said by its name. Half the threads\' first phrases put an event or a to-do on such a holiday ("brunch on New Year\'s Day", "Weihnachtsfeier am Heiligabend", "costume party on Halloween", "Ausflug am Nationalfeiertag", "dinner on Valentine\'s Day", "am Stefanitag zur Oma", "barbecue on the Fourth of July", "an Allerheiligen zum Friedhof"); the other half move an event to one in a follow-up ("let\'s do it on Christmas Eve instead", "mach das lieber am Silvesterabend", "make it Boxing Day instead"). Only holidays that fall on the same date every year: never Easter, Whitsun, Thanksgiving, Mother\'s Day or another one whose date moves',
  stretch:
    'an entry moved by a stretch of time from its own day. In this batch every thread has one or two follow-ups to a first phrase with a day (most of them more than two weeks ahead) that move it by days, weeks or months, later or earlier ("delay it by two weeks", "shift it a month later", "bring it forward by a week", "schieb es um drei Wochen nach hinten", "zehn Tage früher", "one week later"), now and then with a new time too; a few say the new day as a stretch from today instead ("make it in three weeks from now", "lieber in zwei Wochen")',
} as const;

/**
 * What model v7's round adds to the draft job (beside schedules for
 * capture): a calendar or a list the person does not have, which v6
 * answered with one they have ("my fitness calendar" put in Work), told
 * from one they have said as a lead-in or inside a longer word.
 */
const V7_FOCUSES = {
  unlisted:
    'which calendar or to-do list it goes in, by a name the person may not have. The person has a few calendars and to-do lists of their own; you write them for each thread (below). In half the threads the first phrase or a follow-up names a calendar or a list the person does not have, as people name one ("… in my running calendar", "add it to the chores list", "trag das in den Urlaubskalender ein", "kommt auf die Baumarktliste"), now and then one close to a name they have (a "Gym" calendar where they have "Sport", "Haushalt" where they have "Zuhause"). In the other half the phrase names one they have, said as a lead-in ("For the family calendar: piano lesson Monday at 4", "Kalender Arbeit: …"), inside a longer word ("in den Chorkalender" where the calendar is "Kirchenchor", "on my packing list" where the list is "Packing"), in lower case, or as one word of a longer name',
} as const;

/**
 * The way of writing v7 adds: what the phone's recognisers write, which
 * the voice cases (#385) showed the model reading other than the same
 * words typed: a full stop before the time turned a concert's "um acht"
 * from 20:00 into 08:00, and "Zurich" for "Zürich" kept a flight's
 * destination in its title.
 */
const V7_REGISTERS = {
  transcribed:
    'written down by the phone\'s speech recogniser exactly as it writes what was said: a full stop or a comma wherever the speaker paused, so one phrase can come as two or three short sentences ("Lesung in der Stadtbücherei. Am Mittwoch um sieben.", "Brunch with Priya on Sunday. At eleven.", "Lena vom Bahnhof abholen, übermorgen um Viertel nach vier"); times and numbers now as words, now as digits ("um 8", "20 Uhr", "at 7 p.m.", "8:30", "am 3.", "on the 23rd"); a place or a name written as it sounds or without its accents and umlauts ("Zurich", "Malaga", "Cafe Landtmann", "Gruber Strasse"); now and then no capital and no full stop at all, or a filler word left in ("ähm", "uh"). Follow-ups are written the same way. What the phrase means is the same as if a person had typed it',
} as const;

/** The first focuses v7 writes as the recognisers write them: the ones the voice cases say. */
const TRANSCRIBED_FOCUSES: ReadonlyArray<Brief['focus']> = [
  'clock',
  'errands',
  'journeys',
  'meals',
  'outings',
  'people',
  'places',
  'ranges',
  'spans',
  'todoPlaces',
];

const FOCUS_TEXT: Readonly<Record<Brief['focus'], string>> = {
  ...FOCUSES,
  ...LATER_FOCUSES,
  ...V2_FOCUSES,
  ...V3_FOCUSES,
  ...V5_FOCUSES,
  ...V6_FOCUSES,
  ...V7_FOCUSES,
};

const REGISTER_TEXT: Readonly<Record<Brief['register'], string>> = {
  ...REGISTERS,
  ...V3_REGISTERS,
  ...V7_REGISTERS,
};

export interface Brief {
  readonly focus:
    | keyof typeof FOCUSES
    | keyof typeof LATER_FOCUSES
    | keyof typeof V2_FOCUSES
    | keyof typeof V3_FOCUSES
    | keyof typeof V5_FOCUSES
    | keyof typeof V6_FOCUSES
    | keyof typeof V7_FOCUSES;
  readonly language: Language;
  readonly register: keyof typeof REGISTERS | keyof typeof V3_REGISTERS | keyof typeof V7_REGISTERS;
}

export const sortedKeys = <Key extends string>(
  record: Readonly<Record<Key, unknown>>,
): Array<Key> => (Object.keys(record) as Array<Key>).sort();

const briefsOf = (
  focuses: ReadonlyArray<Brief['focus']>,
  registers: ReadonlyArray<Brief['register']> = sortedKeys(REGISTERS),
): ReadonlyArray<Brief> =>
  (['en', 'de'] as const).flatMap((language) =>
    registers.flatMap((register) => focuses.map((focus) => ({ focus, language, register }))),
  );

/** How many briefs the first round has: every language, way of writing and first focus once. */
export const FIRST_ROUND_BRIEFS = 2 * 5 * 14;

/** How many briefs the first two rounds have: model v1's data. */
export const V1_BRIEFS = FIRST_ROUND_BRIEFS + 2 * 5 * 2;

/** How many briefs the first three rounds have: model v2's data. */
export const V2_BRIEFS = V1_BRIEFS + 2 * 5 * 6;

const EARLIER_FOCUSES: ReadonlyArray<Brief['focus']> = [
  ...sortedKeys(FOCUSES),
  ...sortedKeys(LATER_FOCUSES),
  ...sortedKeys(V2_FOCUSES),
];

/** A slip of the keys is typed: nobody dictates one, and no recogniser writes one. */
const isTyped = ({ focus, register }: Brief): boolean =>
  focus !== 'typos' || (register !== 'dictated' && register !== 'recognised');

/** How many briefs the first four rounds have: the threads of models v3 and v4. */
export const V3_BRIEFS = V2_BRIEFS + 2 * 22 + 2 * 6 * 9 - 2 * 2;

/** How many briefs the rounds up to v5 have: v6's come after them. */
export const V5_BRIEFS = V3_BRIEFS + 2 * 6 * 3 - 2;

/** How many briefs the rounds up to v6 have: v7's come after them. */
export const V6_BRIEFS = V5_BRIEFS + 2 * 6 * 5;

/** Every way of writing up to v6: the first rounds' five, and the recogniser's. */
const ALL_REGISTERS: ReadonlyArray<Brief['register']> = [
  ...sortedKeys(REGISTERS),
  ...sortedKeys(V3_REGISTERS),
];

/** A to-do goes on a list and never in a calendar: the to-do way of writing has no calendars brief. */
const hasItsKind = ({ focus, register }: Brief): boolean =>
  !(focus === 'calendars' && register === 'todo');

/**
 * Every language, way of writing and focus once, each round's briefs
 * after the one before. The fourth round (v3) is every earlier focus as
 * a recogniser writes it, then its own focuses in every way of writing;
 * v5's are its own three in every way of writing, v6's its own five;
 * v7's its own one in every way of writing up to v6, then ten first
 * focuses as the recognisers write them.
 */
export const BRIEFS: ReadonlyArray<Brief> = [
  ...briefsOf(sortedKeys(FOCUSES)),
  ...briefsOf(sortedKeys(LATER_FOCUSES)),
  ...briefsOf(sortedKeys(V2_FOCUSES)),
  ...briefsOf(EARLIER_FOCUSES, sortedKeys(V3_REGISTERS)),
  ...briefsOf(sortedKeys(V3_FOCUSES), ALL_REGISTERS).filter(isTyped),
  ...briefsOf(sortedKeys(V5_FOCUSES), ALL_REGISTERS).filter(hasItsKind),
  ...briefsOf(sortedKeys(V6_FOCUSES), ALL_REGISTERS),
  ...briefsOf(sortedKeys(V7_FOCUSES), ALL_REGISTERS),
  ...briefsOf(TRANSCRIBED_FOCUSES, sortedKeys(V7_REGISTERS)),
];

/**
 * Whether a brief's threads come with the calendars and to-do lists
 * their person has, written by the generator: the briefs about naming
 * one. Every other thread is given a set at export (`drawnContainers`).
 */
export const ownsContainers = (brief: Pick<Brief, 'focus'>): boolean =>
  brief.focus === 'calendars' || brief.focus === 'lists' || brief.focus === 'unlisted';

/**
 * Whether a brief's first phrase stands for an entry Ask hands on a copy
 * of (`askCopy`): the copy waits on today, and a stretch said of the
 * entry counts from the entry's day.
 */
export const startsCopied = (brief: Pick<Brief, 'focus'>): boolean =>
  brief.focus === 'copyAfter' || brief.focus === 'copyFromToday' || brief.focus === 'copyOnDay';

/**
 * Whether a brief's first phrase stands for an entry saved before: the
 * turn after it is asked with nothing said before, as the app asks
 * about a saved entry or a copy of one.
 */
export const startsSaved = (brief: Pick<Brief, 'focus'>): boolean =>
  brief.focus === 'again' || startsCopied(brief);

/**
 * Find a time's sentences (model v2): one sentence each, the free time a
 * person looks for, never an event to add.
 */
const FINDER_REGISTERS = {
  command: 'said as a command to the finder ("find me …", "look for …", "such mir …", "finde …")',
  dictated: REGISTERS.dictated,
  question: 'asked as a question ("when am I free …?", "wann hätte ich …?", "is there … ?")',
  sentence: 'typed as a short, ordinary sentence or note about the time needed',
  terse: REGISTERS.terse,
} as const;

const FINDER_FOCUSES = {
  clockBounds:
    'clock times that bound the search: after a time, before a time, between two times, not before or no later than a time, in 12- and 24-hour forms',
  combined:
    'sentences that give four or more at once: a length, when to look, weekdays, a part of the day or clock bounds, what the time is for',
  dayParts:
    'parts of the day and meals instead of clock times: mornings, afternoons, evenings, over lunch, at breakfast, at dinner, "vormittags", "abends"',
  length:
    'how long the free time is: minutes and hours in every form, half and quarter hours, "anderthalb Stunden"; a few say no length at all',
  purpose:
    'what the time is for: a meeting, a call with someone, sport, an errand, focus work, a meal with someone, in the words of the sentence; and some that do not say',
  short: 'very short sentences: two to five words',
  weekdays:
    'which weekdays: one or two named days, working days, weekends, and days ruled out ("any day but Monday", "außer freitags")',
  window:
    'when to look: today, tomorrow, the day after tomorrow, this week, next week, the weekend, a weekday, the coming two weeks; a few say nothing about when',
} as const;

/**
 * What model v5's round adds to find a time: sentences that say nothing
 * of what the time is for. v4 gave some of them a title made of their
 * own words about when ("next week", "werktags"); a sentence like that
 * has none.
 */
const V5_FINDER_FOCUSES = {
  bare: 'free time said without what it is for: only how long, when, on which days and between which hours. Every sentence in this batch is like that; none names an activity, a person, a place or an errand ("ninety minutes some time on Thursday", "wann sind am Dienstag zwei Stunden am Stück frei", "anything before ten on a working day", "irgendwann nächste Woche eine Dreiviertelstunde"). Mix a length or none, a day, a week or no window at all, days ruled out ("not on Mondays", "außer am Wochenende"), parts of the day and clock bounds',
} as const;

/**
 * What model v7's round adds to find a time: a stretch of days ahead and
 * every day but some, which v6 read short without the word rules ("the
 * next two weeks" ending on next week's Sunday) or not at all ("jeden
 * Tag außer Sonntag" keeping Sunday). Never past two weeks: the prompt
 * shows 14 days to pick the window's from.
 */
const V7_FINDER_FOCUSES = {
  coming:
    'when to look said as a stretch of days ahead, or as all days but some. Every sentence in this batch has one of them: the next two weeks, a fortnight, the coming ten or 14 days, never longer than two weeks ("sometime over the next ten days", "within the coming fortnight", "in den nächsten 14 Tagen", "die kommenden zwei Wochen", "in the next week and a half"), or all days but one or two weekdays ("any day but Saturday", "Monday to Sunday apart from Wednesday", "täglich außer samstags", "alle Tage außer montags und freitags"); mixed with a length or none, a part of the day or clock bounds, and what the time is for or nothing',
} as const;

const FINDER_FOCUS_TEXT = {
  ...FINDER_FOCUSES,
  ...V5_FINDER_FOCUSES,
  ...V7_FINDER_FOCUSES,
} as const;

export interface FinderBrief {
  readonly focus: keyof typeof FINDER_FOCUS_TEXT;
  readonly language: Language;
  readonly register: keyof typeof FINDER_REGISTERS;
}

const finderBriefsOf = (focuses: ReadonlyArray<FinderBrief['focus']>): ReadonlyArray<FinderBrief> =>
  (['en', 'de'] as const).flatMap((language) =>
    sortedKeys(FINDER_REGISTERS).flatMap((register) =>
      focuses.map((focus) => ({ focus, language, register })),
    ),
  );

/** How many finder briefs models v2 to v4 had. */
export const V4_FINDER_BRIEFS = 2 * 5 * 8;

/** How many finder briefs models v5 and v6 had. */
export const V6_FINDER_BRIEFS = V4_FINDER_BRIEFS + 2 * 5;

/** Every language, way of writing and finder focus once, each round's after the earlier ones. */
export const FINDER_BRIEFS: ReadonlyArray<FinderBrief> = [
  ...finderBriefsOf(sortedKeys(FINDER_FOCUSES)),
  ...finderBriefsOf(sortedKeys(V5_FINDER_FOCUSES)),
  ...finderBriefsOf(sortedKeys(V7_FINDER_FOCUSES)),
];

/**
 * Ask your calendar's questions (model v4): a question about the
 * person's own events and to-dos, and now and then one or two follow-ups
 * that build on it.
 */
const ASK_REGISTERS = {
  command: 'said as a request ("show me …", "list …", "zeig mir …", "such …")',
  dictated: REGISTERS.dictated,
  question: 'asked as an ordinary question, typed',
  terse: 'typed fast on a phone: lowercase, few words, little or no punctuation',
} as const;

const ASK_FOCUSES = {
  containers:
    'a calendar or a to-do list by its name ("on the team calendar", "on the shopping list", "im Vereinskalender", "auf der Packliste")',
  count:
    'how often or how many times something happened or is planned, mostly over some span of days',
  days: 'when, said in every way: today, yesterday, tomorrow, this, last and next week, month or year, the past few days, weeks or months, a weekday of last week, a month by name, between two months; German as Austrians say it too ("heuer", "Jänner", "vorige Woche")',
  followUps:
    'a question and one or two follow-ups that build on it: another span of days, another person, how often instead of when, the one before or after',
  kinds:
    'only to-dos, tasks or reminders, or only appointments, meetings or events, said as such; and some that say neither',
  latest:
    'the last time something happened: a meeting, a visit, a sport, an appointment, an errand',
  list: 'what is on, or which entries there were, on some days or about something',
  next: 'the next time something happens or is due',
  nothing:
    'words that ask the calendar nothing: thanks, greetings, small talk, questions about the weather, the time or the world; mixed with a few ordinary calendar questions',
  people: 'entries with a person: meals, calls, meetings, visits, training with someone named',
  places: 'entries at a place: a city, a restaurant, a doctor, a gym, an office, a school',
} as const;

/**
 * What model v5's round adds to Ask your calendar: words after an answer
 * that ask to do something with the entry found (plan another one like
 * it, change it), which the model answers with an act alone, beside the
 * words it must not take for one.
 */
const V5_ASK_FOCUSES = {
  actions:
    'what to do with an entry a question found. In this batch every thread starts with a question about one entry (the last or the next time something happened or happens) and has one or two follow-ups. Most follow-ups ask to plan another one like the entry found ("put the next one in for March", "das Gleiche nochmal im Herbst", "same again two weeks after that") or to change it ("push that one to the afternoon", "verleg den auf Donnerstagvormittag", "make that a quarter of an hour longer"); a few ask to remove the entry or to tick it off, and a few are ordinary follow-up questions. One thread in ten is instead a single instruction to add something to the calendar, with no question at all',
} as const;

const ASK_FOCUS_TEXT = { ...ASK_FOCUSES, ...V5_ASK_FOCUSES } as const;

export interface AskBrief {
  readonly focus: keyof typeof ASK_FOCUS_TEXT;
  readonly language: Language;
  readonly register: keyof typeof ASK_REGISTERS;
}

const askBriefsOf = (focuses: ReadonlyArray<AskBrief['focus']>): ReadonlyArray<AskBrief> =>
  (['en', 'de'] as const).flatMap((language) =>
    sortedKeys(ASK_REGISTERS).flatMap((register) =>
      focuses.map((focus) => ({ focus, language, register })),
    ),
  );

/** How many ask briefs model v4 had. */
export const V4_ASK_BRIEFS = 2 * 4 * 11;

/** Every language, way of asking and ask focus once, v5's after v4's. */
export const ASK_BRIEFS: ReadonlyArray<AskBrief> = [
  ...askBriefsOf(sortedKeys(ASK_FOCUSES)),
  ...askBriefsOf(sortedKeys(V5_ASK_FOCUSES)),
];

/** A small seeded generator: the same brief draws the same names on every run. */
export const seeded = (seed: number): (() => number) => {
  let state = (seed + 1) * 0x9e_37_79_b1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d);
    state = Math.imul(state ^ (state >>> 12), 0x29_7a_2d_39);
    state ^= state >>> 15;
    return (state >>> 0) / 0x1_00_00_00_00;
  };
};

export const drawn = <Item>(
  items: ReadonlyArray<Item>,
  count: number,
  random: () => number,
): Array<Item> => {
  const left = [...items];
  const picked: Array<Item> = [];
  while (picked.length < count && left.length > 0) {
    picked.push(...left.splice(Math.floor(random() * left.length), 1));
  }
  return picked;
};

export const GENERATOR_SCHEMA = {
  additionalProperties: false,
  properties: {
    threads: {
      items: {
        additionalProperties: false,
        properties: { turns: { items: { type: 'string' }, type: 'array' } },
        required: ['turns'],
        type: 'object',
      },
      type: 'array',
    },
  },
  required: ['threads'],
  type: 'object',
} as const;

/**
 * The same with the calendars and to-do lists each thread's person has,
 * for the briefs about naming one (`ownsContainers`): the generator
 * writes them, so no name in the data comes from anywhere else.
 */
export const CONTAINER_GENERATOR_SCHEMA = {
  additionalProperties: false,
  properties: {
    threads: {
      items: {
        additionalProperties: false,
        properties: {
          calendars: { items: { type: 'string' }, type: 'array' },
          lists: { items: { type: 'string' }, type: 'array' },
          turns: { items: { type: 'string' }, type: 'array' },
        },
        required: ['calendars', 'lists', 'turns'],
        type: 'object',
      },
      type: 'array',
    },
  },
  required: ['threads'],
  type: 'object',
} as const;

/** What the generator is asked for one brief. It is shown no case of the bench. */
export const buildGeneratorPrompt = (
  brief: Brief,
  index: number,
  count: number,
  names: Names,
): string => {
  const random = seeded(index);
  const people = drawn(names.people, 8, random).map(([first, last]) => `${first} ${last}`);
  const places = drawn(names.places, 6, random);
  return [
    "You are writing practice phrases for a calendar app's quick-add box. A person types or",
    'dictates one short phrase and the app turns it into an event or a to-do. Afterwards they',
    'can say short follow-ups that change the draft ("move it to 3", "add Carla", "at the gym',
    'instead").',
    '',
    `Write ${String(count)} threads. A thread is the first phrase and, for about a third of the`,
    'threads, one or two follow-ups (never more than two).',
    '',
    `Language: ${brief.language === 'de' ? 'German, as people in Austria and Germany write and speak it' : 'English'}.`,
    `How the phrases are written: ${REGISTER_TEXT[brief.register]}.`,
    `What most of these threads should exercise: ${FOCUS_TEXT[brief.focus]}. The rest can be`,
    'anything a person might put in a calendar.',
    '',
    'Make them sound like real people, not like test data: different lengths, different lives',
    '(work, family, health, sport, travel, errands, school, hobbies), different ways of saying',
    'the same thing. No two threads may be about the same thing.',
    '',
    'When a phrase needs a person, use these (a first name alone, the full name, or an address',
    `of the form first.last@example.com, as a person would): ${people.join(', ')}. When it needs`,
    `a place, use these or make up others: ${places.join(', ')}.`,
    '',
    ...(ownsContainers(brief)
      ? [
          'With each thread write the calendars and the to-do lists its person has, as they named',
          'them themselves: two to five calendars and two to four lists, short names of one to',
          'three words, other ones from thread to thread. A calendar or a list a phrase names is',
          'one of them, except where the brief asks for one the person does not have.',
          '',
        ]
      : []),
    'Do not number the phrases and do not explain them.',
  ].join('\n');
};

/**
 * The calendars and to-do lists every other thread's prompt may list:
 * a pool the generator writes for each language (`containers` step), a
 * few of which are drawn for a thread at export.
 */
export interface ContainerPool {
  readonly calendars: ReadonlyArray<string>;
  readonly lists: ReadonlyArray<string>;
}

export const CONTAINERS_SCHEMA = {
  additionalProperties: false,
  properties: {
    calendars: { items: { type: 'string' }, type: 'array' },
    lists: { items: { type: 'string' }, type: 'array' },
  },
  required: ['calendars', 'lists'],
  type: 'object',
} as const;

/** What the generator is asked for the pool of one language. */
export const buildContainersPrompt = (language: Language, count: number): string =>
  [
    `Invent ${String(count)} names of calendars and ${String(count)} names of to-do lists, as people name`,
    'their own in a calendar app and a reminders app.',
    '- Calendars: for a job, a side job, a family, a partner, children, a school, a club, a',
    '  sport, a band, a shared flat, travel, health, and whatever else people keep apart.',
    '- Lists: for shopping, the household, errands, packing, a renovation, a garden, books or',
    '  films to get to, presents, a project, and whatever else people keep lists of.',
    'Short names of one to three words, as a person types them; no two alike.',
    'Beside those, and counted in, the names nobody chose:',
    '- one calendar in five is a main calendar as an account names it: a made-up',
    "  person's email address at example.com, or their first and last name;",
    '- one list in six is a name a reminders or tasks app starts with (its own first',
    '  list, an inbox, a list for today), each such name once.',
    `Language: ${language === 'de' ? 'German, as people in Austria and Germany name them; one in five in English, as German speakers also do' : 'English'}.`,
  ].join('\n');

/** The longest name a prompt lists (`shownNames` in `@calendar/ai`). */
const NAME_LENGTH = 40;

/** Names as a person's own: trimmed, one per folded spelling, none too long for a prompt to list. */
const ownNames = (value: unknown): ReadonlyArray<string> => {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value : []).flatMap((name: unknown) => {
    const text = textOf(name);
    const folded = foldSearchText(text);
    if (!text || text.length > NAME_LENGTH || seen.has(folded)) {
      return [];
    }
    seen.add(folded);
    return [text];
  });
};

/** The generator's pool, held to names a prompt can list. */
export const containersOf = (answer: unknown): ContainerPool => {
  const record = typeof answer === 'object' && answer !== null ? answer : {};
  return {
    calendars: ownNames('calendars' in record ? record.calendars : []),
    lists: ownNames('lists' in record ? record.lists : []),
  };
};

/** How many of the threads without names of their own are shown which lines. */
const SHARE_NONE = 0.25;
const SHARE_CALENDARS = 0.25;
const SHARE_LISTS = 0.15;

/**
 * The calendars and lists a thread without its own is shown: none for a
 * quarter of the threads (v4's prompt, which a person with one calendar
 * and one list still gets), the calendars alone for a quarter, the lists
 * alone for some, both for the rest; two to five calendars and two to
 * four lists, the same for a thread on every run. A name that shares a
 * word with what the thread says is never drawn: its label was made
 * without names, and "family dinner" beside a calendar called Family
 * would be a question the teacher was not asked.
 */
export const drawnContainers = (
  pool: ContainerPool,
  seed: number,
  said: ReadonlyArray<string>,
): TunedContainers => {
  const random = seeded(30_000 + seed);
  const share = random();
  const calendars = drawn(namesUnsaid(pool.calendars, said), 2 + Math.floor(random() * 4), random);
  const lists = drawn(namesUnsaid(pool.lists, said), 2 + Math.floor(random() * 3), random);
  if (share < SHARE_NONE) {
    return {};
  }
  if (share < SHARE_NONE + SHARE_CALENDARS) {
    return { calendars };
  }
  return share < SHARE_NONE + SHARE_CALENDARS + SHARE_LISTS ? { lists } : { calendars, lists };
};

export const FINDER_GENERATOR_SCHEMA = {
  additionalProperties: false,
  properties: { sentences: { items: { type: 'string' }, type: 'array' } },
  required: ['sentences'],
  type: 'object',
} as const;

/** What the generator is asked for one finder brief. It is shown no case of either bench. */
export const buildFinderGeneratorPrompt = (
  brief: FinderBrief,
  index: number,
  count: number,
  names: Names,
): string => {
  // Drawn apart from the threads' briefs, so the same index does not draw the same names.
  const random = seeded(10_000 + index);
  const people = drawn(names.people, 8, random).map(([first, last]) => `${first} ${last}`);
  const places = drawn(names.places, 4, random);
  return [
    'You are writing practice sentences for a calendar app\'s "find a time" box. A person types',
    'or dictates one sentence saying what free time they need, and the app searches their',
    'calendar for slots that fit. It is never an event to add: it is time to look for.',
    '',
    `Write ${String(count)} sentences.`,
    '',
    `Language: ${brief.language === 'de' ? 'German, as people in Austria and Germany write and speak it' : 'English'}.`,
    `How the sentences are written: ${FINDER_REGISTERS[brief.register]}.`,
    ...(brief.focus === 'bare'
      ? [
          // Every sentence, and nobody to name: a person or a place would be what the time is for.
          `What these sentences are: ${FINDER_FOCUS_TEXT[brief.focus]}.`,
          '',
          'Make them sound like real people, not like test data: different lengths, different',
          'ways of saying the same thing. No two sentences may ask for the same time.',
        ]
      : [
          `What most of them should exercise: ${FINDER_FOCUS_TEXT[brief.focus]}. The rest can be any`,
          'free time a person might look for.',
          '',
          'Make them sound like real people, not like test data: different lengths, different lives',
          '(work, family, health, sport, errands, school, hobbies), different ways of saying the same',
          'thing. No two sentences may be about the same thing.',
          '',
          `When a sentence needs a person, use these (a first name alone or the full name): ${people.join(', ')}.`,
          `When it needs a place, use these or make up others: ${places.join(', ')}.`,
        ]),
    '',
    'Do not number the sentences and do not explain them.',
  ].join('\n');
};

/** What the generator is asked for one ask brief. It is shown no case of any bench. */
export const buildAskGeneratorPrompt = (
  brief: AskBrief,
  index: number,
  count: number,
  names: Names,
): string => {
  // Drawn apart from the other briefs, so the same index does not draw the same names.
  const random = seeded(20_000 + index);
  const people = drawn(names.people, 8, random).map(([first, last]) => `${first} ${last}`);
  const places = drawn(names.places, 4, random);
  // A batch about what follows an answer is follow-ups throughout: the usual quarter would leave few.
  const followed = brief.focus === 'actions';
  return [
    'You are writing practice questions for a calendar app\'s "Ask your calendar" box. A person',
    'types or dictates a question about their own events and to-dos (when something last',
    'happened, when it happens next, how often, what is on), and the app looks the answer up in',
    'their calendar. Afterwards they can ask short follow-ups that build on the question before.',
    '',
    ...(followed
      ? [
          `Write ${String(count)} threads. A thread is the first question and one or two follow-ups`,
          '(never more than two); only the threads the next lines call a single instruction have none.',
        ]
      : [
          `Write ${String(count)} threads. A thread is the first question and, for about a quarter of`,
          'the threads, one or two follow-ups (never more than two).',
        ]),
    '',
    `Language: ${brief.language === 'de' ? 'German, as people in Austria and Germany write and speak it' : 'English'}.`,
    `How the questions are written: ${ASK_REGISTERS[brief.register]}.`,
    ...(followed
      ? [`What these threads are: ${ASK_FOCUS_TEXT[brief.focus]}.`]
      : [
          `What most of these threads should exercise: ${ASK_FOCUS_TEXT[brief.focus]}. The rest can be`,
          'any question a person might ask about their calendar.',
        ]),
    '',
    'Make them sound like real people, not like test data: different lengths, different lives',
    '(work, family, health, sport, travel, errands, school, hobbies), different ways of asking',
    'the same thing. No two threads may be about the same thing.',
    '',
    `When a question needs a person, use these (a first name alone or the full name): ${people.join(', ')}.`,
    `When it needs a place, use these or make up others: ${places.join(', ')}.`,
    '',
    'Do not number the questions and do not explain them.',
  ].join('\n');
};

/** The sentences in a generator's answer, none empty. */
export const sentencesOf = (answer: unknown): ReadonlyArray<string> => {
  const sentences =
    typeof answer === 'object' && answer !== null && 'sentences' in answer ? answer.sentences : [];
  return Array.isArray(sentences)
    ? sentences
        .filter((sentence): sentence is string => typeof sentence === 'string')
        .map((sentence) => sentence.trim().replaceAll(/\s+/gu, ' '))
        .filter(Boolean)
    : [];
};

/**
 * The words of a phrase in order, as two phrases are held against each
 * other: folded, split at anything that is no letter, digit, "@" or
 * ".", and without the full stops around a word. "Make it 8." and "make
 * it 8" are the same words (a speech recogniser ends every phrase with a
 * full stop, and the fourth round writes phrases its way), while "3.02"
 * and an address stay one word.
 */
const wordList = (text: string): ReadonlyArray<string> =>
  fold(text)
    .split(/[^\p{L}\p{N}@.]+/u)
    .map((word) => word.replaceAll(/^\.+|\.+$/gu, ''))
    .filter(Boolean);

/** A phrase as its words: what "said twice" is told by, however it is cased, spaced or punctuated. */
export const wordsKey = (text: string): string => wordList(text).join(' ');

/**
 * The example phrases a brief's text quotes, as their words. Only
 * examples of three words or more without an ellipsis count: a shorter
 * one ("all day", "anderthalb Stunden") is a way of saying something the
 * brief asks for, and a phrase that uses it is what the data is for
 * (model v1's data counted those of two words).
 */
const quotedExamples = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/"([^"]+)"/gu)].flatMap(([, quoted]) => {
    const words = wordList(quoted ?? '');
    return (quoted ?? '').includes('…') || words.length < 3 ? [] : [words.join(' ')];
  });

/**
 * The examples the generator of a thread was shown: those of its brief's
 * way of writing and of its thing to exercise. A phrase is held against
 * these and no other brief's: the fourth round's briefs quote ways of
 * saying a time or a day ("um halb neun", "from 9 to 12", "two days
 * later"), which a thread of another brief says on its own.
 */
export const briefExamples = (brief: Pick<Brief, 'focus' | 'register'>): ReadonlyArray<string> => [
  ...quotedExamples(REGISTER_TEXT[brief.register]),
  ...quotedExamples(FOCUS_TEXT[brief.focus]),
];

/** The same for a finder sentence's brief. */
export const finderBriefExamples = (
  brief: Pick<FinderBrief, 'focus' | 'register'>,
): ReadonlyArray<string> => [
  ...quotedExamples(FINDER_REGISTERS[brief.register]),
  ...quotedExamples(FINDER_FOCUS_TEXT[brief.focus]),
];

/** The same for a question's brief. */
export const askBriefExamples = (
  brief: Pick<AskBrief, 'focus' | 'register'>,
): ReadonlyArray<string> => [
  ...quotedExamples(ASK_REGISTERS[brief.register]),
  ...quotedExamples(ASK_FOCUS_TEXT[brief.focus]),
];

/**
 * Whether a phrase is mostly one of the examples its generator was
 * shown: it holds one word for word, and the example is at least half of
 * its words ("haircut wed 4pm at the salon", not "can we find time in
 * the morning next week"). Such a phrase is the brief's text, not the
 * generator's, and is left out.
 */
export const repeatsExample = (text: string, examples: ReadonlyArray<string>): boolean => {
  const words = wordList(text);
  const said = ` ${words.join(' ')} `;
  return examples.some(
    (example) => said.includes(` ${example} `) && example.split(' ').length * 2 >= words.length,
  );
};

/** The threads in a generator's answer: one to three phrases each, none empty. */
export const threadsOf = (answer: unknown): ReadonlyArray<ReadonlyArray<string>> => {
  const threads =
    typeof answer === 'object' && answer !== null && 'threads' in answer ? answer.threads : [];
  if (!Array.isArray(threads)) {
    return [];
  }
  return threads.flatMap((thread: unknown) => {
    const turns =
      typeof thread === 'object' && thread !== null && 'turns' in thread ? thread.turns : [];
    if (!Array.isArray(turns)) {
      return [];
    }
    const said = turns
      .filter((turn): turn is string => typeof turn === 'string')
      .map((turn) => turn.trim().replaceAll(/\s+/gu, ' '))
      .filter(Boolean)
      .slice(0, 3);
    return said.length === 0 ? [] : [said];
  });
};

/** A thread of a brief about naming a calendar or a list: its phrases and its person's names. */
export interface ContainerThread {
  readonly calendars: ReadonlyArray<string>;
  readonly lists: ReadonlyArray<string>;
  readonly turns: ReadonlyArray<string>;
}

/** The most names of a kind a thread's person has: what the generator was asked for, and one more. */
const OWN_NAMES = 6;

/**
 * The threads in such a generator's answer, each with the calendars and
 * lists written beside it. The threads are `threadsOf`'s, in its order:
 * a thread it drops takes its names along.
 */
export const containerThreadsOf = (answer: unknown): ReadonlyArray<ContainerThread> => {
  const threads =
    typeof answer === 'object' && answer !== null && 'threads' in answer ? answer.threads : [];
  return (Array.isArray(threads) ? threads : []).flatMap((thread: unknown) => {
    const [turns] = threadsOf({ threads: [thread] });
    const record = typeof thread === 'object' && thread !== null ? thread : {};
    return turns === undefined
      ? []
      : [
          {
            calendars: ownNames('calendars' in record ? record.calendars : []).slice(0, OWN_NAMES),
            lists: ownNames('lists' in record ? record.lists : []).slice(0, OWN_NAMES),
            turns,
          },
        ];
  });
};

const wordsOf = (text: string): ReadonlySet<string> => new Set(wordList(text));

/** From this many words on, a bench phrase said whole inside a longer one gives it away. */
const WHOLE_FROM_WORDS = 3;

/**
 * Whether a phrase reads like one of the bench's: four fifths of the
 * words shared, or a bench phrase of three words or more said whole
 * inside it ("actually make it 8"). Such a phrase is left out of the
 * training data, so a trained model has not seen the test.
 */
export const nearBench = (text: string, benchPhrases: ReadonlyArray<string>): boolean => {
  const words = wordsOf(text);
  if (words.size === 0) {
    return true;
  }
  return benchPhrases.some((phrase) => {
    const other = wordsOf(phrase);
    const shared = [...other].filter((word) => words.has(word)).length;
    const union = new Set([...words, ...other]).size;
    return (
      (union > 0 && shared / union >= 0.8) ||
      (other.size >= WHOLE_FROM_WORDS && shared === other.size)
    );
  });
};

const FIRST_DAY = Temporal.PlainDate.from('2026-01-01');
const DAYS_COVERED = 730;

/** The "today" of a thread: spread over two years, so no weekday or month is learned by heart. */
export const referenceDateOf = (index: number): string =>
  FIRST_DAY.add({ days: (index * 37 + 11) % DAYS_COVERED }).toString();

const WAKING_MINUTES = 16 * 60;
const FIRST_MINUTE = 7 * 60;

/**
 * The time of day a thread's words are said at (`HH:MM`, 07:00 to 22:55,
 * every five minutes): what decides whether a weekday said on that
 * weekday is today or a week later (`said.ts`). Spread like its today.
 */
export const clockOf = (index: number): string => {
  const minutes = FIRST_MINUTE + (((index * 53 + 29) * 5) % WAKING_MINUTES);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
