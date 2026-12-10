import { Temporal } from '@calendar/core';
import { CAPTURE_TEXT_MARKER } from './capture.ts';
import type { FindTimeParse } from './findTime.ts';
import { buildGeneralAskPrompt } from './generalAsk.ts';
import { buildGeneralCapturePrompt } from './generalCapture.ts';
import { FIND_TIME_PHRASE_MARKER } from './generalFinder.ts';
import { namedWeekdays, periodOf, periodTimes } from './grounding.ts';
import type { LanguageModel } from './model.ts';
import { TextRecognitionError, type ImageInput, type TextRecognizer } from './textRecognition.ts';
import { TUNED_CAPTURE_LINE } from './tunedCapture.ts';

/**
 * A stand-in for the models both e2e suites can run on any machine. It
 * does no language work: the input is written in a tiny grammar, one
 * event per line —
 *
 *     Title | +N or YYYY-MM-DD | HH:MM-HH:MM | Location
 *
 * — and `+N` counts days from today, so a spec never computes a date.
 *
 * - The Assistant's tuned prompt (`tuned.ts`, asked without a schema): a
 *   first phrase in the grammar, with extras after a fifth bar
 *   (`invite A and B`, `remind N`, `calendar Work`, `list Shopping`,
 *   `note: …`), makes an event; `todo:` in front makes a to-do; any other
 *   phrase is a title. A later turn answers the draft it was shown,
 *   changed only by what the turn names: the grammar with empty parts
 *   unchanged (`| | 10:00-11:00`), or one extra (`invite Tom`,
 *   `remove Anna`, `remind 60`, `note: …`, `due +0`, `repeat weekly`,
 *   `repeat none`, `calendar Family`, `list Errands`). As the trained
 *   model does, it writes a day only where the words give one (`+N`,
 *   `due +N`): the app puts the rest on the day on show, or keeps the
 *   draft's. A calendar or a list is written as the turn names it; the
 *   app keeps one it listed in the prompt. `new:` or `change:` in front
 *   of a turn (what Ask hands on, below) is left out.
 * - Capture (`Events from a text as JSON.`, no schema): one event per
 *   line of the grammar, a span's day part `+N..+M`, its first and last
 *   day.
 * - A finder sentence (`find 30 min tomorrow morning | Focus`): a length
 *   (`30 min`, `2 h`, `an hour`), a day (`today`, `tomorrow`, `this
 *   week`, `next week`, `+N`), a part of the day or a meal (its bounds),
 *   weekdays by name, and the title after the bar; a length only where
 *   one is said.
 * - A question (`Calendar question as JSON.`): `words | when | answer |
 *   calendar` (`lunch sarah | last month | count`), each part copied into
 *   the plan; words without a bar are all words, listed. A follow-up
 *   starts from the plan it was shown, changed by the parts given
 *   (`| this year | count`). `nothing` asks the calendar nothing; `new:`
 *   or `change:` in front (`new: | +7`) asks to plan another one like
 *   what was found, or to change it, and the editor's Assistant then
 *   reads the same words as a turn.
 *
 * The general prompts a model server is asked (`generalJobs`) are
 * answered in the same grammar, as a general model answers them: a
 * phrase's answer is the whole draft, its day written always (the day on
 * show where the words give none), and a finder answer comes under its
 * schema. The fixture tells the prompts apart by their first line, or a
 * general prompt's schema.
 */

