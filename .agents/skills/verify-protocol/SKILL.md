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

## Report the pilot

For each participating PR add `## Protocol check` before the review
sections. Include inconclusive attempts. Use these lines, filled in with
the actual results.

- **Scope** — files and functions, commit tested, guarantee and assumptions.
- **Evidence** — tool version, bounds, states, broken controls, real runs,
  exclusions and verdict.
- **Impact** — confirmed failures, severity, fixes and test names, false
  alarms and minutes spent. Keep findings from before the fix.
- **Protocol review** — after both rounds, which issues the reviewers
  found in this code that the model missed, or none. Reviewers see the
  fixed code, so a bug fixed beforehand gives no evidence they would miss it.

Ignore HTML comments when counting merged PRs with a `## Protocol check`
section containing the `**Protocol review**` line. Count once per PR.
When four have merged, include the fifth PR's results in a summary for
Nik. Compare confirmed findings,
severity, misses, false alarms, inconclusive runs and time spent. Recommend
whether to keep, narrow or require the check. Nik decides on any CI gate.
