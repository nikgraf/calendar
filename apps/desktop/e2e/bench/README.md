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
| `MODEL_BENCH_HELPER`          | The desktop helper binary; default the package's own `helper/.build/release` build (`pnpm --filter @calendar/desktop build:helper`). `MODEL_BENCH_APPLE=0` leaves Apple's model out; `MODEL_BENCH_APPLE_REQUIRED=1` adds it a second time as `apple-required`, asked for every field (empty where the words give nothing): asked with optional fields it answers a first phrase with the title alone.                                                                                                                                                                                                                                                                                                                                                                              |
| `MODEL_BENCH_OLLAMA`          | Ollama models, comma-separated (`gemma3:4b,gemma3:12b`); `MODEL_BENCH_OLLAMA_URL` the server (`http://localhost:11434`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MODEL_BENCH_OPENAI`          | Models behind an OpenAI-compatible endpoint, comma-separated; `MODEL_BENCH_OPENAI_URL` the base up to `/v1` (`http://localhost:1234/v1`; Ollama's is `http://localhost:11434/v1`), `MODEL_BENCH_OPENAI_KEY` its key, `MODEL_BENCH_OPENAI_EXTRA` JSON joined to every request body (`{"reasoning_effort":"none"}` stops a reasoning model thinking aloud on Ollama); it may not name the model, the messages or the response format, and the report keeps it with the endpoint (`settings`). This path sends the strict schema: every field required, an optional one nullable. `MODEL_BENCH_OPENAI_JSON=object` is for a server with JSON mode only (DeepSeek's API): the schema then goes into the prompt; a busy server (429, 5xx) and a blank JSON-mode answer are asked again. |
| `MODEL_BENCH_PIPELINE`        | What runs around the model, comma-separated: `tuned` (the default), `plain`. See Arms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `MODEL_BENCH_CASES`           | Only the cases whose id contains a term or whose tags hold it (`flow,de`). A selection leaves the blind cases out: a run of a few cases would give a blind one's outcome away by its counts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `MODEL_BENCH_STT`             | `off`: every recording's transcript is parsed, nothing is heard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MODEL_BENCH_LANGUAGE`        | The language the device listens in (`en-US`): every recording is heard in it, a German sentence too, as a phone does. Without it each case is heard in its own language.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MODEL_BENCH_SECOND_LANGUAGE` | The second language a phrase is read in beside it (Settings › Dictation): a locale, `auto` (what this Mac comes to) or `off`. Without it the bench's other language (German beside English, English beside German).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MODEL_BENCH_PARAKEET`        | The folder Parakeet's files are in: each recording is then read with Parakeet too, listening for the address book's names, and its reading is the phrase, as in the app once it is downloaded. Without it Apple's recogniser alone writes the phrase.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `MODEL_BENCH_PLACE_NAMES`     | `cases`: the places the run's cases mean (each `expect.place`'s first name) are Parakeet's names beside the address book's people, as the calendar of someone who has been to each hands them on. Without it Parakeet listens for the people alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `MODEL_BENCH_PLACES`          | `mapkit`: each place a case says is meant (`expect.place`) is asked of the app's place lookup against MapKit (the helper's), with the hearing's other readings of it, as a dictated turn asks. Without it the location's text decides. MapKit lets through about forty calls a minute, so a run of the recordings takes a quarter of an hour longer; a lookup that the network or the limit let down is asked again, three times in all, and what still failed is counted with the places (its miss may be that).                                                                                                                                                                                                                                                                  |
| `MODEL_BENCH_PLACE_INDEX`     | A list of the area's names (a file `placeIndexBuild.ts` wrote, or `cases`: the cases' own names), asked beside MapKit (`MODEL_BENCH_PLACES=mapkit`) where the lookup took no place: the names the location's words and their other readings resemble, the three most alike, are each looked up in MapKit as written and offered first. `MODEL_BENCH_PLACE_INDEX_VARIANT` says how the words are held against a name (`letters`, `sound`, `both`: the default), `MODEL_BENCH_PLACE_INDEX_TAKE` the score from which the first name is taken unasked (never, without it), `MODEL_BENCH_PLACE_INDEX_ASK=always` asks the list where the lookup took a place too and offers its names after that one. See Place index.                                                                 |
| `MODEL_BENCH_COMPARE`         | An earlier report (JSON) to print the difference to: the cases that flipped, the fields that moved, and how often chance alone would flip as many cases one way. A run of several models or arms compares each with its own earlier report; a run of one model on one arm (`MODEL_BENCH_APPLE=0`, one pipeline) compares it with whatever report is named, another model's too (v2 beside v3).                                                                                                                                                                                                                                                                                                                                                                                     |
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
  never reads the phrase. It asks with no schema: the model learnt to
  write a draft short, and the strict schema would have a server write
  every field. A day it cannot look up in the days it is shown, and a
  repeat with a weekday ruled out, it writes as they were said ("14",
  "03-14", "+2w"; `except` beside the rule), and code that reads no
  phrase works them out (`said.ts`). A model that was not trained for it
  has nothing to go by. Data, training and serving: `train/README.md`.
