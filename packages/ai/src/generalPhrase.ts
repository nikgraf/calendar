import { shownNames, type TunedContainers } from './containerNames.ts';
import type { LanguageModel } from './model.ts';
import type { QuickAddResult, RefineResult } from './normalizeQuickAdd.ts';
import { upcomingDays } from './shared.ts';
import type { TunedExchange } from './tuned.ts';
import { answerResult, type DraftState, draftState, type TurnDraft } from './tunedResult.ts';

/**
 * The Assistant's phrases as a general model is asked them: one prompt
 * per turn that states the product's conventions in prose and asks for
 * the whole draft. The code after it checks shapes (a real date, a real
 * time), fills the defaults a form would (an hour's length, all day
 * without a start), holds a repeat to the editor's own rules and tells
 * what changed from the draft before (`answerResult`, as for the
 * Assistant's own model). It never looks at the phrase.
 *
 * It is the prompt the training data's teacher answers (the bench's
 * `plain` arm), and the one a model server is asked when the user picks
 * one over the Assistant's own model: the tuned prompts (`tuned.ts`)
 * only name the job, which no model but the one trained on them reads.
 */

/**
 * What the model is asked for: the draft after the turn, every part
 * optional but the title. The refusal is a flag that is false for an
 * ordinary phrase: asked the other way round ("understood"), the small
 * models answered false to phrases they had read correctly.
 */
export const GENERAL_PHRASE_SCHEMA = {
  additionalProperties: false,
  properties: {
    date: { description: 'YYYY-MM-DD', type: 'string' },
    endDate: { description: 'YYYY-MM-DD, the last day of several', type: 'string' },
    endTime: { description: 'HH:MM, 24-hour', type: 'string' },
    invite: { items: { type: 'string' }, type: 'array' },
    kind: { enum: ['event', 'task'], type: 'string' },
    location: { type: 'string' },
    notes: { type: 'string' },
    nothingToSchedule: { type: 'boolean' },
    reminders: {
      description: 'minutes before the start',
      items: { type: 'number' },
      type: 'array',
    },
    repeat: {
      additionalProperties: false,
      properties: {
        byDay: { description: 'MO, TU, …; 2TU, -1FR', items: { type: 'string' }, type: 'array' },
        count: { type: 'number' },
        freq: { enum: ['daily', 'weekly', 'monthly', 'yearly'], type: 'string' },
        interval: { type: 'number' },
        untilDate: { description: 'YYYY-MM-DD', type: 'string' },
      },
      required: ['freq'],
      type: 'object',
    },
    startTime: { description: 'HH:MM, 24-hour', type: 'string' },
    timeAssumed: { type: 'boolean' },
    title: { type: 'string' },
    uninvite: { items: { type: 'string' }, type: 'array' },
  },
  required: ['kind', 'nothingToSchedule', 'title'],
  type: 'object',
} as const;

/**
 * The schema of a turn: the general one, with a calendar and a list to
 * name where the turn has some to choose from. A turn without names is
 * asked with the general schema as it always was (a teacher on JSON mode
 * reads it in its prompt, so its bytes are part of what a label was
 * made with).
 */
export const generalPhraseSchema = ({ calendars, lists }: TunedContainers): object => {
  const shownCalendars = shownNames(calendars);
  const shownLists = shownNames(lists);
  if (shownCalendars.length === 0 && shownLists.length === 0) {
    return GENERAL_PHRASE_SCHEMA;
  }
  return {
    ...GENERAL_PHRASE_SCHEMA,
    properties: {
      ...GENERAL_PHRASE_SCHEMA.properties,
      ...(shownCalendars.length > 0 ? { calendar: { enum: shownCalendars, type: 'string' } } : {}),
      ...(shownLists.length > 0 ? { list: { enum: shownLists, type: 'string' } } : {}),
    },
  };
};

/**
 * The conventions for the calendars and lists a turn can name: stated
 * only where it has some, so every other turn's prompt is as it was.
 */
