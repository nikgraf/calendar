import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { TunedContainers } from '@calendar/ai';
import { Contact, searchWords, Temporal } from '@calendar/core';
import { Schema } from 'effect';

/**
 * A bench case: one file under `cases/`, a list of turns. The first turn
 * is a phrase, every later one a change to the draft it left, as the
 * Assistant's thread does. A turn's input is text, or a
 * recording with the transcript of what was said; the recording goes
 * through the helper's SpeechAnalyzer and the transcript tells the
 * recogniser's errors from the parser's. Expectations say where a person
 * would put the event — never a literal date, since the bench runs on
 * "today": a weekday, an offset from today, a day of the month, a time,
 * folded text.
 *
 * A case may list the calendars and to-do lists its user has (`calendars`,
 * `lists`): the prompt then shows their names, and a turn's expectation
 * says which one the words put the draft in (`calendar`, `list`). A
 * `saved` case's first turn stands for an entry that was saved before:
 * its words are not shown to the turns after it. A `copy` case hands that
 * entry on as Ask's copy does: on today, counting a stretch said of it
 * from its own day. A `saidOn` case is said on that weekday: the first such
 * day from the run's today on is its today, which every expectation of
 * it counts from, and a `clock` case at that time of day.
 */

const Guests = Schema.Struct({
  /** Names still to pick from after the turn, as said. Absent: none. */
  choices: Schema.optional(Schema.Array(Schema.String)),
  /** The guest list after the turn, by address. Absent: nobody. */
  emails: Schema.optional(Schema.Array(Schema.String)),
});

const Repeat = Schema.Struct({
  /**
   * The weekdays a weekly rule falls on, in any order ("every weekday":
   * MO–FR), or a monthly rule's weekday with its place in the month in
   * front: `1TU` the first Tuesday, `-1FR` the last Friday. The place is
   * part of what is checked: the first Friday is not the last one.
   */
  byDay: Schema.optional(Schema.Array(Schema.String)),
  count: Schema.optional(Schema.Finite),
  freq: Schema.Literals(['daily', 'monthly', 'weekly', 'yearly']),
  /** Absent reads as 1. */
  interval: Schema.optional(Schema.Finite),
  /** The month (1–12) the repeat ends in: never a literal date. */
  untilMonth: Schema.optional(Schema.Finite),
});

export const Expectation = Schema.Struct({
  /**
   * How far from the entry's day the draft lands, for a day said as a
   * stretch of it ("two weeks later", "push it back a month": `2w`, `1m`,
   * `-3d`): from the day of the draft the turn changes, or of the entry a
   * copy waits for (`copy`). Counted as the app counts it, so a month on
   * from the 31st is the month's last day.
   */
  afterEntry: Schema.optional(Schema.String.check(Schema.isPattern(/^-?\d{1,3}[dwmy]$/u))),
  /** The times came from a meal or part of the day, not a stated clock time. */
  assumedTime: Schema.optional(Schema.Boolean),
  /**
   * The calendar the words put the event in, by its name as the case
   * lists it; `null` for none said (the draft's stays the form's).
   */
  calendar: Schema.optional(Schema.NullOr(Schema.String)),
  /**
   * The day of the month (1–31) a date said by its number lands on ("the
   * 23rd", "Oct 20"): never a year. The date is then also held to the
   * next such day from today on; a later turn may keep the month of the
   * draft it changes instead.
   */
  dayOfMonth: Schema.optional(Schema.Finite),
  /** Days from today the draft lands on (0 today, 1 tomorrow). */
  dayOffset: Schema.optional(Schema.Finite),
  /** `HH:MM`; a task has no end. */
  endTime: Schema.optional(Schema.String),
  /**
   * ISO weekday (1 Monday … 7 Sunday) of the draft's last day, for an end
   * said by its weekday ("until Friday"): how many days that is from the
   * start moves with the day the bench runs on, which `spanDays` cannot say.
   */
  endWeekday: Schema.optional(Schema.Finite),
  guests: Schema.optional(Guests),
  isAllDay: Schema.optional(Schema.Boolean),
  kind: Schema.optional(Schema.Literals(['event', 'task'])),
  /** The to-do list the words put the to-do on, by its name as the case lists it; `null` for none said. */
  list: Schema.optional(Schema.NullOr(Schema.String)),
  /** Folded text the location must contain; `null` for no location at all. */
  location: Schema.optional(Schema.NullOr(Schema.String)),
  /** The whole location, compared folded: for a turn that must not keep what was there. */
  locationIs: Schema.optional(Schema.String),
  /** The month (1–12) a date said with its month lands in: the next such month, like `dayOfMonth`. */
  month: Schema.optional(Schema.Finite),
  /**
   * With `month`, a month said without a day ("in July"): the draft is on
   * its first day still to come, today where the month has begun (model
   * v8's reading of a rough time).
   */
  monthStart: Schema.optional(Schema.Boolean),
  /** Folded text the notes must contain. */
  notes: Schema.optional(Schema.String),
  /**
   * MapKit's names for the place meant, beside the text that names it
   * (`location` or `locationIs`): where the run asks MapKit, the location
   * is right when the app's lookup takes or offers a place whose name
   * begins with one of them, whatever the text reads; where it does not
   * (no helper, `MODEL_BENCH_PLACES=off`), or finds none, the text decides.
   */
  place: Schema.optional(Schema.Array(Schema.String)),
  /** The turn must be refused (an empty phrase, an end before its start). */
  rejected: Schema.optional(Schema.Boolean),
  /** Notifications as minutes before the start, in any order. */
  reminders: Schema.optional(Schema.Array(Schema.Finite)),
  /** `null` for no repeat at all. */
  repeat: Schema.optional(Schema.NullOr(Repeat)),
  /** Days from the day it starts to the day it ends: 1 for an event that ends after midnight, 0 for one day. */
  spanDays: Schema.optional(Schema.Finite),
  /** `HH:MM`; a task's own time. */
  startTime: Schema.optional(Schema.String),
  /** The whole title, compared folded (case, accents, ß); several are the titles a person would accept. */
  title: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  /** Folded text the title must contain. */
  titleIncludes: Schema.optional(Schema.String),
  /** ISO weekday (1 Monday … 7 Sunday) the draft lands on. */
  weekday: Schema.optional(Schema.Finite),
});

