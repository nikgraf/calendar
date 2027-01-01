# Review rounds

Nik's standing rule (since 2026-10-18): every PR gets 1–2 rounds by the
latest Claude Opus at xhigh effort, then 1–2 rounds by Codex on
gpt-6-astra at xhigh, at least one of them even when Opus came back
clean. Rounds run in that order; don't ask whether to run them. Since
2026-12-03 a Codex finding that holds is weighed before it is fixed
(Weighing a finding, below).

## Running a round

```sh
scripts/review.sh claude            # Opus round
scripts/review.sh codex             # Codex round
scripts/review.sh codex --base <ref>   # against another base (default origin/main)
```

The script fetches `origin/main`, checks the current `HEAD` out into a
throwaway detached worktree, installs dependencies there (offline from the
store when it can), runs the reviewer in it and removes it afterwards. The
reviewer never sees your working tree, so its scratch tests can't end up
in your commit and your half-done edits can't break its runs. It reviews
commits only: commit first. The findings land in
`<git common dir>/reviews/<branch>-<reviewer>-<time>.md`, and the script
prints the path.

- **Claude** runs headless as the `pr-reviewer` agent
  (`.claude/agents/pr-reviewer.md`, its instructions and output format)
  with `--model opus --effort xhigh`. `opus` is the alias of the latest
  Opus; pin a full model id with `REVIEW_CLAUDE_MODEL` only to repeat a
  run. A Claude session may run the same agent as a subagent instead, but
  then it shares your worktree: stage by name and keep your edits away
  from the files it reads until it reports. That is also the way when
  the script ends in "OAuth session expired and could not be refreshed":
  the CLI's own sign-in has lapsed (Nik signs it in again with `claude`,
  then `/login`), while the session's subagents still run.
- **Codex** runs `codex review --base <base>` with model `gpt-6-astra` and
  `model_reasoning_effort` `xhigh` (`REVIEW_CODEX_MODEL` overrides the
  model). It pins `review_model` too, which would otherwise win over
  `model` for a review, and a log whose header names another model exits
  1: that round does not count. It reads `AGENTS.md` on its own. Findings follow its last
  `codex` line as `- [P1|P2|P3] title — path:line` plus a paragraph. It
  writes and deletes its own ad-hoc tests. Its sandbox cannot listen on
  sockets or write `node_modules/.vite-temp`, so suite runs that need a
  socket fail with `listen EPERM` and `vp check` fails with `EPERM`:
  noise, not findings. Its targeted test runs still work.
- A Codex round takes 5–60 minutes depending on the diff. Run it in the
  background and keep working on what doesn't touch the reviewed code.
- The script exits 3 when Codex stopped on its usage limit ("You've hit
  your usage limit … try again at …"). That round did not happen. The
  limit often lifts before the time it names: retry later. If it still
  holds when everything else is done, the PR stays a draft with
  "Codex round owed: usage limit until <time>" in its body, and Nik hears
  about it.

## Acting on findings

1. Verify each finding against the code: read the path end to end, and
   where it's cheap, reproduce it. Most findings from both reviewers have
   held up here, so expect them to be real, but never fix one you have not
   confirmed.
2. A finding that does not hold: one sentence in the body on why
   (**Not a bug**).
3. A confirmed Opus finding: a test that fails without the fix, then the
   fix, then the gate. One commit per round's fixes is fine. A reviewer's
   suggested fix is a suggestion: check every caller and every producer
   of the path it touches before adopting it (a fallback a reviewer
   proposed for one queue op broke another op that shares its shape).
   The next round reviews the fix too.
4. A confirmed Codex finding is weighed first (next section). Worth
   fixing: as in 3. Left: no test and no fix; it is recorded as
   **Not fixed** and listed under `## Not fixed, your call`, where Nik
   decides.
5. Before the next round, run `SELF-CHECK.md` again on the fix commit
   alone: a fix brings in the next round's bug often enough, and the same
   bug often sits in a sibling path. If the fix introduces or changes
   an order-dependent protocol outside React, run [verify-protocol](../verify-protocol/SKILL.md)
   on the new commit, including any changed caller assumptions. Do this
   for the last round's fixes too.
6. Next round on the new `HEAD`. Stop that reviewer after a round that
   led to no fix (nothing found, nothing that holds, or nothing worth
   fixing: the code is the one it just read), or after its second.

After both reviewers, compare their findings with any protocol check.
Record what escaped the model and why under **Against the reviews:** in
the PR body's check. Keep the reviewers' own numbered findings in their
sections.

## Weighing a finding

Codex's findings nearly always hold (98%, below), and some hold only in
a corner: two devices changing one series within the same sync pass, a
crash between two writes, an answer Google has not been seen to give.
Fixing each of them is not free. A fix is new code: a second round still
found something real in 76% of rounds, and about one finding in fifty
was a bug the fix before had brought in (`SELF-CHECK.md`). So a Codex
finding that holds is weighed before it is fixed (Nik's rule,
2026-12-03). The session judges on its own model, Opus or Fable; there
is no extra run.

Answer three questions, each in a sentence you could show Nik:

1. **What does it need?** Something people do in an ordinary week, or
   several unlikely things at once? Name them.
2. **What happens then?** Lost or wrong data, a wrong write to Google or
   Apple, a crash, a screen that stays stuck, data shown that a grant or
   a mirror hides. Or a glitch the next sync, a reopen or a second try
   puts right.
3. **What would the fix take?** A few lines on the path this PR already
   changes, or new state, a new mechanism, a redesign of what the PR
   built.

Fix it when one of these is true:

- People get there in ordinary use.
- The fix is small and local. Fixing is then cheaper than listing.
- It costs data, writes something wrong, crashes or shows hidden data,
  and the fix needs no new mechanism. Rare is not enough to leave a loss
  that a few lines prevent.

Leave it only when none of them is true: it needs a rare coincidence,
the fix is more than a few lines, and either it puts itself right or
costs the user little, or only new state or a new mechanism would fix
it. An older bug the PR neither caused nor made worse is weighed the
same way, and its entry says it is older. If you cannot say what it
needs and what happens then, you have not understood it yet: read on,
or fix it.

A finding left unfixed is not dropped. It gets an entry under
`## Not fixed, your call`, the section right after the body's decisions,
with the three answers and the loss first when there is one, and Nik
decides. A
confirmed Opus finding left on purpose (an older bug this PR does not
touch) is listed there the same way. One that Nik wants fixed gets its
failing test, the fix and the gate, and moves into its review section as
**Fixed**.

## What the rounds have found

Counted over #176–#335 (1,072 confirmed findings, 2026-11-16), to weigh
the rule against:

- Most findings hold up: Opus's were confirmed 87% of the time (most of
  the rest were older bugs or design calls left as they are), Codex's 98%.