const containerConventions = ({ calendars, lists }: TunedContainers): ReadonlyArray<string> => {
  const shownCalendars = shownNames(calendars);
  const shownLists = shownNames(lists);
  return [
    ...(shownCalendars.length > 0
      ? [
          `- calendar: the user's calendars are ${JSON.stringify(shownCalendars)}. Write calendar only when the words say which calendar an event goes in ("in my Work calendar", "put it in Family", "im Arbeitskalender", "in den Kalender Familie"): that calendar's name exactly as listed. The words may say the name loosely: in lower case, as part of a longer name ("the football calendar" for "Football club"), in a compound ("Arbeitskalender" for "Arbeit"), or in the speaker's other language ("im Arbeitskalender" for "Work", "the family calendar" for "Familie"). A name that only occurs in what the event is says no calendar: "family dinner" and "work lunch" are titles. A calendar that is not one of those listed ("my fitness calendar" beside Work and Family): leave calendar out. The words that say the calendar are not part of the title. A to-do has no calendar.`,
        ]
      : []),
    ...(shownLists.length > 0
      ? [
          `- list: the user's to-do lists are ${JSON.stringify(shownLists)}. Write list only when the words say which list something goes on ("on my Shopping list", "add it to Errands", "auf die Einkaufsliste", "in die Liste Haushalt"): that list's name exactly as listed, said as loosely as a calendar's. What is put on a list is a to-do: kind is "task", also when the list is not one of those listed, and list is then left out. A name that only occurs in what is to do says no list ("go shopping" beside a list called Shopping). The words that say the list are not part of the title ("put milk on the shopping list" is "Milk"). An event has no list.`,
        ]
      : []),
  ];
};

/**
 * The product's conventions, as a person would be told them. A first
 * phrase said while the calendar shows another day lands there when the
 * words name none (`fallbackDate`); on today, the line is as the teacher
 * was asked it. A to-do without a due day (`undated`) is not told what no
 * day said means: it means no day.
 */
const conventions = (
  referenceDate: string,
  timeZone: string,
  {
    clock,
    fallbackDate,
    undated = false,
  }: {
    readonly clock?: string | undefined;
    readonly fallbackDate?: string | undefined;
    readonly undated?: boolean;
  } = {},
): ReadonlyArray<string> => [
  'Conventions:',
  `- date: YYYY-MM-DD. Today is ${referenceDate}${clock === undefined ? '' : `, it is ${clock} now,`} in time zone ${timeZone}. The coming days: ${upcomingDays(referenceDate)}.${undated ? '' : ` No day said means ${fallbackDate === undefined || fallbackDate === referenceDate ? 'today' : fallbackDate}.`}`,
  '- A weekday by its name is the next such day: "next Tuesday" and "nächsten Dienstag" are the coming Tuesday, said on a Monday tomorrow. A weekday said on that same weekday ("Thursday" or "this Thursday" on a Thursday) is today while the time said is still to come or no time is said, and a week later once that time has passed; "next Thursday" said on a Thursday is a week later.',
  '- A week, a month or a year said with no day of its own ("next week", "in July", "nächsten Monat", "im Mai") is its first day still to come, today where it has begun: next week is its Monday, July is July 1. No time comes with it: leave startTime and endTime out unless the words say one.',
  '- startTime and endTime: 24-hour HH:MM. Give a startTime for a clock time the words state. An hour said without am or pm takes the reading that fits the event (dinner at 8 is 20:00).',
  '- A meal or a part of the day said without a clock time takes its usual start, and timeAssumed is true: breakfast 08:00, brunch 11:00, lunch 12:30, dinner 19:00, morning 09:00, afternoon 14:00, evening or tonight 18:00, night 20:00.',
  '- No clock time and no meal or part of the day: leave startTime and endTime out. The event is all day.',
  '- endTime only when the words give an end or a length. Otherwise leave it out; it becomes one hour.',
  '- endDate: only when the words say it runs over several days ("until Sunday", "from the 3rd to the 5th", "for a week"): the last of those days, YYYY-MM-DD, and date the first (today when none is said). Otherwise leave it out. The end of a repeat is repeat.untilDate, never endDate.',
  '- kind: "task" for something to do rather than attend, said as a to-do or a reminder to oneself ("remind me to …", "I need to …", "to-do: …", "don\'t forget to …", "ich muss …", "erinnere mich daran, … zu …"), and for a deadline or something to hand in, on the day it is due ("the report is due Friday", "submit the form by the 20th", "Abgabe der Seminararbeit am Montag", "Steuererklärung bis 30. Juni"). Otherwise "event", something to do at a clock time included when it is not said that way: "fetch Anna from the airport at nine" is the event "Fetch Anna" with the airport as its location, "hand in the keys at the office at noon" the event "Hand in the keys" at the office. A task\'s title is the thing to do, without those words. A task has no location: a place said for it stays in its title ("return the parcel at the post office").',
  '- title: what it is, in the words and the language of the speaker, without the day, the days it runs over ("Fair until Sunday" is "Fair"), the time, the place with the words that lead to it ("Climb up the Rax with Tom" is "Climb with Tom"), the repeat, a note or a notification, and without command words around it ("add", "schedule", "create an event for"). Company stays in the title: "with Maria" is part of it. So does where a journey goes: "Trip to Rome" and "Flug nach Oslo" are titles whole.',
  '- location: the place it happens at, when one is said, without the word that leads to it ("at", "in", "im"). An outing (a walk, a hike, a ride, a ski tour) happens at the place it names, whichever word leads to it: "a walk around the lake" is at the lake, "Skitour auf die Rax" at the Rax. A person is never a place, and neither is where a journey goes ("to Rome", "nach Oslo", "a drive to the coast"): that is no location. What the title itself names is not a location beside it: "Sauna 7pm" is "Sauna" and no location.',
  '- invite and uninvite: names or addresses exactly as said, only when the words ask to invite someone or to take someone off the guest list ("invite Ben", "add Ben as a guest", "lade Ben ein", "don\'t invite Ben", "remove Ben"). Someone the event is merely with ("lunch with Maria") is not invited.',
  '- repeat: only when the words say it repeats. freq is daily, weekly, monthly or yearly; interval for "every 2 weeks"; count for "5 times"; untilDate as YYYY-MM-DD; byDay lists the weekdays of a weekly rule as MO TU WE TH FR SA SU ("every weekday" is MO to FR; a rule on some days of the week is always weekly, never daily: "daily but not on Wednesdays" is weekly on the other six), with a number in front for a monthly "second Tuesday" (2TU; -1FR is the last Friday).',
  '- notes: text the words ask to note down ("note: bring the contract"), as said.',
  '- reminders: the notifications the words ask for, each as minutes before the start ("remind me an hour before" and "erinnere mich eine Stunde vorher" are 60). Asking for one does not make a to-do.',
  '- nothingToSchedule: true only when the words give nothing to put in a calendar, or ask for something impossible (an end before its start). Otherwise false.',
  '- Never invent a value the words do not give.',
];