export type Expectation = typeof Expectation.Type;
export type RepeatExpectation = typeof Repeat.Type;

const TextInput = Schema.Struct({ text: Schema.String });
const AudioInput = Schema.Struct({
  /** A file under `audio/`. Missing, the transcript is parsed instead. */
  audio: Schema.String,
  /** What was said, word for word. */
  transcript: Schema.String,
});

const TurnInput = Schema.Union([TextInput, AudioInput]);
export type TurnInput = typeof TurnInput.Type;

const Turn = Schema.Struct({
  expect: Expectation,
  input: TurnInput,
});

export type BenchTurn = typeof Turn.Type;

const CaseFile = Schema.Struct({
  /**
   * A blind case: every score counts it and no table names it, so its
   * misses are not read while briefs or prompts are written and it stays
   * a test nobody tuned to. The README says how the set is kept.
   */
  blind: Schema.optional(Schema.Boolean),
  /**
   * The names of the calendars the user can put an event in, in the
   * picker's order: every turn's prompt lists them.
   */
  calendars: Schema.optional(Schema.Array(Schema.String)),
  /**
   * `HH:MM`, the time of day the words are said at: whether a weekday
   * said on that weekday is today or a week later. Absent: no time is
   * known, as before v8.
   */
  clock: Schema.optional(Schema.String.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/u))),
  /** The address book (a key in contacts.json) names are looked up in. */
  contacts: Schema.optional(Schema.String),
  /**
   * The saved entry is handed on as Ask's copy (`askCopy` in `check.ts`):
   * put on today, without its guests, notes, notifications or repeat, and
   * a stretch said of the entry ("two weeks after that") counts from the
   * entry's own day. Only with `saved`.
   */
  copy: Schema.optional(Schema.Boolean),
  lang: Schema.Literals(['de', 'en']),
  /** The names of the user's to-do lists, in the picker's order. */
  lists: Schema.optional(Schema.Array(Schema.String)),
  /** The recogniser's locale; the language picks a default. */
  locale: Schema.optional(Schema.String),
  /**
   * The first turn's draft is an entry that is in the calendar already
   * (or a copy of one to plan again): the turn after it is asked without
   * the words that made it, as the app asks about a saved entry.
   */
  saved: Schema.optional(Schema.Boolean),
  /**
   * ISO weekday (1 Monday … 7 Sunday) the case is said on: its today is
   * the first such day on or after the run's, so a case can name today's
   * weekday ("Thursday" said on a Thursday) on any day the bench runs.
   */
  saidOn: Schema.optional(
    Schema.Finite.check(Schema.isInt(), Schema.isBetween({ maximum: 7, minimum: 1 })),
  ),
  tags: Schema.optional(Schema.Array(Schema.String)),
  turns: Schema.Array(Turn),
});