- Two rounds don't converge: a second round of either reviewer still found
  something real in 76% of rounds.
- The two find different things. Codex leans toward sync-queue outcomes,
  "don't know" read as an answer and fields dropped on a rebuild; Opus
  toward tests, fakes, failure handling, resources, docs and copy. On the
  95 PRs both reviewed: both found real bugs in 51, only Opus in 31, only
  Codex in 1.
- A Codex round after Opus came back clean rarely found one: 3 of 24 PRs.
  After an Opus round that was still finding things, Codex found a real
  bug 61% of the time.

## Recording a round

One section per reviewer, named after what actually ran. Per round one
line on what it found, then every finding as one numbered line that
starts with its outcome. The numbers count on through the section's
rounds, so "Codex 3" names one finding.

`PR complete` reads every list item of a review section as a finding,
bar a round's own line, and fails one without an outcome. So a finding
is one line with no list under it, and anything else a section says (how
a round was run, a note) is a plain paragraph. A finding that a later
round or the other reviewer reports again keeps its first number and
gets no second line: that round's own line says so ("**Round 2** found
Codex 2 again and nothing new."), and its entry under "Not fixed, your
call" cites every report ("Opus 3, Codex 2").

- **Fixed** in `<sha>`: what went wrong and for whom, then what the fix
  does.
- **Not fixed**: what goes wrong. It has its entry under "Not fixed,
  your call"; the check counts both.
- **Not a bug**: what the reviewer said, and why it does not hold.

The findings below are made up, to show the form:

```md
## After review (Claude Opus 5.5, xhigh)

**Round 1** found two.

1. **Fixed** in `b89274da`: a to-do dropped onto a collapsed list landed at its end. The drop now reads the list's order first.
2. **Not a bug**: "the fake never answers 410". It does for a token older than the reset, and the test above proves it.

**Round 2** found nothing.

## After review (Codex, gpt-6-astra, xhigh)

**Round 1** found two.

1. **Fixed** in `c41f09aa`: a guest added offline was sent twice after a restart. The op keeps its id across the restart.
2. **Not fixed**: an edit saved while another device removes its calendar is dropped. It is listed under "Not fixed, your call".
```

And its entry, in the section right after the body's decisions:

```md
## Not fixed, your call

Real review findings, judged not worth fixing in this PR (by Claude Fable 5.2). Say which ones you want fixed.

1. **An edit saved while another device removes its calendar is dropped.** (Codex 2)
   - **Needs:** two devices, and the edit saved in the seconds between the removal there and the next sync here.
   - **Then:** the edit is lost without a notice. Its event was about to go with the calendar anyway.
   - **Fix:** the queue would keep the op until Google answers for the calendar: a new op state and a migration.
```

Write an entry so that Nik can decide from it alone: the user's side
first, no file or function names. A finding that turns out to be a class
the self-check should have caught goes into `SELF-CHECK.md` in the same
PR.
