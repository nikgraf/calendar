---
name: ship-pr
description: How every change in this repo becomes a pull request Nik can merge — the branch, the commits, the self-check, the hook and protocol checks, the review rounds (Claude Opus, then Codex), screenshots for each platform, the PR body, the draft that gets its number, the decisions record, and what happens after the merge. Use for every PR, from the first edit on, not only at the end.
---

# Ship a PR

Nik merges a PR as soon as it is green and looks done, and he does not
want work pushed after he merged. So a PR is finished before anyone can
merge it: review rounds run, screenshots taken, decisions recorded. The
`PR complete` check (`.github/workflows/pr-complete.yml`,
`scripts/check-pr-complete.ts`) fails a ready PR whose body misses any of
it. Never merge, and never push to `main`.

Agent sessions keep no memory between runs. Anything the next session
should know (a tool quirk, a recipe, a rule Nik stated) goes into the doc,
skill or test it belongs to, in this PR. A chat message or a local memory
file is lost with the machine.

## 1. Branch

- Check `main`'s own CI first: `gh run list --branch main --workflow ci.yml -L 3`.
  A red `main` makes every new PR red; fix that first, as its own PR.
- Branch `todo/<slug>` from `origin/main`, in a checkout no other session
  works in. Which one depends on where the session runs:
  - **Already in a worktree of its own** (a T3 Code worktree thread,
    `claude --worktree`, the Codex app;
    `git rev-parse --path-format=absolute --git-dir --git-common-dir`
    prints two different paths): work there, not in the original checkout.
    In Claude or Codex, `git switch -c todo/<slug> origin/main`. In T3 Code
    (`T3CODE_THREAD_ID` is set) keep the branch the thread came with,
    whatever its name, and link the PR to the thread. That branch can
    start hundreds of commits behind: before reading any code,
    `git fetch origin && git merge --ff-only origin/main`, then
    `pnpm install --frozen-lockfile` (a design drawn from the stale tree
    had to be withdrawn, 2026-12). The merge then
    settles the thread, and T3 deletes the worktree a day later, but only
    while it is on that branch. After a second PR from the same thread,
    switch back to it.
  - **A T3 Code thread in the shared checkout**: `t3_worktree_handoff` with
    the branch `todo/<slug>`, as the turn's last call.
  - **Plain Claude or Codex in a checkout other sessions share** (several
    sessions on one Mac): a sibling worktree. First clear the merged ones
    with `scripts/prune-worktrees.sh`, then
    `git worktree add ../calendar-<slug> -b todo/<slug> origin/main`.

  A new worktree needs `pnpm install --frozen-lockfile`. Work by absolute
  path; never `cd` into a worktree another session made. T3 deletes ignored
  files with the worktree: copy bench reports and training runs
  (`output/bench/`) to the main checkout before the PR is merged.
- One PR per task. A feature that spans packages and both apps is one PR
  with ordered commits (risky or spike work first, each commit green), not
  a stack. A batch of related fixes from one origin (one review, one
  incident) is one PR too. Stacks only when Nik asks for them (`STACKS.md`).

## 2. Commits

- The gate before every commit: `pnpm check`, `pnpm knip`, `pnpm typecheck`,
  `pnpm test`. `pnpm fix` applies lint and format fixes.
- The pre-commit hook commits the whole index. Stage by name
  (`git add <paths>`) and look at `git status --short` first; never
  `git add -A`, above all while a subagent works in the tree. A commit the
  hook rejected leaves its files staged, and the next commit swallows them.
- Before a "revert the fix, watch the test fail" experiment, make a WIP
  commit (or `git diff > <scratch>/fix.patch`): `git checkout <file>`
  restores the whole file, not just the experiment.
- Throwaway specs and probes live outside the repo or under a gitignored
  name (`apps/desktop/e2e/_*.e2e.ts`); they never land in a commit.
