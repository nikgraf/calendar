import { foldSearchText } from '@calendar/core';
import type { AssistantDevice } from './assistantModel.ts';
import { type NameReading, nameReadings, type TunedContainers } from './containerNames.ts';

/**
 * What can be said to the Assistant, as the editor's guide ("What can I
 * say?") and the empty conversation's examples show it, on both apps.
 *
 * Every example is a bench case's words, to the letter, that the
 * Assistant's model reads right: the cases model v6 passed on its bench
 * (`apps/desktop/e2e/bench`, the reports in `calendar-models`), never a
 * blind one, never words written for the guide. `guide.test.ts` beside
 * the bench holds each to its case; a new model release checks them
 * again (a case it fails leaves the guide).
 */

/** Where an example's words come from: a bench case, and the turn of it. */
export interface GuideSource {
  /** `phrase`: `cases/<id>.json`; `finder`: `finder.json`; `ask`: `ask.json`. */
  readonly bench: 'ask' | 'finder' | 'phrase';
  readonly id: string;
  /** The turn of a phrase case (0, the first, when left out). */
  readonly turn?: number;
}

export interface GuideExample {
  /** The calendar or list the words name: an example shown first where one of that name is heard. */
  readonly names?: { readonly kind: 'calendar' | 'list'; readonly name: string };
  /** What it shows, in a few words. */
  readonly shows?: string;
  readonly source: GuideSource;
  readonly words: string;
}

export interface GuideSection {
  readonly examples: ReadonlyArray<GuideExample>;
  /** Under the title: what the section is about, where its words go. */
  readonly note?: string;
  readonly title: string;
  /** Its examples are first phrases: a tap or click puts one in the field. */
  readonly tryable: boolean;
}

const REPEAT: GuideExample = {
  shows: 'A repeat',
  source: { bench: 'phrase', id: 'standup-every-weekday-930' },
  words: 'Standup every weekday at 9:30',
};

const ALERT: GuideExample = {
  shows: 'An alert',
  source: { bench: 'phrase', id: 'event-dentist-with-alert' },
  words: 'Dentist tomorrow at 9, remind me 15 minutes before',
};

const BINS: GuideExample = {
  source: { bench: 'phrase', id: 'task-bins-tonight-at-8' },
  words: 'remind me to take out the bins tonight at 8',
};

const EVENTS: GuideSection = {
  examples: [
    {
      shows: 'A place',
      source: { bench: 'phrase', id: 'saved-change-place' },
      words: "Dinner at Luigi's Saturday at 7pm",
    },
    {
      shows: 'A start and an end',
      source: { bench: 'phrase', id: 'drinks-team-friday-630-830' },
      words: 'Drinks with the team from 6:30 to 8:30pm on Friday',
    },
    {
      shows: 'Several days',
      source: { bench: 'phrase', id: 'span-conference-wednesday-to-friday' },
      words: 'Conference from Wednesday to Friday',
    },
    REPEAT,
    {
      shows: 'Guests: “invite” sends them an invitation',
      source: { bench: 'phrase', id: 'invite-two' },
      words: 'Planning session Monday at 2pm, invite Tom Baker and Anna Lee',
    },
    ALERT,
    {
      shows: 'A note',
      source: { bench: 'phrase', id: 'notes-bring-contract' },
      words: 'Lunch with Tom tomorrow at 1, note: bring the contract',
    },
  ],
  title: 'Events',
  tryable: true,
};

const CONTAINERS: GuideSection = {
  examples: [
    {
      names: { kind: 'calendar', name: 'Work' },
      source: { bench: 'phrase', id: 'calendar-work-offsite' },
      words: 'Team offsite Thursday at 9 in my work calendar',
    },
    {
      names: { kind: 'calendar', name: 'Family' },
      source: { bench: 'phrase', id: 'calendar-family-dentist' },
      words: 'Add a dentist appointment on Monday at 3pm to the Family calendar',
    },
    {
      names: { kind: 'list', name: 'Groceries' },
      source: { bench: 'phrase', id: 'list-groceries-eggs' },
      words: 'eggs and butter on the groceries list',
    },
  ],
  note: 'Say a calendar or a list by its name. A list makes it a to-do.',
  title: 'In a calendar or on a list',
  tryable: true,
};

const TODOS: GuideSection = {
  examples: [
    BINS,
    {
      source: { bench: 'phrase', id: 'dont-forget-passport' },
      words: "Don't forget to renew the passport next week",
    },
    {
      source: { bench: 'phrase', id: 'add-reminder-call-bank' },
      words: 'Add a reminder to call the bank tomorrow',
    },
  ],
  title: 'To-dos',
  tryable: true,
};