export interface BenchCase extends Omit<typeof CaseFile.Type, 'blind' | 'contacts' | 'tags'> {
  readonly blind: boolean;
  readonly contacts: string;
  /** The file's name. */
  readonly id: string;
  readonly tags: ReadonlyArray<string>;
}

export const DEFAULT_BOOK = 'team';

const decodeCase = Schema.decodeUnknownSync(CaseFile);

/** A weekday code as an expectation writes it: `MO`, or with its place in the month, `1MO`, `-1FR`. */
const BY_DAY = /^(?:-1|[1-5])?(?:MO|TU|WE|TH|FR|SA|SU)$/u;

/** A place meant comes with the text that names it: the text decides where MapKit is not asked. */
const checkPlace = (parsed: typeof CaseFile.Type): void => {
  for (const turn of parsed.turns) {
    const { location, locationIs, place } = turn.expect;
    if (place === undefined) {
      continue;
    }
    if (place.length === 0 || place.some((name) => name.trim() === '')) {
      throw new Error("place lists MapKit's names for the place meant");
    }
    if (typeof location !== 'string' && locationIs === undefined) {
      throw new Error(
        'place needs location or locationIs beside it: the text that names the place',
      );
    }
  }
};

/** A calendar or list a turn expects is one the case lists: else no answer could pass. */
const checkContainers = (parsed: typeof CaseFile.Type): void => {
  for (const turn of parsed.turns) {
    const { calendar, list } = turn.expect;
    if (typeof calendar === 'string' && !(parsed.calendars ?? []).includes(calendar)) {
      throw new Error(`calendar "${calendar}" is not one of the case's calendars`);
    }
    if (typeof list === 'string' && !(parsed.lists ?? []).includes(list)) {
      throw new Error(`list "${list}" is not one of the case's lists`);
    }
  }
};

/** A saved entry is there to be changed: a `saved` case without a later turn asks nothing new. */
const checkSaved = (parsed: typeof CaseFile.Type): void => {
  if (parsed.saved === true && parsed.turns.length < 2) {
    throw new Error('a saved case needs a turn after the one that makes its entry');
  }
  if (parsed.copy === true && parsed.saved !== true) {
    throw new Error('a copy is of a saved entry: a copy case is a saved one');
  }
};

/** A case's repeat days are weekday codes: a typo there would be a case no answer can pass. */
const checkByDay = (parsed: typeof CaseFile.Type): void => {
  for (const turn of parsed.turns) {
    for (const code of turn.expect.repeat?.byDay ?? []) {
      if (!BY_DAY.test(code)) {
        throw new Error(`repeat.byDay "${code}" is no weekday code (MO, 1TU, -1FR)`);
      }
    }
  }
};

/** Every `cases/*.json`, by file name. A file that does not parse names itself. */
export const loadCases = (dir: string): ReadonlyArray<BenchCase> =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      let parsed: typeof CaseFile.Type;
      try {
        parsed = decodeCase(JSON.parse(readFileSync(join(dir, file), 'utf8')));
        checkByDay(parsed);
        checkContainers(parsed);
        checkPlace(parsed);
        checkSaved(parsed);
      } catch (error) {
        throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
      // The first turn makes an event unless the case says a to-do; a later
      // turn keeps the kind, which the unchanged rule holds it to.
      const [first, ...rest] = parsed.turns;
      const turns =
        first === undefined
          ? parsed.turns
          : [{ ...first, expect: { kind: 'event' as const, ...first.expect } }, ...rest];
      return {
        ...parsed,
        blind: parsed.blind ?? false,
        contacts: parsed.contacts ?? DEFAULT_BOOK,
        id: basename(file, '.json'),
        tags: parsed.tags ?? [],
        turns,
      };
    });

/**
 * The cases a comma-separated selection names: each term is part of an
 * id or a whole tag ("flow,de"). No selection, every case. A selection
 * names open cases only, unless the blind ones are shown: a run of a few
 * cases would give a blind one's outcome away by its counts.
 */