- Rewrite only what was never pushed. To reword or fold unpushed commits
  without an interactive rebase: `git commit --fixup=<sha>` (or
  `--fixup=amend:<sha>` / `reword:<sha>` with `GIT_EDITOR` set to a script
  that writes the new message), then
  `GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash origin/main`.
  Never rebuild them with `git reset --soft origin/main`: `scripts/review.sh`
  fetches, so `origin/main` may be past your base, and the next commit
  then undoes what `main` gained in every file it holds (#349). Reset to
  `git merge-base origin/main HEAD`, or rebase first.
- Once pushed, every change is a new commit: Nik squash-merges, so the
  history on the branch doesn't matter. A force-push needs Nik's yes, and
  then goes as `--force-with-lease=<branch>:<old sha>`.

## 3. Tests that prove the change

- A bug fix comes with a test that fails on `main`. Prove it: save the fix
  as a patch, `git checkout --` the source paths, build what the test runs
  against (`pnpm --filter @calendar/desktop build` for desktop e2e), run the
  test, `git apply` the patch, rebuild.
- A flaky e2e that exposes an app race: fix the app, not the test. Keep
  the test's fast sequence so it keeps exercising the race, and add a
  deterministic regression test. A test-side wait that would also hide the
  race needs Nik's say: report the trade-off instead of adding it.
- e2e conventions (dates relative to today, `locate`, `data-testid`,
  fixture accounts) are in `docs/google-sync-and-testing.md`.
- macOS CI minutes are limited. Run the affected desktop specs and Maestro
  flows locally before pushing; push fixes in batches, not one per try.
  `pnpm test:e2e` skips the property specs: a change to how events or
  to-dos are saved also runs `pnpm test:bombadil` (CI's desktop job does).

## 4. Self-check before review

Read your own diff (`git diff origin/main...HEAD`) against `SELF-CHECK.md`:
the bug classes earlier review rounds kept finding here. Fix what it turns
up before the first round, so the rounds spend their time on new bugs.

## 5. Hook check

Every PR that touches the apps' React code (`packages/app-state/src`,
`apps/desktop/renderer`, `apps/ios/app`, `apps/ios/src`) has a
`## Hook check` section in its body, and `PR complete` fails without it.
Run the check with the [verify-hook skill](../verify-hook/SKILL.md)
before the first review round, so the rounds read code that has passed it.

- **Owed**, whatever the size of the change: a new hook, and any change
  to what a hook or component does with state, refs, effects, reducers,
  awaits, promises or timers. The script reads most of this off the
  changed lines (`STATE_LOGIC` in `scripts/prComplete.ts`) and wants each
  such file named on a **Checked** line; no reason stands in for it.
- **Every other changed React file** is named too: on a **Checked** line,
  or as "- **Not checked** `file.tsx`: <why>." Copy, styling and layout
  are reasons. "A small change" is not: a changed condition, a reducer
  case or a call on an animation owes the check though the script cannot
  see it (#514 and #518 fixed bugs in lines like that).
- Code moved between files is still checked: moving is where a guard gets
  lost. A whole file moved as it was is named, and checked when it gains
  callers.
- One mechanical edit across many files (#493 reworded errors in 24) has
  nothing to model. The label `skip-hook-check` waives the check for such
  a PR. Only Nik sets it: ask him, with the reason.
- "**Checked at** `<commit>`" names the pushed commit whose code the check
  last ran on. A review fix, or a merge of `main`, that changes a checked
  file runs the check again, and the line moves to the new commit: `PR
  complete` compares the checked files there with the PR's head, and fails
  when more than comments or wording differs. Never move the line without
  running the check.
- After the rounds, fill in "**Against the reviews:**": what they found
  in checked code that the check missed, or nothing.

## 5a. Protocol check

Every PR that touches one of these has a `## Protocol check` section, and
`PR complete` fails without it:

- `packages/sync/src`, `packages/db/src`, `packages/google/src`
- `packages/agent/src`: what an agent may read and change
- `apps/desktop/electron`: the Mac's main process
- in `packages/ai/src`: `parakeetStore.ts`, `phraseEnd.ts`, `phraseReader.ts`
  and `served.ts`, which download a model, ask a model server or read what
  is said. A new or renamed file of that kind is added to `PROTOCOL_CHECK` in
  `scripts/prComplete.ts`.

Run the check with the
[verify-protocol skill](../verify-protocol/SKILL.md) before the first
review round. The rules are the hook check's (step 5), with these
differences:

- **Owed**: any change to a step of an Effect, a promise, lock, retry,
  timer or listener, a transaction, or a write to the database or a file. The script reads most of this off the
  changed lines (`ORDER_LOGIC` in `scripts/prComplete.ts`).
- **Every other changed file there** is checked or explained. A changed
  condition in the queue, a pull or a write's `WHERE` owes the check though
  the script cannot see it. A type, a mapping or a re-export is a reason.
- "**Not covered:**" says what the model leaves out, written before the
  first round.
- Changed wording owes the check in `sync`, `db` and `google`, where the
  queue finds waiting changes by their error text, and in the Mac's
  `commandLink.ts` (a shell script) and `loopbackFlow.ts` (what the sign-in
  asks for). Elsewhere it takes a reason.
- Once a file is checked, any later change but a comment needs a new check,
  wording too: a text can be a query, a script or a policy.
- The label `skip-protocol-check` waives it where there is no order to
  model, such as a mechanical edit or a new read-only query. Only Nik sets
  it: ask him, with the reason.
- Elsewhere outside React, for example in the Swift code, the script asks
  for nothing. When two events in the opposite
  order, or work stopped halfway, could lose something there, run the
  check and add the section anyway.

A change across the UI and the services can need both checks.

## 6. Review rounds

Every PR, without asking: first Claude Opus, then Codex. `REVIEW.md` has
the commands. In short:

1. `scripts/review.sh claude` — 1 to 2 rounds. Stop after a round that led
   to no fix, or after the second.
2. `scripts/review.sh codex` — at least 1 round even when Opus came back
   clean, at most 2. Stop after a round that led to no fix, or after the
   second.

Each round reviews the committed branch against `origin/main` in a
throwaway worktree; it needs no push. Verify every finding against the
code before acting on it, then:

- A finding that does not hold gets a sentence on why.
- A confirmed Opus finding gets a failing test, then the fix, then the
  gate.
- A confirmed Codex finding is weighed first (`REVIEW.md` → Weighing a
  finding): worth fixing, or a corner so rare that the fix costs more
  than it saves. You judge that yourself, on the model the session runs
  on. Worth fixing: test, fix, gate. Left: it gets an entry under
  `## Not fixed, your call`, where Nik decides (step 8).

Record every finding in the body with its outcome (step 8). If Codex
cannot run (usage limit), its round is still owed: an extra Opus round
does not replace it. Keep the PR a draft, say so in the body and tell Nik.

## 7. Screenshots

A PR that changes UI shows it, one screenshot per platform it touches
(iOS, Desktop): a before/after pair when an existing screen changes, a
dark pair when colors change. Fixture data only. `SCREENSHOTS.md` has the
capture recipes for both apps and how the images are hosted (the
`pr-screenshots` branch, never the feature branch). A platform that can't
be captured is named in the body with the reason; never leave it out
silently.

## 8. The PR body

Start from `.github/pull_request_template.md` (`gh pr create --body-file`
does not read it for you). Nik reads the body from the top: what changes
and how to try it come first, then what was decided and what is left for
him to decide, and the proof comes last.

- **The opening: one short sentence in plain words.** Say what changes as
  you would to someone who has never seen the code: no file, function or
  package name, no PR number, no list of three things. 25 words at most
  (the check counts them). "The Mac app now says why it can't start,
  instead of showing an empty window." The rest belongs in a section.
- `## What changes for the user`: bullets, each led by a bold phrase
  naming the change as the user meets it, then what they now see or can
  do, then what happened before. Name each platform when they differ (iOS,
  Desktop). The screenshots go here. A change with nothing visible keeps
  the section and says so in one line ("Nothing visible: sync retries move
  to the op queue.").
- `## Try it`: how Nik sees the change with his own hands, one numbered
  list per platform it reaches (Desktop, iOS). Above the list, how to get
  the branch running: the Desktop from source (`pnpm dev:desktop`, with
  `pnpm --filter @calendar/desktop dev:app` beside it; Maytide Beta
  builds come from `main` only), the iPhone through Settings › Advanced › PR Preview
  with the PR's channel (`pr-<n>`), or the `testflight` label's build when
  native code changed. Then one action per step, in the words on the
  screen, and what must exist first (an account, an event with guests) as
  step 1. The last step is what he should see, and for a fix what `main`
  shows instead. Write only steps you have seen work: walked on the built
  app or the simulator, or the path an e2e spec of this PR drives. A
  change with nothing to try by hand (docs, CI, a test, a refactor) keeps
  the section and says so in one line ("Nothing to try: only the review
  docs change.").
- `## Decisions`: what was decided, what was rejected and why, what is
  left as it is.
- `## Not fixed, your call`, right after the decisions and only when a
  review left a real finding unfixed (step 6): one numbered entry per
  finding with what goes wrong, what it needs, what happens then and what
  the fix would take, so Nik can say which he wants fixed. Name the model
  that judged. No such finding, no section. It never goes above
  `## What changes for the user`, which stays the first section (Nik,
  2026-12-04).
- `## Tests`: what proves it and what ran locally, on which build. The
  list is collapsed: it sits in `<details>`, under a one-line `<summary>`
  that says what ran and that it is green ("14 unit tests, the editor
  spec, flow 07; the gate is green"). Keep the empty line after
  `</summary>`, or GitHub shows the list as raw text.
- `## Hook check`: what was checked, its bounds and what it found, or why
  nothing had to be (step 5). The verify-hook skill has the form.
- `## Protocol check`: the same for the services outside React (step 5a). The verify-protocol skill has the
  [form](../verify-protocol/SKILL.md#what-to-record).
- `## After review (Claude Opus 5.5, xhigh)` and
  `## After review (Codex, gpt-6-astra, xhigh)`: per round one line on
  what it found, then every finding as one numbered line that starts with
  its outcome: **Fixed** (with the commit), **Not fixed** (it also has its
  entry under "Not fixed, your call") or **Not a bug** (with why).
  `REVIEW.md` → Recording a round has the form. Name the model and effort that actually ran.
- Nothing "still to come": a PR that owes something stays a draft.

## 9. Open, number, record

Parallel sessions open PRs within minutes of each other, so never predict
the next number.

1. Push the branch and open a draft:
   `gh pr create --draft --base main --title "<what changes, in words>" --body-file <body.md>`.
   A push over HTTPS with `gh`'s token is refused for a change under
   `.github/workflows/` unless the token has the `workflow` scope
   (`gh auth refresh -s workflow`, which needs Nik). If SSH to port 22
   hangs, push over 443: `ssh://git@ssh.github.com:443/nikgraf/calendar.git`
   with GitHub's host keys (`gh api meta --jq '.ssh_keys[]'`, each prefixed
   `[ssh.github.com]:443 `) in a scratch `known_hosts`.
   If `git push` says "could not read Username" and `gh` fails while
   they work in a Terminal window, the credentials likely sit in the
   macOS login Keychain and this shell cannot reach it: it runs outside
   the desktop login (SSH, or a launchd background session —
   `launchctl managername` prints `Background` instead of `Aqua`), and
   `security show-keychain-info ~/Library/Keychains/login.keychain-db`
   answers "User interaction is not allowed". Every Keychain-backed
   credential fails there (git, `gh`, an `EXPO_TOKEN` read from the
   Keychain). Don't hunt for another login: run the commands in the
   desktop session through Terminal, which also covers `gh`:

   ```sh
   S=<scratch>
   { printf '#!/bin/zsh -l\ncd %q || exit 1\nexec > %q 2>&1\n{\n' "$PWD" "$S/run.log"
     cat <<'EOF'
   <commands, joined with &&>
   EOF
     printf '}\necho "exit $?"\n'
   } > "$S/run.sh"
   chmod +x "$S/run.sh" && rm -f "$S/run.log" && open -a Terminal "$S/run.sh"
   ```

   The quoted `'EOF'` keeps `$(gh auth token)` and the like for Terminal
   to expand; likewise Terminal's shell knows none of this
   shell's variables, so write values (`$FP`, `$UDID`) into the commands.
   The commands run in a new Terminal window, from the current directory;
   the work is done when `$S/run.log` ends in an `exit <n>` line.
2. Read its number and commit the record in `docs/decisions.md` under its
   area, citing `(#<n>)`: the decision, the alternatives rejected, what it
   leaves open — ten lines at most. The mechanism goes in the current-state
   doc it belongs to, never the log. A record this PR reverses, and an
   open point it closes, leave the log in the same commit (the new record
   names the PR it replaced). A shipped `todo.md` item leaves `todo.md` in
   the same commit. A PR with nothing to record (a test fix, a
   dependency bump) says `No decisions entry: <why>.` in its body.
3. Push again (CI cancels the superseded run) and update the body, where
   "Try it" now names the PR's channel (`pr-<n>`):
   `gh pr edit <n> --body-file <body.md>`.
4. Check what the `PR complete` check will say:
   `GITHUB_TOKEN=$(gh auth token) node scripts/check-pr-complete.ts <n> --ready`.
5. Tell Nik it is complete and ask him to mark it ready, and name the
   findings under "Not fixed, your call" when there are any. One he wants
   fixed gets its failing test, the fix and the gate: its line in the
   review section becomes **Fixed** and its entry goes, and the section
   goes with its last entry. Run `gh pr ready <n>` yourself only when he asked for that.
   The session is not done yet: it stays on the PR until CI is green
   (step 10).

## 10. CI and after

- A session is done only when CI is green on its last push. Watch the
  checks after every push, without being asked, and fix what fails on
  your own: read the failing job's log, reproduce locally, fix, gate,
  push, watch again. A known flake (below) gets one rerun once its log
  shows it is that flake; a second failure is treated as real. Report
  back only when CI is green, or when a fix needs Nik (a secret, a
  `workflow`-scope push, an EAS build for a new fingerprint, a red
  `main`).
- CI: the gate, the macOS desktop e2e, the iOS e2e and `PR complete`.
  `CI result` sums up `ci.yml`: red when a job failed, or skipped though
  the change needed it; its log names the job.
  `PR complete` is a commit status, set by the `Post PR complete` job: a
  body edit runs it again and the new verdict replaces the old one. That
  job itself goes red only when its run broke; rerun it.
  A failure on CI only: reproduce locally first (`docs/google-sync-and-testing.md`
  → CI lists the known flakes and how to tell them from a real failure).
- A batch of separate PRs opened together can each be green and still
  break `main` together. Trial-merge them:
  `git switch -c tmp/merge-check origin/main`, merge every branch, run the
  gate (and the desktop e2e when shared code moved), delete the branch.
- After Nik merged, a follow-up is a new PR off the merged `main`, never a
  push to the merged branch.
