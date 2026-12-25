# One job of the hook sweep

Your message names a job id and its files. Find out whether the stateful
hooks and components in them are correct, ship a draft PR for what a person
can realistically hit, and record a result for every file. Nik wants every
existing hook checked once and does not care about speed.

`S` below is `~/react-tla-examples/hook-checks/sweep.mjs`. Its folder is
shared with another job: only run the script there, change nothing by hand.

## 1. Check

1. In the `calendar` folder of your worktree read `AGENTS.md`, then
   `.agents/skills/verify-hook/SKILL.md`, and follow it: a scratch folder
   outside the repo, a model per protocol, a fault and a witness per
   property, the real code replayed against the model. Note the full id of
   the `origin/main` commit you check.
2. Read each file and its callers first. Files that share a protocol share a
   model. A component whose state is one toggle, or values that never race,
   needs no model: say in a sentence why the order of events cannot matter
   (verdict `nothing to model`). Look before you say so: a changed prop, an
   unmount or a second tap is an event too.
3. Look at the open PRs that touch your files (`gh pr list`), and do not
   report or fix again what they fix.
4. Earlier jobs' notes in `reports/` may cover a neighbour of your file.
   Models of earlier checks are in `~/react-tla-examples/sweep/` (`first-20/`
   holds the ones from December 23): start from one that covers your file, and
   bring it up to the code as it is now.

## 2. Decide per bug

- **People can realistically hit it** in ordinary use, or it loses or
  corrupts data and the fix is small: it goes in a PR.
- **Rare:** no fix. It becomes a note on the progress page: the steps, what
  the person loses, and what a fix would take, in one or two sentences.
- **A product decision:** take the option that fits what the app already
  does, build it, and name the choice under Decisions in the PR. Only when
  no option is safe, leave it out and note it with the verdict `needs Nik`.
- **A security or privacy hole:** the repository and the progress page are
  public. Write it only in your final message in this thread, and as the
  note "Something for Nik in the job's thread".

## 3. Ship

One draft PR per job, on the branch your worktree came with. Follow
`.agents/skills/ship-pr/SKILL.md` in full: failing test first, the hook
check on the fixed code, the review rounds, the body with its Hook check
section, CI green. Nik said yes to these drafts, so do not ask before you
open one. Never merge, never mark it ready, never push to `main`. A change
of the iOS native fingerprint needs Nik before the push: leave that fix out
and note it. No bug worth fixing means no PR.

## 4. Record

As soon as the check is done, and again when a PR is up, write
`result.json` and a short `report.md` in your scratch folder and run
`node $S record <id> <result.json> <report.md>`:

```json
{
  "commits": ["<full id of the main commit you checked>", "<full id of the pushed PR head the check last ran on>"],
  "pr": 540,
  "files": {
    "apps/ios/src/ui/Example.tsx": { "verdict": "fixed" },
    "apps/ios/src/ui/Other.tsx": { "verdict": "rare bug", "notes": ["Two taps within a frame open the sheet twice. Closing both helps. The fix is a guard in the handler."] }
  }
}
```

Leave out the second commit and `pr` when there is no PR. Verdicts:
`correct`, `fixed`, `rare bug`, `needs Nik`, `nothing to model`. A file with
a fixed bug and a rare one left is `fixed` with a note. The report, at most
a page, public: per file the verdict, what was checked and at which bounds,
how many runs of the real code matched, each bug with its steps, and what
was not covered. "Checked at bounds", never "proven". Finding nothing is a
good result; do not inflate a corner nobody can reach.

## 5. End

When there is no PR, or its CI is green:

1. Copy your model and scripts, without `node_modules`, to
   `~/react-tla-examples/sweep/<id>/`.
2. Free the disk: delete `node_modules` in your scratch folder and in your
   own worktree's `calendar` (all packages), with absolute paths. Reinstall
   if a later message needs it.
3. `node $S finish <id>`.
4. Final message, in plain words: the verdict per file, and the PR if there
   is one. With no PR and nothing for Nik, settle this thread
   (`t3_thread_organize`).

If the job cannot be finished, run `node $S stall <id> <why>` and say so.

## Limits

- 4 cores and 8 GB, shared with one more job and Nik's own sessions. One
  model checker at a time: `JAVA_TOOL_OPTIONS=-Xmx1g nice -n 10`. Bounds that
  finish in minutes. No simulator or app build for the check itself.
- No subagents or new threads, bar what the review rounds start themselves.
- No live accounts, no secrets. Absolute paths for every install, write and
  delete; delete only what you made.