const PHRASE_MARKER = 'Phrase: ';

/** The first phrase: a new event or to-do from one sentence. */
export const buildGeneralPhrasePrompt = ({
  calendars,
  clock,
  fallbackDate,
  lists,
  phrase,
  referenceDate,
  timeZone,
}: TunedContainers & {
  /** `HH:MM`, the time of day the words are said at, where it is known. */
  readonly clock?: string | undefined;
  /** The day on show, where the item lands when the words name none. */
  readonly fallbackDate?: string | undefined;
  readonly phrase: string;
  readonly referenceDate: string;
  readonly timeZone: string;
}): string =>
  [
    'Someone typed or dictated one phrase to add something to their calendar. Read it as they',
    'meant it and return the event or to-do as JSON.',
    ...conventions(referenceDate, timeZone, { clock, fallbackDate }),
    ...containerConventions({ calendars, lists }),
    `${PHRASE_MARKER}${phrase}`,
  ].join('\n');

const DRAFT_MARKER = 'Draft: ';
const CHANGE_MARKER = 'Now: ';

/**
 * A later turn: the draft, what was said so far, and what is said now. A
 * draft nothing was said of before is an entry that exists, or a copy of
 * one (what Ask hands the editor): the prompt says so, and every other
 * turn's is as it was. A copy waiting on today for its day says which day
 * the entry it copies is on (`entryDate`): a stretch said of the entry
 * counts from there. A to-do without a due day (`undated`) is shown
 * without one, and the prompt says to write a day only where the words
 * give it: otherwise the answer would echo the placeholder, and "due
 * today" could not be told from words that name no day.
 */
