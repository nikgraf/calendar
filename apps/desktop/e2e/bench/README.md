# Model bench

The Assistant's phrases and follow-up turns on real models, side by side, scored
by where a person would put the event. Measured, never gated: it prints
a table, writes a report and passes. Never part of `pnpm test` or the
e2e suite — it skips itself unless `MODEL_BENCH=1`.

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

Set the variables inline or `export` them: a bench whose `MODEL_BENCH`
is not "1" skips itself without a word (`docs/platform-notes.md` → Shell
and tooling, on zsh).

| Variable                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MODEL_BENCH_HELPER`          | The desktop helper binary, which hears the recordings and asks MapKit; default the package's own `helper/.build/release` build (`pnpm --filter @calendar/desktop build:helper`). Apple's model left the bench on 2026-12-08; its reports, `apple` and `apple-required`, stay comparable by name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MODEL_BENCH_OLLAMA`          | Ollama models, comma-separated (`gemma3:4b,gemma3:12b`); `MODEL_BENCH_OLLAMA_URL` the server (`http://localhost:11434`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MODEL_BENCH_OPENAI`          | Models behind an OpenAI-compatible endpoint, comma-separated; `MODEL_BENCH_OPENAI_URL` the base up to `/v1` (`http://localhost:1234/v1`; Ollama's is `http://localhost:11434/v1`), `MODEL_BENCH_OPENAI_KEY` its key, `MODEL_BENCH_OPENAI_EXTRA` JSON joined to every request body (`{"reasoning_effort":"none"}` stops a reasoning model thinking aloud on Ollama); it may not name the model, the messages or the response format, and the report keeps it with the endpoint (`settings`). This path sends the strict schema: every field required, an optional one nullable. `MODEL_BENCH_OPENAI_JSON=object` is for a server with JSON mode only (DeepSeek's API): the schema then goes into the prompt; a busy server (429, 5xx) and a blank JSON-mode answer are asked again. |
| `MODEL_BENCH_PIPELINE`        | What runs around the model, comma-separated: `tuned` (the default), `plain`. See Arms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `MODEL_BENCH_CASES`           | Only the cases whose id contains a term or whose tags hold it (`flow,de`). A selection leaves the blind cases out: a run of a few cases would give a blind one's outcome away by its counts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `MODEL_BENCH_STT`             | `off`: every recording's transcript is parsed, nothing is heard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MODEL_BENCH_LANGUAGE`        | The language the device listens in (`en-US`): every recording is heard in it, a German sentence too, as a phone does. Without it each case is heard in its own language.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MODEL_BENCH_SECOND_LANGUAGE` | The second language a phrase is read in beside it (Settings › Dictation): a locale, `auto` (what this Mac comes to) or `off`. Without it the bench's other language (German beside English, English beside German).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MODEL_BENCH_PARAKEET`        | The folder Parakeet's files are in: each recording is then read with Parakeet too, listening for the address book's names, and its reading is the phrase, as in the app once it is downloaded. Without it Apple's recogniser alone writes the phrase.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `MODEL_BENCH_RECOGNISER`      | `cohere`: Cohere Transcribe 2.0 Nano reads each recording in Parakeet's place, with the same names to listen for, as the apps do since Cohere is the one offered. `MODEL_BENCH_PARAKEET`'s folder then holds Cohere's files too. Without it Parakeet reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `MODEL_BENCH_PLACE_NAMES`     | `cases`: the places the run's cases mean (each `expect.place`'s first name) are Parakeet's names beside the address book's people, as the calendar of someone who has been to each hands them on. Without it Parakeet listens for the people alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MODEL_BENCH_PLACES`          | `mapkit`: each place a case says is meant (`expect.place`) is asked of the app's place lookup against MapKit (the helper's), with the hearing's other readings of it, as a dictated turn asks. Without it the location's text decides. MapKit lets through about forty calls a minute, so a run of the recordings takes a quarter of an hour longer; a lookup that the network or the limit let down is asked again, three times in all, and what still failed is counted with the places (its miss may be that).                                                                                                                                                                                                                                                                  |
| `MODEL_BENCH_CONTAINERS`      | `default`: every case that lists no calendars or to-do lists of its own is shown the default ones (`DEFAULT_CONTAINERS` in `cases.ts`, the ask bench's names), without a name that shares a word with what the case says. What names in the prompt do to phrases that say nothing of them: a calendar the model invents fails the unsaid or the unchanged rule. Without it such a case's prompts list none, as before model v5.                                                                                                                                                                                                                                                                                                                                                    |
| `MODEL_BENCH_COMPARE`         | An earlier report (JSON) to print the difference to: the cases that flipped, the fields that moved, and how often chance alone would flip as many cases one way. A run of several models or arms compares each with its own earlier report; a run of one model on one arm (one served model, one pipeline) compares it with whatever report is named, another model's too (v2 beside v3).                                                                                                                                                                                                                                                                                                                                                                                          |
| `MODEL_BENCH_BLIND`           | `show`: the blind cases are printed like the open ones. For fixing an expectation, never while briefs or prompts are written (see Blind cases).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `MODEL_BENCH_TODAY`           | The day the run reads its phrases on (`YYYY-MM-DD`); default the clock's. What "this week" and "Friday" mean moves with the day, so two runs are compared on one day: name the earlier run's (its report's `today`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `MODEL_BENCH_RESCORE`         | Earlier reports (files, or a folder of them, comma-separated) scored again by the checks as they are now, without asking any model; each is written as a new report that names the run it came from, in its file name too. A recorded turn's "the transcript passes" is scored again where the report kept the transcript's outcome, and left out where it did not: a heard turn that passed when it ran and fails now is counted as not judged, since its transcript was never read. A place is scored by the lookup the report kept. A case that is gone, or has other turns or words than the model answered, stays as the report had it and is named. For a change to the checks or to an expectation alone; a changed address book, recording or place name needs a run.      |
| `MODEL_BENCH_OUT`             | Where reports go; default `output/bench/` (gitignored).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## Arms

A model is one half of a result; what runs around it is the other.
`MODEL_BENCH_PIPELINE` lists the arms to run, each a report of its own
(`openai:<model>+tuned`, `openai:<model>+plain`):

- `tuned`: the app's own code (`@calendar/ai`, `tunedTurn`), for a model
  trained on its answers: the Assistant's model on both apps. The prompt
  is the days, the draft and the words; the code after it checks shapes,
  fills a form's defaults and holds a repeat to the editor's rules, and
  never reads the phrase. It asks with no schema of the fields: the
  model learnt to write a draft short, and the strict schema would have
  a server write every field. It holds the answer to its job's shape
  as both apps do (`tunedAnswerShape`: one object; a capture answer's
  events at most `MAX_ANSWER_EVENTS`), which changes no valid answer
  and keeps an unescaped `"` or a list that runs out of tokens from
  losing a whole answer. A day it cannot look up in the days it is shown, and a
  repeat with a weekday ruled out, it writes as they were said ("14",
  "03-14", "+2w"; "draft+2w" for a stretch counted from the entry a
  later turn is said to, "two weeks later"; `except` beside the rule),
  and code that reads no phrase works them out (`said.ts`). An answer may also write the last
  day of several (`endDate`, a whole date or as it was said, counted
  from the first day); v2 was never trained to, the next version is. A
  model that was not trained for it has nothing to go by. Data, training and serving: `train/README.md`.
- `plain`: one prompt per turn that states the product's conventions in
  prose and asks for the whole draft, the same code after it
  (`generalPhrase.ts` in `@calendar/ai`, `plain.ts` here). It is what a
  capable general model does on its own, the arm the training data's
  teacher answers, and what the app asks a model server.

The app's former arms (`app`: the rules pipeline over Apple's or a
served model; `raw`: its prompts without the rules) left with the rules
(2026-11-13, #307); their reports stay comparable by name.

### Local models

The Assistant's file runs on the `llama-server` the Mac app bundles
(`pnpm --filter @calendar/desktop build:llama`), asked the way the app
asks it:

```bash
apps/desktop/llama/.build/llama-server -m maytide-assistant-q8_0.gguf -c 4096 -n 1024 -np 1 -ngl 99 --port 8090 --offline --reasoning off
MODEL_BENCH=1 E2E=1 MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1 MODEL_BENCH_OPENAI=assistant-v1 pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

The bundled server is the llama.cpp the phone runs: all 70 answers of
each published file (Q4_K_M and Q8_0) on an iPhone 16 matched the same
file's on the Mac, so the Mac's score of a GGUF stands for the phone's.

General models on the plain arm run through Ollama's OpenAI-compatible
endpoint, so they get the strict schema, with thinking switched off (a
reasoning model answers in a second instead of twenty, and the smallest
never stops thinking):

```bash
MODEL_BENCH=1 E2E=1 MODEL_BENCH_PIPELINE=plain MODEL_BENCH_OPENAI_URL=http://127.0.0.1:11434/v1 MODEL_BENCH_OPENAI_EXTRA='{"reasoning_effort":"none"}' MODEL_BENCH_OPENAI=gemma4:e2b-it-q4_K_M,qwen3.5:2b-q4_K_M pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

`MODEL_BENCH_OLLAMA` asks Ollama the way the app's own setting does: the
request `ollamaChatRequest` (`served.ts` in `@calendar/ai`) builds, the strict schema as
`format` and `think: false`, except find a time's sentences, which go
without the switch so a model that can reason does (the finder bench
measures them that way). Ollama's `/v1` hands the command above the
same schema and switch; only the context differs (the app asks for
16,384 tokens, `/v1` takes the model's default), and its extra goes
with every question, find a time's too. A model that answers
`think: false` with no text (gpt-oss, on some releases) the app asks
again without it, and a find-a-time sentence a model has not answered
thinking within 45 s it asks as any other; the bench waits the full
time and counts the empty answer, so it shows what the model does.
Constrained answers have no length limit on a text field: a model that
believes it is done can go on inside the last string ("Dinner with Teo…
Correction: the prompt asks for JSON"), and which field comes last
changes how often.

## Cases

One file per case under `cases/`, a list of turns. The first turn is a
phrase, every later one a change to the draft it left, as the Assistant's
thread does. The report keeps the raw model answers per turn.

```json
{
  "lang": "en",
  "tags": ["flow", "guests"],
  "turns": [
    {
      "input": { "text": "Dinner with Teo next Friday" },
      "expect": {
        "title": "dinner with teo",
        "weekday": 5,
        "startTime": "19:00",
        "endTime": "20:00"
      }
    },
    {
      "input": { "audio": "flow-dinner-2.m4a", "transcript": "make it 8" },
      "expect": { "startTime": "20:00", "endTime": "21:00" }
    }
  ]
}
```

- `input` is `{ "text" }`, or `{ "audio", "transcript" }`: a file under
  `audio/` and what it says, word for word. The recording is heard as
  the app hears a phrase (Recordings, below); the transcript gives the
  word error rate, and when the turn failed on words that are not the
  transcript's to the letter (a word misheard, or only the recogniser's
  punctuation and spelling), the transcript is parsed too, so the table
  says whether the words as said would have passed. A missing file runs as its transcript
  (`audio: "missing"` in the report).
- `expect` says where a person would put it — never a literal date, the
  bench runs on "today". `weekday` (ISO, 1 Monday) or `dayOffset` (0
  today); `dayOfMonth` and `month` for a date said by its number ("the
  23rd", "Oct 20"), which is also held to the next such day from today
  on (a later turn may keep the month of the draft it changes instead,
  as the app does); `afterEntry` for a day said as a stretch of the
  entry ("two weeks later", "push it back a month": `2w`, `1m`, `-3d`),
  counted from the day of the draft the turn changes, or of the entry a
  copy waits for; `startTime`/`endTime` as `HH:MM` (a task has only a start);
  `spanDays` (the days it runs past its first: 1 for an end after
  midnight) or `endWeekday` (the ISO weekday of its last day, for an end
  said by its weekday: "until Friday" is a span that moves with the day
  the bench runs on); `isAllDay`; `assumedTime` (the times came from a meal or part of the
  day); `kind` (`event`/`task`; the first turn is an event unless it
  says `task`); `title` (whole, compared folded: case,
  accents, ß; a list names several a person would accept) or
  `titleIncludes`; `location` (folded part, or `null` for
  none) or `locationIs` (whole, folded: a turn that must not keep what
  was there), and beside either `place`, MapKit's names for the place
  meant: where the run asks MapKit (`MODEL_BENCH_PLACES=mapkit`) the
  location is right when the app's lookup takes the place or offers it
  to pick, whatever the text reads (a name heard as "Figelmuller" that
  still finds Figlmüller), and by its text where the lookup finds none
  or is not asked, and where a later turn left the location as it was
  (the place found is then the one the draft had); `repeat`, an event's or a to-do's (`freq`, `interval`, `count`, `untilMonth`, `byDay` as
  weekday codes for a weekly rule and with their place in the month for
  a monthly one, `1TU` the first Tuesday and `-1FR` the last Friday, or
  `null`);
  `guests` (`emails` after the turn and `choices` still to pick from,
  both as sets, absent meaning none); `notes` (folded part); `reminders`
  (minutes before, any order); `calendar` or `list` (the calendar the
  words put an event in, the list they put a to-do on, by a name the
  case lists, or `null` for none said); `rejected: true` when the turn
  must be refused.
- `calendars` and `lists`, beside `lang`, are the names of the calendars
  and to-do lists the case's user has, in the pickers' order: every
  turn's prompt then lists them (`Calendars:`, `Lists:`; two names or
  more, a dozen at most), and the app's code keeps a name the answer
  writes only if it was listed. A case without them is asked as before,
  unless the run shows the default ones (`MODEL_BENCH_CONTAINERS`).
- `saved: true`, beside `lang`: the first turn's draft is an entry made
  before the thread (a saved event or to-do opened again, or the copy
  Ask your calendar hands the editor), not words said in it. The turn
  after it is asked with `Said before: []`, as the app asks it, and a
  saved case needs such a turn. `copy: true` beside it hands the entry
  on as Ask's copy does (`askCopy` in `check.ts`): on today, without
  its guests, notes, notifications or repeat, remembering its own day,
  which a stretch said of it counts from ("two weeks after that") while
  the copy still waits on today, until a turn gives it a day
  (`copyAfterTurn`); "in two weeks" counts from today.
- The first turn is also held to the **unsaid rule**: a place, a repeat,
  guests, a note, a notification, a calendar or a list is in the draft
  only where the expectation names one. A model taken at its word can invent these,
  and "at nichts, every year" is not the event that was said. A first phrase that is refused fails it
  with every other field.
- Every turn after the first is also held to the **unchanged rule**: each
  part of the draft the expectation is not about must read as it did
  before the turn. A change that moves the time and leaves the title
  alone states the times; if the title moved too, that is a failure.
  Times and all-day-ness are one part.
- `lang` picks the language a recording is heard in (`en-US`, `de-DE`;
  `locale` overrides, and `MODEL_BENCH_LANGUAGE` names one for the whole
  run) and `contacts` the address book in `contacts.json` (default
  `team`) names are looked up in, every match, as the thread does.
- Notes and notifications are what the model's answer says, folded
  into the draft as the thread does it.

A new German case names a weekday for the day rather than "morgen",
which is also "morning" (some older cases still use it).

A quick probe is a few `probe-*.json` cases dropped into `cases/`, run
with `MODEL_BENCH_CASES=probe-` and `MODEL_BENCH_OUT=<scratch>`, then
deleted.

`contacts.json` holds the fixture address books: made-up people with
`@example.com` addresses, including two Annas (a name that is a choice)
and a Max with two addresses (a choice too).

### Tags

A case's `tags` say what it exercises, and the table prints the open
cases passed per tag. `flow` is a case of several turns; `follow-up` a turn
that leans on what the draft holds (a place narrowed to its city,
company added, "invite him too"); `shift`, `day`, `correction` and
`mixed` name what a later turn does. `date` is a day by its number or an
amount of time from today, `time` a range, a length or a part of the
day, `allday` a draft without times or one that runs past midnight.
`typed` is written as people type (lower case, short forms, typos),
`dictated` as a recogniser writes speech (no punctuation, numbers as
words, a correction inside the phrase). `phone` marks a phrase from real
use, as it was heard: those are scored apart by their tag, since the
other cases were written at a desk. `destination` marks a
journey's "to", `span` days said as several, `errand` something to do at
a place at a clock time and `outing` what is done at the place it names
(Conventions, below). `calendar` and `list` mark a phrase said beside
its user's calendars or to-do lists: one named, one mentioned and not
meant, one that is not theirs. `again` is a turn that asks for another
one like the entry it is said to, `saved` a change said to an entry made
before (both on a `saved` case).
`voice` marks a case whose phrase is
one of Nik's recordings: `voice-place` a sentence that names a place,
`voice-turn` a few words said to a draft a typed turn made.

### Blind cases

A case with `"blind": true` counts in every score and is named in no
table: no line of its own, no answer, no id among the cases that
flipped. The table prints the open and the blind cases apart, the blind
ones by their counts alone.

They are there because every open case gets read: its misses are what
the next training round's briefs and the next prompt change are written
from, and a bench that is read that way stops being a test of anything
but itself. A third of the cases added on 2026-11-15 are blind, picked
by their place in each area's list before any model had read one. The
rules that keep them so:

- Briefs, prompts and checks are written from the open cases' misses.
  A blind case that is read for those becomes an open one: take its flag
  off in the same change.
- `MODEL_BENCH_BLIND=show` prints them. It is for fixing a wrong
  expectation, which is found by the teacher's answers on the plain arm,
  never by the Assistant's model's.
- The report file holds every answer, a blind case's too: a rescore
  needs them. Reading one there is reading the case.
- The training export drops every phrase near a bench case, open or
  blind (`nearBench`), so the blind cases stay out of training data too.
- Nothing prints a blind case by the back door. The tag line counts the
  open cases only (a tag with one blind case would give its outcome
  away), a selection (`MODEL_BENCH_CASES`) leaves the blind cases out
  for the same reason, a rescore counts the ones it left alone instead
  of naming them, and the iPhone's measurement page, which shows every
  phrase with its answer, is given the open cases only.
- A review round neither opens nor quotes a blind case (a file under
  `blind/`, or a case with the flag), even when a commit under review
  adds it: the author reads its findings and writes the next briefs.
  The gate's loader tests check their shape.

What they cannot do: they were written by the person who writes the
briefs, so they share that person's idea of what people say. Phrases
from real use (`phone`) are the check on that.

The cases for model v5 (2026-12-05: a calendar or a list said in words,
another one like a saved entry, find a time without a purpose, the acts
of Ask your calendar) went one step further: the 55 open Assistant
cases, 12 finder sentences and 19 questions were written with the
briefs, and a separate session that was told only the areas wrote the
blind ones (18 cases, 4 sentences, 6 questions, the ask bench's first)
and checked them against the teacher. Whoever writes the briefs has not
read them, and their writer has not read the briefs.

### A phrase from real use

A phrase that went wrong on the phone becomes a case as it was heard,
not as it was meant: the words the recogniser wrote, the draft before it
for a later turn (as the turns that lead to it), and where a person
would have put it. It is tagged `phone` and stays open, since it was
picked for having failed. A new misreading becomes a case like this,
never an example in the prompt.

Such phrases come from Keep Assistant Sessions (iOS Settings › Advanced
› Diagnostics, Mac Settings › AI Model; off unless switched on), whose
Export is a file of the last 200 threads: each turn's words as heard,
what the model answered, the places and contacts found, and how the
thread ended. Read one on the Mac:

```bash
node apps/desktop/e2e/bench/sessionsReport.ts <export.jsonl> --list
node apps/desktop/e2e/bench/sessionsReport.ts <export.jsonl> --case <id>
```

The first prints where threads were lost (saved untouched, saved after
edits by hand, by field, or abandoned; dictated, typed or both) and what
became of each turn. The second writes that thread as a draft case,
tagged `phone`: its taken turns as they were heard, the last held to
where the saved item stands (`dayOffset` from the day it was said). It
writes to `~/maytide-session-cases/` unless `--out` names another
folder, never into `cases/`: an export holds real names, places and
contacts. Before a draft is committed a person replaces every real name
and place with made-up ones (contacts from `contacts.json`), writes the
earlier turns' expectations, and checks the guests, repeat and
notifications, which the record does not hold in full.

## Conventions

Where a person would put it is not always one answer. Nik decided five
readings (three on 2026-11-30, the last two on 2026-12-01), so that the
teacher, the cases and the next model's labels agree:

- **A destination stays in the title and is no place.** "Train to
  München at seven" is titled so and has no location: at seven the train
  is at the station. "Conference in Berlin" still has Berlin as its
  place.
- **A to-do's place stays in its title.** A to-do holds no place, so
  "pick up the keys at reception" keeps its words.
- **Days said as a span are a draft of several days.** "Vacation until
  Friday" is "Vacation", all day from today through Friday; "from Friday
  6pm to Sunday 4pm" ends on Sunday. The answer writes the last day
  (`endDate`); a repeat's end stays `repeat.untilDate`.
- **Something to do at a place at a clock time is an event there.**
  "Pick up David at Praterstern tomorrow at half past five" is "Pick up
  David" at Praterstern, a thing dropped off at a garage at 7:30 too.
  Said as a to-do ("remind me to …") it is one, the place in its title.
- **What is done at the place named happens there.** A hike "up the
  Kahlenberg" has the hill as its place, whichever word leads to it.
  Only travelling somewhere (a train, a flight, a drive, a trip) names
  a destination.

Model v5 reads the calendar or the to-do list a phrase names, which
took one more (2026-12-05):

- **A calendar or a list is named only by words that say where it
  goes.** "In my Work calendar" names Work, said as loosely as people
  say a name: in lower case, as part of a longer name, in a compound
  ("Arbeitskalender"), or in the speaker's other language ("im
  Arbeitskalender" beside a calendar called Work). "Work lunch" is a
  title beside a calendar called Work. What is put on a list is a
  to-do. A name that is not one of the user's ("my fitness calendar")
  names none, and the words that say it are not the title's.

Model v8 settles four readings the teacher's three answers split on
(2026-12-17):

- **"Next Tuesday" is the coming Tuesday**: said on a Monday, tomorrow.
- **A deadline is a to-do** on the day it is due: "the report is due
  Friday", "Abgabe der Seminararbeit am Montag".
- **A weekday said on that same weekday is today while its time is still
  to come**, or where no time is said, and a week later once it has
  passed. "Next Thursday" said on a Thursday is a week later. The model
  writes such a day as its weekday's code (`TH`) and the code picks
  (`said.ts`), from the time of day the words are said at; a case gives
  that as `saidOn` and `clock`.
- **A week, a month or a year said without a day is its first day still
  to come**, with no time: "next week" is its Monday, "in July" July 1.

The plain arm's prompt states them (`generalPhrase.ts`), since it is the prompt
the training data's teacher answers. A convention that changes later
changes there, in the cases that hold the other reading and in this
list, in one PR.

## Report

`output/bench/<yyyymmdd-hhmm>-<sha>-<provider>.json`: every turn's
input, what was heard, the model calls (prompt and raw answer), the
draft or rejection, the fields checked and failed. The table prints
cases, turns, each field's pass rate, the median time per turn and, for
the recorded turns, how many were transcribed (with the mean word error
rate), ran as their transcript for want of a file or because the
recogniser could not read it, or were skipped. Below the score it prints
the open cases passed per tag and, where the run held blind cases, the
open and the blind ones apart. For the heard turns it says where each
failing one was lost: to the hearing (the transcript passes: a word was
misheard, or the model read the recogniser's punctuation and spelling
another way) or after it (the transcript fails too, or is what was
heard: the model, a convention, the lookup), with the heard turns
whose first phrase had made no draft counted apart; and for the
places asked of MapKit, how many were taken unasked, offered to pick,
right by their text alone, or missed. A heard turn keeps every reading
(`readings`: Apple's, the second language's, and Parakeet's words
before the names with what the names replaced).

Every wording of a prompt goes through the bench before it is kept, a
reviewer's included: a model at temperature 0 answers alike run after
run, so a score change is the change (a "clearer" rewording a reviewer
asked for cost five cases). A prompt, data or model change is judged by
two runs on two commits:
`MODEL_BENCH_COMPARE=<earlier report>` prints the cases that flipped and
the fields that moved, and says when the two runs were not set up alike
(a served model's endpoint and extra request body, the report's
`settings`) or read on two days. A case the two runs read in other
words (reworded between them, or a recording heard differently) is
named and left out of the flips: it is no pair of answers to one phrase. Its last line about the flips says
whether they are more than chance: an exact sign test, how often a fair coin splits that many
flips at least as unevenly. Cases that read the same in both runs say
nothing about which is better, so the flips are a sharper measure than
the two scores: v1 to v2 was 59 to 60 of 72 cases with 8 fixed and 7
broke, which is what chance alone gives.

## Finder bench

Find a time reads a sentence ("find 90 min for focus next week,
mornings", "wann habe ich morgen Nachmittag eine Stunde Zeit?") into
the constraints the solver searches with. `finderBench.e2e.ts` runs the
cases in `finder.json` on the same models (the MODEL_BENCH_* variables
above), asked as the app asks a model server: the general prompt
(`buildGeneralFinderPrompt`) under its schema, the model let think. The
answer is read as the app reads it (`raw`, the one arm): no word rule
holds it to the sentence, and the code's defaults fill what the model
leaves out (the coming week for a window, the finder's own length where
the words say none, which the model has to leave out too). Reports from
before the rules went also hold a `rules` arm (the answer held to the
words by `grounding.ts`) and were asked the rules' prompt (`app`), whose
schema had the model write a length: there an unsaid length passes any.

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/finderBench.e2e.ts
```

`MODEL_BENCH_PIPELINE=tuned` asks the Assistant's own model instead, on
its finder prompt (`buildTunedFinderPrompt`: "Free time as JSON.", the
days and the sentence) without a schema of the fields, held to one
object as the app holds it (`tunedAnswerShape`), read the same way. The
report's name ends in `-tuned`.

A case states every part a person means (`finder.ts` says how):
the length (`"default"`: the finder's own, 60), the window by its name
(`"nextWeek"`, `{ "weekday": 4 }`, …, so a case holds on any day), the
weekdays, the daily bounds (a meal's or a part of the day's window by
name, or clock times) and what the time is for. The window and the
weekdays are scored together, as the dates searched: the coming
Wednesday and the coming week on Wednesdays are the same search. The
bounds are scored as the solver searches them, its own 08:00–20:00 where
one end is not set, and only the dates from today on (the solver offers
no slot in the past). Each report says what an empty answer scores: the
floor the code's defaults give: none. On a Saturday or Sunday "this week" has no
weekday left, so the four cases that ask for a weekday this week search
no dates: the table says so, and a run meant to be compared names a
weekday (`MODEL_BENCH_TODAY`).
`MODEL_BENCH_CASES` picks cases by language ("de", "en") or id part. The
report, `output/bench/finder/finder-<yyyymmdd-hhmm>-<sha>-<provider>.json`,
keeps each prompt and answer as the model got and gave them, and each
arm's parts with what they read. `MODEL_BENCH_RESCORE=<report or folder>`
scores stored answers again by the cases and code as they are now. A
case takes `"blind": true` as the Assistant's do, and
`MODEL_BENCH_COMPARE=<earlier finder report>` prints the cases that
flipped in each arm with the same line about chance.

## Ask bench

Ask your calendar turns a question ("when did I last have lunch with
Sarah?", "wie oft war ich heuer beim Zahnarzt?") into a plan the code
runs: the words to look for, a calendar or list, events or to-dos, the
days as said, and which answer (the latest, the next, how many, a list).
`askBench.e2e.ts` runs the cases in `ask.json` (single questions and
follow-ups, English and German) through the Assistant's model's own
prompt (`buildTunedAskPrompt`, no schema of the fields, held to one
object as the app holds it) on the models the
MODEL_BENCH_* variables name, reads each plan as the app does
(`askReadingOf`: held to the words, the calendar looked up, the days
read by the code; a plan it cannot read, with days the reader does not
know or words or a calendar it keeps none of, is refused and every part
counts as wrong) and scores each part:

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/askBench.e2e.ts
```

`MODEL_BENCH_PIPELINE=teacher` asks the teacher's prompt instead
(`generalAsk.ts` in `@calendar/ai`: the job spelled out), for a model that was not
trained on it — what the training labels are worth. A case states every
part (`ask.ts` says how): the answer, the words (any of a few readings,
each a set of words), the days as said (worked out by the app's date
reader on the day of the run, so a case holds on any day), the calendar
or list by name, events or to-dos (`null` for both; a list where several
search the same), or `{ "nothing": true }`, or for a follow-up that asks
to do something with what was found `{ "act": "new" }` (plan another one
like it) or `{ "act": "change" }` (change it): the model then answers
the act alone, and the editor's Assistant reads the same words. Days a case names must be
words the reader knows: the cases fail to load otherwise. The report,
`output/bench/ask/ask-<yyyymmdd-hhmm>-<sha>-<provider>-<pipeline>.json`,
keeps each prompt and answer; `MODEL_BENCH_RESCORE`, `MODEL_BENCH_COMPARE`,
`MODEL_BENCH_CASES` and `"blind": true` work as for the finder bench.
All 86 cases of 2026-12-04 are open, and so are 19 of the 25 added on
2026-12-05 for the acts (six are blind); DeepSeek V4 Flash on the
teacher's prompt read 85 of the 86 right on the first day and 108 of the
111 on the second: every act, and three earlier questions' words read
another way than the day before (it thinks before it answers and is not
the same run to run). Model v4 (the first trained on
the job, 2026-12-05) reads 83: 46 of 47 in English, 37 of 39 in German;
v3 reads none. Model v5 (2026-12-07) reads 106 of the 111, 58 of 61 in
English and 48 of 50 in German, where v4 reads 87: the first 86 stay at
83, and of the 25 added for the acts it reads 23.

## Capture bench

Capture turns a text a person pastes or shares (a mail, a chat, a
booking, what the recogniser reads off a poster or a screenshot) into
the drafts of every event in it. `captureBench.e2e.ts` runs the cases
under `capture/` (one file each, English and German) through the
Assistant's model's own prompt (`buildTunedCapturePrompt`, no schema of
the fields, held to capture's shape as the app holds it)
on the models the MODEL_BENCH_* variables name, a long text or a
schedule a piece at a time as the app asks it (`capturePieces`; the
report keeps each piece's prompt and answer), makes drafts of the
answers as the app does (`tunedPiecesDrafts`: an event without a day
dropped, a place kept only where the text has its words, a busy day's
row ended at the next one) and holds them against the events a person
would put in the calendar:

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/captureBench.e2e.ts
```

`MODEL_BENCH_PIPELINE=teacher` asks the teacher's prompt
(`train/captureLabel.ts`) instead, for a model not trained on the job.
Before capture moved to the Assistant's model it asked Apple's model with
a prompt and schema of its own; that run (2026-12-07, `current` in its
report) is the baseline a new model is compared with
(`MODEL_BENCH_COMPARE`); the code that made its drafts is gone, so
`MODEL_BENCH_RESCORE` reads them back from its report lines. A case names its own
day (`today`: a text holds its dates written out, and "next Friday"
moves with the day), the text, and every event with every part
(`capture.ts` says how): the titles a person would accept, the day and a
last day, the start (`null` all day) and an end where the text states
one (else at the next row of a schedule, two hours on at most, or an
hour after the start, at 23:59 at the latest, as the app makes it;
`schedule` cases: every listed row is an event), the places a
person would accept or `null`; `"events": []` is a text with no event.
The drafts are matched with the events, each with the draft on its day
and start, else on its day, else with its title (the title also settles
two drafts on one day and start), and scored part by
part: found, title (it holds the words of one accepted title in order,
with at most five more beside them), day, last day, times, place (it
holds the words of one accepted place). An event no draft stands for is
missed, a draft no event wants is made up, and a case is right only
with every event right and nothing made up. The table adds each tag
(`MODEL_BENCH_CASES=#span` runs one). Blind cases live in
`capture/blind/`, so the open ones can be read without them;
`MODEL_BENCH_RESCORE`, `MODEL_BENCH_COMPARE` and `MODEL_BENCH_BLIND`
work as for the other benches. The report is
`output/bench/capture/capture-<yyyymmdd-hhmm>-<sha>-<provider>-<pipeline>.json`.

### Capture image bench

The app reads an image as text first: Vision recognises it
(`ocr.recognizeText`), and that text goes through capture's prompt.
`captureImageBench.e2e.ts` holds that way against the model looking at
the image itself. It asks the served model four ways (the arms,
`MODEL_BENCH_ARMS`, all by default):

| Arm     | The model is given                                                             |
| ------- | ------------------------------------------------------------------------------ |
| `text`  | the image's own words (the page's text) in capture's prompt: a perfect reading |
| `ocr`   | what Vision reads off the image in capture's prompt: the app's way             |
| `image` | capture's prompt with no text, and the image where the text goes               |
| `both`  | the image, then capture's prompt with what Vision reads                        |

Every answer becomes drafts as the app makes them, held to a text as the
app holds them (a place is kept only where the text has its words): the
page's words for `text`, Vision's reading for the other three. Where
Vision reads nothing, `ocr` stops as the app does, with no drafts and no
model. It is scored as the capture bench scores. It prints a table per arm, the arms
side by side (with the median prompt in tokens and the median time) and
what each arm changed against `ocr`. It writes a report per arm,
`output/bench/capture-images/capture-image-<yyyymmdd-hhmmss>-<sha>-<provider>-<arm>.json`,
where each case also keeps what Vision read. Vision is the desktop
helper's (`build:helper`). `MODEL_BENCH_OPENAI` names the one served model;
`MODEL_BENCH_CASES`, `MODEL_BENCH_BLIND` and `MODEL_BENCH_OUT` work as for
the other benches.

A case under `capture-images/` is three files:

- the page that draws it (`<id>.html`, with the shared `style.css`): a
  chat, a mail, a ticket, a post or a web page on an iPhone screen; a Mac
  mail window; or a photo of a poster, a note or a letter, with paper
  grain and a slight blur;
- its image (`.png` for a screenshot, `.jpg` for a photo);
- the capture case (`<id>.json`).

The page's `capture-frame` meta names the frame: `393x852@3 png` is an
iPhone screen, `1000x640@2 png` a Mac window and `1008x1344@1.5 jpeg` a
photo. To draw a page again, and to fill the case's `text` with its words:

```bash
pnpm --filter @calendar/desktop bench:capture-images [<id> …]
```

The images are committed. Look at every one you draw: names are made up
and addresses are `@example.*`, never a real person's. A case is written
as the capture bench's are, on its own `today`.

The image arms need a server that sees. The app's file holds only the
language model, and the tuning trains nothing else, so the vision tower is
Qwen3.5 0.8B's own. llama.cpp's converter writes it as a projector file,
with the venv and the base model from `train/round.sh setup`:

```bash
F=output/bench/finetune
HF_HUB_OFFLINE=1 $F/venv/bin/python -I -c "import runpy, sys; src = sys.argv[1]; sys.path.insert(0, src); sys.argv = ['convert_hf_to_gguf.py', *sys.argv[2:]]; runpy.run_path(src + '/convert_hf_to_gguf.py', run_name='__main__')" \
  apps/desktop/llama/.build/src $F/Qwen3.5-0.8B --mmproj \
  --outfile output/bench/models/mmproj-qwen3.5-0.8b-f16.gguf --outtype f16
apps/desktop/llama/.build/llama-server -m <the app's file, v6> \
  --mmproj output/bench/models/mmproj-qwen3.5-0.8b-f16.gguf --image-max-tokens 1024 \
  -c 4096 -n 1024 -np 1 -ngl 99 --port 8091 --offline --reasoning off
MODEL_BENCH=1 E2E=1 MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8091/v1 MODEL_BENCH_OPENAI=assistant-v6 \
  pnpm exec vp test run apps/desktop/e2e/bench/captureImageBench.e2e.ts
```

The projector is 205 MB beside the app's 834 MB. Each 32 by 32 pixels of
an image is one token: a full iPhone screenshot is about 3,000, and
`--image-max-tokens` shrinks the image to fit. Time the arms on a freshly
started server: one that has read an image before answers it again from
its cache (0.3 s at 2,048 tokens instead of 1.4).

On v6, 2026-12-08, 22 images (12 English, 10 German; 14 iPhone
screenshots, 2 Mac windows, 6 photos), 29 events, images at 1,024
tokens, on an M5 Pro:

| Arm     | Cases | Found | Title | Day   | Times | Place | Made up | Tokens | Time  |
| ------- | ----- | ----- | ----- | ----- | ----- | ----- | ------- | ------ | ----- |
| `text`  | 14/22 | 28/29 | 27/29 | 24/29 | 26/29 | 26/29 | 0       | 309    | 0.3 s |
| `ocr`   | 17/22 | 28/29 | 28/29 | 23/29 | 26/29 | 28/29 | 1       | 309    | 0.3 s |
| `image` | 10/22 | 26/29 | 24/29 | 21/29 | 23/29 | 22/29 | 1       | 1,198  | 0.6 s |
| `both`  | 12/22 | 27/29 | 26/29 | 20/29 | 23/29 | 25/29 | 3       | 1,293  | 0.6 s |

- Vision loses nothing these images hold. The page's own words do no
  better than its reading: 0 cases fixed, 3 broken, p = 0.25.
- The image alone fixes 2 cases and breaks 9 (p = 0.065). The two it
  fixes are carried by the layout: dates in two columns, and a time
  struck through and moved. It breaks German most: 2 of 10 right,
  against 9 with Vision. The model misreads words ("Lockenprakt"),
  dates ("11.01." as 1 November) and roles (boarding at 06:20 taken
  for the departure).
- Both together fix 1 case and break 6 (p = 0.13): the image pulls the
  model off a good reading.
- At 2,048 tokens an image reads the same (image 10/22, both 12/22) at
  twice the prompt (2,191 and 2,297) and 1.4 to 1.5 s.

So capture keeps Vision first. The images are clean renders, the cases
are the author's and none is blind, and neither the tower nor the model
was ever trained on a capture from an image. A round that teaches images
would need blind image cases written by a session that does not tune, and
real photos, where Vision is likelier to fail.

## Where the models stand

The bench as it grew on 2026-11-15 (305 cases and 504 turns for the
Assistant, 69 cases blind; 124 sentences for find a time, 26 blind):

| Model                     | Read as of | Cases   | Turns   | Open    | Blind |
| ------------------------- | ---------- | ------- | ------- | ------- | ----- |
| The teacher, plain arm    | 2026-11-15 | 300/305 |         |         |       |
| Assistant v1              | 2026-11-18 | 237/305 | 421/504 | 185/236 | 52/69 |
| Assistant v2              | 2026-11-18 | 263/305 | 459/504 | 200/236 | 63/69 |
| Find a time, the teacher  | 2026-11-18 | 120/124 |         | 96/98   | 24/26 |
| Find a time, Assistant v2 | 2026-11-18 | 109/124 |         | 86/98   | 23/26 |

- v1 to v2: 40 cases fixed, 14 broke, more than chance (p = 0.001). On
  the 72 cases before, the same two files were 8 fixed and 7 broke.
- The models read as of Wednesday 2026-11-18 (`MODEL_BENCH_TODAY`), the
  published files on the bundled `llama-server`. The teacher (DeepSeek
  V4 Flash) read the Assistant's cases on the day itself, a Sunday, over
  several runs as cases were reworded.
- Of the five cases the teacher missed then, four were conventions it
  did not share (a to-do's place, a destination, "until Friday"): they
  were decided on 2026-11-30 (Conventions) and its prompt states them.
  The fifth no reading passed then: in `flow-lunch-guests` a full name
  has to close an open choice of guests, which the thread's code did not
  do yet (`applyGuestChange` does now, and v4 passes the case).
- Find a time is scored without the word rules: the teacher on the app's
  prompt, v2 on its own (`MODEL_BENCH_PIPELINE=tuned`).

The bench since the recordings and the conventions (436 cases and 663
turns, 74 cases blind), both read as of Wednesday 2026-11-25 on the
cases' written words:

| Model                  | At         | Cases   | Turns   | Open    | Blind |
| ---------------------- | ---------- | ------- | ------- | ------- | ----- |
| The teacher, plain arm | `f2536d0a` | 429/436 | 655/663 | 356/362 | 73/74 |
| Assistant v2           | `f2536d0a` | 360/436 | 581/663 | 296/362 | 64/74 |
| Assistant v3           | `370a161e` | 407/436 | 633/663 | 340/362 | 67/74 |
| Assistant v4           | `25c79266` | 410/436 | 637/663 | 341/362 | 69/74 |

- v2 to v3 (each on its own prompt: v3's shows a draft's last day): 62
  cases fixed, 15 broke, more than chance (p < 0.001); 53 and 9 of the
  open cases, 9 and 6 of the blind ones. By tag, v2 then v3: span 0 and
  10 of 11, destination 1 and 9 of 9, errand 3 and 7 of 8, outing 2 and
  4 of 4, follow-up 5 and 14 of 15, voice 93 and 100 of 104, German 87
  and 99 of 108. By part: place 196 and 223 of 225, title 439 and 457
  of 457, kind 426 and 434 of 434, time 409 and 426 of 435; reminders
  42 and 39 of 43, notes 25 and 24 of 28. The gain is the model's: v2's
  file asked with v3's prompt gives v2's answers (360, and 104 and 111
  for find a time): the prompts differ only where a draft has a last
  day.
- The nine open cases v3 broke: an hour said without a part of the day
  twice ("Yoga every day at 7 except Sunday" at 19:00, "move it to 1"
  after a picnic at 12 at 01:00), "a week from today" on today,
  "wendsday" as Thursday, "zu Mittag" at 12:00 where the cases say
  12:30, "no specific time" leaving a to-do its time, a long phrase's
  note and a long German phrase's guest left out, and the Schottentor
  written "Schottor".
- Find a time, v2 then v3: 104 and 106 of 124 without the word rules, 111
  and 116 with; neither is told apart from chance (7 fixed and 5 broke,
  p = 0.77; 6 and 1, p = 0.13). "The next two weeks" still ends on next
  week's Sunday in eight sentences, short of the fortnight.
- v3 to v4 (v3 read again at `25c79266`: the same 407): 17 cases fixed,
  14 broke, not told apart from chance (p = 0.72). Find a time, v3 then
  v4: 106 and 108 of 124 without the word rules, 116 and 111 with. The
  five v4 broke there (one blind) are all the title: a sentence that
  names nothing to plan gets the window's words as one ("any day except
  Friday", "werktags", "frei", "diese Woche"), where v3 left it out.
  Both were trained on the same find-a-time rows, so v4's new rows (the
  ask job, the German edits) moved it; the next version is to fix it.

- v2 against the commit before the conventions (359 of 409 there): its
  answers are the same; the four recorded "to München / Zürich"
  sentences fail now, since their destination is the title's. Of the
  eighteen cases for the first three conventions it passes two (it was
  never trained to write a last day), of the nine for the last two
  three: a German pick-up ("… abholen") and a thing dropped off are
  to-dos to it, a run "around" a lake has no place.
- The teacher against its run before the last two readings (410 of 427
  at `1b24e0f2`): 13 fixed, 3 broke, more than chance gives (p = 0.021).
  The fixed ones are the four recorded pick-ups and the German hike,
  and cases a failed request or a slip had cost the run before.
- The teacher thinks before it answers and is not the same run to run:
  asked 174 place, to-do and recorded cases three times on this wording
  it passed 169, 173 and 169, and no case failed all three. Of its six
  open misses here one is a request that failed. Two come back now and
  then: the English hike titled "Hike up with Katharina Gruber" (about
  one run in three), and "David am Praterstern abholen, morgen um halb
  sechs" at 05:30 (about every second run, not this one).

The bench since calendars, lists and the acts (509 cases and 769 turns,
92 cases blind; 140 sentences for find a time, 30 blind; 111 questions,
6 blind), read as of Wednesday 2026-11-25:

| Model                               | At         | Cases   | Turns   | Open    | Blind |
| ----------------------------------- | ---------- | ------- | ------- | ------- | ----- |
| Assistant v4                        | `a41f1c24` | 442/509 | 698/769 | 367/417 | 75/92 |
| Assistant v5                        | `a41f1c24` | 466/509 | 726/769 | 386/417 | 80/92 |
| Assistant v5, names in every prompt | `a41f1c24` | 466/509 | 725/769 | 385/417 | 81/92 |

- v4 to v5: 46 cases fixed, 22 broke, more than chance (p = 0.005). The
  gain is the 73 new cases, 32 and 63: a calendar said 14 and 33 of 38,
  a list 4 and 18 of 19, another one like an entry 10 and 11 of 14 (v4
  was asked with the cases' names too, which it never learnt). On the
  436 cases before, 410 and 403: 12 fixed and 19 broke, not told apart
  from chance (p = 0.28).
- The fifteen open cases of the 436 that v5 broke: four titles keep the
  weekday that was said ("Flight Sunday", "Movie Friday", "Demo
  Wednesday", "Retro Thursday"); a train "from Westbahnhof" keeps the
  station in its title and has no place, in both languages; "at
  Kaffemik" is left out, "morgen" lands on today once, "wendsday" on a
  Tuesday; a note is written "Zuweisung" for "Zeugnis", a long phrase
  misses on its note and a long German one is read as a to-do; a weekly
  sync "for half an hour" loses its repeat, "10 minutes later" leaves
  the start, and a shift with an alert changes what it did not say.
- With the default names in every prompt
  (`MODEL_BENCH_CONTAINERS=default`) v5 reads the same 466: four cases
  fixed and four broke, so a person's calendars and lists in the prompt
  cost the other readings nothing.
- Find a time, v4 then v5: 118 and 124 of 140 without the word rules,
  121 and 131 with. The title is right in all 140, with the rules and
  without: the five v4 broke are back, and of the sixteen new sentences
  that name nothing to plan 15 are right in all (v4: 10). On the 124
  sentences before: 108 and 109 without the rules, 111 and 116 with. The
  five open sentences v5 still misses with the rules are all days: a
  fortnight said as "14 days" twice, and days with some taken out (a
  weekday but Wednesday, this week without the weekend).
- Ask your calendar, v4 then v5: 87 and 106 of 111. The 86 questions
  before stay at 83 (three fixed, three broke); the 25 new ones are the
  acts and what words cannot do there.
- **A stretch of time said in a later turn is v5's weak spot** (probed
  on the published file, not a bench case): "Plan another one in two
  weeks", "push it back two weeks", "move it out by a month", "six
  months after that". Where the day lies after the two weeks the prompt
  shows, the answer is a whole date the model worked out itself, and on
  v5 the same day four weeks from today for eleven of twelve such
  phrases said to a copy and five of five said to a draft, whatever was
  said before and whichever day the draft is on. v4 worked those five
  out too: both months right, the three counts of weeks wrong and on
  days inside the two weeks, where nothing tells them from a day that
  was said. What is right: a day that is named, a far one too ("next
  Friday", "on the 18th", "a week from today"; "January 15th", "am 3.
  März", "the 5th of next month": 16 of 18, the two others no date by
  its number), a stretch inside the two weeks ("a week later", the
  bench's cases) and one in a first phrase ("in three weeks", written
  "+3w"). Few rows teach the later turn, and the `again` rows taught it
  wrong (train/README.md, the sixth round): the next round has to teach
  the stretch as said. Until then the app holds such a turn and asks for
  a date (`worksOutDay` in `phraseReader.ts`: a whole date after the
  days the prompt shows, with a year the words do not hold); no later
  turn of the bench writes one. A holiday said by its name in a later
  turn is held with them when it lies after those two weeks ("move it to
  Christmas Eve"): the model writes it as a whole date as well, and had
  six of thirteen right (v4 five). A whole date before today is not
  held ("the last Friday of January" came back a year early on both).

The bench since the copy, the stretch and capture (529 cases and 806
turns, 98 cases blind; 140 sentences for find a time, 30 blind; 111
questions, 6 blind; 78 capture texts, 25 blind), read as of Wednesday
2026-11-25:

| Model        | At         | Cases   | Turns   | Open    | Blind |
| ------------ | ---------- | ------- | ------- | ------- | ----- |
| Assistant v5 | `d57e3c41` | 471/529 | 748/806 | 390/431 | 81/98 |
| Assistant v6 | `65c8f7eb` | 497/529 | 773/806 | 409/431 | 88/98 |

- The counts are as the two ran. One blind case was read by mistake on
  2026-12-08 and has been open since (`flow-shift-barbecue-new-start`):
  97 cases blind now.
- v5 to v6: 36 cases fixed, 10 broke, more than chance (p < 0.001). By
  tag, v5 then v6: stretch 1 and 8 of 9, copy 0 and 5 of 5, again 8 and
  15 of 16, holiday 2 and 4 of 4, German 119 and 128 of 135. By part:
  date 538 and 554 of 561, title 537 and 544 of 550; notes and the
  calendar or list stay level.
- The seven open cases v6 broke: a calendar said as a lead-in left out,
  an unlisted calendar and an unlisted list answered with a listed one,
  two long phrases' notes left out, a German place left out, and a
  dinner's title that keeps who it is with.
- Find a time, v5 then v6: 124 and 127 of 140 without the word rules,
  131 and 136 with; neither is told apart from chance (6 fixed and 3
  broke, p = 0.51; 6 and 1, p = 0.13).
- Ask your calendar, v5 then v6: 106 and 108 of 111 (three fixed, one
  broke).

Capture, the same day for every model (each case reads on its own
`today`):

| Model                       | Cases | Open  | Blind | Found   | Times   | Place   | Made up |
| --------------------------- | ----- | ----- | ----- | ------- | ------- | ------- | ------- |
| The teacher                 | 73/78 | 52/53 | 21/25 | 120/120 | 120/120 | 116/120 | 4       |
| Assistant v6                | 56/78 | 43/53 | 13/25 | 113/120 | 105/120 | 107/120 | 11      |
| Apple's model, old prompt   | 1/77  |       |       | 94/119  | 18/119  | 19/119  | 19      |
| Assistant v5 (never taught) | 0/78  |       |       | 0/120   | 0/120   | 0/120   | 0       |

- Apple's model was read before the last case was written, with the
  prompt and schema capture had until v6, and scored again from its
  lines (`MODEL_BENCH_RESCORE`): every event it finds is all day.
- v6's weak kinds of text: posters 7 of 14, texts with several events
  13 of 22, recognised images 8 of 13, doors before a start 2 of 4. Ten
  of its eleven made-up events are in English texts.

The bench since schedules and v7's open items (546 cases and 823
turns, 105 cases blind; 149 sentences for find a time, 34 blind; 111
questions, 6 blind; 93 capture texts, 30 blind), read as of Wednesday
2026-11-25, both on the code that reads a text in pieces:

| Model        | At         | Cases   | Turns   | Open    | Blind  |
| ------------ | ---------- | ------- | ------- | ------- | ------ |
| Assistant v6 | `4b92cfce` | 508/546 | 784/823 | 417/441 | 91/105 |
| Assistant v7 | `4b92cfce` | 502/546 | 778/823 | 414/441 | 88/105 |

- v6 read 510 a day earlier, before the review rounds' changes; its
  capture answers are the same on both commits.
- v6 to v7: 17 cases fixed, 23 broke, not told apart from chance
  (p = 0.43). Fixed among the open ones: an unlisted calendar and an
  unlisted list kept as said, a calendar said as a lead-in, three
  recorded places, a long German phrase's note. Broke: a calendar and a
  list said in the person's other language ("my work calendar" for
  Arbeit), four long phrases' guests, reminders or notes, two guests'
  names, a reminder and a call's length in short ones, two spans of
  days, three German places, a typo in the day, a yearly repeat on a
  date. By part, v6 then v7: title 559 and 563 of 567, guests 135 and
  130 of 136, reminders 42 and 39 of 44, time 546 and 542 of 550.
- Find a time, v6 then v7: 131 and 141 of 149 without the word rules,
  143 and 142 with (17 fixed and 7 broke, p = 0.064; 5 and 6). Without
  the rules v7 reads "the next two weeks" and "every day but Sunday"
  (eleven open sentences); it breaks on days with some taken out ("a
  weekday, only not Wednesdays", "this week, not the weekend", "Monday
  or Wednesday") and titles one sentence "next week".
- Ask your calendar, v6 then v7: 108 and 104 of 111 (one fixed, five
  broke: two kinds, two searches' words, a plan where it refused).

| Model        | Cases | Open  | Blind | Found   | Times   | Place   | Made up |
| ------------ | ----- | ----- | ----- | ------- | ------- | ------- | ------- |
| Assistant v6 | 56/93 | 43/63 | 13/30 | 213/310 | 169/310 | 178/310 | 18      |
| Assistant v7 | 52/93 | 40/63 | 12/30 | 302/310 | 288/310 | 269/310 | 13      |

- v6 to v7: 9 texts fixed, 13 broke, not told apart from chance
  (p = 0.52), but nearly every event found and timed: schedules 0 and 4
  of 15 whole, 100 and 186 of their 190 events found, 64 and 181 timed;
  rows 26 and 61 of 62 found. The texts v7 broke are four bookings, three
  chats, a long mail and a poster, each on a title, a place or the
  times of an event it found.

The bench with the four readings of v8 (570 cases and 849 turns, 113
blind; the others as above), read as of Wednesday 2026-11-25, a case
said on a weekday and at a time of its own where it gives one:

| Model        | At         | Cases   | Turns   | Open    | Blind   |
| ------------ | ---------- | ------- | ------- | ------- | ------- |
| Assistant v7 | `e12b40ef` | 519/570 | 797/849 | 425/457 | 94/113  |
| Assistant v8 | `e12b40ef` | 538/570 | 816/849 | 435/457 | 103/113 |

- v7 read 502 of the 546 before on `4b92cfce` and 519 of the 570 here:
  the 24 new cases (it passes 11 of the 16 open ones) and the code's
  later changes.
- v7 to v8: 31 cases fixed, 12 broke, more than chance (p = 0.005). It
  reads all 16 open cases of the four readings, long phrases' guests
  and notes more often (failures by part: guests 6 and 2, notes 4 and 1,
  reminders 5 and 4). Broke among the open ones: "Work lunch" and
  "family dinner" filed under the calendar their title names, a span of
  weekdays started on the day it was said ("Conference from Wednesday
  to Friday" on a Wednesday written `WE`, its last day a week on: its
  training labels kept that last day whole, which the clock decides), a
  place-then-alert follow-up, a household list's item, two long
  phrases, a German repeat "every day but Sunday", a gibberish refusal,
  a recorded place.
- Find a time, v7 then v8: 141 and 134 of 149 without the word rules,
  142 and 136 with (2 fixed and 9 broke, p = 0.065; 2 and 8). The
  broken ones are days with some taken out, which v7's data trained
  again with another seed breaks the same way.
- Ask your calendar, v7 then v8: 104 and 107 of 111 (5 fixed, 2 broke).

| Model        | Cases | Open  | Blind | Found   | Times   | Place   | Made up |
| ------------ | ----- | ----- | ----- | ------- | ------- | ------- | ------- |
| Assistant v7 | 52/93 | 40/63 | 12/30 | 302/310 | 288/310 | 269/310 | 13      |
| Assistant v8 | 61/93 | 45/63 | 16/30 | 297/310 | 280/310 | 266/310 | 10      |

- v7 to v8: 15 texts fixed, 6 broke (p = 0.078). Titles 276 and 284 of
  310; days 293 and 283, most of the loss on schedule pages (184 and
  171 of their 190 events on their day, 186 and 180 found).

A later version stands beside these when it reads on the same day. Run
the published file again, then the new one against its report:

```bash
MODEL_BENCH=1 E2E=1 MODEL_BENCH_TODAY=2026-11-25 \
  MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1 MODEL_BENCH_OPENAI=assistant-v6 \
  MODEL_BENCH_COMPARE=<v5's report> \
  pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

## Place bench

A dictated name the recogniser mishears finds nothing, or a namesake
far away. `placeBench.e2e.ts` asks MapKit (the helper's) for each case
of `places.json` through the app's own lookup (`placeCandidates`), with
the user's two past events in the case's city: once for the place as
written, once with dictation's other readings of it (`readingsFor`:
the recogniser's own and, where the case has one, the other language's
reading, `other`), as a dictated turn asks. `PLACE_BENCH_OTHER=off`
leaves the other language out, to tell what it adds. It scores whether the
place meant was taken unasked, offered (its place in the list) and, in
the second arm, through which reading.

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/placeBench.e2e.ts
```

`MODEL_BENCH_HELPER` and `MODEL_BENCH_OUT` work as above,
`MODEL_BENCH_CASES` picks cases by a part of their id. MapKit throttles
searches (about fifty a minute, then every one fails for a while), so
the bench keeps to forty calls a minute, waiting between lookups: a run
of every case takes about forty minutes (123 cases, 2026-12-08). A case whose MapKit call failed
is counted apart: its miss may be the throttle. The report goes to
`output/bench/places/places-<yyyymmdd-hhmm>-<sha>.json`.

A case is a phrase as a recogniser read it, segment by segment with the
readings it weighed for each (the first is the segment itself), the
place a model reads in it (`location`: the words as written), the
city its user's places are in (`near`) and MapKit's names for the
place meant (`names`: a hit whose name begins with one of them, folded,
is it):

```json
{
  "id": "figlmueller-samantha",
  "said": "Dinner at Figlmüller on Friday",
  "voice": "say -v Samantha (en_US)",
  "near": "vienna",
  "location": "Figelmiller",
  "names": ["Figlmüller"],
  "heard": [
    { "alternatives": ["Dinner at"], "text": "Dinner at" },
    { "alternatives": [" Figelmiller", " Feigelmiller", " Figelmuller"], "text": " Figelmiller" },
    { "alternatives": [" on Friday."], "text": " on Friday." }
  ]
}
```

Two kinds of cases. Five macOS voices saying six Vienna places, read
by macOS 27.2's SpeechTranscriber as the app's final reading reads
(alternatives on, 2026-11-15): synthetic speech, so a measure of the
lookup, not of how often a person is misheard. And Nik's recordings
(`nik-…`, 2026-11-23, `audio/README.md`): forty places said in an
English and in a German sentence and nine short turns, each read by the
recogniser of its own language (`heard`) and by the other's (`other`),
through the helper's `transcribe`. Their `location` is the words that
stand where the place was said, picked by hand: what a model that reads
the phrase well would take. `places.test.ts` checks
in the gate that every case's place is among its words. A recording's
readings belong here as the recogniser wrote them, `voice` naming who
said it on what.

Where it stands (123 cases, 2026-12-08): as written, 34 taken and 39
offered; with the readings, 34 taken and 65 offered, 26 of them only
through a reading. Asking the readings only when the text took no place
(before #430) offered 63: the two more, and one moved up from fourth,
are places the text took wrongly, now offered second. Two more turns
ask (113 of 123).

## Recordings

A recorded turn is heard as the app hears a phrase (`listening.ts`): its
audio goes into the helper's listening at the microphone's pace
(`speech.start`, `speech.audio`) and is read whole when it ends
(`speech.finish`), by Apple's recogniser in the language the device
listens in, by the second language's beside it and, where the run names
its files, by Parakeet with the address book's names to listen for.
The words that are sent on are the ones the app would send: Parakeet's
where the run reads with it, else Apple's. A run that names Parakeet's
folder stops when its files are not there, loads it before each phrase
as the app does, and says a phrase again while it still loads (the
first load after a download takes half a minute, and a phrase waits
four seconds for it); a phrase it never reads is a failed hearing, run
as its transcript and counted so, never Apple's words under its name. The Mac's helper runs the Swift the iPhone
runs (`SpeechBridge.swift`, `ParakeetBridge.swift`), so the Mac stands
in for both platforms; what it cannot stand in for is the iPhone's
microphone and room.

`audio/README.md` lists the clips and how to record them. Nik's 104
recordings (2026-11-23) are the `voice` cases: eighty sentences that
name a place and a person (`voice-place-<lang>-<#>`, forty places in
English and in German) and twenty-four short turns said to a draft
(`voice-turn-<#>`), with the people of the recordings in the `voices`
address book among others who are not said. They measure the whole way
from the voice to the draft, and say which step lost a phrase:

```bash
MODEL_BENCH=1 E2E=1 MODEL_BENCH_CASES=voice-place,voice-turn \
  MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1 MODEL_BENCH_OPENAI=assistant-v2 \
  MODEL_BENCH_LANGUAGE=en-US MODEL_BENCH_PARAKEET=<folder> MODEL_BENCH_PLACES=mapkit \
  pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

That is an English phone with German as its second language, Parakeet
downloaded: every clip is heard in English, the German sentences too.
Parakeet's folder is the one the app downloads into (the dev variant's
`~/Library/Application Support/@calendar/desktop/parakeet` once Settings
› Dictation fetched it), or one the built helper filled (712 MB from
Hugging Face, at the commits the app pins; it prints its progress and
`{"result":{},"id":1}` when both models are there, then Ctrl-C):

```bash
(echo '{"id":1,"method":"parakeet.download","params":{"folder":"<absolute folder>"}}'; cat) | apps/desktop/helper/.build/release/maytide-model-helper
```

With `"recogniser":"cohere"` beside the folder it fetches Cohere's files
into the same folder (609 MB with the names model). Files copied in by
hand do not count: the helper marks a download it saw finish.

The table's last lines say how many heard turns pass, how many
were lost to the hearing (the transcript passes) and how many after it,
and what MapKit made of the places. A selection by `voice` alone also
takes the cases with "invoice" in their name: name both tags.

Two runs heard by two devices (with and without Parakeet, another
language) are two results, named in the report's settings, and are
compared by those lines: `MODEL_BENCH_COMPARE` leaves a recording heard
in other words out of its flips. MapKit's answers move with its data and
the network, so a place count is a measure of the day, and a run meant
to compare two models leaves `MODEL_BENCH_PLACES` out.

### Where the recordings stand

One voice reading aloud in a quiet room (2026-11-23), heard by an
English phone with German as its second language, read by Assistant v2
(the published file on the bundled `llama-server`) as of Wednesday
2026-11-25. The first three rows and the last asked MapKit on 2026-11-25
at `ac5539c8`; the four between, on 2026-11-27 at `ff4e5abc` (people's
names at 0.65, #385), against that day's FluidAudio floor:

| Heard with                      | Pass   | Lost to the hearing | Lost after it | Words wrong | Places taken · offered · text alone · missed |
| ------------------------------- | ------ | ------------------- | ------------- | ----------- | -------------------------------------------- |
| The transcripts                 | 97/104 |                     | 7             |             | not asked                                    |
| Parakeet and Apple              | 50/104 | 48                  | 6             | 22%         | 33 · 18 · 2 · 26 of 79                       |
| … 2026-11-27                    | 51/104 | 47                  | 6             | 22%         | 33 · 19 · 2 · 25 of 79                       |
| … people at 0.65                | 55/104 | 43                  | 6             | 21%         | 34 · 20 · 3 · 27 of 83                       |
| … places listed, at the floor   | 57/104 | 41                  | 6             | 16%         | 64 · 3 · 2 · 10 of 79                        |
| … places listed, people at 0.65 | 61/104 | 37                  | 6             | 16%         | 64 · 4 · 3 · 11 of 82                        |
| Apple alone                     | 13/104 | 84                  | 7             | 62%         | 4 · 13 · 0 · 39 of 56                        |

- The hearing loses nearly every phrase that is lost: v2 reads 97 of
  the 104 as they are written.
- With Parakeet, by set: the English sentences 15 of 40, the German ones
  21 of 40 (on a phone that listens in English: Parakeet reads both
  languages), the English turns 7 of 16, the German ones 7 of 8. Of the
  48 phrases lost to the hearing the place is wrong in 33, the title in
  22, the day in 8.
- Parakeet's names: it replaced words in 17 phrases. Eleven are full
  names put right ("Thomas Kapfmeder" → Thomas Karpfeneder). In six a
  first name said alone took the next word with it into the contact's
  full name ("Sarah morgen" → "Sarah Novak", "Anna in" → "Anna Lee",
  "at Klein(od)" → "David Klein"), and each of those phrases was lost.
  Since #385 a person's name replaces a span only when spelt 0.65 alike
  (FluidAudio's per-term `minSimilarity`, 2026-11-27 at `ff4e5abc`):
  only the eleven right ones are left and four of the six pass; "Anna
  in the Türkenschanz Park" still misses its place and "from Friday to
  Sunday" is a weekend. Titles 81 → 87 of 108. A list alone fixes
  nothing (run through FluidAudio's rescoring directly: first names as
  terms of their own make 16 wrong replacements, surnames alone 13).
- With the cases' places listed too (`MODEL_BENCH_PLACE_NAMES=cases`,
  someone who has been to each of them), 57 pass at FluidAudio's floor
  and 61 with people at 0.65: places keep their floor, since one 0.65
  for every name lost more right place readings than wrong ones
  ("CafeMick" → Kaffemik). Listed places make wrong replacements of their
  own ("Coffee with" → "Coffee Hawelka", "Lunch" → "Munich", "nach acht"
  → "Naschmarkt").
- The model reads a recogniser's writing other than the same words
  typed: "Konzert am Karlsplatz, nächsten Donnerstag um acht." is 08:00,
  the transcript without the comma and the period 20:00; "Flight to
  Zurich" keeps the destination in the title, "Flight to Zürich" makes
  it the place. Both count as lost to the hearing.
- Lost after the hearing, with Parakeet, six that fail as written too:
  the two "abholen" sentences (written, they are read as to-dos, which
  hold no place), the two weekends "from Friday to Sunday" (no draft of
  several days), "it's in Vienna" (the venue replaced by the city) and
  a hike that keeps its hill in the title.
- Apple's recogniser alone passes 13: none of the 48 German phrases (it
  listens in English, and the second language's reading reaches only
  the place lookup) and 13 of the 56 English ones, where Parakeet
  passes 22. Every phrase it passes, Parakeet passes too. Fewer places
  are asked there because fewer drafts name one.

What the numbers are not: a phone's microphone, a room with noise or
other voices, speech that is not read aloud, or a phrase cut where the
speaker paused. Every clip is one whole phrase.

### Another recogniser

Cohere Transcribe 2.0 Nano in Parakeet's place
(`MODEL_BENCH_RECOGNISER=cohere`), the same voice and phone, read by
Assistant v8 as of Wednesday 2026-11-25, MapKit asked on 2026-12-28 and
2026-12-29, FluidAudio 0.18.8, people's names at 0.65 for both:

| Read with | Pass   | Lost to the hearing | Lost after it | Words wrong | Places taken · offered · text alone · missed |
| --------- | ------ | ------------------- | ------------- | ----------- | -------------------------------------------- |
| Parakeet  | 57/104 | 44                  | 3             | 21%         | 32 · 17 · 3 · 27 of 79                       |
| Cohere    | 64/104 | 37                  | 3             | 18%         | 44 · 13 · 1 · 23 of 81                       |

- Ten phrases pass with Cohere that fail with Parakeet and three the
  other way round: chance alone flips as many one way about one time in
  eleven. By set: the German sentences 28 of 40 against 23, the English
  ones 22 against 19, the turns 14 of 24 against 15.
- The gain is in the places: MapKit takes 44 unasked against 32.
  Cohere writes a venue closer to its spelling (Schönbrunn is
  "Shambrunn" where Parakeet wrote "shampooon", the Wollzeile
  "Wollzeile" where Parakeet wrote "Wollseile").
- What Cohere loses: English words turn into others ("at three" → "at
  Free", "Lunch break" → "Landspreak"). The short turns stay where they
  were: one or two words give either recogniser little to go on.
- Cohere knows 14 languages, Parakeet 25. A phrase in any other is left
  to Apple's words alone.
- Not measured here: an iPhone's time to load it and to read a phrase,
  and its memory. On this Mac a phrase takes about a tenth of a second
  once loaded.

Also measured, with throwaway probes outside the helper (2026-12-28):
FluidAudio 0.18.8 alone changes nothing for Parakeet (57 before and
after). Whisper large-v3-turbo (q5_0, the contact names as its prompt)
passes 59, reads a quarter of the English clips as another language and
takes about six times as long. A phrase passes with at least one of the
three in 71 of 104.
