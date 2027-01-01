---
name: verify-protocol
description: Check order-dependent TypeScript behavior outside React with bounded TLA-ts models and real-code replay. Use before review for changes to overlapping requests, interrupted writes, retries, timers or handoffs between owners, and for audits of existing protocols.
---

# Verify a protocol

Start with two events whose order matters and what someone could lose.
For example, can a queued move delete its source if the destination accepted
the copy but its reply never arrived?

- **In a PR**, check the whole affected protocol before the first review.
  Include changes in callers that enable a new order. Keep the regression
  test for each confirmed bug in the package, fix it and repeat the check.
- **Auditing existing code**, report the shortest reachable failure, impact
  and a tested patch beside the model. Leave tracked files alone unless
  asked to apply the fix.
- React state and effects still get [verify-hook](../verify-hook/SKILL.md).
  When both apply, check what the UI sends there and what the service does
  with those requests here. Skip independent calculations, copy and layout.

## Set up outside the checkout

Use a fresh directory per investigation. Keep models, replays and the
checker there. Run setup from the checkout in Bash or Zsh.

```sh
REPO=$(git rev-parse --show-toplevel) &&
V=$(mktemp -d "$REPO/../protocol.XXXXXXXX") &&
cd "$V" &&
echo '{"name":"protocol-check","private":true,"type":"module"}' > package.json &&
{ echo 'packages: []'; grep -E '^(minimumReleaseAge|trustPolicy|blockExoticSubdeps):' \
  "$REPO/pnpm-workspace.yaml"; } > pnpm-workspace.yaml &&
pnpm add -D --save-exact --ignore-scripts tla@0.0.33 &&
printf 'REPO=%q\nV=%q\n' "$REPO" "$V"
```

Copy the two printed assignments into each new shell command. The shell
can lose its variables and reset its directory between calls. Use absolute
paths for scratch files or enter the printed directory before writing.

Use fixtures only. No live accounts, secrets or network after install.
Run one checker at a time. See the [clock example](clock.md) for a
runnable failure and replay, and [TLA-ts limits](https://tla-ts.com/docs/limits)
for what the checker can miss.

## Check the behavior

1. Read the implementation and callers on both platforms. Write down
   which events are possible and why. Use [recorded provider behavior](../../../docs/google-sync-and-testing.md)
   for Google. A fake cannot settle a question about the service.
2. Write `case.tla.ts` in the scratch directory. Import the function
   directly where possible. Use top-level `let` for state, exported
   functions that change it for actions and exported boolean predicates
   for invariants. Track what the person expects independently of the
   implementation's flags. For progress, say which retries or completions
   you assume and check that work can finish under those assumptions.
3. For Effect, SQLite or native I/O, split actions where another operation
   can intervene. Separate a write landing from its reply. Across a restart
   keep only durable state. Start with one item, two competing requests,
   one failure and a short step limit. Use literal inputs on both sides
   of real thresholds. Bound counters and collections too.
4. Run from `$V` in a separate process.

   ```sh
   cd "${V:?repeat the setup assignments}" || exit 1
   NODE_OPTIONS=--max-old-space-size=768 nice -n 10 ./node_modules/.bin/tla case.tla.ts
   ```

   Read the diagnostics and state counts. Show each interesting state is
   reachable. Break each guarantee on a copy and require the expected
   violation. A skipped path, failed control, resource limit or incomplete
   search is **inconclusive**. Narrow the question and retry.
5. Drive the real code with a controlled clock, fake driver or Effect
   test harness. Replay the shortest failure and verify that callers can
   reach it. Even on a pass, replay short sequences through the important
   states. For a separate model compare enabled inputs and observations
   after every step. Resolve disagreements before trusting the model.
   For queued edits start with the fixtures and
   assertions in `packages/sync/src/queueSequence.test.ts`.
6. Demonstrate the regression test failing before the fix and passing
   after. Repeat the checks and controls on the final code. Recheck if a
   review fix or merge changes the protocol, callers or assumptions.
   Say **checked at these bounds** and name what remains outside them.

## What to record

In a PR, the body's `## Protocol check` section. `PR complete` wants one
**Checked** line for each file under `packages/sync/src`, `packages/db/src`
and `packages/google/src` whose order of events changed, and the reason for
every other changed file there:

```md
## Protocol check

- **Checked** `splitSeries.ts`, `applyOp.ts`: once the queue is empty, every day is on Google once. Assumes one device. TLA-ts 0.0.33, one series and one split, 10 steps, 911 states, search complete; 8 broken controls fail; the found orders replayed on the real code. Found one bug (high: a lost second half), fixed in `b89274da`, test `keeps the second half`. 25 minutes, no false alarm.
- **Not checked** `rows.ts`: it only maps the new column.

**Not covered:** a second device, two splits of one series, a move between calendars.

**Checked at** `b89274da`

**Against the reviews:** Codex 2 needs a move, which the model leaves out; it has one now.
```

- **Write "Not covered" before the first review round** and go through it
  once more: in the trial nearly every bug the model missed was a step or
  state left out of it (a second change, a move, a suspension between two
  steps). Add what is reachable and could lose something; name the rest.
- An inconclusive run is no check. If narrowing the question does not help
  either, say so to Nik and ask for the label.
- "Checked at" is the pushed commit whose code the last run read, fixes
  included. When a checked file changes after it, check again.
- Fill in the last line after both rounds: the order bugs they found in
  checked code that the model missed, or none. Reviewers see the fixed
  code, so a bug fixed beforehand says nothing about what they would miss.