const CHANGES: GuideSection = {
  examples: [
    { source: { bench: 'phrase', id: 'flow-calendar-move-work', turn: 2 }, words: 'at 1 instead' },
    { source: { bench: 'phrase', id: 'flow-shift-gym', turn: 1 }, words: 'an hour later' },
    {
      source: { bench: 'phrase', id: 'flow-day-push-to-tomorrow', turn: 1 },
      words: 'push it to tomorrow',
    },
    {
      source: { bench: 'phrase', id: 'flow-calendar-move-work', turn: 1 },
      words: 'move it to the work calendar',
    },
    {
      source: { bench: 'phrase', id: 'flow-guests-add-remove-add', turn: 1 },
      words: 'invite Sarah and Teo',
    },
    {
      source: { bench: 'phrase', id: 'flow-allday-workshop-back', turn: 1 },
      words: 'make it all day',
    },
    {
      source: { bench: 'phrase', id: 'flow-repeat-weekdays-except', turn: 1 },
      words: 'every weekday',
    },
  ],
  note: 'Once it answers, say what to change.',
  title: 'Then change it',
  tryable: false,
};

const FIND_A_TIME: GuideSection = {
  examples: [
    { source: { bench: 'finder', id: 'walk-hour-today' }, words: 'Find an hour for a walk today' },
    {
      source: { bench: 'finder', id: 'run-weekdays-after-5' },
      words: 'Find 45 minutes on weekdays after 5pm for a run',
    },
    {
      source: { bench: 'finder', id: 'thirty-min-except-friday' },
      words: 'Find 30 minutes any day except Friday',
    },
  ],
  note: 'It answers with free times to pick from.',
  title: 'Find a time',
  tryable: true,
};

const ASK = (device: AssistantDevice): GuideSection => ({
  examples: [
    {
      source: { bench: 'ask', id: 'en-latest-lunch-sarah' },
      words: 'When did I last have lunch with Sarah?',
    },
    {
      shows: 'Then, to plan another like it',
      source: { bench: 'ask', id: 'en-act-new-lunch-again-friday' },
      words: "Let's do that again next Friday",
    },
    {
      source: { bench: 'ask', id: 'en-calendar-work-tomorrow' },
      words: "What's on my work calendar tomorrow?",
    },
  ],
  note:
    device === 'Mac'
      ? 'In Search (⌘F), type a question and choose Ask (⌘↩).'
      : 'In Search, type a question and tap Ask.',
  title: 'Ask your calendar',
  tryable: false,
});

/** The guide's sections, in order, on the device it is read on. */
export const guideSections = (device: AssistantDevice): ReadonlyArray<GuideSection> => [
  EVENTS,
  CONTAINERS,
  TODOS,
  CHANGES,
  FIND_A_TIME,
  ASK(device),
];

/** What words do best, after the examples: each a lead and the rest of its sentence. */
export const guideTips = (
  device: AssistantDevice,
): ReadonlyArray<{ readonly lead: string; readonly text: string }> => [
  {
    lead: '“Invite” sends an invitation.',
    text: '“Dinner with Tom Baker” only names him in the title.',
  },
  {
    lead: 'In a change, name the day:',
    text: '“the 18th at 4” rather than a count of weeks.',
  },
  {
    lead: `Delete and mark done with a ${device === 'iPhone' ? 'tap' : 'click'}.`,
    text: 'The Assistant makes and changes entries; it does not delete them.',
  },
];

/** The guide's opening line. */
export const guideIntro = (device: AssistantDevice): string =>
  `Say it the way you would tell someone. ${device === 'iPhone' ? 'Tap' : 'Click'} a phrase to put it in the field; nothing is saved until Save.`;

/** The calendars and lists the Assistant can be told, each as it meets the name. */
export interface GuideNames {
  readonly calendars: ReadonlyArray<NameReading>;
  readonly lists: ReadonlyArray<NameReading>;
}

/** The names a prompt is given (`containerNames`), read for the guide's "Your calendars and lists". */
export const guideNames = ({ calendars, lists }: TunedContainers): GuideNames => ({
  calendars: nameReadings(calendars),
  lists: nameReadings(lists),
});

/** What the guide says under a name that saying will not reach as it is. */
export const nameReadingNote = (kind: NameReading['kind']): string | undefined => {
  switch (kind) {
    case 'address':
      return 'An address is hard to say. A short name you would say works best: rename it where it lives.';
    case 'long':
      return 'Longer than 40 characters: the Assistant is not told this one.';
    case 'past':
      return 'Past the first twelve: the Assistant is not told this one.';
    case 'heard':
      return undefined;
  }
};

/** The examples that name no calendar or list, for anyone: an alert, a repeat, a to-do. */
const GENERAL_CHIPS: ReadonlyArray<GuideExample> = [ALERT, REPEAT, BINS];

/**
 * The empty conversation's three examples: first one that names a
 * calendar or list the Assistant is told of here, where there is such an
 * example, then the general ones.
 */
export const guideChips = (names: GuideNames): ReadonlyArray<GuideExample> => {
  const told = (kind: 'calendar' | 'list', name: string): boolean =>
    (kind === 'calendar' ? names.calendars : names.lists).some(
      (reading) =>
        (reading.kind === 'heard' || reading.kind === 'address') &&
        foldSearchText(reading.name) === foldSearchText(name),
    );
  const named = CONTAINERS.examples.find(
    (example) => example.names !== undefined && told(example.names.kind, example.names.name),
  );
  return [...(named === undefined ? [] : [named]), ...GENERAL_CHIPS].slice(0, 3);
};