export const filterCases = (
  cases: ReadonlyArray<BenchCase>,
  selection: string | undefined,
  { showBlind = false }: { readonly showBlind?: boolean | undefined } = {},
): ReadonlyArray<BenchCase> => {
  const terms = (selection ?? '')
    .split(',')
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
  if (terms.length === 0) {
    return cases;
  }
  return cases.filter(
    (benchCase) =>
      (showBlind || !benchCase.blind) &&
      terms.some(
        (term) =>
          benchCase.id.toLowerCase().includes(term) ||
          benchCase.tags.some((tag) => tag.toLowerCase() === term),
      ),
  );
};

/**
 * The calendars and lists a run shows the cases that list none of their
 * own (`MODEL_BENCH_CONTAINERS=default`): the ask bench's, by name
 * (`BENCH_CONTAINERS` in `ask.ts`).
 */
export const DEFAULT_CONTAINERS = {
  calendars: ['Work', 'Family', 'Arbeit', 'Familie', 'Football club'],
  lists: ['Groceries', 'Errands', 'Einkauf', 'Haushalt'],
} as const;

/** Whether a name shares a word with the words said: either starts the other, as Ask looks a name up. */
const sharesWord = (name: string, said: ReadonlyArray<string>): boolean =>
  searchWords(name).some((own) =>
    said.some((word) => word.startsWith(own) || (word.length >= 4 && own.startsWith(word))),
  );

/** The names that share no word with what was said: the ones that can be listed beside it. */
export const namesUnsaid = (
  names: ReadonlyArray<string>,
  said: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const words = said.flatMap((text) => searchWords(text));
  return names.filter((name) => !sharesWord(name, words));
};

/**
 * The calendars and lists a case's prompts list: its own, or with
 * `defaults` the default ones for a case that lists none. A default name
 * that shares a word with what the case says is left out: "family dinner"
 * beside a calendar called Family would be a case about calendars, which
 * the case was not written as.
 */
export const containersOf = (
  benchCase: Pick<BenchCase, 'calendars' | 'lists' | 'turns'>,
  { defaults = false }: { readonly defaults?: boolean } = {},
): TunedContainers => {
  if (benchCase.calendars !== undefined || benchCase.lists !== undefined || !defaults) {
    return { calendars: benchCase.calendars, lists: benchCase.lists };
  }
  const said = benchCase.turns.map((turn) =>
    'text' in turn.input ? turn.input.text : turn.input.transcript,
  );
  return {
    calendars: namesUnsaid(DEFAULT_CONTAINERS.calendars, said),
    lists: namesUnsaid(DEFAULT_CONTAINERS.lists, said),
  };
};

/**
 * Whether a turn's words are shown to the turns after it (`Said before:`).
 * The words that made a `saved` case's entry are not: the app holds a
 * saved entry and never the words it was once made with.
 */
export const staysSaid = (benchCase: Pick<BenchCase, 'saved'>, index: number): boolean =>
  !(index === 0 && benchCase.saved === true);

/**
 * The day a case is said on: the run's, or for a `saidOn` case the first
 * day of its weekday on or after the run's.
 */
export const caseToday = (benchCase: Pick<BenchCase, 'saidOn'>, runToday: string): string => {
  const day = Temporal.PlainDate.from(runToday);
  return benchCase.saidOn === undefined
    ? runToday
    : day.add({ days: (benchCase.saidOn - day.dayOfWeek + 7) % 7 }).toString();
};

/** The recogniser's locale for a case: its own, else its language's default. */
export const localeOf = (benchCase: BenchCase): string =>
  benchCase.locale ?? (benchCase.lang === 'de' ? 'de-DE' : 'en-US');

const ContactsFile = Schema.Record(
  Schema.String,
  Schema.Array(
    Schema.Struct({
      displayName: Schema.optional(Schema.String),
      email: Schema.String,
    }),
  ),
);

/** The fixture address books, as the contacts the app would hold (device contacts). */
export const loadContacts = (path: string): Readonly<Record<string, ReadonlyArray<Contact>>> => {
  const books = Schema.decodeUnknownSync(ContactsFile)(JSON.parse(readFileSync(path, 'utf8')));
  return Object.fromEntries(
    Object.entries(books).map(([name, people]) => [
      name,
      people.map((person, index) =>
        Contact.make({
          ...(person.displayName === undefined ? {} : { displayName: person.displayName }),
          email: person.email,
          id: `device:${String(index)}:${person.email}`,
          source: 'device',
        }),
      ),
    ]),
  );
};
