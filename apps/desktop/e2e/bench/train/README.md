# Training a model for the tuned arm

The bench's `tuned` arm (`../tuned.ts`) asks a model for a draft without
stating the product's conventions: the model has to have learned them.
Since v2 the same model also reads find a time's sentences, told the job
by the prompt's first line ("Free time as JSON.", `tunedFinder.ts`).
This folder makes the training data and holds what a training run on a
Mac needs. Nothing here is part of the app, of `pnpm test` or of CI.

The idea: a large open model answers the plain arm's prompt nearly
without error, so it can label practice phrases, and a small open model
is trained to give the same answers to a prompt a tenth as long.

**Whose outputs may be trained on.** Only a model whose licence and
whose API's terms both allow training other models on its output.
Claude's may not: Anthropic's Usage Policy forbids using its outputs "to
train an AI model (e.g., 'model scraping' or 'model distillation')"
without Anthropic's prior authorization, and `dataset.e2e.ts` refuses a
Claude model. The data is made with DeepSeek V4 over DeepSeek's own API:
MIT weights, and its Open Platform terms (effective 2026-04-29, section
4.2(3)) name "training other models (such as model distillation)" as a
permitted use. The first rounds (2026-11-11 and 2026-11-12) were made
with Claude, before this rule: the models trained on them were never
published or shipped, and their data and runs were removed from
`output/bench/finetune/` on 2026-11-13.

## Running a round

A round makes the next version of the model (v7 after v6). `round.sh`
here runs each of its steps the way v6's ran; `ROUND` names the version
it makes, and its files go to `output/bench/finetune/data-$ROUND` and
`output/bench/finetune/$ROUND`, which git ignores. It needs a Mac with
Apple silicon and 48 GB, on power with its lid open while it trains.
T3 Code deletes a thread's worktree, ignored files included, a day after
its PR is merged: run the round in the main checkout, or copy both folders
there first.

Before the first step:

- **What the round teaches is settled with Nik**: the next-round list of
  the last round's section below and of `todo.md`, as briefs in
  `phrases.ts` or `captureTexts.ts` and the general prompts in
  `@calendar/ai` (`generalFinder.ts`, `generalAsk.ts`), and
  bench cases for each new thing before any data is made (the blind ones
  by a separate session that is told only the areas).
- **calendar-models beside this checkout**, pulled:
  `git clone https://github.com/nikgraf/calendar-models ../calendar-models`
  (or `MODELS_REPO=<its folder>`). A round starts from the last version's
  published data, so it runs the same on any Mac.