- `plain`: one prompt per turn that states the product's conventions in
  prose and asks for the whole draft, the same code after it
  (`plain.ts`). It is what a capable general model does on its own, and
  the arm the training data's teacher answers.

The app's former arms (`app`: the rules pipeline over Apple's or a
served model; `raw`: its prompts without the rules) left with the rules
(2026-11-13, #307); their reports stay comparable by name.

### Local models

The Assistant's file runs on the `llama-server` the Mac app bundles
(`pnpm --filter @calendar/desktop build:llama`), asked the way the app
asks it:

```bash
apps/desktop/llama/.build/llama-server -m solunivo-assistant-q8_0.gguf -c 4096 -np 1 -ngl 99 --port 8090 --offline --reasoning off
MODEL_BENCH=1 E2E=1 MODEL_BENCH_APPLE=0 MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1 MODEL_BENCH_OPENAI=assistant-v1 pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

The bundled server is the llama.cpp the phone runs: all 70 answers of
each published file (Q4_K_M and Q8_0) on an iPhone 16 matched the same
file's on the Mac, so the Mac's score of a GGUF stands for the phone's.
Apple's model is the opposite: its Mac and iPhone versions answer
differently (`docs/platform-notes.md` → On-device models).

General models on the plain arm run through Ollama's OpenAI-compatible
endpoint, so they get the strict schema, with thinking switched off (a
reasoning model answers in a second instead of twenty, and the smallest
never stops thinking):

```bash
MODEL_BENCH=1 E2E=1 MODEL_BENCH_APPLE=0 MODEL_BENCH_PIPELINE=plain MODEL_BENCH_OPENAI_URL=http://127.0.0.1:11434/v1 MODEL_BENCH_OPENAI_EXTRA='{"reasoning_effort":"none"}' MODEL_BENCH_OPENAI=gemma4:e2b-it-q4_K_M,qwen3.5:2b-q4_K_M pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

`MODEL_BENCH_OLLAMA` asks Ollama the way the app's own setting does (the
schema as `format`, optional fields, thinking as the model defaults).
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
  as the app does); `startTime`/`endTime` as `HH:MM` (a task has only a start);
  `spanDays` (the days it runs past its first: 1 for an end after
  midnight); `isAllDay`; `assumedTime` (the times came from a meal or part of the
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
  (the place found is then the one the draft had); `repeat` (`freq`, `interval`, `count`, `untilMonth`, `byDay` as
  weekday codes for a weekly rule and with their place in the month for
  a monthly one, `1TU` the first Tuesday and `-1FR` the last Friday, or
  `null`);
  `guests` (`emails` after the turn and `choices` still to pick from,
  both as sets, absent meaning none); `notes` (folded part); `reminders`
  (minutes before, any order); `rejected: true` when the turn must be
  refused.
- The first turn is also held to the **unsaid rule**: a place, a repeat,
  guests, a note or a notification is in the draft only where the
  expectation names one. A model taken at its word can invent these,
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
other cases were written at a desk. `voice` marks a case whose phrase is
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

What they cannot do: they were written by the person who writes the
briefs, so they share that person's idea of what people say. Phrases
from real use (`phone`) are the check on that.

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
writes to `~/solunivo-session-cases/` unless `--out` names another
folder, never into `cases/`: an export holds real names, places and
contacts. Before a draft is committed a person replaces every real name
and place with made-up ones (contacts from `contacts.json`), writes the
earlier turns' expectations, and checks the guests, repeat and
notifications, which the record does not hold in full.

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
cases in `finder.json` through the app's finder prompt and schema on the
same models (the MODEL_BENCH_* variables above), and reads each answer
two ways:

- `rules`: as the app does today, held to the words by the code
  (`normalizeFindTime` given the phrase, `grounding.ts`), the finder's
  own length where the words say none;
- `raw`: the model's answer without the word rules (`normalizeFindTime`
  without the phrase), what a model has to get right once the rules go.
  The code's defaults still fill what the model leaves out (the coming
  week for a window, as the prompt asks), and a case whose words give no
  length passes any: the schema has the model write one.