const TIME_RANGE = /^(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const textAfter = (prompt: string, marker: string): string => {
  const index = prompt.indexOf(marker);
  if (index === -1) {
    throw new Error(`fixture model: the prompt has no "${marker.trim()}" marker`);
  }
  return prompt.slice(index + marker.length);
};

/** The tuned prompt's today: the day list's entry marked "(today)". */
const TUNED_TODAY = /Days: \w+ (\d{4}-\d{2}-\d{2}) \(today\)/;

/** A day in the fixture grammar: `+N` days from today, or `YYYY-MM-DD`. */
const tunedDay = (token: string, today: string): string | undefined => {
  const day = token.trim();
  const relative = /^([+-]\d+)$/.exec(day);
  if (relative) {
    return Temporal.PlainDate.from(today)
      .add({ days: Number(relative[1]) })
      .toString();
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
};

const names = (text: string): ReadonlyArray<string> =>
  text
    .split(/\s*,\s*|\s+and\s+/)
    .map((name) => name.trim())
    .filter((name) => name !== '');

/** What Ask hands on with the words of an act: `new:` or `change:` in front. */
const ACT_PREFIX = /^(new|change):\s*/i;

/**
 * The extras a turn names, comma-separated: `invite A and B`, `remove A`,
 * `remind N` (minutes), `note: text` (to the end), `due +N`,
 * `repeat weekly` / `repeat none`, `calendar Name`, `list Name`. Applied
 * to the answer so far.
 */
const withExtras = (
  answer: Record<string, unknown>,
  text: string,
  today: string,
): Record<string, unknown> => {
  let next = { ...answer };
  let rest = text.trim();
  while (rest !== '') {
    const note = /^note:\s*(.*)$/is.exec(rest);
    if (note) {
      const said = (note[1] ?? '').trim();
      const notes = typeof next['notes'] === 'string' ? next['notes'] : '';
      next = { ...next, notes: notes === '' ? said : `${notes}\n${said}` };
      break;
    }
    const comma = rest.indexOf(',');
    const part = (comma === -1 ? rest : rest.slice(0, comma)).trim();
    rest = comma === -1 ? '' : rest.slice(comma + 1).trim();
    const invite = /^invite\s+(.+)$/i.exec(part);
    const remove = /^(?:remove|uninvite)\s+(.+)$/i.exec(part);
    const remind = /^remind\s+(\d+)$/i.exec(part);
    const due = /^due\s+([+-]\d+)$/i.exec(part);
    const repeat = /^repeat\s+(daily|weekly|monthly|yearly|none)$/i.exec(part);
    const container = /^(calendar|list)\s+(.+)$/i.exec(part);
    if (container?.[1] && container[2]) {
      next = { ...next, [container[1].toLowerCase()]: container[2].trim() };
    } else if (invite?.[1]) {
      // The rest of the turn, commas and all, names the people.
      next = { ...next, invite: names([invite[1], rest].filter(Boolean).join(', ')) };
      rest = '';
    } else if (remove?.[1]) {
      next = { ...next, uninvite: names([remove[1], rest].filter(Boolean).join(', ')) };
      rest = '';
    } else if (remind?.[1]) {
      const reminders: ReadonlyArray<unknown> = Array.isArray(next['reminders'])
        ? next['reminders']
        : [];
      next = { ...next, reminders: [...reminders, Number(remind[1])] };
    } else if (due?.[1]) {
      const date = tunedDay(due[1], today);
      next = date ? { ...next, date } : next;
    } else if (repeat?.[1]) {
      const freq = repeat[1].toLowerCase();
      const { repeat: _old, ...without } = next;
      next = freq === 'none' ? without : { ...without, repeat: { freq } };
    }
  }
  return next;
};

/**
 * A `Title | +N | HH:MM-HH:MM | Location | extras` line laid over the
 * answer so far: an empty part leaves its field as it is.
 */
const withGrammar = (
  answer: Record<string, unknown>,
  line: string,
  today: string,
): Record<string, unknown> => {
  const [title = '', when = '', time = '', location = '', ...extras] = line
    .split('|')
    .map((part) => part.trim());
  const date = tunedDay(when, today);
  const range = TIME_RANGE.exec(time);
  const { endTime: _end, ...withoutEnd } = answer;
  const timed = range?.[1]
    ? { ...withoutEnd, startTime: range[1], ...(range[2] ? { endTime: range[2] } : {}) }
    : answer;
  return withExtras(
    {
      ...timed,
      ...(title ? { title } : {}),
      ...(date ? { date } : {}),
      ...(location ? { location } : {}),
    },
    extras.join('|'),
    today,
  );
};

/**
 * The tuned prompt (`tuned.ts`), answered the way the trained model
 * answers: the whole draft after the turn, written short, its day only
 * where the words give one. A first phrase in the grammar makes an event
 * (`todo:` in front makes a to-do); any other phrase is a title. A later
 * turn starts from the draft it was shown, unchanged where the turn says
 * nothing — the grammar line, or one extra (`invite Tom`, `remind 60`,
 * `note: …`, `due +0`, `repeat weekly`).
 */
/** A first phrase in the grammar: an event, a to-do with `todo:` in front, or a title alone. */
const firstFixtureAnswer = (phrase: string, today: string): Record<string, unknown> => {
  const said = phrase.trim().replace(ACT_PREFIX, '');
  const task = /^todo:\s*/i.test(said);
  const words = said.replace(/^todo:\s*/i, '');
  const base = { kind: task ? 'task' : 'event', title: words };
  return words.includes('|') ? withGrammar(base, words, today) : base;
};

/** A later turn over the draft it was shown: the grammar line, or extras. */
const changedFixtureAnswer = (
  draft: Record<string, unknown>,
  change: string,
  today: string,
): Record<string, unknown> => {
  const said = change.trim().replace(ACT_PREFIX, '');
  return said.includes('|') ? withGrammar(draft, said, today) : withExtras(draft, said, today);
};

const tunedFixtureAnswer = (prompt: string): Record<string, unknown> => {
  const today = TUNED_TODAY.exec(prompt)?.[1];
  if (today === undefined) {
    throw new Error('fixture model: the tuned prompt names no day as today');
  }
  const draftLine = /^Draft: (.*)$/m.exec(prompt)?.[1];
  if (draftLine === undefined) {
    return firstFixtureAnswer(textAfter(prompt, 'Phrase: '), today);
  }
  // The draft's days stay unwritten unless the turn gives one: the code keeps them, and moves a
  // last day with the first, as it does for the trained model.
  const {
    date: _shown,
    endDate: _last,
    ...draft
  } = JSON.parse(draftLine) as Record<string, unknown>;
  return changedFixtureAnswer(draft, textAfter(prompt, 'Now: '), today);
};

/**
 * A general phrase prompt (`generalPhrase.ts`), answered as a general
 * model answers it: the whole draft, its day written always, the day on
 * show where the words give none.
 */
const generalPhraseFixtureAnswer = (prompt: string): Record<string, unknown> => {
  const today = /Today is (\d{4}-\d{2}-\d{2})/.exec(prompt)?.[1];
  if (today === undefined) {
    throw new Error('fixture model: the general phrase prompt names no day as today');
  }
  const draftLine = /^Draft: (.*)$/m.exec(prompt)?.[1];
  if (draftLine === undefined) {
    const onShow = /No day said means (\d{4}-\d{2}-\d{2})\./.exec(prompt)?.[1] ?? today;
    const answer = firstFixtureAnswer(textAfter(prompt, 'Phrase: '), today);
    return { date: onShow, nothingToSchedule: false, ...answer };
  }
  const draft = JSON.parse(draftLine) as Record<string, unknown>;
  const change = /^Now: (.*)$/m.exec(prompt)?.[1] ?? '';
  return { nothingToSchedule: false, ...changedFixtureAnswer(draft, change, today) };
};

const LENGTH = /\b(\d+)\s*(min|h)\b|\b(an hour)\b/i;

const span = (start: Temporal.PlainDate, end: Temporal.PlainDate) => ({
  windowEndDate: end.toString(),
  windowStartDate: start.toString(),
});

/** The window a finder sentence names: a day, this week or next, from `today`. */
const finderWindow = (
  words: string,
  today: string,
): Pick<FindTimeParse, 'windowEndDate' | 'windowStartDate'> => {
  const day = Temporal.PlainDate.from(today);
  const sunday = day.add({ days: 7 - day.dayOfWeek });
  const offset = /(?:^|\s)\+(\d+)\b/.exec(words)?.[1];
  if (/\bnext week\b/i.test(words)) {
    return span(sunday.add({ days: 1 }), sunday.add({ days: 7 }));
  }
  if (/\bthis week\b/i.test(words)) {
    return span(day, sunday);
  }
  if (/\btomorrow\b/i.test(words)) {
    return span(day.add({ days: 1 }), day.add({ days: 1 }));
  }
  if (/\btoday\b/i.test(words)) {
    return span(day, day);
  }
  return offset === undefined
    ? {}
    : span(day.add({ days: Number(offset) }), day.add({ days: Number(offset) }));
};

/** A finder sentence in the fixture's grammar, as a model reads it: only what it says. */
const finderFixtureAnswer = (phrase: string, today: string): FindTimeParse => {
  const [words = '', title] = phrase.split('|').map((part) => part.trim());
  const length = LENGTH.exec(words);
  const durationMinutes =
    length === null
      ? undefined
      : length[3] === undefined
        ? Number(length[1]) * (length[2]?.toLowerCase() === 'h' ? 60 : 1)
        : 60;
  const period = periodOf(words);
  const bounds = period === undefined ? undefined : periodTimes(period);
  const daysOfWeek = namedWeekdays(words);
  return {
    ...(daysOfWeek.length === 0 ? {} : { daysOfWeek }),
    ...(durationMinutes === undefined ? {} : { durationMinutes }),
    ...(bounds === undefined
      ? {}
      : { earliestTime: bounds.earliestTime, latestTime: bounds.latestTime }),
    ...(title ? { title } : {}),
    ...finderWindow(words, today),
  };
};

/** Find a time's prompt, the Assistant's (`Free time as JSON.`) or a general model's: its today. */
const finderToday = (prompt: string): string => {
  const today = TUNED_TODAY.exec(prompt)?.[1] ?? /^Today is (\d{4}-\d{2}-\d{2})/m.exec(prompt)?.[1];
  if (today === undefined) {
    throw new Error('fixture model: the finder prompt names no day as today');
  }
  return today;
};

/** A capture line's day part: `+N`, a whole date, or a span `+N..+M` with its last day. */
const capturedDays = (when: string, today: string): { date?: string; endDate?: string } => {
  const [first = '', last] = when.split('..');
  const date = tunedDay(first, today);
  const endDate = last === undefined ? undefined : tunedDay(last, today);
  return {
    ...(date === undefined ? {} : { date }),
    ...(endDate === undefined ? {} : { endDate }),
  };
};

/**
 * A capture prompt, the Assistant's (`tunedCapture.ts`) or a general
 * model's (`generalCapture.ts`, which lists the days too), answered as
 * the trained model writes it: one event per line of the grammar, its day
 * as a whole date, a span's last day after `..` (`+1..+3`).
 */
const captureFixtureAnswer = (prompt: string): Record<string, unknown> => {
  const today = TUNED_TODAY.exec(prompt)?.[1];
  if (today === undefined) {
    throw new Error('fixture model: the capture prompt names no day as today');
  }
  const events = textAfter(prompt, CAPTURE_TEXT_MARKER)
    .split('\n')
    .flatMap((line) => {
      const [title = '', when = '', time = '', location = ''] = line
        .split('|')
        .map((part) => part.trim());
      if (title === '') {
        return [];
      }
      const range = TIME_RANGE.exec(time);
      return [
        {
          title,
          ...capturedDays(when, today),
          ...(range?.[1] ? { startTime: range[1] } : {}),
          ...(range?.[2] ? { endTime: range[2] } : {}),
          ...(location ? { location } : {}),
        },
      ];
    });
  return { events };
};

/**
 * A question prompt, the Assistant's (`tunedAsk.ts`) or a general
 * model's (`generalAsk.ts`), answered with the parts the grammar names.
 */
const askFixtureAnswer = (prompt: string): Record<string, unknown> => {
  const shown = /^(?:Plan|Its plan): (.*)$/m.exec(prompt)?.[1];
  const question = (/^(?:Now|Follow-up|Question): (.*)$/m.exec(prompt)?.[1] ?? '').trim();
  if (/^nothing\b/i.test(question)) {
    return { nothingToFind: true };
  }
  const act = ACT_PREFIX.exec(question)?.[1];
  if (act !== undefined) {
    return { act: act.toLowerCase() };
  }
  const plan = shown === undefined ? {} : (JSON.parse(shown) as Record<string, unknown>);
  if (!question.includes('|')) {
    return { ...plan, answer: plan['answer'] ?? 'list', words: question };
  }
  const [words = '', when = '', answer = '', calendar = ''] = question
    .split('|')
    .map((part) => part.trim());
  return {
    ...plan,
    ...(answer ? { answer } : {}),
    ...(calendar ? { calendar } : {}),
    ...(when ? { when } : {}),
    ...(words ? { words } : {}),
  };
};

/** The first line of a general prompt that is asked without a schema. */
const firstLine = (prompt: string): string => prompt.slice(0, prompt.indexOf('\n'));
const GENERAL_ASK_LINE = firstLine(buildGeneralAskPrompt({ question: '' }));
const GENERAL_CAPTURE_LINE = firstLine(
  buildGeneralCapturePrompt({ referenceDate: '2026-01-01', text: '' }),
);

/** A prompt asked without a schema: the tuned ones, and a general question or capture. */
const unschemaAnswer = (prompt: string): unknown => {
  if (prompt.startsWith('Calendar entry as JSON')) {
    return tunedFixtureAnswer(prompt);
  }
  if (prompt.startsWith('Free time as JSON.')) {
    return finderFixtureAnswer(textAfter(prompt, FIND_TIME_PHRASE_MARKER), finderToday(prompt));
  }
  if (prompt.startsWith('Calendar question as JSON.') || prompt.startsWith(GENERAL_ASK_LINE)) {
    return askFixtureAnswer(prompt);
  }
  if (prompt.startsWith(TUNED_CAPTURE_LINE) || prompt.startsWith(GENERAL_CAPTURE_LINE)) {
    return captureFixtureAnswer(prompt);
  }
  throw new Error('fixture model: unsupported prompt');
};

export const makeFixtureLanguageModel = (): LanguageModel => ({
  generateJson: async ({ jsonSchema, prompt }) => {
    if (jsonSchema === undefined) {
      return unschemaAnswer(prompt);
    }
    const properties = isRecord(jsonSchema) ? jsonSchema.properties : undefined;
    if (isRecord(properties) && 'windowStartDate' in properties) {
      return finderFixtureAnswer(textAfter(prompt, FIND_TIME_PHRASE_MARKER), finderToday(prompt));
    }
    if (isRecord(properties) && 'nothingToSchedule' in properties) {
      return generalPhraseFixtureAnswer(prompt);
    }
    throw new Error('fixture model: unsupported schema');
  },
  status: async () => 'ready',
});

/**
 * "Recognises" an image whose bytes are UTF-8 text — a spec pastes a text
 * file as an image and the whole image path runs without Vision.
 */
export const fixtureTextRecognizer: TextRecognizer = {
  recognizeText: async (image: ImageInput) => {
    if (image.kind !== 'base64') {
      throw TextRecognitionError.make({ message: 'The fixture recognizer reads base64 only.' });
    }
    try {
      const bytes = Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      throw TextRecognitionError.make({ message: 'Not base64.' });
    }
  },
};
