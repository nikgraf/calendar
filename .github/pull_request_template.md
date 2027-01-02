One short sentence in plain words on what this PR does.

## What changes for the user

- **The change as the user meets it (iOS, Desktop).** What they now see or can do. What happened before.

<!--
A UI change shows it here, one screenshot per platform it touches; a
before/after pair when an existing screen changes, a dark pair when colors
change (.agents/skills/ship-pr/SCREENSHOTS.md):

| iOS | Desktop |
| --- | --- |
| <img width="300" src="https://github.com/nikgraf/calendar/blob/pr-screenshots/<branch-slug>/ios-after.png?raw=true"> | <img width="600" src="https://github.com/nikgraf/calendar/blob/pr-screenshots/<branch-slug>/desktop-after.png?raw=true"> |

A platform that can't be captured says so: "No iOS screenshot: <why>."
A change with nothing visible keeps this section and says so in one line:
"Nothing visible: <what changes underneath>."
-->

## Try it

**Desktop:** how to get this branch running (from source: `pnpm dev:desktop`, and `pnpm --filter @calendar/desktop dev:app` beside it).

1. One step per line, in the words on the screen. What must be there first (an account, an event with guests) is step 1.
2. **You should see:** what tells you it works. On `main`: what you saw there instead.

**iOS:** how to get it on the iPhone (Settings › Advanced › PR Preview → `pr-<n>` → Load; a native change needs the TestFlight build of the `testflight` label).

1. The steps on the iPhone, written the same way, ending in what you should see.

<!--
One list per platform the change reaches; the same steps on both go under
one "**Desktop and iOS:**" line. A change with nothing to try by hand
(docs, CI, a test, a refactor) keeps this section and says so in one line:
"Nothing to try: <why>."
-->

## Decisions

- **The decision.** Why. Rejected: the alternative, and why not.
- **Left as they are:** what this PR leaves open.

## Not fixed, your call

Real review findings, judged not worth fixing in this PR (by the model that judged, named like "Claude Fable 5.2"). Say which ones you want fixed.

1. **What goes wrong, as the user meets it.** (Codex 2)
   - **Needs:** what has to happen first, and how rare that is.
   - **Then:** what the user sees or loses, and whether it repairs itself.
   - **Fix:** what it would take, and why that is not worth it here.

<!--
Only when a review finding is real and was left unfixed
(.agents/skills/ship-pr/REVIEW.md → Weighing a finding): one numbered
entry per finding, citing its reviewer and number. Delete the whole
section when every real finding was fixed.
-->

## Tests

<details>
<summary>One line on what ran and that it is green.</summary>

- **Unit:** the new and changed tests, and what each proves.
- **Desktop e2e:** specs added or changed; what ran locally.
- **iOS Maestro:** flows added or changed; what ran locally, on which build.
- **Gate:** `pnpm check`, `pnpm knip`, `pnpm typecheck`, `pnpm test`, green on the final code.

</details>

## Hook check

- **Checked** `useName` (`file.ts`): what always holds, in words. Bounds: how many of what; how many runs of the real hook matched. What it found.
- **Not checked** `other.tsx`: why nothing in it depends on the order of events.

Not covered: what the model leaves out.

**Checked at** `<commit>`

**Against the reviews:** what the review rounds found in this code that the check missed, or nothing.

<!--
Owed when the PR touches the apps' React code
(.agents/skills/ship-pr/SKILL.md, step 5): one Checked line per file whose
state logic changed, and every other changed React file checked or
explained. "Checked at" is the pushed commit the check last ran on: checked
code that changes later is checked again. A PR without React code drops the
section.
-->

## Protocol check

- **Checked** `engine.ts`: what always holds, in words, and what it assumes. Bounds, states searched, broken controls, runs of the real code. What it found.
- **Not checked** `rows.ts`: why nothing in it depends on the order of events.

**Not covered:** the steps and states the model leaves out.

**Checked at** `<commit>`

**Against the reviews:** what the review rounds found in this code that the check missed, or nothing.

<!--
Owed when the PR touches packages/{sync,db,google,agent}/src,
apps/desktop/electron or the model and dictation services in packages/ai/src
(.agents/skills/ship-pr/SKILL.md, step 5a), by the hook check's rules. Other
PRs drop the section.
-->

## After review (Claude Opus 5.5, xhigh)

**Round 1** found …

1. **Fixed** in `<sha>`: what went wrong and for whom. What the fix does.

## After review (Codex, gpt-6-astra, xhigh)

**Round 1** found …

1. **Fixed** in `<sha>`: what went wrong and for whom. What the fix does.
2. **Not fixed**: what goes wrong. It is listed under "Not fixed, your call".
3. **Not a bug**: what the reviewer said, and why it does not hold.

<!--
Every finding is one numbered line that starts with its outcome: Fixed,
Not fixed or Not a bug. The numbers count on through a section's rounds.
A round with nothing to report is one line: "**Round 2** found nothing."
The check reads every list item here as a finding: a note is a plain
paragraph, and a finding reported twice keeps its first line only
(.agents/skills/ship-pr/REVIEW.md → Recording a round).

No decisions entry for this PR? Say so in one line: "No decisions entry: <why>."
-->