```bash
MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/finderBench.e2e.ts
```

`MODEL_BENCH_PIPELINE=tuned` asks the Assistant's own model instead, on
its finder prompt (`buildTunedFinderPrompt`: "Free time as JSON.", the
days and the sentence) without a schema. The app reads that answer as
the `raw` arm does, so `raw` is the app's path there, and a length the
words do not give has to be left out (the finder then searches its
own). The report's name ends in `-tuned`.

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
floor the code's defaults give, 33 of the 124 with the rules on a
weekday and none without. On a Saturday or Sunday "this week" has no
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
- Of the five cases the teacher misses, four are conventions it does not
  share: a to-do's title keeps its place (two cases), a destination
  stays in the title ("Trip to Vienna"), and "until Friday" stays in the
  title. The fifth no reading passes: in `flow-lunch-guests` a full name
  has to close an open choice of guests, which the thread's code does
  not do (todo.md).
- Find a time is scored without the word rules: the teacher on the app's
  prompt, v2 on its own (`MODEL_BENCH_PIPELINE=tuned`).

A later version stands beside these when it reads on the same day. Run
v2's published file again, then the new one against its report:

```bash
MODEL_BENCH=1 E2E=1 MODEL_BENCH_APPLE=0 MODEL_BENCH_TODAY=2026-11-18 \
  MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1 MODEL_BENCH_OPENAI=assistant-v3 \
  MODEL_BENCH_COMPARE=<v2's report> \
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
of every case takes about ten minutes. A case whose MapKit call failed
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
MODEL_BENCH=1 E2E=1 MODEL_BENCH_APPLE=0 MODEL_BENCH_CASES=voice-place,voice-turn \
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
(echo '{"id":1,"method":"parakeet.download","params":{"folder":"<absolute folder>"}}'; cat) | apps/desktop/helper/.build/release/solunivo-model-helper
```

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
2026-11-25. The first three rows and "Apple alone" asked MapKit on
2026-11-25 at `ac5539c8`; the four after them, on 2026-11-27 at
`ff4e5abc` (people's names at 0.65, #385), against that day's FluidAudio
floor; the last five, on 2026-11-29: the first at `f3b35e12`, the others
with a list of names asked too (Place index, below), between `1a9ac0fc`
and `d9b8c25f` as their reports say, each with changes not yet
committed (the ranking has not changed since: at the pull request's
head every one of their turns gets the same three names, and one,
"Braterstein 1", now asks MapKit for "Praterstern 1" with its number,
since the list keeps a street beside a stop of its name):

| Heard with                               | Pass   | Lost to the hearing | Lost after it | Words wrong | Places taken · offered · text alone · missed |
| ---------------------------------------- | ------ | ------------------- | ------------- | ----------- | -------------------------------------------- |
| The transcripts                          | 97/104 |                     | 7             |             | not asked                                    |
| Parakeet and Apple                       | 50/104 | 48                  | 6             | 22%         | 33 · 18 · 2 · 26 of 79                       |
| … 2026-11-27                             | 51/104 | 47                  | 6             | 22%         | 33 · 19 · 2 · 25 of 79                       |
| … people at 0.65                         | 55/104 | 43                  | 6             | 21%         | 34 · 20 · 3 · 27 of 83                       |
| … places listed, at the floor            | 57/104 | 41                  | 6             | 16%         | 64 · 3 · 2 · 10 of 79                        |
| … places listed, people at 0.65          | 61/104 | 37                  | 6             | 16%         | 64 · 4 · 3 · 11 of 82                        |
| Apple alone                              | 13/104 | 84                  | 7             | 62%         | 4 · 13 · 0 · 39 of 56                        |
| Parakeet and Apple, 2026-11-29           | 54/104 | 44                  | 6             | 21%         | 34 · 19 · 3 · 27 of 83                       |
| … a list of the cases' 47 names, offered | 65/104 | 33                  | 6             | 21%         | 34 · 38 · 0 · 11 of 83                       |
| … that list asked always                 | 68/104 | 30                  | 6             | 21%         | 34 · 44 · 0 · 5 of 83                        |
| … a list of 95,452 names, offered        | 62/104 | 36                  | 6             | 21%         | 34 · 33 · 0 · 16 of 83                       |
| … that list asked always                 | 63/104 | 35                  | 6             | 21%         | 34 · 35 · 0 · 14 of 83                       |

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
- Two days on (2026-11-29, `origin/main` at `f3b35e12`) the same run
  passes 54 and offers 19: one place fewer than on 2026-11-27, MapKit's
  answer of the day (the earlier report is gone, so the place is not
  named). The row of 2026-11-27 counts 84 places for its 83.
- The place counts do not say what was taken wrongly. Of the 46 places
  the lookup took unasked on 2026-11-29, 12 are not the place meant: ten
  of the 27 missed ("Bölton" took Bolton, "Blahuta" Blahuta-Vadkerti,
  "Waldseile 5" Waldzeile 5, "Türkenschanz Park" the dog zone in it,
  "Vienna" the city where Kaffemik was meant) and two of the offered.
  `placeIndexBench.e2e.ts` prints them (Place index).
- Apple's recogniser alone passes 13: none of the 48 German phrases (it
  listens in English, and the second language's reading reaches only
  the place lookup) and 13 of the 56 English ones, where Parakeet
  passes 22. Every phrase it passes, Parakeet passes too. Fewer places
  are asked there because fewer drafts name one.