- **Once per Mac**, `apps/desktop/e2e/bench/train/round.sh setup`: a
  venv with `requirements.txt` (Homebrew's Python 3.15), Qwen3.5 0.8B
  at the revision every version so far was trained on, and llama.cpp's
  `llama-server` and `llama-quantize` at the commit `llama.rn` vendors
  (the app's own `build:llama`). It says whether DeepSeek's API key is in
  the Keychain; Nik has the key, and
  `security add-generic-password -a "$USER" -s deepseek-api-key -w` asks
  for it and stores it. The scripts read it from there: it is never
  printed, committed or written on a command line.

Then, with `export ROUND=v7 FROM=v6`, in this order:

1. **The data**: `round.sh data <steps>`, the steps of section 1 that
   the round needs, `export` last (all of them for a round that adds
   phrases, finder sentences, questions and texts). The first run copies
   calendar-models' `data/$FROM/` into `data-$ROUND`; every step picks up
   where a run before it stopped, so a step that failed is run again. Try
   a new brief with `TRAIN_LIMIT=1` before the whole step. A run costs a
   few US dollars, its token counts in `usage.jsonl`. Every answer has
   its email addresses moved under example.com in code before it is
   written (`addresses.ts`): the data is public, and the generator does
   not keep to `first.last@example.com` when told. Look at `data.log`'s
   counts, `stats.json` (rows by job and language; `addresses`, the ones
   the export still moved, is 0 for data made since v6) and some new rows
   by eye, then write the round's section below.
2. **The rows' lengths**: `round.sh lengths` exits 1 when a row is longer
   than `max_seq_length` in `lora.yaml`, which would train a cut answer.
3. **The run**: `round.sh train`, three passes in a Terminal window of
   its own (v6: 16,854 iterations in four and a half hours). It sets the
   learning rate's decay for the round's row count in its own copy of
   `lora.yaml` and saves the adapter every 200 iterations.
4. **The checkpoint**: `round.sh agree <iteration>` for the last adapter
   (`last`) and the saved ones from about 60 % of the run on, one at a
   time (about twelve minutes each). Pick by the held-back agreement of
   all the jobs (section 3), never by the bench, and write the table
   into section 2.
5. **The file and the bench**: `round.sh gguf <picked>`. Every version
   since v5 is read as of 2026-11-25 (`BENCH_TODAY=2026-11-25`). First
   the last version's file, from its release:
   `round.sh bench <its file> $FROM`; then the new one against those
   four reports: `round.sh bench <the file> $ROUND <assistant> <finder> <ask> <capture>`,
   the reports of `$ROUND/bench-$FROM/`. A report published in
   calendar-models names no blind case, so the comparison is made with
   the run of the same day. The numbers go into `../README.md` and the
   round's section here.
6. **Nik decides** on the numbers whether the version is released.
7. **The release**: `round.sh release <picked>` writes the model file
   and the adapter's zip (the config without this Mac's paths) and
   prints their bytes and SHA-256. The notes follow the last release's
   (`gh release view $FROM --repo nikgraf/calendar-models`); with Nik's
   yes, `gh release create $ROUND --repo nikgraf/calendar-models <the two files> --notes-file <notes>`.
8. **The switch**: `PUBLISHED_MODEL` (`packages/ai/src/assistantModel.ts`:
   bytes, SHA-256, URL, version) and `TUNED_PROMPT_RELEASE`
   (`packages/ai/src/tuned.ts`) move together, with their test. The
   Assistant's guide (`packages/ai/src/assistantGuide.ts`) shows only
   open bench cases the shipped version passed: look each example's case
   up in the new reports, and one it fails leaves the guide.
9. **The data, published**: put the reports into `$ROUND/reports/`,
   named as the last version's in calendar-models' `reports/$FROM/`
   (`bench-`, `finder-bench-`, `ask-bench-` and `capture-bench-<day>-<commit>.json`,
   the last version's same-day runs with its name after the kind, and
   `held-back-answers.jsonl`, the picked adapter's `agree-<picked>.jsonl`).
   `round.sh publish` copies the round's files into calendar-models'
   `data/$ROUND/` and the reports into its `reports/$ROUND/`, any address
   still outside the example domains moved under example.com and a
   blind case cut to whether it passed (`../published.ts`). Its README
   (the files, the training data, how well it does) is written by hand
   as the last version's is; with Nik's yes, one commit pushed.

## 1. The data

```bash
ROUND=v7 FROM=v6 apps/desktop/e2e/bench/train/round.sh data \
  names,containers,generate,label,said,finderGenerate,finderLabel,askGenerate,askLabel,captureGenerate,captureLabel,export
```

`round.sh data` runs `dataset.e2e.ts` with the steps it is given
(`TRAIN_DATA`), the round's folder (`TRAIN_DIR`), DeepSeek's key from the
Keychain (`TRAIN_OPENAI_KEY`), three answers a label (`TRAIN_VOTES=3`),
twelve at once (`TRAIN_CONCURRENCY=12`) and the thinking switch below
(`TRAIN_GENERATOR_EXTRA`, `TRAIN_TEACHER_EXTRA`); the other variables
are in the head of `dataset.e2e.ts` and pass through.

- `names`: DeepSeek V4-Pro writes the people and places the phrases may
  name (60 and 40); anyone the bench's books hold is left out.
- `containers`: V4-Pro writes the calendars and to-do lists a person may
  have (`containers.json`: 40 of each in each language, among them main
  calendars named as an account names them, by an email address or a
  person's name, and the lists a reminders or tasks app starts with).
  The export draws each thread's from them (the sixth round, below).
- `generate`: V4-Pro writes practice threads, one batch for each of 402
  briefs (`phrases.ts`: two languages, a way of writing and a thing to
  exercise; v1 had the first 160, v2 added 60 for what v1 missed, 30
  threads a brief; v3 added 148 at 25 a brief and v5 34, below). It is
  shown no case of either bench.
- `label`: V4-Flash answers every turn through the plain arm, the draft
  carried from turn to turn as the bench carries it. Phrases said twice,
  phrases that read like a bench case and phrases that repeat an example
  their own brief quotes are left out first (`nearBench`;
  `repeatsExample` against `briefExamples`, never another brief's: the
  fourth round's briefs quote everyday ways of saying a time, "um halb
  neun", which a thread of any brief says on its own). All three hold
  phrases against each other by their words (`wordsKey`): a full stop at
  the end, which a recogniser writes and the `recognised` briefs ask
  for, makes no other phrase ("Make it 8." is the bench's "make it 8").
  `TRAIN_VOTES=3` asks it three times for each turn and keeps the answer
  the others agree with most, part by part (`votes.ts`, below); every
  answer stays in `labelled.jsonl`. A thread with a turn no answer came
  back for is not written, so the next run asks it again; a thread that
  was written is not asked again, also not for a follow-up a later keep
  rule admits (delete its line to have it asked whole).
  `TRAIN_FROM_BRIEF=220` takes a round's own briefs first, where the
  budget may end before the earlier rounds' threads are done.
- `containerProbe` (not part of a round's run, a check before its
  export): a few hundred first phrases that were labelled without any
  calendar or list are asked again once, shown the names their thread
  would be drawn. It counts the answers that now name a calendar or a
  list and those that differ in anything else (`containerProbe.jsonl`):
  what names in a prompt do to a label that was made without them.
- `said`: V4-Flash is asked a second, short question about each turn:
  how the words gave the day (a date by its number, an amount of time
  from today, another way, or none at all), how they gave the start and
  the end (a clock time, an amount later or earlier, a length), which
  weekdays a repeat rules out, whether they ask for no notification, and
  how they gave the last day of several (a date by its number, how long
  it runs, another way, or none) (`asSaid.ts`).
- `finderGenerate`: V4-Pro writes find a time's sentences, about 20 for
  each of 80 finder briefs (two languages, five ways of writing, eight
  things to exercise) and 30 for each of v5's ten (sentences that say no
  purpose).
- `finderLabel`: V4-Flash answers each through the app's finder prompt,
  with one line changed: a length only where the words give one
  (`generalFinder.ts` in `@calendar/ai`), so the model learns to leave it out and the finder
  searches its own.
- `askGenerate`: V4-Pro writes questions to Ask your calendar, about 20
  threads for each of 88 ask briefs (two languages, four ways of asking,
  eleven things to exercise), a quarter of them with one or two
  follow-ups, and 30 for each of v5's eight about what is done with an
  answer, every thread with follow-ups. It is shown no case of the ask
  bench either.
- `askLabel`: V4-Flash writes each question's plan through the teacher's
  ask prompt (`generalAsk.ts` in `@calendar/ai`: the job spelled out, which the tuned prompt
  only names), `TRAIN_VOTES` times like a turn. A follow-up is shown the
  question before it and its plan as the app keeps it: held to the
  words, its calendar looked up (`askReadingOf`), on a today of its own
  (`askDateOf`).
- `captureGenerate`: V4-Pro writes texts for capture, a batch for each
  of 240 capture briefs (`captureTexts.ts`: ten kinds of text, from
  invitations and bookings to what text recognition reads off a poster
  or a screenshot, and texts with no event; two languages; short,
  middle-length and long, 15, 10 and 4 texts a brief; four rounds, each
  drawing other names, another today and three other things to cover),
  about 2,300 texts, and since v7 for 180 schedule briefs (six kinds of
  schedule, each written as it reaches the app in five ways, from rows
  as the page reader writes them to a mail; two languages, three rounds,
  three texts a brief). It is shown no case of the capture bench.
- `captureLabel`: V4-Flash lists each text's events through the
  teacher's capture prompt (`captureLabel.ts`: the job and its readings
  spelled out), on each prompt the app would ask of the text
  (`capturePieces` of it at `MAX_CAPTURE_CHARS`: the whole text, or one
  piece at a time, a row of `captureLabelled.jsonl` each with its
  `piece`) and on the brief's today (`captureDateOf`). A label whose text
  is no longer a prompt the app asks (`isCurrentLabel`: a change to the
  cut) is dropped and its text asked again, and the export leaves such a
  row out (`stale` in `stats.json`); a text labelled whole before v7 (a
  row without `piece`) that the app still reads whole keeps its label.
  `TRAIN_VOTES` answers are compared on
  the drafts the app would make of each (`captureVoteKey`: how many,
  their days, times and places; not their titles). A text that reads
  like a case of the capture bench, the blind ones too, is left out.
- `export`: every labelled turn as a chat (`train.jsonl`, `valid.jsonl`),
  the prompt and the answer built by `tunedExample`, the function the arm
  itself asks with, every finder sentence on the finder's own prompt
  (`buildTunedFinderPrompt`, `tunedFinderAnswer`) and every question on
  the ask job's (`buildTunedAskPrompt`, `tunedAskAnswer`), and every
  capture text on the capture job's (`captureExample`: its days written
  as the text says them, `capturedLabel`). The keep rules
  of `label`, `finderLabel`, `askLabel` and `captureLabel` run again here, against the benches and the
  briefs as they are now, so a phrase labelled before a case near it was
  written is left out (`left` in `stats.json`): labels made for an
  earlier version can be exported again without holding the test. No
  row holds an email address outside the example domains: one a file
  still has is moved under example.com, and `stats.json` counts them
  (`addresses`).
- `publish`: the files calendar-models keeps of a version (not the logs,
  `usage.jsonl` or the container probe) copied to `TRAIN_PUBLISH_DIR`,
  each address outside the example domains moved under example.com
  (`round.sh publish`).

Both run with brief thinking (`{"thinking":{"type":"enabled"},
"reasoning_effort":"low"}` in `TRAIN_*_EXTRA`). On the bench's plain arm
(2026-11-12, `MODEL_BENCH_OPENAI_JSON=object`): Flash thinking 65 of 70,
Pro 64 with or without, Flash without thinking 61; Claude Haiku, the
teacher of the first rounds, scored 65. DeepSeek's API takes no JSON
schema, so the schema goes into the prompt and the answer comes in JSON
mode (`TRAIN_OPENAI_JSON=object`). The files land in `TRAIN_DIR`
(default `output/bench/finetune/data/`, ignored by git; v2's were in
`data-v2/`, v3's in `data-v3/`), every answer's token counts in
`usage.jsonl`. Each step
picks up where an earlier run stopped. A run costs a few US dollars.
A published model's files are kept with it in
[nikgraf/calendar-models](https://github.com/nikgraf/calendar-models):
each version's data in `data/<version>/`, its bench reports and
held-back answers in `reports/<version>/`, and the adapter it was made
from on its release. `fuse_hf.py` (section 4) writes the adapter into
`Qwen/Qwen3.5-0.8B` at revision `2fc0636`, giving the weights the
version's Q8_0 file was converted from, byte for byte.

### What is written as said

Where the second answer fits the teacher's first, the export writes:

- a day by its number or an amount ("23", "03-14", "+3w"), below;
- the last day of several the same way (since v3): by its number where
  the words gave it so ("until the 9th" is "09", "bis 3. Jänner"
  "01-03": the next such day on or after the first day, `worked` in
  `said.ts`), and as a count of days after the first where they said how
  long it runs ("for three days" is "+2d" where the teacher's last day is
  two after its first: the count is the teacher's, the sum the code's).
  Either is written only where the code comes to as many days as the
  teacher did; a last day said another way ("until Friday") stays a
  whole date, and one a later turn only repeats is left out
  (`tunedExample`), as the code keeps a draft's days by itself;
- no date at all where the words gave no day and the teacher's is the
  one the code takes (today for a first phrase, the draft's for a later
  turn), so the app puts it on the day on show; v1 wrote today's date for
  "Lunch at 1", and the app had to read the words for it (`statesDay`);
- a start moved by an amount ("+30m", "-1h", the end moved with it where
  the teacher moved it as far), an end as a length ("45m", "2h") or moved
  by an amount, the start kept: v1 wrote "30 minutes later" as `17:60`;
- an empty list of notifications where the words ask for none, and no
  empty list anywhere else: asked to write one for "no notification",
  the teacher wrote one for phrases that say nothing about notifications
  too, and the app reads a first phrase's empty list as "none".

### Why the day is written as said

The first round (2026-11-11) trained on the teacher's whole dates. A
tenth of its turns set a day outside the two weeks the prompt lists,
nearly all a date said by its number ("the 23rd", "12.3.", "March 14"),
and there the teacher was no guide: 80 of its dates lay in the past, and
the year it chose varied. The trained model agreed with it on 24 of 32
such held-back turns, against 210 of 225 inside the two weeks. So the
answer to learn now holds what was said ("23", "03-14", "+3w") and
`said.ts` finds the next such day. The second question decides only what
was said; it is used where it fits the first answer (the same day of the
month, the same month where one was said, the same sum for an amount)
and dropped where it does not, so a date the teacher worked out ("two
days before the 22nd") stays a whole date.

A repeat with a weekday ruled out ("every day except Sunday") is the
same kind of thing: the rule and the days ruled out are what was said,
the days left are arithmetic. The first round's briefs asked for no such
phrase, and its model listed Monday to Friday whatever was ruled out.
The second round adds two focuses, days far off and ruled-out weekdays,
as briefs of their own after the first round's, so that no brief changes
its number and no thread its "today".

### The fourth round (model v3)

v2 was trained before five readings were decided (#390: where a journey
goes is the title's, a to-do's place stays in its title, days said as a
span are a draft of several days, something to do at a place at a clock
time is an event there, an outing happens at the place named), on
phrases as people type them, and on one answer of the teacher a turn.
The fourth round changes all three:

- **Every thread is labelled again**, the earlier rounds' too, on the
  teacher's prompt as it states the five readings and lets an answer
  write its last day (`generalPhrase.ts` in `@calendar/ai`).
- **148 new briefs** after v2's 220, so no earlier brief changes its
  number and no thread its "today": the 22 earlier things to exercise in
  a sixth way of writing, `recognised` (a phrase as a speech recogniser
  writes it down: a capital, commas, a full stop, small numbers as
  words, a name spelt as it sounds; v2 read "… um acht." with its comma
  and full stop as 08:00 and the same words typed bare as 20:00), and
  nine new things in all six ways: the five readings, each beside the
  reading it is told from (`journeys`, `todoPlaces`, `spans`, `errands`,
  `outings`), and what v2 missed on the bench's open cases (`narrowing`
  a place in a later turn, `guestTurns`, `laterTurns` that count from
  the draft, `typos` in the day, typed only).
- **Three answers a turn** (`TRAIN_VOTES=3`). The teacher thinks before
  it answers and is not the same run to run. The answer kept is the one
  the others agree with most, part by part, compared as a model learns
  them (`votes.ts`); the first is asked alone so that the other two read
  the prompt from the provider's cache.
- **A last day as said** (above), and the prompt a later turn is asked
  with shows a draft's last day (`buildTunedRefinePrompt`), so v3's
  prompt is not v2's: the two change together. The second question
  gained its sixth part for it. v2's second answers were kept for the
  turns whose new label holds no last day (the words are the same, and
  the sixth part has nothing to write there); every other turn was
  asked again.

In numbers (2026-12-03): 10,308 threads generated (v2's 6,608 and 3,700
new), 9,268 kept by the rules above, 8,452 of them labelled: every new
thread, and the earlier rounds' as far as the key's balance went. The 816
left were not spread evenly: 780 are German threads of six earlier
things to exercise (`shifts`, `alertEdits`, `kindSwitch`, `renames`,
`guestEdits`, `repeatEdits`), whose briefs come last in their round, so
v3's rows hold 7 of 900 such threads in German and 785 of 900 in
English, and v3 learned those edits in German from the fourth round's
143 threads alone. They were labelled on 2026-12-04, after v3, into a
folder of their own (`data-v4/`: 15,226 rows to train on and 813 held
back, German 7,799 where v3 has 6,350), for the next version: count a
round's rows by language and thing to exercise before training. With
the 2,041 finder sentences v3's data is 14,538
rows, 13,812 to train on and 726 held back (v2: 11,103 and 598). Of the
12,498 turns, 3,060 (24%) had three answers that were not all the same
once written as a model learns them: a quarter of v2's labels were one
of several readings the teacher gives. 144 answers write their last day
as said (56 as "09", 68 as "03-14", 20 as "+2d"); in six the second
answer named a number or a length the first did not come to, and the
teacher's date stands. The teacher's labels are its own in three things
left for Nik to weigh rather than ruled on here: an hour said without a
part of the day wavers where both hours are plausible ("Zug nach Linz am
Freitag um sechs": 18:00 in 18 of 26 answers, "David am Praterstern
abholen, morgen um halb sechs": 17:30 in 22 of 26), something to hand in
at a place at a clock time is often a to-do ("Paket bei der Post
abgeben, Montag um fünf": 20 of 25), and a to-do a later turn gives a
last day keeps it in the label though a to-do has none (nine labelled
turns).
The run cost US$10.88 in all: about 1.40 for the 148 batches of threads
(V4-Pro), the rest for 25,625 label answers and 5,871 second answers
(V4-Flash, about US$0.0003 an answer with the trials).

### The fifth round (model v4)

v4 trained from the base model on v3's rows, the 816 German threads
above and Ask your calendar's questions: 17,154 rows to train on (8,797
first phrases, 4,490 later turns, 1,939 finder sentences, 1,928
questions) and 910 held back (470, 241, 102, 97). The questions came
from `askGenerate` and `askLabel` on 2026-12-04, for about US$3.30.
Nothing about the other three jobs' prompts changed. The find-a-time
rows are v3's to the row, yet v4 writes a title for a sentence that
names nothing to plan ("Find 30 minutes any day except Friday": "any day
except Friday") where v3 left it out (the bench README, Where the models
stand): the rows around them moved it, so the next round needs more
find-a-time sentences without a subject, which a label leaves untitled.

### The sixth round (model v5)

v5 reads three things v4 does not, and the round's data is v4's rows
with these beside them (2026-12-05, about US$2.90 with the teacher's
bench runs):

- **A calendar or a to-do list said in words.** The draft job's prompts
  list the person's calendars and lists (`Calendars:`, `Lists:`), and an
  answer writes `calendar` or `list` where the turn's words say one
  (`tuned.ts`). 22 briefs (`calendars`, `lists`) have each thread's own
  names written by the generator and shown to the teacher: 550 threads
  written, 506 kept, 707 rows, 384 of them naming one (a calendar 165, a
  list 219; 143 in a later turn). Every other thread, the earlier rounds' too, keeps its
  label and is drawn names from the pool at export, never one that
  shares a word with its turns: of the 15,235 draft rows 5,790 list
  both, 3,682 calendars only, 2,220 lists only and 3,543 none, which is
  v4's prompt to the byte. That the old labels can stand beside drawn
  names was measured, not assumed (`containerProbe`): of 300 first
  phrases asked again with their names, no answer named a calendar or a
  list, and 58 differed in another part, which is what the teacher
  differs by from one answer to the next.
- **Another one like an entry, or a change to it, said to an entry made
  before** (`again`, 12 briefs, 300 threads written, 267 kept, 547
  rows). Such a turn is
  asked with nothing said before, as the app asks the first turn of a
  saved entry or of the copy Ask your calendar hands over (226 rows; no
  earlier row has that shape), and the teacher is told what that means.
- **The acts of Ask your calendar**: a follow-up that asks to plan
  another one like what was found, or to change it, is answered
  `{"act":"new"}` or `{"act":"change"}` (8 briefs at 30 threads; 191
  such rows, 111 and 80, beside 27 follow-ups that ask for what words
  cannot do there and 24 instructions with no question before them). The
  first batch, written under the standing "a quarter with follow-ups",
  held 36 acts and was thrown away: a batch that is all follow-ups says
  so in the generator's prompt.

And the sentences v4 slipped on: 288 find-a-time sentences that say no
purpose, so 382 of 2,329 are untitled where 103 of 2,041 were. The
labels were never wrong there (the teacher reads all 110 open finder
cases); one row in twenty was too few to hold the reading while another
job was added.

In numbers: 20,013 rows, 19,002 to train on (9,519 first phrases, 4,942
later turns, 2,212 finder sentences, 2,329 questions) and 1,011 held
back (507, 267, 117, 120); 10,210 English and 9,803 German. The longest
row is 429 tokens of the 1,024 a row may have (`lengths.py`). The new
bench cases took 14 earlier threads out at export (`left` 253, v4 239).

What it gave is in the bench README (Where the models stand): the names
and the acts learnt, the find-a-time titles back, the earlier cases level
with v4. What it did not: **a stretch of time said in a later turn**.
"Plan another one in two weeks" and "push it back two weeks" come back
as a whole date the model worked out, and a wrong one, wherever the day
lies after the two weeks the prompt shows (the bench README has the
probe; a first phrase's "in two weeks" is written "+2w" and is right).
Hardly a row teaches it: of the 4,942 later turns to train on, 26 move
the day by weeks or months, four of them written as said and ten by "a
week". Twelve are `again` rows, and they taught it wrong. Their threads were
written with the entry on a day of its own, later than the thread's
today, so where the words give an amount the teacher counted it from the
entry's day, and the answer to learn is a whole date that `said` cannot
write as the amount, which counts from today: too few rows, and of a
kind a model this size cannot work out. v4 had none of them and worked
such a turn out as well, right for a month and wrong for weeks.

For the next round: write the `again` threads as the app's copy waits,
on today, and more of them, so that the answer to learn is the amount as
said ("+2w"); give a stretch counted from the draft's day ("two weeks
later") a written form of its own, which `said.ts` has none for, and
threads that say one; and add bench cases for both, and for a holiday
said by its name, which the model also writes as a whole date (six of
thirteen right when probed).

### The seventh round (model v6)

v6 takes a fourth job, capture, and the sixth round's list. Its data is
v5's rows with these beside them (2026-12-07):

- **Capture** (`captureGenerate`, `captureLabel`): 2,312 texts from 238
  of the 240 briefs (two timed out at the API twice and wrote none),
  three answers a text, 430 of them with answers apart. 65 texts have no
  row: their days come from a repeat the text never writes out ("guided
  tours every Saturday at 11", "every Thursday from October 7"), which no
  label can write as the text says it. That leaves 2,247 rows (1,113
  English, 1,134 German) with 3,625 events, and 546 texts with none.
  Before any text was labelled, the teacher was scored on the capture
  bench's open cases, and Nik settled the three readings its misses
  showed: a single time proposed to the person is an event at that
  time; a date a poster sets for others (sellers signing up) is none; a
  place said from the writer's side ("bei uns"), or an online meeting's,
  is no place. With them it gets 52 of the 53 open cases (42 before).
- **A copy that waits on today** (`copyAfter`, `copyFromToday`,
  `copyOnDay`, 12 briefs each): a plain entry, then one or two follow-ups
  said to a copy of it, which the thread puts on today as the app does
  (`turnDraftOf`). The next one's day is a stretch from the entry
  ("two weeks after that", written `draft+2w`), from today ("another one
  in three weeks", `+3w`), or a weekday or date. 838 rows.
- **An entry moved by a stretch from its own day** (`stretch`, 12
  briefs): "push it back two weeks", "zehn Tage früher". 347 rows; of all
  later turns, 113 write the day as a stretch from the draft and 146 as
  one from today.
- **A holiday on a fixed date said by its name** (`holidays`, 12 briefs),
  written as its month and day ("12-24"). 271 rows.
- **No label the app would turn down**: a later turn whose answer works
  out a day the words give as an amount (`worksOutDay`) is left out, the
  earlier rounds' too. That takes 71 turns out, among them v5's `again`
  rows, which taught whole dates.
- **Email addresses**: told to write `first.last@example.com`, V4-Pro
  still wrote 225 addresses at other domains into the capture texts,
  most at made-up firms, some at real companies' and cities' domains,
  two shaped like a person's. v6 was trained on them. Its published
  data has every one moved under example.com
  (`bookings@austrianairlines.example.com`), so its rows differ from
  what v6 was trained on in those domains alone; since then code moves
  them in every answer before it is written (`addresses.ts`).

In numbers: 23,658 rows, 22,471 to train on (10,504 first phrases, 5,291
later turns, 2,212 finder sentences, 2,329 questions, 2,135 captures)
and 1,187 held back (559, 279, 117, 120, 112); 12,039 English and 11,619
German. The longest capture row is 1,929 tokens of the 2,048 a row may
now have (median 366, 99th percentile 1,323); the other jobs' longest is
429, as in v5. The round's answers: 298 from V4-Pro (2.1 million tokens
written) and 12,829 from V4-Flash (7.0 million written, 13.3 of its 17.1
million prompt tokens read from the cache), `usage.jsonl` in
`data-v6/`.

### The eighth round (model v7)

v7 reads a long text or a schedule in pieces and takes the open items
v6 left. Its data is v6's rows with these beside them (2026-12-09):

- **Schedules** (`captureGenerate`, `captureLabel`): 540 texts from 180
  schedule briefs (270 English, 270 German), asked as the app asks them,
  a piece at a time: 1,624 pieces, each labelled on its own with every
  row that has a time (12,478 events). Before any was labelled, the
  teacher got all ten open schedule cases of the capture bench with the
  v7 prompt; v6 got none of them.
- **v6's captures labelled again**: an answer may now hold 16 events,
  not 8, and a text past 4,000 characters or ten rows is read in pieces.
  The v6 texts whose answer stopped at the old cap were labelled again
  (their rows taken out by hand before `captureLabel` ran, once), and so
  were those now cut (189 are read in pieces). Counting a day heading as
  a row (a fixtures list puts each match under its own day, with no time
  at the start of a line) changed 432 texts' pieces, which were labelled
  again too; `captureLabel` now does that on its own, and did for the
  168 pieces the review rounds' later changes to the cut moved (a range
  of hours as a row, "Day 2" as a day, the heading a piece carries and
  the room under it, a row's lines kept across blank lines, a film's
  title kept under its time). 36 answers
  stop at the cap of 16: whole texts
  with more events than that, where the model learns to stop as the app
  does. The two v6 briefs that had timed out were written this time
  (`TRAIN_TIMEOUT_SECONDS`, 600 s for the long batches).
- **A calendar or list the person does not have** (`unlisted`, 12
  briefs): "in my running calendar" when no such calendar is listed. The
  teacher sometimes filed such a draft in a listed name the words never
  say ("the shopping list" in Groceries); the export leaves those turns
  out (`leftOutForItsName`, 9 of them). It does so in these threads
  only: the `calendars` and `lists` briefs ask for a name said now and
  then in the person's other language ("my work calendar" for Arbeit),
  which no word match tells from a guess. 342 rows.
- **Phrases as the recognisers write them** (the `transcribed` register,
  20 briefs over ten focuses): a full stop or a comma at each pause,
  times now as words and now as digits, a name without its accents.
  V4-Pro followed it loosely: of 421 threads, 84 first phrases are split
  at a pause, 107 are in lower case and only a few write a time as
  words.
- **Find a time over the coming two weeks, or every day but some**
  (`coming`, 300 sentences): "in den nächsten 14 Tagen", "any day but
  Saturday", read without the word rules. The prompt lists 14 days, so
  no brief asks for more.

In numbers: 26,492 rows, 25,167 to train on (11,148 first phrases,
5,512 later turns, 2,485 finder sentences, 2,329 questions, 3,693
captures) and 1,325 held back (595, 288, 132, 120, 190); 13,439 English
and 13,053 German. The longest capture row is 1,896 tokens (median 505,
99th percentile 1,287), after the cut's change brought one of 2,353
under the limit; the other jobs' longest is 429, as in v6. The round's
calls: 225 to V4-Pro (1.7 million tokens written) and 13,589 to V4-Flash
(21.8 million written, 15.8 of its 19.9 million prompt tokens read from
the cache), `usage.jsonl` in `data-v7/`.

What it gave (the bench README, Where the models stand): capture finds
302 of the bench's 310 events (v6 213) and times 288 (169), schedules
186 of 190 (100), with 13 made up (18), though fewer whole texts are
right (52 of 93, v6 56): bookings and chats lost a title, a place or
the times. Find a time without the word rules reads the coming two
weeks and every day but some (141 of 149, v6 131). The unlisted names
are kept as said, and a name said in the other language broke with
them, as the teacher's guesses warned. The phrases are level within
chance (502 of 546, v6 508), with long phrases' guests and reminders
the loss; Ask your calendar 104 of 111 (108).

### The ninth round (model v8)

v8 settles four readings the teacher's three answers split on (the bench
README, Conventions), keeps v7's rows and answers again the threads they
touch (2026-12-17):

- **The readings in the teacher's prompt** (`plain.ts`): "next Tuesday"
  the coming one, a deadline a to-do, a weekday said on that same weekday
  by its time, a week or a month without a day its first day still to
  come. Each thread is now said at a time of day (`clockOf`, 07:00 to
  22:55 in five-minute steps, kept as `clock` in `labelled.jsonl`),
  which the prompt states, so "Thursday at 9" said on a Thursday at
  14:30 has one answer.
- **Answered again**: the 4,737 threads where v7's three answers
  differed on a turn (3,966) or a weekday may have been said on its own
  day (1,505), their old answers dropped by hand before `label` ran
  (once). 4,348 come back; the rest are now close to a bench case. The
  `said` step then asked all 6,354 of their answers how the day was
  given. The turns whose three answers differ fall from 4,175 to 2,161
  of about 17,600.
- **A weekday code** (`asSaid`): a weekday said by name, alone or with
  "on" or "this", is written as its code (`"TH"`) where `worked` comes to
  the teacher's day from it, the time of day and the start: 737 answers.
  A weekday with "next" stays a whole date. `said.ts` reads the code.
  The last day of a span beside such a code is written as a count from
  it (`"+2d"`), since the code moves with the clock and a whole last day
  would not: v8's labels still had it whole, so "Conference Thursday to
  Saturday" said on a Thursday had this Saturday at one time of day and
  next Saturday at another for one prompt, and v8 slips on such spans.

The round cost about US$16 at DeepSeek, past the US$10 meant for it: an
answer came to about US$0.0006 (0.28 per million prompt tokens, 0.028
from the cache, 1.10 per million written), twice what was planned on.
Run a label step in parts and read `GET /user/balance` between them.

In numbers: 26,502 rows, 25,177 to train on and 1,325 held back. Every
row fits 2,048 tokens.

Before the round, v7's own data trained again without the turns whose
answers were not all the same (`v8u`) and with another seed (`v7s8`, the
adapter of 15,000) both read level with v7 on the bench (503 and 503 of
546 phrases against 502, find a time 140 and 136 against 142): leaving
the split turns out does nothing measurable, and the "days with some
taken out" find-a-time cases come and go with the seed.

What it gave (the bench README, Where the models stand): the phrases 538
of 570 (v7 519) with every open case of the four readings, more than
chance; Ask your calendar 107 of 111 (104); capture 61 of 93 texts whole
(52) with fewer events found (297 of 310, v7 302) and schedule days
worse; find a time 136 of 149 with the word rules (142).

## 2. Training (Apple silicon, MLX)

```bash
python3 -m venv .venv && .venv/bin/pip install mlx-lm
.venv/bin/python apps/desktop/e2e/bench/train/chunked_lora.py --check
.venv/bin/python apps/desktop/e2e/bench/train/chunked_lora.py \
  -c apps/desktop/e2e/bench/train/lora.yaml \
  --model <model dir> --train --data <data dir> \
  --iters <three passes> --adapter-path <adapter dir>
```

`chunked_lora.py` is `mlx_lm.lora` with its arguments, with Qwen3.5's
recurrent layers trained in chunks (below); `--check` holds the chunks
to mlx-lm's own loop and exits 1 where they differ. v1 to v5 were
trained with `mlx_lm.lora` itself, which reads the same arguments.

`<model dir>` is a model in Hugging Face format (`Qwen/Qwen3.5-0.8B`,
`Qwen/Qwen3.5-2B`). Three passes over `train.jsonl` in batches of four
are `(3 × rows + 3) / 4` iterations, and the learning rate decays over
half of them (the `arguments` of `lr_schedule` in `lora.yaml`): v1 ran
4,496 over 5,994 rows, v2 8,328 over 11,103 (about 12 hours on an M5
Pro, the adapter saved every 200), v3 10,360 over 13,812 (about 18
hours), v4 12,867 over 17,154 (about 24 hours), v5 14,252 over 19,002
(about 22 hours, and five and a half more asleep), v6 16,854 over 22,471
with `chunked_lora.py` (4 hours 33 minutes). The run waits while
the Mac sleeps, and a closed lid on battery puts it to sleep whatever
`caffeinate` holds: keep it open and on power. Things that cost time to
find out:

- **Qwen3.5's recurrent layers are trained in chunks.** Three of four
  layers run the gated delta rule. MLX computes them with a Metal kernel
  that has no gradient, so `mlx_lm.lora` trains them with a loop over the
  tokens that keeps about five megabytes per token and layer for the
  backward pass, even with `grad_checkpoint`: rows of 1,024 tokens take
  29 GB, rows of 1,536 take 50 GB, more than a 48 GB Mac holds, and a
  capture row (a text of up to 4,000 characters and its answer) needs
  2,048. `chunked_lora.py` runs the same recurrence 64 tokens at a time
  (the WY form of the delta rule): the state is kept between chunks only,
  and within one the work is matrix products. The inverse each chunk
  needs is built by doubling blocks; the shorter product of powers is
  wrong in float32 as soon as a chunk's keys point the same way, which
  random test keys never do and trained ones often do (its first runs
  trained to NaN at the first step), so `--check` draws such keys too.
  The losses of the first twelve steps match the loop's to the third
  decimal. Measured on the M5 Pro (48 GB), twelve steps each, a step's
  seconds and the run's peak memory:

  | Rows         | Batch | `mlx_lm.lora` (loop)  | `chunked_lora.py` |
  | ------------ | ----- | --------------------- | ----------------- |
  | 320 tokens   | 4     | 5.3 s, 15.8 GB        | 0.7 s, 5.7 GB     |
  | 1,024 tokens | 1     | 15 s, 29.4 GB         | 0.75 s, 5.8 GB    |
  | 1,536 tokens | 1     | 31 s, 50.5 GB (swaps) | 1.2 s, 8.0 GB     |
  | 2,048 tokens | 1     | not run               | 1.8 s, 9.4 GB     |
  | 2,048 tokens | 4     | not run               | 6.8 s, 25.0 GB    |

  mlx-lm batches rows of like length, so the long rows train together
  and the short ones as fast as before. Generation keeps the kernel, and
  an adapter trained so loads and fuses like any other.

- **The prompt a model is asked with must read like its training
  examples.** The chat template renders an assistant turn without
  reasoning with an empty thinking block, so the model has to be asked
  with thinking off; asked with it on, it starts its answer with a stray
  token.
- **The validation loss does not pick the checkpoint.** The run reports
  it on 20 batches drawn at random, so it jumps; on all of v2's 598
  held-back rows (`mlx_lm.lora --test --test-batches -1`, `valid.jsonl` as
  `test.jsonl`) it was flat from iteration 4,800 on, 0.035 to 0.038. The
  lowest, at 5,600, read "Lunch with Anna at 1" as 13:30 and "Mittagessen
  um 12" as 12:30, which neither its tie at 5,200 nor the last adapter
  did. The held-back agreement (section 3) told them apart: 376 of 494
  turns and 82 of 104 finder sentences for the last adapter, 358 and 81
  for 5,600. Pick by that, never by the bench (v2 benched 5,600 first;
  its lunch misses there are how the probe above was found). v3's
  reported loss jumped between 0.014 and 0.043 from iteration 4,000 on;
  its lowest, at 9,200, is the adapter that agreed least of the late
  ones. Eight of v3's adapters on its 726 held-back rows:

  | Adapter       | Turns (624) | First phrases (424) | Later turns (200) | Find a time (102) |
  | ------------- | ----------- | ------------------- | ----------------- | ----------------- |
  | 5,600         | 477         | 323                 | 154               | 74                |
  | 6,800         | 493         | 337                 | 156               | 77                |
  | 7,800         | 492         | 334                 | 158               | 80                |
  | 8,400         | 490         | 337                 | 153               | 80                |
  | 9,200         | 482         | 331                 | 151               | 80                |
  | 9,600         | 489         | 334                 | 155               | 81                |
  | 10,200        | 493         | 336                 | 157               | 84                |
  | 10,360 (last) | 491         | 337                 | 154               | 83                |

  v3 is the adapter of 10,200: the most turns, level with 6,800, and the
  most finder sentences. From 6,800 on the adapters are within a few
  turns of each other, so the choice among them is a small one.

  v4's on its 910 held-back rows, the questions counted apart:

  | Adapter       | Turns (711) | Find a time (102) | Questions (97) |
  | ------------- | ----------- | ----------------- | -------------- |
  | 8,000         | 553         | 78                | 73             |
  | 9,000         | 558         | 81                | 75             |
  | 9,600         | 546         | 80                | 71             |
  | 10,200        | 553         | 83                | 76             |
  | 10,800        | 562         | 79                | 72             |
  | 11,400        | 561         | 82                | 74             |
  | 12,000        | 560         | 84                | 74             |
  | 12,400        | 561         | 80                | 77             |
  | 12,867 (last) | 556         | 82                | 76             |

  v4 is the adapter of 12,000: the most finder sentences, two turns
  short of the most, and the most in all with 12,400. The last adapter
  and 12,000 write the same find-a-time titles on the bench, so no
  adapter of this run avoids them.

  v5's on its 1,011 held-back rows:

  | Adapter       | Turns (774) | Find a time (117) | Questions (120) |
  | ------------- | ----------- | ----------------- | --------------- |
  | 10,000        | 594         | 95                | 94              |
  | 11,000        | 601         | 93                | 90              |
  | 12,000        | 603         | 98                | 92              |
  | 13,000        | 598         | 98                | 92              |
  | 13,400        | 595         | 97                | 92              |
  | 13,800        | 599         | 98                | 92              |
  | 14,200        | 597         | 98                | 93              |
  | 14,252 (last) | 605         | 98                | 93              |

  v5 is the last adapter: the most turns, level on the finder sentences
  and one question short of the most. Of its turns asked with calendars
  or lists in the prompt 476 of 594 agree, of those without 129 of 180.

  v6's on its 1,187 held-back rows, the captures counted apart: a text
  agrees when its events, read as the app reads them, have the same
  days, last days, times, places and titles (as written), and the
  event count is the texts whose answer has as many events as the
  teacher's:

  | Adapter       | Turns (838) | Find a time (117) | Questions (120) | Captures (112) | Event count (112) |
  | ------------- | ----------- | ----------------- | --------------- | -------------- | ----------------- |
  | 10,000        | 656         | 90                | 79              | 52             | 88                |
  | 11,000        | 652         | 92                | 90              | 52             | 89                |
  | 12,000        | 659         | 96                | 93              | 53             | 88                |
  | 13,000        | 651         | 98                | 90              | 53             | 87                |
  | 14,000        | 656         | 94                | 88              | 52             | 87                |
  | 15,000        | 660         | 94                | 91              | 55             | 89                |
  | 16,000        | 669         | 96                | 89              | 55             | 92                |
  | 16,600        | 662         | 95                | 92              | 55             | 90                |
  | 16,854 (last) | 664         | 96                | 92              | 57             | 89                |

  v6 is the adapter of 16,000. It ties with the last on the sum (909),
  with the most turns and the most event counts right, four questions
  short of the most (12,000's 93); the last has three more questions and
  two more whole captures, and once answered a short German letter with
  a loop that ran to the token cap (11,000 and 14,000 did so once each;
  16,000 and the adapters beside it never). On capture's parts 16,000
  is ahead: days 89 and 86 of 112, times 90 and 86, titles level at 63
  (the teacher's wording is seldom met word for word). Of its turns asked with
  calendars or lists in the prompt 521 of 643 agree, of those without
  148 of 195.

  v7's on its 1,325 held-back rows, a capture row now a piece of a
  text (18,876 iterations):

  | Adapter       | Turns (883) | Find a time (132) | Questions (120) | Captures (190) | Event count (190) |
  | ------------- | ----------- | ----------------- | --------------- | -------------- | ----------------- |
  | 12,000        | 673         | 104               | 87              | 92             | 153               |
  | 12,800        | 688         | 108               | 83              | 89             | 157               |
  | 13,000        | 694         | 109               | 92              | 92             | 161               |
  | 13,200        | 685         | 106               | 91              | 93             | 158               |
  | 14,000        | 683         | 108               | 91              | 97             | 158               |
  | 15,000        | 685         | 111               | 90              | 93             | 155               |
  | 16,000        | 699         | 107               | 88              | 95             | 152               |
  | 17,000        | 694         | 108               | 87              | 95             | 157               |
  | 18,000        | 695         | 108               | 89              | 97             | 153               |
  | 18,876 (last) | 696         | 106               | 92              | 98             | 152               |

  v7 is the adapter of 13,000: the most in all (1,148; the last 1,144,
  16,000 to 18,000 1,141 and 1,142), the most questions with the last
  and the most event counts, five turns short of the most. Its
  neighbours, run after it, sum 1,125 and 1,133, so it stands on a
  small peak, not a plateau. On capture's parts it is ahead of the
  last: days 155 and 148 of 190, times 154 and 144, titles 112 and 114.
  Every adapter fails the same two pieces of one text, sixteen talks
  each: their titles open a quote with „ and close it with a plain ",
  which the answer copies unescaped (broken JSON) or leaves unfinished
  at about 2,900 characters. Of its turns asked with calendars or lists in the prompt 538 of
  673 agree, of those without 156 of 210.

  v8's on its 1,325 held-back rows, their answers given again under the
  four readings (18,883 iterations):

  | Adapter       | Turns (883) | Find a time (132) | Questions (120) | Captures (190) | Event count (190) |
  | ------------- | ----------- | ----------------- | --------------- | -------------- | ----------------- |
  | 11,400        | 698         | 106               | 85              | 92             | 151               |
  | 13,200        | 709         | 107               | 91              | 96             | 158               |
  | 15,000        | 705         | 108               | 88              | 95             | 156               |
  | 16,800        | 707         | 111               | 89              | 95             | 159               |
  | 18,883 (last) | 723         | 109               | 88              | 94             | 162               |

  v8 is the last adapter: the most in all (1,014; 13,200 1,003, 16,800
  1,002), the most turns by fourteen and the most event counts. Of its
  turns asked with calendars or lists in the prompt 551 of 673 agree, of
  those without 172 of 210.
  These turns were scored without the time of day they were said at,
  so a weekday code was always worked out to today. Scored again with
  each turn's clock (held-back rows carry it since then, `clock` beside
  `messages`), the turns read 696, 708, 703, 705 and 721: the last
  adapter still leads, 1,012 in all against 1,002.

- **Size is not the limit.** Qwen3.5 2B trained the same way scored level
  with the 0.8B (61 against 62 of 70, held-back 198 against 197) at twice
  the time and two and a half times the size.
- **mlx-lm 0.32.2 has no LFM3 model file**: LFM3 needs PyTorch and its
  own code.
- **Scrub `adapter_config.json` before publishing an adapter**: mlx-lm
  writes absolute paths into it, the user name included.

## 3. Scoring

```bash
.venv/bin/python apps/desktop/e2e/bench/train/serve.py --model <model dir> --adapter-path <adapter dir>
MODEL_BENCH=1 E2E=1 MODEL_BENCH_PIPELINE=tuned \
  MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8089/v1 MODEL_BENCH_OPENAI=<a name for the report> \
  pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts
```

`serve.py` answers greedily and holds no schema over the answer, so an
answer that is not JSON counts against the model: the held-back
agreement measures the model alone, where the apps and `llama-server`
hold each answer to its job's shape (`tunedAnswerShape`). If `mlx_lm.server` is
used instead, it loads whatever model a request's `model` field names
unless that is its `default_model`: keep `HF_HUB_OFFLINE=1` so nothing is
downloaded.

The held-back turns say how well a model learned its teacher, part by
part, and the date by where the day lies (inside the two listed weeks,
beyond them, in the past):

```bash
TRAIN_AGREE=1 E2E=1 TRAIN_AGREE_URL=http://127.0.0.1:8089/v1 TRAIN_AGREE_OUT=<answers.jsonl> \
  pnpm exec vp test run apps/desktop/e2e/bench/train/agreement.e2e.ts
```

Find a time's sentences and Ask your calendar's questions are counted
apart, field by field (`find a time:`, `ask your calendar:`), as
written: neither has anything to work out. An Assistant turn's two answers are worked out before they are compared, so a
model trained on whole dates and one trained on days as said can be held
against the same turns (`TRAIN_AGREE_ANSWERS`, `TRAIN_AGREE_ROWS`: see
the file's head).

Two runs of one adapter are not the same row for row: v6's adapter of
16,000, asked again on 2026-12-08 with `round.sh agree`, answered 10 of
the 1,187 rows otherwise, with the same totals for turns and texts and
one find-a-time sentence fewer. Checkpoints a row or two apart are
level.

## 4. A file for llama.cpp (the iPhone's runtime)

`mlx_lm.fuse` saves the model as MLX names its tensors, which llama.cpp's
converter does not read. `fuse_hf.py` writes the adapter into the
original files instead, checked against MLX's own sum. The converter and
the tools come from llama.cpp's source at the version `llama.rn` vendors
(`node_modules/llama.rn/vendor/VERSIONS`); the converter needs PyTorch.
Build `llama-quantize` and `llama-server` with `-DLLAMA_USE_PREBUILT_UI=OFF`,
or the build fetches a web UI.

```bash
.venv/bin/python apps/desktop/e2e/bench/train/fuse_hf.py --model <model dir> \
  --adapter-path <adapter dir> --save-path <fused dir> [--check <mlx_lm.fuse's dir>]
.venv/bin/python llama.cpp/convert_hf_to_gguf.py <fused dir> --outfile tuned-bf16.gguf --outtype bf16
llama.cpp/build/bin/llama-quantize tuned-bf16.gguf tuned-Q4_K_M.gguf Q4_K_M
llama.cpp/build/bin/llama-server -m tuned-Q4_K_M.gguf -c 4096 -n 1024 -np 1 --port 8090 --offline --reasoning off
```

Q8_0 is close to lossless against MLX at full precision (62 of 70,
held-back 193 against 197 folded); Q4_K_M costs a little (61, held-back
178), and MLX's own 4-bit is not GGUF's Q4_K_M. The app ships Q8_0.

Two things decide the file's bytes beside the weights. The converter
names the model after the fused folder (v2's and v3's is `fused`,
"Fused" in the file; a folder named by a number becomes a version too).
And llama.cpp at the commit `llama.rn` 0.13.0-rc.12 vendors writes each
recurrent layer's two pairs of input projections as one tensor a pair
(`attn_qkv_gate`, `ssm_beta_alpha`): v3's file has 299 tensors where
v2's, converted by an earlier commit, has 335. The loader of that
commit reads either (`src/models/qwen35.cpp`). Convert with the commit
the apps run, never a later one: a later converter may write a layout
their loader does not know.

The bench scores the served file like any OpenAI-compatible model
(`MODEL_BENCH_OPENAI_URL=http://127.0.0.1:8090/v1`): the same file, on the
same llama.cpp, as the phone loads.

## What a result can and cannot say

The bench's cases are the test (436 for the Assistant since 2026-12-01
and 124 for find a time, 74 and 26 of them blind: `../README.md`): no
training phrase is one of them or close to one, since the export drops
those. But the practice phrases were written by a model that writes much
like the people who wrote the cases, and follow-ups are short and alike
by nature ("make it 9" trains, "make it 8" tests). A score here says the
approach works on phrases of this kind, not how the model reads what
real people say.

The 233 cases added on 2026-11-15 were written after v2's data was made,
so nothing had kept that data away from them. Held against it
afterwards (`nearBench` over v2's threads): no first phrase is near a
training phrase, once 27 that were had been reworded; 30 of the 153
later turns are ("at 10", "jede Woche"), which no wording avoids. v2's
score on those turns is the more generous for it; a version trained
after that day has them dropped from its data. v3's export ran against
the bench of 436 cases: it left out 369 threads whose first phrase reads
like a case and cut 261 before such a follow-up or one that repeats its
brief, 100 and 80 of them found only once a full stop stopped hiding a
phrase.
