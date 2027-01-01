---
name: verify-hook
description: Check that a stateful React hook or component is implemented correctly, with a bounded TLA+ model (@0no-co/react-tla) and a replay of the real code against it. Use for every PR that adds or changes a hook, a component's state, refs or effects, or async UI logic (the ship-pr skill's hook check), and to check an existing hook on its own.
---

# Verify a hook

A unit test checks one order of events somebody thought of. This check
tries every order up to a stated size: the answer that lands after Undo,
the second press while the first is out, the unmount in between. On the
first 20 hooks and components it was run on (2026-12-23), 18 had at
least a small bug, most of them rare. #511 is the worked example.

It proves nothing beyond its bounds and its model. Say **checked at
bounds**, never "proven" or "correct" alone.

## When

Two uses, one method:

- **In a PR**: the ship-pr skill says when it is owed. Check the hook as
  the branch has it, fix what it finds in the same PR, and record it in
  the body's `## Hook check` section.
- **On an existing hook**: report only. Leave the repo's tracked files
  unchanged; Nik decides per finding what ships.

Check the whole hook a change sits in, not only the changed lines: the
bug is usually in how the new line meets an old one. A second PR on a
hook starts from a fresh model of the code as it is now.

Some code has nothing to put in another order: a class name, copy, a
layout. Then there is no check, and the body says why. One independent
value and its setter take a small model, not a skipped one. Logic that is a pure reducer is modelled the same way, and
its unit test can also try every short sequence of actions in plain
TypeScript; that test stays in the repo and is worth having.

## Set up, outside the repo

The library, the model and the replay never go into the repo: a model
goes stale with the next change to the code. What stays is the
regression test of each bug found, in the package's own tests. The files
in `example/` are the exception: they show the method on the code before
#511 (`git show 5604ce15^:packages/app-state/src/draftThread.ts`) and are
never updated with it. Copy from them, don't edit them.

The checker needs Java (`java -version`). Work beside the checkout, in a
folder of the hook's own:

```sh
REPO=$(git rev-parse --show-toplevel)
V=$REPO/../react-tla-verify/<hook>; mkdir -p "$V" && cd "$V"
echo '{"name":"react-tla-verify","private":true,"type":"module"}' > package.json
# The repo's install guards, which a folder outside it does not inherit.
{ echo 'packages: []'; grep -E '^(minimumReleaseAge|trustPolicy|blockExoticSubdeps):' \
  "$REPO/pnpm-workspace.yaml"; } > pnpm-workspace.yaml
pnpm add -D --save-exact --ignore-scripts @0no-co/react-tla@0.0.1 \
  react@19.3.1 react-dom@19.3.1 esbuild@0.28.2 typescript@6.0.3
cp "$REPO"/.agents/skills/verify-hook/example/* .
```

Give React the version the repo's catalog has, if react-tla supports it.
Then read `node_modules/@0no-co/react-tla/skills/react-tla/SKILL.md`: it
is the library's own guide to its contracts and environments.

Run every check with a memory cap, one checker at a time:
`JAVA_TOOL_OPTIONS=-Xmx1g nice -n 10 node check.mjs`. An unbounded model
otherwise takes the machine down with it. A run that does not finish in
minutes has bounds that are too large or a counter without an end.

## Steps

1. **Read the hook and its callers**, on both platforms. What a caller
   rules out (a disabled button, one call at a time) is a premise: name
   it, check it in the Mac and the iOS code, and see what breaks without
   it.
2. **Model the protocol, not the pixels**: requests, timers, refs,
   closures over an old render, effects, unmounting. One action per thing
   that can happen, up to the next `await`.
3. **State what the person is owed** ("words they still want are never
   lost in silence") in ghost variables kept apart from the code's own
   counters. A model that borrows the code's counter for its property
   only agrees with itself. Check safety, and "never stuck" where it
   applies.
4. **Prove that each property can fail.** Each needs a fault, switched on
   by a constant, that breaks it and no other, and each interesting state
   a witness that it is reached. A property that never failed has shown
   nothing.
5. **Run the real code against the model** (`bundle.mjs`, `replay.mjs`):
   the hook itself, bundled with its React import bound to the capture's
   React, driven through every input sequence up to a depth and through
   random walks. Every step must be a step of the model with the same
   observation, and offer the same inputs. Drive it a second time
   as the React Compiler builds it, which is what both apps ship: it
   found a hook that kept its first answer. The compiler leaves a
   component as written when it, or a callback in it, has a `try` with
   `finally`: say which ones the second run did not change. Stub native
   modules, the DOM and the backend at the edge. A bundle that makes a
   context as it loads needs the capture's React before its import: run
   one empty capture first. Bend one recorded trace: it must be
   rejected. A mismatch means the model is wrong until shown otherwise;
   correct it and run everything again. Say plainly what could not be
   driven this way.
6. **When a property fails**, replay the steps on the real code
   (`repro.mjs`), then work out whether a person can get there through
   the UI, with which exact steps, and what they lose. What the callers
   rule out is no user-facing bug. In a PR: a failing test in the repo,
   then the fix, then steps 4 and 5 again on the fixed code. Report only:
   the smallest fix as a patch beside the model, checked on a copy.

## Limits

- No live accounts, no secrets, no network beyond the install.
- Absolute paths for every install, write and delete: the shell's folder
  can reset between calls, and a session has run `rm` in the wrong one.
  Delete only what you made, and look at `git status` before you commit.
- Other sessions share the machine. No e2e, simulator or app build for
  the check itself.

## What to record

In a PR, the body's `## Hook check` section. `PR complete` wants one
**Checked** line for each file whose state logic changed, and the reason
for every other changed React file:

```md
## Hook check

- **Checked** `useDraftThread` (`draftThread.ts`): words still wanted are never lost, let-go words never land, busy is exact. Bounds: 3 phrases, 2 undos or scope changes; 1,204 runs of the real hook matched. Found one bug, fixed in `b89274da`.
- **Not checked** `AskScreen.tsx`: only a label's words change.

Not covered: the microphone, two windows at once.

**Checked at** `b89274da`

**Against the reviews:** Codex 2 was in this hook and the model had left it out.
```

Several files checked by one model share a line that names each.
"Checked at" is the pushed commit with the code the last run read, fixes
included; when a checked file changes after it, check again. The
last line is filled in after the review rounds: what they found in
checked code that this check missed, or that they found nothing there.
Without a **Checked** line that last one goes.

On an existing hook, the report: the verdict first; for each bug the
steps, what the person loses and the fix as a diff; the properties with
their results; the bounds and how many real runs matched; what was not
covered. No bug is a good result. Don't inflate a corner nobody can
reach.

## Is it worth keeping?

Nik wants this looked at again after about five PRs that used it. They
are the merged ones with an "Against the reviews" line:

```sh
gh pr list --state merged --limit 200 --json number,body \
  --jq '.[] | select(.body | contains("## Hook check") and contains("**Against the reviews:**")) | .number'
```

The session that ships the fifth sums up for Nik, from those bodies: what
the check found that the Opus and Codex rounds did not, what they found in
checked code that it missed, and whether to keep it owed, narrow it or
make it optional. Nik decides. The answer goes into `docs/decisions.md`,
and this section goes.