What the numbers are not: a phone's microphone, a room with noise or
other voices, speech that is not read aloud, or a phrase cut where the
speaker paused. Every clip is one whole phrase.

## Place index

A spike (2026-11-29), measured here and in no app: whether a place the
user has never been to can be found by how its heard text resembles a
name in a local list of the area's names. MapKit's search does not read
"Kaffeebrückel" as Café Prückel, but a list that holds the name can be
asked which of its names the words come closest to, and the name it
gives can then be looked up as written.

The list is a tab-separated file (`name`, `lat`, `lng`, `kind` under a
header line) that `placeIndexBuild.ts` writes from OpenStreetMap, as the
Overpass API answers in its CSV form:

```bash
node apps/desktop/e2e/bench/placeIndexBuild.ts <list.tsv> <overpass-answer.tsv>...
```

Every node and way with a name in a box, with the tags that say what it
is, and the named areas among the relations:

```
[out:csv(::type,::id,::lat,::lon,name,"name:de","name:en",alt_name,short_name,official_name,amenity,shop,tourism,leisure,historic,railway,public_transport,highway,place,natural,office,craft,building,man_made,landuse,aeroway;true;"\t")]
[timeout:300][bbox:48.10,16.18,48.35,16.60];
(node["name"];way["name"];relation["name"]["type"~"^(multipolygon|boundary|site)$"];);
out center;
```

That box is Vienna with Klosterneuburg. The data is OpenStreetMap's
(© OpenStreetMap contributors, ODbL 1.0): the answers and the list stay
outside the repo, and nothing is fetched without Nik's yes (the source,
the query and the size first). Overpass's public server allows 10,000
queries and 1 GB a day and asks for a User-Agent that names the client.

Two specs read a list:

- The model bench with `MODEL_BENCH_PLACE_INDEX=<list.tsv>` beside
  `MODEL_BENCH_PLACES=mapkit` (Recordings, above): where the app's lookup
  took no place, the three names the location's words and the hearing's
  other readings of them resemble most (`rankIndex`) are each asked of
  MapKit as written (`PlaceLookup.named`: one search, the hits it names
  nearby), and what MapKit has under them is offered first, marked as
  another reading, never taken. The run's own lines then say what the
  list did to the whole way. Each place's outcome keeps the words asked
  (`asked`), the names the list gave with what MapKit made of each
  (`listed`), and where the lookup stood before the list (`withoutList`).
- `placeIndexBench.e2e.ts` scores a list against such a report without a
  model or MapKit, in about three minutes for a city's names:

  ```bash
  MODEL_BENCH=1 E2E=1 MODEL_BENCH_PLACE_INDEX_REPORT=<report.json> MODEL_BENCH_PLACE_INDEX=<list.tsv> \
    pnpm exec vp test run apps/desktop/e2e/bench/placeIndexBench.e2e.ts
  ```

  For the cases' own names, three draws of a thousand names from the
  list (the places the turns mean kept in, where the list has them) and
  the whole list, and for each way of comparing: the turns where the
  place meant is the first name, among the first three, lower, or not
  among the first ten (and whether the list holds it at all), apart for
  the places the lookup had taken, offered, had right as text and
  missed; and per score from which the first name would be taken
  unasked, how often that name is the place meant and how often another
  (a wrong preselect). It ends with what the list gives for the open
  cases' location texts that have no place meant (rooms, offices,
  made-up venues), and, for a report of a run that asked a list, with
  what MapKit made of the list's names. Its own report goes to
  `output/bench/place-index/`.