export const buildGeneralChangePrompt = ({
  calendars,
  clock,
  earlier,
  entryDate,
  lists,
  referenceDate,
  state,
  timeZone,
  undated = false,
  utterance,
}: TunedContainers & {
  /** `HH:MM`, the time of day the words are said at, where it is known. */
  readonly clock?: string | undefined;
  readonly earlier: ReadonlyArray<string>;
  readonly entryDate?: string | undefined;
  readonly referenceDate: string;
  readonly state: DraftState | Omit<DraftState, 'date'>;
  readonly timeZone: string;
  readonly undated?: boolean | undefined;
  readonly utterance: string;
}): string =>
  [
    'Someone is adding something to their calendar by talking. Below are the draft so far as',
    'JSON, what they said before, and what they say now. Return the whole draft after what',
    'they say now: every part they did not speak about exactly as it is. A part left out of',
    'your answer is removed from the draft.',
    ...conventions(referenceDate, timeZone, { clock, undated }),
    ...containerConventions({ calendars, lists }),
    'When changing a draft:',
    '- Words that only say where the place is (a city, a district, a street) narrow it: keep the place and add the where after a comma ("Blue Door" and "it\'s in Lisbon" make "Blue Door, Lisbon"). Words that name another place replace it.',
    '- Company said on its own ("with Maria") joins the title ("Lunch" becomes "Lunch with Maria"). Nobody is invited by it.',
    '- A new start keeps the length. "Later" or "earlier" by an amount moves start and end. A new length moves only the end.',
    '- A day said as a stretch from the entry ("two weeks later", "a week after that", "push it back a month", "three days earlier") counts from the day the draft is on; "in two weeks" counts from today.',
    '- A draft with an endDate runs over several days: write endDate in every answer. A new first day keeps the number of days, so move endDate with it; a new last day changes only endDate; for one day again, write endDate the same as date.',
    '- An hour said without am or pm takes the reading nearest the start the draft has.',
    '- invite and uninvite hold only the names said now. guests lists who is invited already; do not return it.',
    '- kind stays as it is.',
    ...(undated
      ? [
          '- The draft is a to-do without a day, so it shows no date. Write date only when the words now give it one ("due today", "on Friday", "bis morgen"). Otherwise leave date out, and it stays without a day.',
        ]
      : []),
    ...(shownNames(calendars).length > 0 || shownNames(lists).length > 0
      ? [
          '- calendar and list: only for words said now that say where it goes ("move it to Family", "put it in the work calendar instead", "doch auf die Einkaufsliste"). The draft does not show where it is: leave both out when the words now say nothing of it.',
        ]
      : []),
    ...(earlier.length === 0
      ? [
          '- Nothing was said before: the draft is an entry that is in the calendar already, or a copy of one to plan again. Words that ask for another one like it ("the same again next week", "plan the next one for Friday", "noch einmal am Montag") change only what they say: the draft is that other one already, with its title, its times and its place.',
        ]
      : []),
    ...(entryDate === undefined
      ? []
      : [
          `- The draft is a copy of an entry on ${entryDate}, put on today until it is given a day of its own: a stretch said of the entry ("two weeks after that", "a month later") counts from ${entryDate}.`,
        ]),
    `${DRAFT_MARKER}${JSON.stringify(state)}`,
    `Said before: ${JSON.stringify(earlier)}`,
    `${CHANGE_MARKER}${utterance}`,
  ].join('\n');

const REFUSED = "That couldn't be read — try rephrasing.";

/** The draft as a general model is shown it: a to-do without a due day without its placeholder. */
const shownState = (draft: TurnDraft): DraftState | Omit<DraftState, 'date'> => {
  const state = draftState(draft);
  if (draft.undated !== true) {
    return state;
  }
  const { date: _placeholder, ...shown } = state;
  return shown;
};

/** A turn of the general path: as the tuned one (`TunedTurn`), with the time zone the conventions name. */
export interface GeneralTurn extends TunedContainers {
  /** `HH:MM`, the time of day the words are said at, where it is known. */
  readonly clock?: string | undefined;
  readonly draft: TurnDraft | undefined;
  readonly earlier: ReadonlyArray<string>;
  /** A first phrase's day on show, where it lands when the words name none. */
  readonly fallbackDate?: string | undefined;
  readonly referenceDate: string;
  readonly text: string;
  readonly timeZone: string;
}

/**
 * One turn through the general prompt: the first phrase, or a change to
 * the draft. The answer is read by the app's own code (`answerResult`),
 * which never reads the words.
 */
export const generalTurn = async (
  model: LanguageModel,
  {
    calendars,
    clock,
    draft,
    earlier,
    fallbackDate,
    lists,
    referenceDate,
    text,
    timeZone,
  }: GeneralTurn,
  {
    adjust,
    onExchange,
  }: {
    /** Changes the answer before it is read (the day on show). */
    readonly adjust?: ((answer: unknown) => unknown) | undefined;
    /** Told the prompt and the answer once the model was asked, whether or not it answered. */
    readonly onExchange?: ((exchange: TunedExchange) => void) | undefined;
  } = {},
): Promise<QuickAddResult | RefineResult> => {
  if (!text.trim()) {
    return { kind: 'rejected', reason: 'Type what you want to schedule.' };
  }
  const prompt =
    draft === undefined
      ? buildGeneralPhrasePrompt({
          calendars,
          clock,
          fallbackDate,
          lists,
          phrase: text,
          referenceDate,
          timeZone,
        })
      : buildGeneralChangePrompt({
          calendars,
          clock,
          earlier,
          entryDate: draft.entryDate,
          lists,
          referenceDate,
          state: shownState(draft),
          timeZone,
          undated: draft.undated,
          utterance: text,
        });
  let answer: unknown;
  try {
    answer = await model.generateJson({
      jsonSchema: generalPhraseSchema({ calendars, lists }),
      prompt,
    });
  } catch {
    onExchange?.({ failed: true, prompt });
    return { kind: 'rejected', reason: REFUSED };
  }
  onExchange?.({ answer, prompt });
  return answerResult(adjust === undefined ? answer : adjust(answer), {
    calendars,
    draft,
    lists,
    referenceDate,
  });
};
