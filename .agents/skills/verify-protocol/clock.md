# A clock correction during foreground sync

From the [scratch setup](SKILL.md#set-up-outside-the-checkout), take the
implementation from the original investigation. For a new check import
the current source instead. Start each command with the two assignments
printed by setup. The first check is expected to exit nonzero.

```sh
cd "${V:?repeat the setup assignments}" || exit 1
git -C "${REPO:?repeat the setup assignments}" show 3ce99d14:packages/sync/src/syncKicker.ts > syncKicker.ts || exit 1
cat > case.tla.ts <<'TS'
import { makeSyncKicker } from './syncKicker.ts';

let wall = 1000000;
let calls = 0;
let steps = 0;
let missed = false;
Date.now = () => wall;
const kick = makeSyncKicker(async () => { calls += 1; });

export const focus = (delta: -60000 | 0 | 14999 | 15000) => {
  if (steps >= 3) return;
  wall += delta;
  const before = calls;
  kick();
  if (steps > 0 && delta >= 15000 && calls === before) missed = true;
  steps += 1;
};

export const noMiss = () => !missed;
TS
NODE_OPTIONS=--max-old-space-size=768 nice -n 10 ./node_modules/.bin/tla case.tla.ts
```

Expect a violation of `noMiss`. Even if a focus was ignored, a full
15 seconds since that focus should be enough to request another sync.
Replay the failure with the original function in a fresh Node process.

```sh
cd "${V:?repeat the setup assignments}" || exit 1
node --input-type=module <<'JS'
import { makeSyncKicker } from './syncKicker.ts';
let calls = 0;
const kick = makeSyncKicker(async () => { calls += 1; });
for (const now of [100000, 40000, 55000]) {
  Date.now = () => now;
  kick();
  console.log(now, calls);
}
JS
```

The count stays at one. The timestamp of the last request lies in the
future. On the scratch copy, try suppressing a kick only if
`now >= lastKickAt && now - lastKickAt < minIntervalMs`. The same
model should pass and the replay counts should be 1, 2, 3. Also check
ordinary bursts at 14,999 and 15,000 ms. This observes the decision to
start work. It says nothing about when a sync finishes.