How a text is held against a name (`placeIndex.ts`): both folded, their
words run together. `letters` is the share of the letters in place (two
swapped count as one slip); `sound` the same over core's phonetic key
(`koelnerKey`); `both` their mean. A text may be a name's leading or
last words ("Hauptbahnhof" for Wien Hauptbahnhof), which costs a little,
so a name that is the text whole comes first; a first or last word
holding at most a quarter of the text's letters is set aside ("the
Burggarten", not "the Augarten"); a house number at a text's end
goes to MapKit with the street's name ("Wollzeile 5"), and a number the
name has itself is the name's ("Linie 43", "Straße des 17. Juni").
Nothing below 0.5 is a hit. Among names as alike to the hundredth, the
one nearer to the user comes first, and a name several places share is
the nearest of them.

### Where the place index stands

The recordings as above (Parakeet, an English phone, Assistant v2, as of
2026-11-25; 83 places asked on 2026-11-29: the lookup takes 34, offers
19, has 3 right as text and misses 27). The list is OpenStreetMap's of
2026-11-29: the query above for Vienna with Klosterneuburg, St. Pölten,
Salzburg and Kitzbühel, and the names of the cities, towns and villages
between 45.8° and 49.1° north, 5.9° and 17.2° east (München and Zürich
as towns, no venue of theirs): 171,068 things in 13.8 MB of answers,
118,683 lines and 95,452 names once written, 6.4 MB (2.2 MB gzipped).
Vienna's box alone is 52,789 names, 3.8 MB (1.3 MB gzipped). The list
holds every place the 83 turns mean.

Where the place meant stands among the list's names for the words asked
(`both`), without MapKit:

| List                      | First, of 83 | Top three | First, of the 27 missed | Top three |
| ------------------------- | ------------ | --------- | ----------------------- | --------- |
| The cases' own 47 names   | 77           | 78        | 21                      | 22        |
| A thousand names, 3 draws | 75–76        | 77–78     | 19–20                   | 21–22     |
| The whole list, 95,452    | 66           | 70        | 11                      | 14        |
| … by letters alone        | 66           | 69        | 12                      | 13        |
| … by sound alone          | 55           | 62        | 12                      | 13        |

- What the earlier look on 49 names promised (22 of 28) does not hold on
  a city: of the 27 missed, a list of real size has the place first for
  11 and among its first three for 14. "Gasthouse Perschel", "Blachuta",
  "Ourgarten", "Maier am Fahrplatz", "Cafe Havelka" and
  "Edson-Mareihilfer Straße" find their place first; "Kaffeebrückel"
  finds Brückl before Café Prückel, "CafeMick" two other cafés before
  kaffemik, "Wespernhof" has Westbahnhof ninth, and "Milverstraße",
  "Steyreich" and "Kittsburgh" find other names that are spelt nearer
  (Olivierstraße, Cafe Stark, Kasberg).
- The places the lookup already takes or offers stay first: all 34
  taken by letters and by both, and all 19 offered by both (18 by
  letters). Sound alone is no way to ask a city: the phonetic key is the
  same for too many names, and six of the 34 taken are no longer first.
- The hearing's other readings add three firsts on the whole list (63
  by the location's words alone, 66 with them).
- Neither the region nor the kinds change it: Vienna's box and the
  towns' names alone (83,789 names), or the whole list without offices,
  crafts, buildings, structures, memorials and land use (81,439 names),
  have the same 11 and 14.
- Deeper in the list there is more: of the 27 missed, 17 are among the
  first ten names, 20 among the first thirty, 21 among the first
  hundred. Five no list reaches: the words name another place ("Vienna"
  where Kaffemik was meant, "Café Hawelka" kept where Café Sperl was
  said, "Neuburg", "Braterstein 1" for Praterstraße 1) or lost the house
  number ("Wollseile").

Asked through MapKit, where the lookup took nothing (37 of the 83
turns; `MODEL_BENCH_PLACE_INDEX`, `both`, offered):

- 54 → 62 of 104 phrases pass: eight fixed, none broke. Places: taken
  34, offered 19 → 33, right as text 3 → 0, missed 27 → 16. No place the
  lookup had offered was pushed out or moved down.
