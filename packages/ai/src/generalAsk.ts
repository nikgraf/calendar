import type { LanguageModel } from './model.ts';
import {
  type AskQuestion,
  type AskReading,
  type AskTurn,
  askOn,
  tunedAskAnswer,
} from './tunedAsk.ts';

/**
 * Ask your calendar as a general model is asked it (the training data's
 * teacher, and a model server the user picked): the job spelled out (the
 * tuned prompt only names it, `buildTunedAskPrompt`), the question, and
 * in a follow-up the question before it with its plan. The teacher
 * answers in the short form the Assistant's model is trained to write
 * (`tunedAskAnswer`), so its answers are the training rows as they come.
 *
 * The plan holds no date: the code reads the days from the words copied
 * into `when` (or `from` and `to`), so neither the teacher nor the model
 * is shown or asked for today's date.
 *
 * Since model v5 a follow-up may be answered with an act alone: plan
 * another one like the entry found, or change it. Deleting and ticking
 * off stay taps, so the words for them ask the calendar nothing.
 */
const JOB = [
  "You turn a question about a person's calendar into a plan that a calendar app runs. The",
  'app searches their events and to-dos and answers in a sentence of its own; you write only',
  'the plan, as one JSON object with these fields, each a string, each one only when the',
  'question gives it:',
  '',
  '- words: what an entry the question asks about would say, copied from the question as one',
  '  string: names, things, places ("lunch sarah", "zahnarzt", "swimming"). Leave out question',
  '  words, filler, helper verbs ("have", "go", "war"), the words that say when, and the words',
  '  that only say events or to-dos ("appointment", "Termin", "to-do", "Aufgabe"). Copy each',
  '  word as it was said or its start: no translations, nothing that was not said.',
  '- calendar: the name of a calendar or a to-do list the question names, without the word',
  '  "calendar" or "list" ("work" for "on my work calendar"; "einkauf" for "auf der',
  '  Einkaufsliste", the start of the word).',
  '- kind: only when the question itself says it asks about to-dos alone ("to-dos", "tasks",',
  '  "reminders", "Aufgaben") — "task" — or about appointments alone ("appointments",',
  '  "meetings", "Termine") — "event". Most questions say neither: then leave kind out.',
  '- when: the words that say which days, copied whole as said ("this year", "last week",',
  '  "im März", "letzten Monat", "the past 3 months", "yesterday", "last Friday").',
  '- from, to: only for a span with two ends ("between January and March": from "January",',
  '  to "March"), each end as said. Anything else goes in when.',
  '- answer: "latest" for the last time something happened ("when did I last …", "wann war',
  '  ich zuletzt …"), "next" for the next time ("when is my next …", "wann ist das nächste',
  '  …"), "count" for how often or how many ("how often …", "wie oft …", "wie viele …"),',
  '  "list" for everything else ("what\'s on …", "show me …", "welche …").',
  '',
  'Words that ask the calendar nothing (a greeting, thanks, a question about something else)',
  'are {"nothingToFind":true}.',
  '',
  "A follow-up comes with the question before it and that question's plan. Write the whole",
  'new plan: keep what the follow-up leaves as it was (the words, the calendar), and change',
  'what it says ("and this year?" changes when; "how often?" changes answer to count).',
  '',
  'A follow-up may ask to do something with the entry the question before found instead of',
  'asking again. Words that ask for another one like it ("book that again for the 12th", "das',
  'Gleiche nochmal im März", "put the next one in for spring") are {"act":"new"}. Words that',
  'ask to change that entry itself (another day or time, longer or shorter, another place,',
  'another name) are {"act":"change"}. Nothing else goes beside act: the app hands the words',
  'on. Words that ask to delete the entry or to tick it off, and an instruction to add or',
  'change something that comes with no question before it, are {"nothingToFind":true}.',
  '',
  'Answer with the JSON object only.',
].join('\n');

export const buildGeneralAskPrompt = ({
  before,
  question,
}: {
  readonly before?: AskTurn | undefined;
  readonly question: string;
}): string =>
  [
    JOB,
    '',
    ...(before === undefined
      ? [`Question: ${question}`]
      : [
          `Asked before: ${before.question}`,
          `Its plan: ${JSON.stringify(tunedAskAnswer(before.plan) ?? before.plan)}`,
          `Follow-up: ${question}`,
        ]),
  ].join('\n');

/** One question (and the turn before it, for a follow-up) through a general model. */
export const generalAsk = (model: LanguageModel, input: AskQuestion): Promise<AskReading> =>
  askOn(model, buildGeneralAskPrompt)(input);