- Of the 111 names the list gave, MapKit has a place nearby under 82: 38
  times the place meant (in 31 of the 37 turns, under the first name in
  27), 44 times another place, which is then one more to pick from
  ("Don Juan" for "Toninsel", "Cafe Helga" for "Café Havelker").
- With the cases' own 47 names as the list (the most a list can do):
  65 of 104, places 34 · 38 · 0 · 11.
- Asked always, its names offered after a place the lookup took
  (`MODEL_BENCH_PLACE_INDEX_ASK=always`): 63 of 104 on the whole list
  (68 on the cases' names), for 249 names asked of MapKit where 111
  were. Of the twelve places the lookup took wrongly, the whole list
  gets the place meant offered for two ("Bölton" and "Türkenschanz
  Park"), and the second is the one phrase more. In that run three
  places had MapKit searches that gave no answer in time ("Stefanplatz",
  "Bratestern", "Marilver Straße"): the lookup's own offer of them is
  missing there, the list's names offered all three, and none of the
  fourteen misses is one of them.

What taking the list's first name unasked would do, on the whole list
(`both`), over the 37 turns where the lookup took nothing:

| Taken from | Right | Wrong |
| ---------- | ----- | ----- |
| 1.00       | 10    | 0     |
| 0.95       | 15    | 0     |
| 0.90       | 21    | 1     |
| 0.85       | 24    | 2     |
| 0.80       | 26    | 7     |

- Fourteen of the fifteen from 0.95 are places another reading of the
  words spelt right or nearly ("Schönbrunn" beside "shampooon"), and
  thirteen of the fifteen the lookup offers today and never takes: the
  list says the reading is a place.
- Below 0.95 a wrong name scores as high as a right one. For the open
  cases' location texts that have no place meant the whole list gives
  "office" Caffe Office (0.91), "library" Library Café (0.93), "schule"
  Freie Schule (0.91), "berlin" Club Berlin (0.92), "restaurant sole"
  Restaurant Suli (0.93), "room 5" a place called room 55 (0.92);
  "büro" nothing.
- Two things were changed after the first look at the whole list and
  are in every number here: a text of fewer than five letters is no
  name's (the reading "cafe" was a place called "Cafe" at 1.00), and an
  entry keeps the nearest street of its name for a house number. The
  numbers are read off the same 83 turns the method was looked at on.

What it costs to ask (this Mac, Node, Vienna's 52,789 names): 230 ms to
build the index from the file, about 50 MB as plain objects, and 110 ms
to hold one text against every name, 330 ms for three, 650 ms for a
location and its four readings.

What it would mean in the apps (nothing here is built):

- **Where it would sit.** A third source in `placeCandidates`
  (`packages/sync/src/locationHandlers.ts`), after the user's past
  places and MapKit's search and readings, asked only when those took
  nothing: the three names most alike, each one more MapKit search by
  its name, offered first, never taken. Taking from 0.95 is the one
  step past that the numbers allow, on 37 turns.
- **The list.** MapKit cannot be its source: Apple's licence forbids
  keeping its places (`docs/platform-notes.md` → MapKit), and a request
  for points of interest returns the nearest 50. OpenStreetMap's data
  can be shipped under the ODbL: the list file itself must then be
  offered under the ODbL and credited ("© OpenStreetMap contributors"),
  the apps' code is not touched by it. A region of Vienna's size is
  about 1.3 MB to download. There is no server: the file would be built
  by a script and published like the models (a release of
  `nikgraf/calendar-models`), per region, refreshed when rebuilt.
- **What a download says.** The request for a region's file tells its
  host (GitHub) the device's address and which region it asked for,
  which is where the user's events are. It would be asked for like the
  models, and `PRIVACY.md` would say so.
- **On the phone.** Holding five texts against 53,000 names takes 650 ms
  on this Mac with a JIT; Hermes has none, and the lookup's budget is
  four seconds with MapKit in it. It needs an index that narrows the
  names first, or native code. Three more searches per place also come
  out of MapKit's fifty a minute.
- **Not measured.** The list as Parakeet's names for a second reading
  of the phrase: with the right names listed Parakeet takes 64 places
  where the lookup with a list offers them (the "places listed" rows
  above), a hundred names is what it listens for, and the list has 21
  of the 27 missed among its first hundred. And a list that knows which
  places are well known (Westbahnhof before Sternhof), which the tags
  asked for here do not say.
