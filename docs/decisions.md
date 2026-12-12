# Decision log

What was decided when each shipped item landed: the choice, the
alternatives rejected, what it left open, and the PR or branch for the
detail. Grouped by area, dated inside each record. This is history — the
current state is `docs/architecture.md`, the rules are in `AGENTS.md`,
and the mechanism of anything here lives there, not in this file. A new
record is ten lines at most (see the workflow rule in `AGENTS.md`).

Only decisions that still hold are kept. A PR that reverses one deletes
its record and names the PR it replaced in its own; an open point a later
record closed leaves with it. `git log -S` on a record's title finds what
was cut (pruned 2026-11-17).

## Product and distribution

- **App name Solunivo** (2026-08) — no trademark hits, solunivo.com
  bought; latent sol+luna+novo reading. Bundle ids `com.solunivo.desktop`
  and `com.solunivo.app`; the internal `@calendar/*` package scopes and
  the GitHub repo name were deliberately kept (#23).
- **Mac beta icon** (2026-12-08, #427) — the ultramarine folded corner
  distinguishes Beta in the Dock. It replaces the label from #423, which
  shrank to a bar at small sizes, and keeps the centered plum 24.
- **macOS distribution and updates** (2026-12-08, #423; replaces the
  CI-artifact record) — signed, notarized arm64 zips as GitHub releases of
  this repo, which the apps update themselves from (Squirrel.Mac, JSON
  feeds): Solunivo Beta, a third variant with its own bundle id and icon,
  from every desktop push into one rolling prerelease `beta`; Solunivo as
  `v<version>` once a bump passes the latest release. A sidebar card
  (#428), no dialog. No universal build, crash reporting off. Rejected:
  update.electronjs.org (a third party sees every Mac's version), a Beta
  switch inside one app (one profile, two channels), a release per Beta
  push. Open: Squirrel ignores `LSMinimumSystemVersion`.
- **macOS 27 minimum** (2026-11-03, `todo/macos-27-minimum`) — the
  desktop app needs macOS 27:
  `LSMinimumSystemVersion` in the packaged Info.plist
  (Finder's own alert below it) and a helper built for 27 (`.macOS(.v27)`,
  swift-tools 6.4), so the helper's OS guards, weak links and `osTooOld`
  answer are gone and the AI copy names Apple Intelligence, not an OS.
  The helper-building jobs (e2e-reminders, package-smoke, desktop-build)
  run on GitHub's `xcode-27` image (macOS 27, Xcode 27.1, a preview).
  Rejected: the plist key alone, which keeps a fallback no Mac can reach.
  Open: the TCC seed on the new image.
- **iOS 27 minimum, CI on iOS 27** (2026-11-17, #350) — the iPhone app
  needs iOS 27 (`ios.deploymentTarget`, the local modules' podspecs), so
  the shared Swift bridges lose their OS guards and fallbacks on both
  platforms and `osTooOld` is gone. The iOS jobs run on `xcode-27` (no
  `macos-27` label exists) with Xcode 27.2: the default 27.1's runtime
  holds only the iPhone Duo, and the Duo's own runtime sorted last, so
  `prepare-simulator.sh` boots an iPhone 18 Pro by name. iOS 27 retitles
  the permission alerts (flow 04a). Rejected: following the image's
  default Xcode. Open: the share extension keeps expo-sharing's 16.4.
- **iOS distribution** — EAS Build + TestFlight on native changes,
  otherwise an OTA update, decided by the native fingerprint; every PR
  gets a `pr-<n>` OTA channel loadable in-app; the `testflight` label
  ships a real build for a native PR. No per-PR TestFlight builds by
  default (cost and latency).
- **PR preview channels** (2026-10-20, #229) — `eas update --branch pr-<n>`
  made only a branch, so the app's channel request answered 404 and no
  PR preview had ever loaded; `--channel pr-<n>` creates a missing
  channel on a same-named branch (rejected: `channel:view ||
  channel:create` before `--branch`, two calls for one). Closing the PR
  deletes the channel, then the branch, unless the channel holds a build
  (it would go too). PR runs' concurrency is keyed on the number: a merged
  close's `github.ref` is main. Older closed PRs' 188 branches were
  deleted by hand (2026-10-21). Open: `--channel` follows a channel
  repointed by hand; a PR closed with a merge conflict gets no run.
- **PR Preview page** (2026-10-21, #231) — Load kept the override when
  nothing loaded and said to force-quit, but short of a rollback
  expo-updates reports nothing new when the PR has nothing for this
  runtime newer than what runs, and a restart fixes neither. Load now restarts,
  says the PR runs, or puts the previous channel back and says why; Back to
  Main restarts unless main runs. The page names the running update's
  branch (`metadata.branchName`) and tracks the chosen channel itself,
  since `Updates.channel` is read at launch and Back to Main can change it
  without one. Open: `MAIN_CHANNEL` copies eas.json's testflight channel.
- **No update wait at launch** (2026-11-17, #348) — a cold start held the
  white launch screen up to 3 s for an update check, and CI publishes one
  on every merge; `fallbackToCacheTimeout` is 0 now, so a new update runs
  from the next cold start. A start slower than 300 ms fades in a spinner,
  and Diagnostics lists the last ten launches step by step from the
  process's start (kernel), launches closed before their JavaScript
  included. Rejected: a shorter wait, applying an update in the
  background (resets an open editor), EAS Observe, a launch-screen colour
  (expo-splash-screen sets it only with an image). Open: the 15 s offline
  hang it was built to catch.
- **Loading orb** (2026-11-17, #351) — the slow start's spinner became an
  orb of dots on three crossing rings beside "Opening your calendar…", a
  light sweeping the label; inspired by libraries.dev's Thinking Orbs, not
  copied. Reanimated over plain views on one seamless 6 s loop; Reduce
  Motion holds the dots and breathes. Uneven rings, as even ones line up
  into a grid. Rejected: a GIF (one size and appearance, no Reduce
  Motion), a SwiftUI view of our own (a native build for a loading
  state), SF Symbol effects (Apple's look). Open: the label stops growing
  at 1.6× Dynamic Type, since its letters can't wrap.
- **Production and dev side by side** (2026-10-01, #100) — the real
  accounts live in the production app, test accounts in a dev variant
  next to it, on the Mac (a run from source) and on the phone
  (`com.solunivo.app.dev`). No separately packaged desktop dev app and
  no "beta" app in App Store Connect (a second record and update channel,
  and the binary tested would no longer be the one shipped). The desktop
  got a third variant later, Solunivo Beta, with its updates (#423). `APP_VARIANT` unset means production, so a release
  job that forgets it cannot ship the dev identity, while a dev consumer
  that forgets it fails visibly. `app.config.js` is plain CommonJS: a
  `.ts` config is transpiled with Babel on every manifest request, which
  pushed the dev client's first request past its 10 s budget on CI. Apple
  data is not separated by nature; withhold the permissions from the dev
  app or start a dev run with the `CALENDAR_*=off` switches.
- **Onboarding** (2026-10-22, #238) — accounts first in a setup you can
  skip at every step (Welcome, "What do you use?", one screen per ticked
  source; on the Mac one dialog over the calendar), then a "Getting
  started" card whose six rows are lessons tried in the real surfaces, and
  Settings › Getting Started. Google Calendar and Tasks share one sign-in;
  the Tasks box only decides the tasks scope. State is per device, never
  in the settings document. Rejected: the empty state alone (explains
  nothing), a full wizard before the app, the card without a setup.
  Open: mirrors stay out of the lessons.
  Canvas: https://claude.ai/artifact/Kk9MegMokNzf1swUP7DuYv, the hybrid.
- **Settings code** (2026-10-24, #243) — a setup copied between iPhone
  and Mac by a QR of the settings document: in-app text `SOLUNIVO:1:` +
  base32 of deflate-raw, without what an import never reads. Base32 over
  base45 (spaces, `%`, `+` break in pastes) and base64 (QR byte mode, 2–4
  versions larger). The Mac reads by camera through the helper's Vision
  (Electron 44 has no `BarcodeDetector`) and by paste; iOS by expo-camera
  and paste, the QR a PNG (no react-native-svg). Shown behind Show Code; a
  pasted code never reaches the AI. Rejected: LAN pairing, iCloud or
  Google storage, Handoff, a universal link. Open: Camera's "Open in
  Solunivo", the webcam on dense codes, parked Google prefs untitled.
- **Versions** (2026-09-11) — the apps are `0.1.0` with a CHANGELOG;
  bump together when a release is worth a number.
- **Schema baseline** (2026-09-15, again 2026-10-15 and 2026-11-22, #374)
  — the pre-release migrations were collapsed into one, three times,
  since nothing had shipped;
  the second pass also dropped every upgrade of old data (zone lists
  without the device entry, the old fired map and Keychain key, the
  Birthdays purge). The runner refuses rather than self-wipes: an applied
  row whose id and name this build does not know dies naming
  `pnpm reset:local` — names, as ids are reused after a collapse, so a
  migration is never renamed. Leaves open: every existing install resets
  once. Schema changes are appended migrations again.
- **A desktop that cannot start says so** (2026-12-01, #392) — a failed
  backend bootstrap (above all a refused database) shows an error dialog
  and quits instead of an empty window. It names the files to delete when
  row 1 is a replaced baseline, else offers the latest build too. Rejected
  (Nik): a reset button or an automatic reset, both of which drop unsynced
  changes unasked. Leaves open: iOS shows a refusal only as a failed
  connect.

## CI and dependencies

- **The Google scenarios run on the fake too** (2026-12-11, #450) — the
  live suite's scenarios ran only nightly, and the fake's own "other
  device" shared nothing with them. Their other device (`OtherDevice`, was
  `LiveScratch`) now sends the same REST calls over the app's HttpClient,
  so every scenario runs in `pnpm test` on the fake and nightly on Google,
  and fails on the fake at any answer it reports as unrecorded. Rejected:
  a second, synchronous copy of the other device inside the fake. Open:
  four steps run on Google only; the fake names the account the organizer
  on every calendar until a probe records what `events.move` does to it.

- **AGENTS.md fits what Codex reads** (2026-12-10, #445) — Codex reads
  only the first 32 KiB of `AGENTS.md`, and at 41.8 KB every Codex
  session missed its last sections. The file keeps each rule short and
  points to the deep doc that holds the mechanism;
  `scripts/agentsSize.test.ts` fails past 30 KiB. Rejected: raising
  `project_doc_max_bytes`, which every machine and review script would
  have to set while the file kept growing. Open: nothing reads the deep
  docs whole, so their size has no cap.

- **Desktop UI property exploration** (2026-11-18, #356) — run bounded
  Bombadil exploration as a required step in the existing desktop CI job,
  replacing #354's initial opt-in CI policy after local validation.
  Reuse the built app and isolated profile rather than another macOS job;
  keep scripted desktop e2e and native iOS automation. Pin the desktop-only
  dependency, bound execution, and retain traces on success and failure.

- **CI shape** (2026-09-11) — one reusable `gate.yml` called by both
  workflows (GitHub cannot `needs:` across workflow files); docs-only
  changes skip the macOS jobs through `if:` guards, never `paths-ignore`
  (required checks would go unreported); later (#117) the classifier
  splits `desktop` from `ios` so a change under one app skips the other's
  jobs. One retry per desktop e2e spec. Maestro pinned with a sha256,
  `pnpm/action-setup` SHA-pinned, Dependabot for actions and npm with a
  weekly group holding only what can merge as is.
- **Real EventKit on CI** (2026-09) — the desktop helper runs against the
  runner's Reminders and Calendars with a seeded TCC grant and a hard
  fullAccess probe; iOS runs against a simulator with `simctl privacy
  grant`. Hard failures, not skip-with-warning: a broken TCC seed must be
  seen. The strict specs are CI-only siblings of the tolerant local ones.
  First catch: the helper's main thread sat in `readLine()`, so
  `EKEventStoreChanged` had never fired on desktop.
- **Packaging smoke on PRs** (2026-09) — an unsigned `package:app` on
  every code PR, after two packaging failures surfaced only post-merge;
  `brand:check` runs there too, the one macOS job every code PR pays for.
- **iOS e2e without Metro** (2026-10-05, #117 and later) — CI drives the
  dev variant as an `e2e-simulator` Release build with the commit's JS
  repacked in, two shards; with the dev client a run took 49 minutes,
  18 before the first flow. The dev client with Metro stays for local
  runs and the live suite.
- **iOS e2e repack without app.manifest** (2026-12-07, #420) — the
  repack reads expo-updates as off (`E2E_REPACK`) and skips a manifest
  that bundled the app twice; the app runs with expo-updates off. Tried
  and dropped: booting the simulator after the setup. The setup then
  ran as fast as the desktop e2e's, but the boot's slowdown moved onto
  Maestro's restore and the first flows, and the first flow came no
  sooner. Rejected: a separate job that bundles once (a serial stage
  every shard waits on), two simulators per runner (CPU contention).
  Open: the shard count, against about ten minutes of setup per shard.
- **Flow branches on script flags** (2026-10-14, `todo/maestro-flow-flags`)
  — a `while`/`when` condition gets up to 7 s to come true, so the flows'
  "sheet still open?" clean-ups after a save (07, 08, 09, 12, 17, 22),
  06's quick-add outcome check, 07's notes retype and the dismiss loops
  in 20 and 22 waited 5–8 s each on CI's path, over a minute per run. The
  branch that ran now sets an `output` flag the other is keyed on; a loop
  is `retry` + a check on its effect (`extendedWaitUntil`, or a typed
  field's value compared as a string). Rejected: flipping the
  conditions (a condition false on the common path waits either way).
  Open: 22's stacked-alert retry ran only on a stand-in (the simulator
  stopped showing the alert).
- **Typed text retyped until the field holds it** (2026-10-15 to
  2026-11-20, `todo/quick-add-retype`, #370) — XCTest typing loses
  letters: flow 06's `| | 20:00-21:00` arrived as `|0-21:00` (read as
  00:00–21:00), and flows 09 and 17 saved "So e2e …" and "S2e convert"
  when the field's keyboard was still connecting after the first letter.
  `common/apply-quick-add.yaml` and `common/type-text.yaml` compare the
  field's value as a string and retype until it matches; every phrase,
  title or address a later step matches goes through one. Rejected: a
  regex wait (`|` needs escaping), `autoCorrect` off (changes the app for
  a harness race). Open: why the keyboard is 0.7 s slow after Reminders.
- **One retry for a Maestro driver that died or never started** (2026-10-14
  to 2026-11-19, #205, #365) — `run-flows.ts` reruns the flows lost that
  way once, on an erased simulator, only on proof (`maestroRetry.ts`):
  the latch in the run log, a timeout whose stack passes session
  creation, or the captured command evidence when a launch's JUnit error
  lost its type. A flow failing on its own blocks it, so an app race
  still turns the job red. Rejected: a blanket rerun like desktop's
  per-spec retry, Maestro's `retry` (it cannot outlive the latch), a
  retry for any missing report or unknown error. Open: whether the
  keyboard hang gets rarer, and whether the cold-runner case returns.
- **One retry for a display gone black or a touch the simulator dropped**
  (2026-10-30, 2026-10-31) — a failed flow whose screenshots are all
  solid black, or whose last touch backboardd took down and then skipped,
  reruns once on an erased simulator like a lost driver's; a flow failing
  on a drawn screen still blocks it. Rejected: a relaunch-only retry (a
  black screen began at one, and half-made state stays), a recovery in
  the shared sub-flows, a near-black threshold, retapping in the flow (it
  would hide an app that drops a tap). Open: whether the reboot always
  brings the display back; nothing ties a failure to the drop.
- **The live nightly's flows rerun too, under titles of their own**
  (2026-10-30 `todo/live-driver-retry`, 2026-11-13
  `todo/live-retry-fresh-titles`) — `google-live.yml`'s three Maestro
  invocations go through `run-flows.ts` with the 240 s runner wait,
  unreset (erasing loses the dev client's Metro project). A flow cut short
  leaves its items on Google for a rerun to match, so the second run tags
  its titles `<tag>-r2` and reruns for every cause `ios-e2e`'s flows do,
  unrebooted. Rejected: a reboot in between (a relaunch drew again in all
  six sightings). Open: a bootstrap `openurl` timeout; a deleted event
  left on screen; a leftover a rerun trips on fails it, never passes it.
- **The live sweep checks its account** (2026-11-05,
  `todo/live-sweep-guard`) — the sweep deleted by name with whatever
  token it was given: in another account, every calendar named
  `e2e-<digits>-…` and every task starting `live-` was gone after six
  hours. It now fails unless Google says the token signs in as the
  account `GOOGLE_LIVE_EMAIL` names, and knows a name only in a run's
  exact shape; a run under any other tag is refused. Rejected: an address
  pinned in the repo (it may be public), naming either address in the
  error (CI logs). Open: a token and address minted together in the wrong
  account agree; the iOS app's own token is the bundle's, unchecked.
- **Local live runs read the test account from 1Password** (#388) —
  each value comes from the environment, then a 1Password item read
  through a service account (a token, or a wrapper that signs `op` in),
  then the local files. A read names what it took from the item, since
  the item outranks a token freshly written to the file. Rejected: a
  signed-in desktop `op` (a biometric prompt mid-run), a reader per
  suite. Open: the item is updated by hand from the line the token
  script prints; CI keeps its secrets and never runs `op`.
- **The Assistant spec on a Sunday** (2026-11-15, `todo/assistant-e2e-today`)
  — the desktop e2e went red on the first Sunday since #308 added the
  spec: its tests draft on `+1`, the grid keeps a draft's day on show once
  the editor closes, saved or not, and on a Sunday that day is next week,
  so the three tests that then open today's Design review or inbox to-do
  found neither on screen. Each test now starts with a click on `today`.
  Rejected: drafting on `+0` (the next test on `+1` breaks the same way),
  and sending the grid back as the editor closes (a saved item is meant
  to stay in view). Open: the spec's `today` is read once, so a run across
  local midnight still fails.
- **Every launch pulls its fixture's events** (2026-12-04, #399) — iOS
  flow 24 failed in a CI shard that ran across midnight: each launch's
  fake Google read the sync token an earlier launch stored as its own, so
  events kept the first launch's dates while tasks and contacts followed
  the day. A `live` fake now names itself in its sync tokens and answers
  another run's token with every event. Rejected: a 410 (its full list
  drops the events an earlier launch created), changing the flow (the
  next dated fixture event fails the same way), and a reseed on a new day
  only (a path no ordinary run takes). Open: an event made in an earlier
  launch stays, unknown to the next fake.
- **iOS e2e without MapKit** (2026-10-15, `todo/ios-geo-off`) — CI's bundle
  sets `EXPO_PUBLIC_CALENDAR_GEO=off`, the desktop's `CALENDAR_GEO=off`:
  flow 22's "Room 4" was geocoded live on every run (once to a place named
  "Room 55"), and the editor's live map was the likely cause of a 16 s
  hierarchy read. Rejected: hiding the map from accessibility — the SwiftUI
  map's streets and pins stay in the tree under `accessibilityElementsHidden`
  and `collapsable={false}` (probed locally). Open: what VoiceOver makes of
  those elements, and an open-time lookup of free text mapping the wrong place.
- **Test pruning** (2026-10-09, `todo/prune-tests`) — a test goes only
  if a surviving test asserts everything it did; iOS flows are merged per
  area, not dropped, because a launch or a Reminders connect repeated
  across flows is the cost worth cutting (CI shards spend ~16 minutes on
  setup and are billed macOS minutes). Not done: table-driven merges of
  near-identical unit tests, shared test helpers.
- **Maestro helpers without condition waits** (2026-10-13,
  `todo/maestro-helper-waits`) — a `while`/`when` condition gets up to 7 s
  to come true, so each re-tap/retype loop paid that on a successful exit
  and await-shell's guards ~5 s per launch. Now `retry` + `extendedWaitUntil`
  on the effect, script flags where the common path branches; recovery
  paths kept and fault-injected. The idle had hidden two races: the
  header's late top inset (now proven: `today` below the status bar's
  clock, 12- or 24-hour) and a launcher-row tap racing the dev client's
  own reopen. Rejected: a fixed settle delay after launch. Open: the
  slide-to-type card and the dev menu's onboarding never showed locally.
- **Dependencies** (2026-09-14, 2026-10-09, 2026-10-03, 2026-11-01) — every
  sweep is one commit per group, each droppable. `effect*` exact (the pin
  stays exact on 4.x: rpc, sql, http and reactivity are `@stability
  unstable`), Dependabot ignores them; the deep SQL imports stay deep for
  Metro. React and react-dom are pinned exactly to the React Native
  renderer's version (react-dom throws unless it equals react, a tilde let
  the two resolve to different patches, and a caret once resolved past the
  renderer); the Expo-bound RN stack moves only with the SDK. Vite+ 1.1
  brought Vitest 5, `vp pack` for the main bundle and tests importing from
  `vite-plus/test`; vitest must equal what vite-plus bundles. The 2-day
  release-age gate is never bypassed (stable Effect was waited out); a trust
  exclude is added only by exact version after an audit
  (`pnpm-workspace.yaml`). Babel stays on the major Metro's transform uses
  (the worklets closure test runs the app's plugin chain); CI's Maestro,
  pinned by version and sha256, moves with the sweep.
- **Async safeStorage** (2026-11-01, #276) — tokens and the served model's
  key use `encryptStringAsync` / `decryptStringAsync` before Electron 46
  drops the sync calls. No migration: on macOS both read the same "<app>
  Safe Storage" item and write the same `v10` blobs, byte for byte
  (checked on 45.1 both ways, then on a signed-in profile). Encryption
  waits now: the token store changes memory at once, the file follows and
  the last call per account wins (rejected: a lock, whose queue a read
  could skip); model settings apply one change at a time. `shouldReEncrypt`
  blobs (never on macOS today) are written again. Open: a denied keychain
  prompt still reads as signed out (Electron asks once per run).
- **Xcode 27 and Expo SDK 58** (2026-11-01, `todo/xcode-27`) — iOS 27
  stops an app linked against its SDK at launch unless it has the UIScene
  life cycle, which SDK 57 lacks, so SDK 58 (React Native 0.88, React 19.3,
  Gesture Handler 3, Reanimated 4.7) came now, redone on main after #241
  closed. Pans use the hook API (rejected: the deprecated builder); the
  fingerprint takes Expo's `balanced` preset, so a version bump alone needs
  a manual build. @expo/ui 58's menu takes a trigger's margin off its width:
  triggers carry none. Open: a device check of the scene-less launch.
- **QR encoder** (2026-10-25, `todo/qr-library`) — the settings code's QR
  comes from paulmillr's `qr`, not `uqr`: actively maintained, no
  dependencies, and the same version at every code length (v1–v40, both
  refusing past 3391 characters); at 79 of 3381 lengths the mask differed,
  nothing else. About 3 KB gzipped more. Unused: its GIF
  and SVG output (the 1-bit PNG is far smaller) and its decoder (Vision
  and expo-camera read the code).
- **Complexity cap of 40, no exceptions** (2026-11-06, #297, #298) —
  oxlint's `complexity` fails a function over 40. The 16 past it (`apply`
  in `applyOp.ts`, at 89, the largest) were pinned at their numbers for a
  day (#297), then split, one commit per file along the seams their code
  names, no piece over 26; a test fails on a directive naming the rule.
  Each split was checked old against new on generated inputs, not by
  review alone, and behaviour fixes stayed out. Rejected: `cccc` (a second
  binary for the cognitive metric); one ceiling per file. Open: the three
  components are checked only by the e2e suites (the iOS mic button by
  none); Swift is not measured.
- **e2e page code as typed functions** (2026-11-16, #342, landed in #344) —
  a function's source goes to the page with JSON arguments (`Cdp.evaluate`,
  `waitUntil`), so tsc and the lint check it; a boolean predicate makes
  `x ?? null === 'v'` a type error (as a string it let two waits pass on
  any text: #230, #317, then #339's guard). Each call gets the page kit
  `$`; a name the function does not bind must be a listed page global (a
  closed-over `name` is refused), checked statically in the unit run too.
  Rejected: installed helpers (a reload loses them), self-contained ones
  (no composing), Node-side single reads (no one snapshot), PRs per batch.
  Open: the real-EventKit specs had only the static checks before CI.
- **Type-aware lint and knip in the gate** (2026-11-15, #326) — seven
  typed oxlint rules (tsgolint on TypeScript 7; tsrs since vite-plus 1.7,
  #436) for what tsc accepts; their first run found three Expo SDK 58
  `File.write` callers nobody awaited. knip reports only dead code (an
  export its own file uses passes) and includes the packages' entry
  exports, which `"./*"` hid.
  Rejected: knip's strict exports (~110 spare `export`s), dependency-cruiser
  (no runtime cycles, every layer rule holds), sherif, jscpd (0.14 %). Open:
  `no-base-to-string` skips `unknown` (~115 `String(error)` sites), 78
  `no-unnecessary-condition` hits untriaged.
- **Effect's lint rules** (2026-12-09, #433) — `@effect/tsgo`'s
  recommended Oxlint preset, every rule an error (warnings pass `vp check`
  unread); this replaces #326's rejection of `@effect/tsgo`. The
  `prepare` patch (Oxlint and tsrs) takes only some versions, so it is
  pinned exactly and moves with vite-plus, by hand (#436; the pair in
  `docs/platform-notes.md`). `unstable-api-usage` (rpc/sql by design) is off.
  Rejected: `@enfect/oxlint`; vite-plus 1.10 (#436: its Oxlint 1.97 is
  past 0.76.0).
- **The Effect language service for agents** (2026-12-10, #446) — the
  `@effect/language-service` plugin runs the lint's Effect rules as
  errors, no others (a test holds it to `vite.config.ts`); Claude Code
  gets the server as a plugin under `.claude/skills/` behind a relay
  that pushes tsgo's pulled diagnostics, Codex a `PostToolUse` hook
  running the patched `tsc`. Rejected: the plugin's defaults (32 of 133
  rules); `patch --typescript` (the rules twice in `pnpm typecheck`); a
  settings marketplace (absolute path or GitHub fetch); a warm server or
  an MCP bridge for Codex. Open: editors (`effect-tsgo tsc --lsp
  --stdio` as the server).
- **Effect's rules beyond the preset** (2026-12-09, #438) — the rules of
  Effect's other presets that hold Effect code to Effect's tools come on
  as errors, `lazy-effect` too (members without arguments are Effect
  values; #433 kept them calls). Rows are decoded by `rowsOf`, a failure
  a defect; errors are branded `Schema.TaggedError`s. Rejected: the
  rules that put Effect into plain code (Effect's Array/String, no
  `async`, Date/JSON/timers outside an Effect), `strict-boolean-expressions`,
  `SqlSchema` per query (a Request schema each). Open:
  `strict-effect-provide` and `yield-in-call-argument` are off in tests.
- **Oxlint's own rules beyond @nkzw's** (2026-12-09, #440) — on:
  `no-deprecated`, `switch-exhaustiveness-check` (every case named; a
  `default` only beside them, for outside input), `no-unsafe-*` (off in
  plain JS and tests), `prefer-optional-chain` and 106 correctness rules
  that find nothing yet. Rejected: `no-unnecessary-condition` (a
  narrowing kept across an `await` makes a stale check look dead),
  `react/no-array-index-key` (only lists whose place is their identity),
  the style and async rules. Open: React Native's deprecated
  `SafeAreaView` stays (`OwnSafeAreaView`); the safe-area context's view
  pads by its provider's insets, a layout change to check on the simulator.
- **No type taken on trust in source** (2026-12-10, #442) — on:
  `no-unsafe-type-assertion` and `no-non-null-assertion`, off in tests,
  where a wrong guess fails the test. Source checks instead: Schema at the
  boundary, core's guards (`isRecord`, `isOneOf`, `NonEmpty`), or a type
  that proves it; a missing value takes the "absent" path, never a throw.
  Nine disables say why the types can't. Rejected: a throwing `defined()`
  helper (a `!` by another name), and the rules in tests (1,610 findings
  that would fail the test anyway). Scripts run from a `scripts/`-only
  checkout keep their own copy of `isRecord`.
- **Effects name their trigger; fewer lint exceptions** (2026-12-10, #444)
  — an effect lists only what triggers it and reads the rest through
  `useEffectEvent`; a disable of `exhaustive-deps` fails a test, as one
  of `complexity` does. `no-unused-vars` checks arguments (@nkzw's
  `'none'` let a dead prop through). Rejected: `prefer-tag-over-role`
  (it misreads custom widgets built on ARIA) and
  `jsx-no-constructed-context-values` (the desktop's React Compiler
  covers it). Open: the React Compiler on iOS, and Tab reaching chips in
  the week view's hidden buffer days.
- **The PR workflow in the repo** (2026-11-16, #337) — sessions start on
  fresh machines, so the rules and recipes one Mac's agent memory held
  moved in: the `ship-pr` skill with a self-check from 1,072 review
  findings, `scripts/review.sh` pinning both reviewers (Nik's order
  kept), and `PR complete`, failing a ready PR that owes a review stage,
  screenshots or its record. Rejected: syncing the memory folder (no
  project setting for its path, VMs would share files, mostly PR
  history); round 1 of both reviewers in parallel. Open: making the check
  required; mechanical guards for the self-check's classes.
- **`PR complete` is a commit status** (2026-11-20, #368) — the job posts
  the verdict on the PR's head and passes, with no concurrency group:
  GitHub counts every check run on a commit, so a run cancelled by the
  next event, or one that failed before the body was fixed, kept a PR red
  after a later run passed (#347, #352); a status replaces the one before
  it. Rejected: only dropping `cancel-in-progress` (the failed run
  stays), a passing run rerunning the stale ones (`actions: write`, more
  runs). Open: a fork's PR (read-only token) keeps the job's verdict,
  stale failures included; a red `Post PR complete` stays until rerun.
- **PR bodies are short and say how to try it** (2026-12-03, #396) — a
  one-sentence opening (25 words at most), "Try it" steps per platform,
  the Tests list folded, every review finding a numbered line led by its
  outcome. A Codex finding that holds is weighed by the session's own
  model (what it needs, what happens then, what the fix takes); one left
  unfixed is an entry in "Not fixed, your call", right after the
  decisions, and Nik decides. `PR complete` checks all of it. Rejected:
  that section above the user section (Nik), a separate judging run,
  weighing Opus's findings too, a table, the template alone. Open: "plain
  words" is checked only by the count.
- **The log keeps only what still holds** (2026-11-17, #349) — a record a
  later PR reversed is deleted, its replacement naming the PR it took
  over from, and an open point a later record closed is cut: twelve
  reversed records went (the Assistant's phrase rules, the iOS half
  sheet, the two-turn thread). The current-state docs were checked
  statement by statement against the code and corrected. Rejected:
  "superseded" tags in place (five records had one and still read as
  current), an archive file (`git log -S` on a title finds the text).
- **A chain of records is one record** (2026-11-20, #369) — where several
  records told one mechanism in steps (the ios-e2e retries, the live
  nightly's reruns, the queue's chain #265–#285), they are merged: the
  decisions, what was rejected and every point still open stay, the
  mechanism is the current-state docs'. Find a time's mechanism, which
  only its record held, moved to `docs/architecture.md`. With it went the
  backlog's shipped and doubled items and tracked clutter. Rejected:
  dropping `tslib` (added for the EAS cloud install, #22, which nothing
  local tests). Open: records still past ten lines (dictation #322,
  mirrors, the agent gateway).

## Architecture and sync path

- **Property testing in the shared core** (2026-11-18, #353) — use
  Effect 4's native Schema generators and `@effect/vitest`, which fit the
  existing Effect services and test environments. Rejected adding
  fast-check while the native runner covers these invariants. Generated
  checks complement the existing examples and broader seeded queue suite.

- **Effect-first** — I/O, orchestration and validation are Effect
  services and Layers; pure math and React are plain TS. UI state is
  `@effect/atom-react` over Reactivity keys; the backend seam is an
  `effect/rpc` group (`AppBackendRpcs`) with custom duplex protocols over
  Electron IPC (a MessagePort transport is a drop-in swap) and a typed
  invalidation stream, replacing a hand-rolled Schema-typed IPC bridge.
  The rpc plumbing is derived: adding a method is the `Rpc.make`, its
  handler and a reactivity-keys entry — everything else follows or
  type-errors.
- **Invalidations wait for the commit** (2026-12-11, #451) — the repos
  send the keys of the rows they write through `sql.afterCommit`
  (`committedReactivity`): after the outermost commit, never on rollback.
  Rejected: the writing fiber's Reactivity (the transaction swaps in a
  deferring one only when the fiber carries one), and `Reactivity` on
  every repo method. EventKit, in-memory and notice keys stay immediate:
  a SQL rollback does not undo them. Open: committed writes still send
  each key on its own, and the UI-side mutation keys add their own.
- **Background loops live in their layer's scope** (2026-12-11, #453) —
  a service's long-lived loop forks into its layer's scope (`forkScoped`
  while it builds, `forkIn(scope)` from `start`), and each `start` is
  `Effect.cached`, so a second call starts nothing. Rejected:
  `runtime.dispose()` on quit (Electron exits right after `will-quit`,
  and a killed process loses nothing a disposed one keeps). Open: the
  one-off triggers (`kick`, `forkDetach(engine.syncAll)`) stay detached.
- **Migrations** — a hand-rolled runner (effect's `Migrator` is
  Metro-incompatible), each migration transactional with its bookkeeping
  row, duplicate-id, climbing-id and identity guards (an applied row must
  match a known id and name) that die loudly.
- **Op queue invariants** (2026-09-11 sweep, #110, #118, #125) — the
  local write and the queue change commit in one transaction, with the
  drain kicked after commit (`Effect.suspend(forkDetach)` so a failed
  transaction never starts a drain); a pull never overwrites a row a
  queued change holds; a permanent rejection drops the op _and_ announces it; a row
  whose payload no longer decodes is quarantined by being skipped (no
  payload version tag — the schema is the tag); a response writes its row
  only while no later op of the event is queued; an update that lands
  moves its followers to the etag it produced, an RSVP only when its
  If-Match held; a 412 is done only when Google's copy yields exactly the
  PATCH body (see "Google's copy of a held item" for the rest); only a
  never-sent create is folded into or dropped; a sent
  create stays in its calendar on a move; a 410 on a write is "gone".
- **Full event history** (2026-09-14) — the events pass sends no
  `timeMin`: one unbounded first pass rather than a quick window plus a
  background backfill (Nik chose the simpler shape; pages land
  progressively and Settings explains the wait). `recurrence_end_utc`
  bounds the masters query so ended series are never expanded. The
  per-calendar "keep only N years" switch stays in `todo.md`.
- **RDATE and COUNT series** (2026-10-04, #109) — no RDATE parser of our
  own: an RDATE-only set gets `RRULE:FREQ=DAILY;COUNT=1` and the library
  does the rest; DTSTART is always an occurrence, listed as an RDATE too
  (Google draws it even on a day the rule skips, outside COUNT — probed
  live). Long COUNT series were measured and left alone; revisit only if
  a profile shows expansion in a window read.
- **Off-rule following edits** (2026-11-19, #365; found reviewing #359) —
  refuse “This and following” from an extra date outside any RRULE,
  even when the edit replaces or clears Repeat; suggest “This event” or
  “All events”. Regular rule occurrences and sets of only explicit dates
  still split. Chose the backlog's refusal option over reanchoring a rule
  and silently changing its phase, or enumerating a bounded future into
  explicit dates. Even safe BYDAY extras are refused conservatively;
  preserving arbitrary recurrence phase at an off-rule start stays open.
- **A retimed series keeps to its days** (2026-11-20, #371; found by the
  recurring Bombadil scenario) — an "All events" retime, and a split moved
  to another time, read the date-time UNTIL against the occurrences: the
  bound moves to just before the next one only when an earlier time would
  bring it under, and only if the series' last occurrence moved with the
  start. Rejected: deriving the bound from the move (by days, by the time
  of day on the series' calendar, at the nearest day) — each failed a
  review round; a cut written as the end of the day before the split.
- **A master edit reaches the exceptions** (2026-09-26, review of
  #88/#90) — Google copies a master's _changed_ title, description or
  location onto every exception, so the app mirrors that at save as a
  projection of the queued op, storing Google's master text and each
  exception's own (nothing could be recomputed otherwise); discard,
  take-theirs and a permanent rejection restore the exceptions.
- **A re-etag is no conflict** (2026-11-03, #282; #374) — a series PATCH
  gives every exception a new etag (probed live), so an occurrence edit
  queued behind a rename or a new rule parked as "changed on Google" with
  nothing changed. It goes again on Google's etag, like every update that
  does not clash with Google's version. Rejected: dropping If-Match
  behind a series edit (another client's change would be overwritten). A
  guest-list edit and a delete still park: Google replaces guest fields
  we lack, and a delete takes along what we do not keep. Open: an
  occurrence delete behind a rename still asks.
- **Conflicts with a choice** (2026-09-23, #85) — a change that clashes
  with Google's version parks instead of being dropped (server-wins
  deleted the user's version). Show Google's version, not just the title
  (Nik's pick); the event's copy is a preview and take-theirs re-fetches
  live; keep-mine re-sends without If-Match (the user saw the
  comparison); an edit of an event Google deleted is restored under a new
  id; a parked op survives a move. The old `notice:conflict` toasts are
  gone.
- **A gone calendar** (2026-09-29, #96) — a 404 from one calendar skips
  it for the pass and drops the calendarList token so the next pass lists
  in full; purging on the 404 was rejected in review (Google says to retry
  404s, and a delta never brings an unchanged calendar back).
- **A gone calendar's purge is Google's timing** (2026-10-22, #235)
  — `calendarList.live.ts` red on 3 of 15 nightlies: the calendar's events
  never 404'd in three minutes, so nothing told the engine to relist. The
  test polls six minutes, then skips while Google still lists the calendar
  or serves its event. Rejected: a longer budget alone (the lag has no
  known bound), a full calendarList every pass (lagging replicas list it).
- **A queued delete leaves no row for a pull to fill** (2026-10-30, #265,
  #267, #270; #374) — a page answered before a delete landed put the row
  back until the next poll (live nightly 40265233306). An events pass
  holds the drain like a task list's, and a pull writes no row for an
  event whose delete waits: Google's version becomes the copy that delete
  holds, so a discard restores what Google has now. That copy is what
  answers the first objection to skipping such rows (the token never
  resends them). Rejected: holding the drain per page; refusing the move.
  Open: a replica lagging behind a landed delete.
- **A move Google never makes takes its queued edits back** (2026-10-31,
  #271; #374) — a refused, unfound or discarded move put only the rows
  back; the edits behind it stayed addressed to the destination, 404'd
  and were dropped. They go back in place, Google's copies re-keyed with
  them; a move onwards leaves from the source. A 404, or a discard of a
  sent move, asks the destination first (a lost answer means it may have
  landed); one Google cannot be asked about stays queued, never sent
  again, until Google answers. Rejected: dropping the edits; putting a
  discarded sent move back unasked (a change made meanwhile went to the
  wrong calendar). Open: a refused sent create takes only one move along.
- **A waiting series delete holds Google's copies of its exceptions**
  (2026-10-31 to 2026-11-02, #274, #279, #280; #374) — as copies kept per
  exception, which pulls and answers keep current while the master is
  gone; a discard puts them back only where no row is (an occurrence's
  own tombstone stays), and a landed delete takes them. A cut, a new
  rule or new times hold what they drop the same way (#374): it goes
  back where Google's master draws the slot, and the series update
  records where its drop starts (`dropsFrom`). Rejected: putting every
  taken exception back; a queued delete per dropped exception.
- **A new rule keeps the exceptions it still draws** (2026-11-03, #281) —
  probed live: Google keeps an exception whose slot the new rule draws
  and cancels the rest, with new etags all round; new times do the same
  (probed 2026-11-22, #374). So only exceptions no longer drawn drop,
  nothing is sent for them, and a later rule drawing a slot again puts
  its exception back. Rejected: a delete for each (a request for
  nothing, with or without If-Match).
- **An undone cut or rule change takes what it queued along** (2026-11-03,
  #284, #285; #374) — Nik's choice for both: the exceptions it held come
  back (on a discard, keep-theirs or refusal of it, or of a series delete
  that replaced it) and, while unsent, the new series a
  this-and-following edit split off goes; the user's own occurrence
  delete stays, and Google's copy decides whether the new series goes.
  Rejected: a marker column, keeping the series, asking at undo time,
  deciding by the local copy (a cut can land unseen). Open: beside
  another device's split a kept series shows twice.
- **Re-auth and sync kicks** — a 401 flags the account `reauth_required`
  and keeps its ops queued for after the reconnect (same id, by email);
  wake/unlock/focus/foreground kick a sync, throttled to one per 15 s,
  and a user-caused sync makes waiting ops due at once (#118).
- **Overrides scoped to their master's account and calendar**
  (2026-09-10) — event ids are Google-global, so two accounts on one
  shared calendar carried same-id masters and one account's exception hid
  the other's occurrence.
- **Adapter drift** (2026-09-11) — the bridge client factories and
  `finishAddAccount` live in the packages; iOS gets no `CALENDAR_*=off`
  switch by design (its e2e runs against the real bridges), while the
  `EXPO_PUBLIC_CALENDAR_GOOGLE/MODEL=fixture` bundle flags swap a JS-level
  fake for a remote API and leave every bridge real.
- **Desktop hardening** (2026-09-11, #121, #127) — a CSP outside dev
  (which reaches the packaged `file://` page, so a `blob:` worklet had to
  become a public file), `will-navigate` and window-open allow-lists,
  bounded `model:*` payloads, atomic settings writes; a reload
  re-registers the page as an rpc client (`rpc:document`, not
  did-start-navigation, which fires before a refused navigation); a
  helper timeout fails that request alone and probes before killing.
- **Settings as a file** (2026-09-30, #97) — a versioned
  `SettingsDocument` with Export/Import on both apps and the desktop's
  watched `~/.solunivo/solunivo.jsonc`. The document never holds tokens
  (the platforms use different OAuth clients anyway, and a desktop refresh
  token is a non-expiring bearer); an unknown Google account imports as
  `reauth_required`; an import never removes anything and never connects
  an Apple provider (no TCC prompt from a file); accounts are keyed by
  kind + email since both Apple accounts share `provider: 'apple'`. The
  file is opt-in ("Create file" in Settings) — auto-creating it would put
  account emails in a dotfolder nobody asked for and switch the two-way
  mirror on for everyone; a symlinked file is written at its target; a
  periodic stat is the source of truth and directory watchers only the
  fast path (watching the home directory was rejected: noisy). Rejected:
  iCloud key-value sync of the document.
- **Unsynced changes diff and revert** (2026-10-10; #374) — the list's
  rows expand to a diff against what Google has, the discard action lives
  only there, and discarding — like a permanent rejection — puts the row
  back instead of marking the edit synced. The diff ships as display
  lines computed in the handler, not as records. Rejected: a per-op
  detail rpc, and restoring the whole row while another change of the
  item still waits — four Codex rounds showed a discard resurrecting
  another change discarded meanwhile or a landed one: then an op puts
  back only the fields it owns, and a superseded op refused in flight
  puts nothing back.
- **Google's copy of a held item** (2026-11-22, #374) — while a change of
  an event or a to-do waits, Google's version is kept once per item, and
  a waiting change keeps only what its edit set (an occurrence without an
  exception: over its series at the slot). Different things changed on
  two devices both hold; the same thing, a guest-list edit or a delete
  asks (Nik's picks, with: kept while held, databases reset, one PR). An
  event has one waiting update; a series' text wins over an occurrence's,
  a redrawn series drops and holds its exceptions, as on Google. Rejected:
  per-change snapshots; updates sent in turn; a delete queued per dropped
  exception. Open: the provider seam.
- **A given-up delete or redraw waits for Google** (2026-11-23, #374) —
  discarded after it was tried and with Google out of reach, a delete, a
  cut, a new rule or new times stay as they are until Google says what it
  has, as a sent move does (Nik chose waiting for the move); a change
  made meanwhile to what it left on screen keeps it. Rejected: putting it
  back at once (it showed what Google might have no more, and a change
  made there was dropped), and waiting for every edit (a plain edit that
  had landed comes with the next pull, nothing lost). A lost to-do create
  is settled by the pull that brings its task, by the retry's own match.
- **UI action state** (2026-11-05, #296) — an async action of a
  component is one value (`useAction`: idle, running, failed with its
  line, done with the result) on the editors' one-write slot; a value
  with several modes is a tagged union; a source check keeps new
  hand-kept `busy`/`error` pairs out. Rejected: banning `useState` (many
  calls hold one independent value; a reducer over flags has the same
  impossible states), XState v6 with `@xstate/effect` (both alpha, on an
  Effect we pin exactly), `AsyncResult` as the state (failed and waiting
  at once is a value there). Open: the 13 components the check lists,
  and dictation's hand-rolled machine in `quickAddModel.ts`.
- **A copy toward Google keeps its source until it lands** (2026-11-16, #338) — the
  queued copy carries `PendingOp.copySource`: a Google source's deletes
  are held until it lands and put back if it does not; an Apple source
  leaves EventKit at once and is made again from its snapshot. Rejected:
  keeping the Apple source until the copy lands (hidden from the
  read-through and the mirror meanwhile, and every path dropping an
  unsent copy would owe the EventKit delete); recreating a Google source
  (new id, guests invited again). Open: a remade Apple item has a new
  identifier and no changed occurrences; one refused subtask copy brings
  the whole source back beside the landed ones.
- **A seeded sequence test guards the queue** (2026-11-16, #341) — review
  rounds found the queue's revert and ordering bugs one at a time (77
  findings in 22 PRs); `queueSequence.test.ts` runs seeded sequences of
  user, network and other-device steps on the fake, checking its
  invariants after every step, and found nine bugs, fixed here. Rejected:
  fast-check (steps read the app's state, and a seed must replay exactly)
  and a full model of the expected state. It covers repeating events
  since #374, on a fake that mirrors what is recorded of a series; the
  gaps it still finds are its `KNOWN_FAILING` (none since #374).

## Calendar: editing, gestures, views

- **The grid holds still while the all-day lane changes** (2026-12-11,
  #456) — the lane fits the days on screen, blended mid-pan, and each
  change in its height goes into the grid's scroll offset in the same
  frame, so only its lower edge moves. Only while the person chose the
  grid's place last: after code scrolled it (the opening hour, a search
  result, a draft's reveal) it keeps that hour as the lane fills in.
  Rejected: a lane drawn over the grid per day, a lane height you set,
  to-dos in a day summary or a bottom tray. Open: a grid at its very top
  still moves up as the lane shrinks; an iOS reveal near the day's end can
  be pushed down by a lane that fills in after it.
- **Held titles close up as their events end** (2026-12-11, #449) —
  scrolled past their starts, the titles of a day's long events are held
  under those of the events that started before them, and each follows
  the one above it up as that leaves with its event's end. So a title
  stays at the top until its own event ends, and the one that started
  first is on top, whatever its line. Rejected: #448's fixed row per line
  (a title waited under an empty row and left 45 or 90 minutes early), a
  jump up the moment the event above ends, on the Mac a position written
  with every scroll event (a frame behind the scroll). Open, as below:
  how many titles to hold at once.
- **A crowded day: lines with a title block, then overlap** (2026-12-10,
  #448, replacing #400's titles on their side) — one layout that follows
  the column's width (`layoutDayColumn`): below 68 pt a column, the
  longest event others start inside becomes a line at the left edge that
  starts with a block for its title and time, joined to it, and what
  still does not fit lies over the earlier blocks a step in. The title
  block stays at the top of the grid while its event runs past. Rejected:
  a title on its side, a wider line with wrapped words, a key above the
  day, a title on the first free row, initials, a design per view. Open:
  how many titles to hold at once; a tap on an iPhone week's stripe.
- **A timed reminder is two lines on the grid** (2026-12-10, #448) — it
  takes 45 minutes in a day column, its title beside its box and on under
  it; a mirror's copy keeps 30 minutes. Rejected: three lines (an hour
  for a point in time).
- **iOS chevrons only where nothing else pages** (2026-11-30, #391) —
  Day, 2 Days and Week page by swiping, so their header drops ‹ › and
  keeps Today, which Nik found useful in every view; Month and Agenda
  keep ‹ Today ›. Today and its chevrons sit before the view menu, in
  its filled button look. VoiceOver, which keeps swipes for focus, gets
  Previous / Next as actions on the title there. Weekdays read Mo–Su.
  Rejected: chevrons in every view (they clipped the title), dropping
  Today with them (no quick way back), `narrow` weekdays (T/T, S/S).
- **The editor asks before a save for all events drops occurrences**
  (2026-11-23, #374) — a new start or rule makes Google cancel the
  occurrences changed on their own; the editor names how many lose their
  change and how many deleted days come back, and "Keep editing" writes
  nothing. The count is the save's own: `previewSeriesEdit` runs it in a
  transaction it rolls back. Rejected: a second copy of the save's rules
  for the preview. Open: an agent's "all events" edit is not asked.
- **New events start in a default calendar** (2026-11-21, #373) —
  Settings › Calendar picks where the editor, the Assistant's drafts and
  Add all start, or Last used (the behaviour before: the calendar last
  saved in, kept in memory, else the first writable). A pick wins over
  the calendar used last and travels in the settings document, named as
  mirrors name calendars; one a device lacks stays stored, shown missing.
  Rejected: last used first (one event elsewhere would undo the setting),
  `accountId:id` (random per device), a per-calendar flag in `accounts`.
  Open: the to-do list's default, a fallback preferring the primary, and
  the calendar said in words (todo.md, for the next model run).
- **Show what was just created** (2026-11-19, #363) — both apps reveal
  a new event's date or a to-do's due day; repeats use the occurrence
  nearest the current view, preferring one already drawn and later on a
  tie. Keep the current window when any part of an item is visible,
  the month view's weeks on screen included (#457). Undated to-dos leave the view
  alone. Rejected: relying on Assistant previews (manual form edits do not
  reveal their date),
  or always jumping to a series' first occurrence or to today. Editing
  and conversion navigation stay as they are.
- **Read-first iOS details and consistent sheet actions** (2026-11-19,
  #362) — tasks and reminders open details before Edit, like events;
  Cancel returns to those details, while Save closes the sheet. Custom
  sheet headers share the editor's 44 pt capsule buttons. Rejected:
  opening saved tasks directly in a form and small bare header actions.
  Details follow saved rows through sync and act on their current list;
  an editor draft is unnecessary for completion or deletion. Desktop
  navigation and native Settings headers keep their existing behavior.
- **Secondary sheet capsules are filled apart from their ground**
  (2026-12-03, #397) — a secondary iOS `SheetButton` (Close, Cancel,
  Done) names the ground it sits on: grey `fill` on a plain sheet, white
  `surface` on the grouped one, with no border. Rejected: a darker
  hairline (still a border) and one fill for every ground (it vanishes on
  one of them). Primary capsules and the grouped list's and Assistant
  bar's own capsules stay as they are.
- **Clear directions in both event details** (2026-11-18, #358;
  replaces #355) — group equally prominent Apple Maps and Google Maps
  buttons under Get directions, below the location map. iOS uses large
  capsules that stack for larger text; Desktop uses its secondary buttons
  with keyboard focus. Rejected: bare bold text (unclear as an action),
  provider colors (unneeded emphasis), and a choice sheet (an extra step).
  Matching coordinates choose the destination; address text works before
  or without geocoding. Editors retain Open in Maps; origin and travel
  mode stay with the Maps app.
- **Editing keeps an event's span** (2026-10-13, #200) — the event form
  has an end date (Starts/Ends rows, both apps) and an update leaves
  untouched times out, so a title edit no longer cut a multi-day all-day
  event to one day or refused an overnight one; a this-and-following
  split still sends the times shown. Rejected: inferring the end day
  from the times alone, which cannot say how many days an all-day event
  spans.
- **Save sends only what changed** (2026-10-14, #208) — the event form
  diffs title, notes and location against what it opened with, as the
  task form already did, so an agent's or another device's edit made
  while the form was open survives a title change; the kind goes only
  with the times and an untouched Save writes nothing. Rejected: diffing
  against the live row (an untouched field would read as changed once
  sync moved it) and re-seeding the open form (loses what is typed).
  Open: a split from an exception no longer carries its own notes into
  the new series; the series' text continues instead.
- **Ask before discarding an editor** (2026-11-15, #333) — while the
  editor holds something, Cancel, a swipe down (iOS: the sheet springs
  back) and every other way off the Mac's panel (the X, Escape, another
  item, slot, search, paste) ask Discard Changes or Keep Editing, an
  action sheet on iOS as HIG → Sheets and Calendar do. It holds a new
  item's drafts (a share's untouched ones too: getting them back means
  sharing and reading again) or a form that reads otherwise than it
  opened, so a field put back or a blank item's kind switch asks nothing.
  Rejected: `userEdits` (it never goes down). Open: a share or reminder
  over an iOS editor, and ⌘W, Reload and quit on the Mac, still don't ask.
- **Drag to move and resize** — pointer drag on desktop, long-press pan
  plus a resize handle on iOS, shared snap math in core; gestures track
  input 1:1 and snap on release — Nik rejected discrete-step snapping
  everywhere (the trackpad pan eases to the nearest day only when the
  wheel goes quiet). All-day chips and the month view do not drag.
- **One pan per iOS event block** (2026-10-15, #216) — move and resize
  share one long-press pan; where the touch goes down picks which (the
  bottom 16 pt resizes, as the handle's hit test did). The bottom edge's
  own pan and the block's pan waiting on it both started, since RNGH
  reports a long press active before UIKit lets a waiting pan begin;
  when the block's started first it was failed later and never
  finalized, so the block stayed lifted and took no drag until a
  relaunch. Rejected: keeping two pans behind an owner guard (the
  missing finalize is RNGH's, out of the app's reach).
- **Drops land where they are drawn** (2026-10-25, #250) — a move or
  resize shifts by the wall clock in the grid's (primary) zone, not the
  event's own, keeping its offset through a repeated hour. Across a DST
  change in only one of the two (a Vienna event on a UTC grid) the
  event-zone rule stored it an hour from its row. Adding days and minutes
  apart also fixed diagonal drags (a day right, an hour up) throwing for
  events with a zone and for timed reminders. Rejected: keeping the
  event's wall clock and drawing the preview with it (the block would land
  on a row nobody picked). Open: a series shift stays in the series' zone.
- **A series shift carries seconds** (2026-10-25, #253) — a time edit
  with scope "All events" moves the series by the occurrence's wall-clock
  delta, seconds included, so a series at 09:00:30 retimed to 10:00
  starts at 10:00. Before, the fractional minute threw and the edit
  failed. Rejected: keeping the series' seconds and shifting whole
  minutes (it would start at 10:00:30, a time nobody picked). Open: a
  start written with milliseconds keeps them through a retime, since
  expansion drops them (`icsWallTime`).
- **Recurring editing** — scopes instance / series / following; an
  instance edit materializes an exception under Google's canonical
  instance id so the later pull upserts idempotently; following truncates
  with UNTIL and spawns a new master; the editor seeds repeat fields from
  the master (`getEvent`), and a series can change or drop its rule, which
  drops its exceptions as Google does (#135). Custom BYDAY came later
  with the by-day rules (below). Dragging an instance commits an
  instance-scope override.
- **Drag to create** (2026-09-16, #69) — desktop draws with a press and
  drag on empty grid space, a click under the threshold still opens the
  hour; iOS keeps a plain drag for scrolling, so creating is a 300 ms hold
  that shows a one-hour slot stretched by dragging (Apple Calendar's hold
  default, stretched instead of moved, Nik's choice). The slot is
  anchored where the finger touched down and only grows (review: holds
  near a quarter line opened shifted slots); a slot reaching midnight
  ends at 23:59 because the editor is same-day. Out of scope: auto-scroll
  at the grid's edges, slots across days, keyboard slot selection.
- **Overdue tasks on today only** (2026-09-20) — never also on the
  original day (Nik's pick over showing both); a dedicated
  `getOverdueTasks` rpc merged with the range query. **Drag tasks between
  the lane and the grid**: the drop is judged by where the pointer is
  released, the rules live in one pure function, and a Google task
  dropped into the grid is reported `unsupported` and snaps back — never
  a silent day-only move. **The all-day lane collapses** to three rows
  with "+N more", a device setting (`ViewPreferences`, typed, never
  syncs). Undated tasks show on today and a task completed late stays on
  its completion day (2026-10-02). Auto-scroll at the grid edge came
  later (next).
- **Drags scroll the grid at its edge** (2026-10-15, #215) — task chips,
  timed task blocks and event move/resize, both apps; drawing a new slot
  does not (Nik's scope). An edge arms only once the drag has been in the
  grid clear of it, so a lane chip entering through the top band or a
  block pressed near an edge never starts it. Every offset counts the
  scroll since the press, which also fixed a wheel scroll mid-drag
  dropping the block off by that distance. Rejected: a dwell delay before
  scrolling, and iOS blocks reacting to every scroll offset (a tick only
  while the edge scrolls). Open: slot drawing, paging days at the side
  edges, the speed (8 h/s at the edge) felt on a device.
- **Screen-sharing privacy** — the desktop window is excluded from
  captures while Hidden is on (the default until #314); the 10-minute
  pause is runtime-only and fails closed on restart; Visible persists
  (it was "Always visible" until #317). **The capture hint**
  (2026-10-11): a window left out of a screenshot or recording says so
  on screen, with the 10-minute pause one click away. The signal is the
  `screencapture` process every ⌘⇧3/4/5 runs (probed: the screenshot UI
  never activates, and the ⌘⇧4 crosshair has no window). Rejected: a
  toolbar indicator (always-on noise, #178), a stand-in window behind
  the main one, a Spotlight toast after the file lands. Third-party
  capture tools stay unannounced (#179).
- **Screen-sharing privacy starts off** (2026-11-13, #314) — a profile
  with no stored choice shows its windows in captures; Hidden in
  Settings › Screen Sharing turns protection on, and a stored choice is
  kept. A settings file's `"hidden"` imported while hidden was the
  default was never stored, so it reads as unchosen and the write-back
  turns it to `"visible"`. Rejected: a migration (a file the app wrote
  itself says `"hidden"` too, so it would pin every file user to Hidden).
  The `CALENDAR_CAPTURE` screenshot hook, the one exception to
  protection, had no callers and went with it.
- **The pause is a button under Hidden** (2026-11-13, #317) — Settings ›
  Screen Sharing is Hidden | Visible, the two values the setting stores;
  while Hidden, "Show for 10 min" (and, paused, "Hide now") sits below,
  as on the capture hint, and a pause while visible changes nothing.
  Rejected: a checkbox for the setting (option A of the two drawn), and
  the pause as a third segment (beside the default Visible it only
  counted down).
- **A pause ends on wake** (2026-11-13, #318) — a pause is over at
  whichever clock reaches ten minutes first: `performance.now()` (counts
  sleep, ignores clock changes) or the wall clock Settings counts down on.
  It is re-checked on its timer, on wake and unlock, and on any read that
  finds it over. After a sleep the timer was due at once, but Electron's
  poll thread waited out a timeout macOS stops in sleep (5 s today, the
  settings-file poll). Rejected: the wall clock alone (a clock set back
  stretches the pause), ending the pause on sleep or lock (a short lock
  would end one still wanted), polling. Open: a pause woken before its end
  still ends by timer; App Nap is unmeasured.
- **Per-calendar colors** — optimistic local update, write-back through
  `calendarList.patch?colorRgbFormat=true` as a `calendarColor` op kind
  coalescing per account; invalid hex rejected, 4xx dropped.
- **Sidebar rows show and hide, Settings recolors** (2026-10-24, #245) — the
  whole desktop calendar row toggles, its swatch a square checkbox in the
  calendar's color (checked when shown). The picker moved to a well at
  the end of each calendar's row in Settings › Accounts: the swatch had
  opened it while only the name toggled, and it looked like a checkbox.
  Task-list rows already toggled whole and keep their round dot (a round
  dot with a check reads as a done task). Rejected: a right-click Color
  menu (no context menus in the app yet). iOS already worked this way.
- **Popovers and dialogs keep Tab inside** (2026-10-25, #252) — focus
  guards: an empty focusable stop on each side of the panel takes focus
  on its way out and hands it to the other end, so the browser still
  moves focus and a date field keeps its segment-by-segment Tab.
  Rejected: a keydown wrap at the last control (tried in #245: Tab in
  To's month wrapped to From) and letting Tab out, then pulling focus
  back on a timer (it showed outside the panel first). Popovers now move
  focus in and give it back like the dialogs; the color picker opens on
  the current color. Open: Shift+Tab that wraps onto a date field lands
  on its first segment — script focus cannot pick the last.
- **RSVP** — a dedicated `rsvp` op sending an attendees-only patch that
  survives content-edit coalescing; responding from an occurrence answers
  the series. It carries If-Match on the queued etag since #125 (so an
  edit right behind it follows), resent unchecked on a 412.
- **Join meeting** — `hangoutLink` or the conference video entry point,
  plus Meet/Zoom/Teams/Webex/Whereby URLs scanned from location and
  description; opened in the system browser.
- **Native text selection (desktop)** — body-level `user-select: none`,
  re-enabled for inputs and copy-worthy read-only text.
- **iOS week pages day by day** (2026-09-20) — the strip follows the
  finger across a drawn buffer of seven columns and commits the columns
  crossed; the week's headers pan in lockstep. **2 Days** (2026-09-28,
  #94) is the same timeline with two columns anchored on the focused day
  (as Apple's and Google's multi-day views), so it needs no state of its
  own. **Swipe jumps** (2026-10-10, #163): the strip is placed by React
  with the swiped pixel sum (no UI-thread lag reset racing the Fabric
  mount) and the all-day lane fits the visible page, interpolating
  mid-swipe. Not checked: a real device.
- **Multiple time zones** (2026-09-29, #95) — up to three, one primary
  that replaces the device zone for everything the UI draws (the roots
  gate on it rather than falling back: a first frame in the device zone
  near midnight would seed "today" wrong); the others annotate. A
  checked-in canonical IANA list, since Hermes lacks
  `Intl.supportedValuesOf`, and a device stores the spelling its engine
  validates (Hermes rejects `Asia/Kolkata`). Notifications, EventKit's
  floating zone and timed reminders stay on the device zone.
- **The device's own zone is an entry, not an id** (2026-10-10, #174) — the
  stored list names this device's zone by the word `device`, resolved
  against the OS on every read: the grid follows a flight even once a
  second zone was added (before, adding one froze the list to ids and
  nothing followed the device again), and an exported file reads right
  on another device. Always present and never removed, first by
  construction, primary or not; the cap of three includes it; a fixed
  zone the device is in right now draws once. Rejected: a removable entry
  with a pinned picker row (one more state for the one user who wants no
  device line); a label alone (the gap was the model, not the row).
- **The time zone picker lists every zone** (2026-10-10, #177) — it opens
  on the whole catalog, which scrolls, and typing narrows it, so a zone
  can be found by browsing as well as by name; "Add time zone…" is a
  button. Rejected: keeping the 50-result cap (the list looked like the
  catalog and was not); an "Add device time zone" button (the device
  zone cannot be removed since #174, re-landed here after it merged into
  the dead #173 branch). Left open: the list is in catalog order, grouped
  by region, not sorted by city.
- **Zone labels stack under their cities** (2026-10-11, #181) — with a
  second zone the gutter said what time it was, not where: each zone now
  has its own line under the hour, the header over the gutter names the
  cities in that order, and a shade per place (primary in ink, then two
  greys) matches line to city; the inspector, detail sheet and editor
  stack the same way, a tall block keeps one joined line. The third grey
  is a new token at 3:1, the non-text bar: three steps that all clear
  4.5:1 at 9 px read the same. Rejected: the `·`-joined line (it needed
  the order memorized). Left open: a long city name truncates.
- **Design tokens and dark mode** (2026-10-07, #135) — the brand kit is
  the one palette (a brighter purple and Serenity's indigo were tried and
  rejected); generated, never edited; the desktop maps tokens into
  Tailwind and follows the OS over `prefers-color-scheme`, iOS reads the
  typed tokens; calendar colors are tinted per theme, not mapped. Rode
  along: notes as an editor field, undated task creation, quick-add
  understanding to-dos, `lastView` / `sidebarCollapsed` as device taste
  (never exported), an agenda view kind.
- **Desktop redesign** (2026-10-07, #136) — one toolbar, one side panel
  for search, a read-first inspector or the inline editor (Today became
  its own column beside it in #441); the ⌘K command bar and the centered
  editor dialog are gone. Click = inspector, Edit = editor; the panel
  never joins the dialog stack, so a real dialog over it keeps Escape.
  Tasks drag from Today too. Settings became a sidebar window with search.
  Canvas (2026-10-02): https://claude.ai/artifact/C99bC2asyDjQ9LXdV7PmLB,
  Desktop A with B's rail picked.
- **Today beside the panel, columns that slide** (2026-12-09, #441) —
  Today is a column of its own between the panel and the window's edge,
  so its toggle (a list with ticks, at the toolbar's right end) shows or
  hides it whatever the panel holds; before, the editor took its place
  and the toggle did nothing. Where the week would keep under ~85 px a
  day with both, Today steps aside when the panel opens, until the toggle
  asks for it. The sidebar, the panel and Today slide. Nik picked it from
  twelve mock-ups (tabs, a shelf, tasks in the sidebar, a floating
  editor, a Today bar, spines, a peek, a compose card…). Left open: on a
  window under ~1300 px, Today beside the editor squeezes the week.
- **iOS redesign** (2026-10-08, #137) — expo-router owns the screens
  (native tabs Calendar · Tasks · Search, Settings as a modal route, never
  a tab); one editor host owns every sheet so both tabs open the same
  ones; sheets stay React Native page sheets (`@expo/ui`'s BottomSheet
  would put the forms behind `RNHostView` and out of Maestro's tree);
  `@expo/ui` where it is a drop-in. The view is a menu and device taste.
  Canvas: https://claude.ai/artifact/C99bC2asyDjQ9LXdV7PmLB, iOS B's tabs,
  A's "+" sheet and C's detail picked.
- **iOS Settings pages** (2026-10-08, #148) — one native stack in the
  modal, a page per Mac pane minus Agents. Rows are React Native drawn on
  the tokens, not `@expo/ui` SwiftUI (Nik's pick); the switches _are_
  `@expo/ui`'s, because React Native's `Switch` lays out at the pre-iOS 26
  size and drew off-centre; no header background (it hid the large
  title). Done sits on the root only. The mirror page is a summary with
  the unchanged editor sheet behind it (Nik's pick).
  Canvas: https://claude.ai/artifact/C99bC2asyDjQ9LXdV7PmLB, its "iOS
  Settings · Apple HIG navigation" row.
- **Settings File, not Advanced** (2026-10-10, #171) — the Mac's
  Advanced pane held only Export & import and the watched file, so it is
  now Settings File; iOS gets a page of that name and keeps Advanced for
  Diagnostics and PR Preview. One pane, not two: each half is too small
  alone and they explain each other. Rejected names: Export & Import (the
  watched file is neither), Transfer (hides the file's scripting use),
  Backup (no calendar data in it). The pane id is `file`, since
  `settings:open` takes letters only; the desktop's watched-file card is
  now "Linked file" so it does not repeat the pane title.
- **No General pane** (2026-10-13, #192) — General held four unrelated
  cards, so each is now found by its own name: Time Zones, AI Model and
  Screen Sharing are panes on the Mac (iOS has only Time Zones of the
  three), and the location cache moved under Advanced on both, which the
  Mac regains for it. "Screen Sharing", not "Privacy" (the OS's own pane
  is Privacy & Security) or "Screen Privacy": the options read "Screen
  Sharing: Hidden", and it is where someone looks before a call. A
  single-card pane drops the card's heading rather than repeat the title;
  a window remembered on `general` falls back to Accounts.
- **No large title in iOS Settings** (2026-10-23, #240) — Back to a
  Settings root tall enough to scroll (two accounts do it) froze iOS 26
  once the mirror editor sheet had been up: UIKit flipped the root
  between its large and small title on every layout pass, and
  react-native-screens kept asking for another pass. The root takes the
  pages' small title. Rejected: patching react-native-screens (no native
  patches; it moves with the SDK), padding the root out of the bad
  heights. A signed-out second fixture account makes CI's root scroll.
  Search keeps its large title (nothing pops to it).
- **Search** (2026-10-09, #152) — one rpc over what the views can show;
  a matching series is walked to one occurrence, not expanded (an hourly
  series would pass the expander's cap); matching is TypeScript, not SQL
  (LIKE folds neither accents nor non-ASCII case); one hit per series at
  its next occurrence; iOS uses the native `Stack.SearchBar`, so nothing
  native changed. Its two-year window and every-word substrings went
  with the text index (#407).
- **Search on a text index over the whole history** (2026-12-04, #407)
  — every stored event whatever its age (Apple's keep two years either
  side: EventKit answers only bounded reads) and every visible task, in
  a pure TypeScript index in memory, built on the first search after a
  change. A word meets a word's start, its inside from three letters,
  or one edit away (five letters, only when nothing else, said so); up
  to three best matches come first, the letters met marked. Rejected:
  SQLite FTS5 (a native op-sqlite build change on iOS moves the
  fingerprint, Apple events are never stored, no typo tolerance), the
  two-year window. Open: a large calendar measured on a phone.
- **Filters as tokens, suggested from the user's data** (2026-12-04,
  #407; replaces #186's sentence turns) — no model reads a search. While
  words are typed, rows offer the guests and places the index holds,
  calendars and lists by name, and the days the closed date vocabulary
  reads; one taken turns its words into a token, edited by hand as the
  chips were. Enter always searches. Rejected: a sentence read by
  Apple's model as a turn with Undo, Enter routed by cue words (353
  lines of word rules, a model on its way out, no bench), only the
  latest query shown (2026-11-05, gone with the turns).
- **A search's walk of a series stops at its answer** (2026-12-06, #411)
  — a matching series is walked from where its one occurrence is
  nearest (the end of days that ended, the start of days ahead, else
  now), span by span to the next occurrence the rule names: days years
  away cost what a search without days does (fifty daily series, 1.5 s
  → 12 ms). Rejected: skipping the forward walk for days that ended (it
  hides an occurrence still under way), spans that only grow (a counted
  monthly series is walked from its start on every call), taking the
  rule's "none" without an expansion. Open: that expansion makes an
  ended counted monthly series 1.4 times slower without days.
- **iOS account button** (2026-10-09, #157) — Settings opens from an
  account avatar at the top right, as Apple's and Google's apps do; the
  unsynced pill became its badge. Rejected: a Settings tab (the bar is
  full and tabs are navigation), an item in the view menu, a "…" menu
  holding only Settings, the system Settings app. Open: a Calendars sheet
  for showing and hiding calendars (the HIG's task-specific options),
  suggested, undecided.
- **Task checkboxes** (2026-10-09, #158) — drawn, not typed glyphs: one
  round box on both platforms (a circle because events are rounded
  rectangles), the Reminders list color as ring and fill, a done chip
  keeps its fill at full strength and only the title fades (the whole
  chip at 50 % hid the checked state). Designed on a canvas first,
  approved as drawn: https://claude.ai/artifact/6H211rgTzYssYk5kSYVQ8w.
- **Add flow** (2026-10-10, #167) — "+" opens the editor with the
  quick-add field on top and an Event | Task | Reminder control: the
  editor is the review step, so iOS's three surfaces for one intent and
  its direct-create path are gone, as is the desktop toolbar field (⌘K
  opens a new item). A phrase fills the form; Apply is not a required
  tap. **Reminder is a kind, not a list** — a list pick never changes the
  kind. Defaults follow the view (the Tasks tab's "+" opens an undated
  to-do in the filtered list, #164). The inline add fields went; the
  cost is one tap. The iOS control is drawn in RN so each segment can
  carry a test id.
- **Editor question footer** (2026-10-10) — the desktop editor's inline
  question (a lossy switch, move, conversion or delete) is a footer of
  the panel below the scrolling form, not the form's last row, so it is
  on screen whatever the scroll position; its text is capped at a few
  lines and scrolls on its own, so the answers stay in view at the
  smallest window. Not next to whatever asked (split between the panel
  and the forms, and still hidden when Save is), not a modal (the panel
  stays off the dialog stack). iOS needs nothing: its question is a
  native alert.
- **Experimental: mirrors and agents** (2026-10-09, #153) — a label in
  Settings, not a switch: both do nothing until set up, so a gate would
  guard nothing and switch off mirrors people run. Grouped under an
  "Experimental" heading, not badged; each pane says what that means.
- **Accessibility leftovers** (2026-10-09, #151) — notices stack in one
  column, failed write / discarded change / banner top to bottom (the
  banner holds the anchored edge because it stays until answered); the
  conflict banner is a labelled region, not an alertdialog and not a
  live region (its table would be re-read on every change), each parked
  change announced once; Dynamic Type is capped only where a box cannot
  grow (`BOX_FONT_SCALE`), everything else scales fully.

- **Mini month follows the view** (2026-10-10, #176)
  — the desktop mini month highlights the days on screen, not the focused
  day's Monday row (a rolled Wed–Tue week crosses two rows); a picked day
  leads the strip and is slid to, not jumped to its Monday week. Far picks
  slide the last two windows instead of every day between (a gapped strip
  would break the all-day spans and the range). Search results,
  notification taps and Today still jump; the month view highlights
  nothing. Codex review: a held press keeps the slide's columns, a second
  pick continues mid-slide.
- **iOS event notes** (2026-10-13) — the iOS event form gets the Notes
  field the desktop editor has had since #135, last in the form after
  notifications as there. The shared model already loaded and saved
  `description`; only the field was missing. A read-only calendar shows
  its notes uneditable and offers no empty field. Open: notes are the
  stored text, so a description written as HTML in Google's web UI shows
  its markup on both apps.
- **iOS detail follows its event** (2026-10-14, #207) — as the desktop
  inspector since #156: it shows the record as it is now, Edit and
  Convert seed from it, a gone event closes it, a failed read keeps it up.
  With no grid range it reads `findCurrentEvent`'s lookup as an atom
  (`currentEvent`, re-read on every events change), not a window plus a
  lookup. No Maestro step: nothing on iOS can change an event under an
  open sheet. Review: a failed Apple read or lost access answered no
  events, read as "deleted"; the lookup now asks `strictApple`. Open: an
  Apple event moved over a day away closes it (no lookup by id).
- **Place candidates** (2026-10-18, #225) — a free-text lookup takes only
  a MapKit match that resembles the text, and asks for the top five so a
  choice can be offered (`placeCandidates`, uncached); a region hint from
  the user's own events, else the primary time zone's city. Probed first
  (Vienna names): the natural-language search recovers "Fickelmüller",
  the completer does not; neither recovers a dictated "Cafe Zentral",
  which a Kölner Phonetik key over past places will (phase 2); "Room 4"
  got a pin in Weidling, "the office" a bar. Rejected: a location
  permission (the geo seam never prompts). The word rules that held a
  model's place to the phrase went with #307.
- **Place choices** (2026-10-18, #226) — a phrase's place is looked up
  when a turn sets it: the user's own past places first (a year of
  occurrences, matched by the text they were written as, MapKit's name,
  or sound — the dictated "Cafe Zentral" case MapKit cannot recover),
  then MapKit asked two ways (the search reads a misspelling, the
  completer knows a place's branches), hits that do not resemble the
  text last. The best resembling one is taken at once — its text replaces
  what was said and its pin is vouched, so Save sends the coordinates:
  Nik wants the top match applied, not asked for (2026-10-19). The
  others were chips under the field then; since #313 a real choice is a
  question with numbered rows, on a map since #334. Rejected: an
  "assumed" tint on the field; asking the model. Open: the typeahead's
  empty state as recent places.
- **Places nearby first** (2026-11-06, #299) — a dictated "Cafe Meek"
  (Kaffemik, Vienna) took a café in South Africa: a found place is taken
  only when it resembles the text and is within 150 km of a recent placed
  event or the zone's city, or the text says where it is; one far
  namesake stays on offer. Addresses are read as street and where-parts
  by commas and numbers. The typeahead fills in from MapKit's search when
  the completer runs short (20 a minute: MapKit throttles searches).
  Rejected: `regionPriority = .required` (nothing at all), asking the
  model to respell. Open: MapKit's structured city/region/country fields
  in place of the heuristics (a native change), exonyms.
- **A misheard place is looked for as its other readings, always**
  (2026-12-08, #430; first #324, only when the words took nothing) — a
  dictated place is searched as the recogniser's other readings have it
  (`readingsFor`) beside the words, whatever they find, every MapKit ask
  within 4 s of the lookup; what they find is offered first, or right
  after a place the words took, never taken unasked. Place bench, 123
  cases: offered 63 → 65, three right places second behind a wrong take,
  taken 34 both, two more questions; up to four more searches a turn.
  Rejected: a reading outranking the words' take (unmeasured), the
  completer for readings, a word list. Open: the readings for the model.
- **A dictated place is read in the user's other language too**
  (2026-11-23, #375) — a finished phrase is read again by the recogniser
  of the other language (the device's languages, its keyboards on iOS,
  its region's own), and the words it has where the place stood are
  searched after the recogniser's likeliest own; the phrase sent stays
  the first language's. A hit spelled a letter or two off such a reading
  counts. Place bench, Nik's forty English sentences: offered 2 → 20.
  Rejected: an own speech model for now, the second reading for the
  model. Open: names neither language has as a
  word, street addresses, an iPhone check.
- **No list of an area's place names** (2026-12-02, #394) — a dictated
  place the user has never been to, misheard, finds nothing. A spike
  (#389, closed unmerged) measured a list: OpenStreetMap's 95,452 names
  (Vienna's and three towns' venues, the region's town and village
  names), asked where the lookup took nothing and offered through
  MapKit, pass 62 of Nik's 104 recordings where the app as of #385
  passed 54 that day (2026-11-29), none broken. Nik decided against it:
  a file per region to build, host and license (ODbL) and a matcher that
  needs an index or native code on the phone, for eight phrases. MapKit
  may not be the list (`docs/platform-notes.md`). Open: todo.md.
- **No likeness score over the user's own places** (2026-12-04, #412)
  — the list spike's matcher scores how alike letters and Kölner keys
  are, where `rankPastPlaces` needs them equal ("Café Speer" → Café
  Sperl). Nik's 104 recordings, their 40 places as past events, its
  matches offered from 0.70 and taken from 0.90: with Parakeet listening
  for the calendar's places 63 pass where the app passes 62, none
  broken: below the five phrases set beforehand, so Nik dropped it
  (bench arm: `a8ca8b8a` on `todo/place-index`). Open: phones without
  Parakeet: Apple's recogniser alone passes 29 against 20, three of the
  nine by its matching on readings, which the app offers after a take
  (#430) but never takes.
- **Places on a map** (2026-11-16, #334) — "which place?" shows its
  places on one map, numbered like the rows; a pin takes its place. The map
  fits the places within 150 km of each other: pins that would cover
  each other stand on legs, a place farther off is an arrow on the edge
  (its row says how far), pins kept clear of it. A taken place shows on
  the card's own map. Pins are the apps' own, over a muted MapKit image of
  an exact rect (a native change; an older binary shows no map). Rejected:
  a map per place, swiped or in each row (canvas B, C); a live map in the
  card (its fit can't place legs). Open: miles, a full-height map on the Mac.
  Canvas: https://claude.ai/artifact/BjymaG3zqctm7nCAZBgK1w, A, A5, A6 picked.
- **A save closes only its own panel** (2026-10-21, #230) — a desktop
  editor's close (Cancel, or Save and Delete once the write answers)
  applies only while the panel still holds that editor's opening; the
  inspector's Delete only while the panel shows an event it took (core
  `deleteTakes`: a series' scope takes siblings), an editor opened on it
  meanwhile included. A late reply used to close whatever was opened
  since (EventKit can take hundreds of ms). Rejected: ignoring grid
  clicks while a write runs; dropping the close inside the shared editor
  models on unmount. Open: a reminder reopened during its own Delete
  stays up. iOS followed in #232.
- **iOS sheets close only their own** (2026-10-21, #232) — the iOS
  editor route closes on its write's reply only while the host's sheet
  still holds that opening (`closeEditor`), and the detail's Delete only
  a sheet showing an event it took (`closeDeleted` over `deleteTakes`,
  an editor Edit or Convert opened meanwhile included), as the desktop
  since #230. A half-height editor takes taps behind it, so a detail or
  a slot's editor opened while the write ran closed with its reply.
  Rejected, as on the desktop: ignoring taps behind the sheet while a
  write runs; dropping the close when the editor unmounts. Open: an
  item reopened during its own editor's Delete stays up, as there.
- **A share's thread waits for what is open** (2026-10-22, #237) — an
  iOS capture runs under a banner that blocks nothing, so the user can
  open an editor, a detail or Settings meanwhile; its thread replaced the
  sheet, an editor's unsaved input included. It now opens only once
  nothing is up. The desktop's capture dialog is modal. Rejected: waiting
  for an editor only (a detail tapped behind it never showed, Settings
  got the thread on top); offering the result from the banner (a step
  more when nothing is open); dropping it. Open: nothing says it waits.
- **Weekend shading** (2026-10-24, #246) — the weekend's days sit on the
  `weekend` token in the time grids, the all-day lane and Month on both
  apps; Settings › Calendar turns it off and picks the days (Sat+Sun by
  default), and both travel in the settings document. The days are the
  user's, not the region's: iOS has no region API here (no
  expo-localization, Hermes lacks `Intl.Locale`) and the app ignores the
  region elsewhere. Rejected: region detection (Electron's `getWeekInfo`
  alone would split the platforms). Open: find-time's "Weekends" and
  quick-add's "weekends" still mean Sat+Sun; Desktop dark mode's shade
  reads lighter than the grid but darker than the lane and Month.
- **Today's backlog folds, a long lane scrolls** (2026-10-24, #247) —
  two or more overdue or undated tasks on today fold into one chip per
  group ("⚠ 12 overdue", "11 no date") opening their list (a desktop
  popover whose rows drag out, an iOS page sheet), which keeps a ticked
  row struck through; a lone task stays a chip. Expanded, the lane stops
  at a third of the view and scrolls inside itself, cut halfway into the
  next chip; "less" became a chevron. Rejected: always folding, one chip
  for both groups, dropping the collapsed mode (its "+N more" names the
  day), a draggable divider. Open: the month cell still lists the
  backlog; late completions still add struck chips on today.
- **iOS Edit keeps the sheet** (2026-11-15, #332) — the detail lives in
  the editor's route, and Edit or Convert cross-fades it into the editor
  in place; Cancel goes back to the detail, Save and Delete close the
  sheet as on the Mac. The fade waits for the editor's layout: one
  started with the mount was over before its first frame. Rejected:
  stacking the editor's sheet on the detail's (two to close), a push
  inside the sheet (a drill-in, not an edit), Save back to the detail (a
  save under a new id closes it a moment later). Open: the birthday
  detail and a fold's list still hand over sheet to sheet.
- **One calendar under two accounts draws twice** (2026-11-16, #338) — the
  views key events by core `eventIdentity` (account, calendar, id; an
  occurrence by its series and slot), not `calendar:id`, which gave both
  blocks one account's copy. Rejected: a new `account:calendar:id`
  string (an edited occurrence would change key). Open: iOS has no e2e
  for it; its fixture signs in one Google account.
- **The Mac's editor closes once the grid holds its write** (2026-12-07,
  #417) — Save and Delete close the editor once the grid's events, to-dos
  and today's overdue to-dos are read again (a second at most), and hold
  the write until then; each close waits and ends on its own. Closing on
  the reply showed a moved event at its old time for a frame, where a
  click opened a new event. Every read drops its rows once unread
  (`reactive`): effect 4.1.4's `withReactivity` missed a write meanwhile.
  Rejected: a wait in the test; drafts drawn on after the close; keeping
  the 400 ms cache. Open: the iPhone's sheet still closes on the reply;
  the effect issue is not filed yet (todo.md).
- **The Mac's ‹ Today › sits on the right** (2026-12-11, #454) — the
  title stands alone on the left and the arrows sit beside the view
  switcher, as on iOS, so a title that changes width (July → August)
  never moves them from under the pointer. Nik picked it from four
  mock-ups. Rejected: arrows before the title (controls before what they
  act on), a title slot as wide as the widest title (a gap after short
  titles, a rule for narrow windows), a centered title (collides with
  the view switcher in a narrow window).
- **The month view is one scrolling list of weeks** (2026-12-11, #457)
  — on both apps; the title is the month of the third row's Thursday,
  the arrows align a month's first week (Today too, see #459), a picked
  day or new item on screen leaves it in place. The Mac's cells show what fits and
  "+N more" for the rest. Grouping asks the zone once per offset change
  (a month took Hermes 2.9 s). Rejected: a page per month, an endless
  list that re-anchors under a running scroll, CSS scroll snapping
  (Chromium re-snaps to a row it last snapped to). Open: the iPhone's
  header truncates the month's name.
- **The iPhone's month lists each day's items by title** (2026-12-12,
  #459) — in lines a week shares, so an event over several days is one
  bar; a week is 120 pt with five lines (four at larger text) and "+N"
  for the rest. Nik picked it from four mock-ups. Chips take no taps: a
  day opens its Day view. Today keeps today's week in view where the
  screen holds fewer weeks than the month has. Rejected: a day list
  under the grid, tiny day timelines, a grid that pulls open; a list
  per cell; chips as targets. Open: on a three-row list a day in a
  month's last week can rest below the fold; today's backlog is listed
  one by one.

## Invitees, contacts and birthdays

- **Attendees** — a replacement guest list on the draft; every write with
  guests sends `sendUpdates=all` — decided: always notify, never ask. The
  organizer chip is not removable.
- **Device contacts** — our own bridge over CNContactStore, not
  `node-mac-contacts` or `expo-contacts`; read-only, held in memory,
  never written to SQLite. The hardened runtime needs the Address Book
  entitlement on app and helper even without App Sandbox.
- **Google contacts** — cached, not live: saved contacts and "other
  contacts" with People sync tokens in a `contacts` table; existing
  accounts re-consent through "Add Google Account"; the People API, not
  the retired Contacts API.
- **Birthdays** (2026-09-12) — from People `birthdays` and
  `CNContactBirthdayKey`, merged per person by folded name + MM-DD, not
  from Google's Birthdays calendar (skipped: it would show everything
  twice and carries no year); their own table, since a person needs no
  email to have a birthday; a neutral chip with a fixed pink accent;
  Feb 29 renders on Feb 28; no cross-column spanning on the phone. Month
  views list events first (they carry the calendar's color), then
  birthdays, then tasks, as read-only summaries (2026-09-15).
- **Birthday reminders** (2026-09-12) — lead days + one delivery time in
  `device_settings`, the first preference that never syncs (SQLite via
  rpc, not a per-platform settings file: the consumer is a backend job in
  both hosts). Electron has no permission query, so the desktop asks by
  posting the banner — "show" means granted, "failed" denied, an
  unanswered prompt counts as granted.
- **Per-person overrides** (2026-10-04, #108) — a per-person list that
  inherits until touched (an empty list mutes; "Use defaults" removes the
  entry), keyed by name + month + day (`birthdayMergeKey`), not the merged
  record id, which changes when a source comes or goes and differs per
  device. Accepted: a rename drops the override. Travels in the settings
  document; an import joins by person and never removes one.
- **A time per reminder** (2026-10-24, #244) — each birthday reminder is a
  lead plus its own time, general and per person, one per lead; a lead
  added starts at the nearest one's time. Rejected: one default time plus
  per-lead exceptions (a hidden field once every lead has its own). Data
  and files in the old shape upgrade on read at the one time they had;
  the format kept version 1, so an older app reading a new file gets a
  schema error, not "update the app". iOS lists the reminders on the page
  itself (Add Reminder sheet, swipe to Delete): the pushed Remind Me page,
  opened from the Alerts lesson, landed in Settings' stack, whose separate
  editor never saw the change. `useSettingsEditor` yields once it lands.
- **Invitees from a phrase** (2026-10-17, #222) — only words that ask for
  an invitation invite; "with Sarah" never does, since an invite emails
  them. A name becomes a guest only when it means one contact, else the
  user picks or lets it go; the words' spelling wins ("Järg Möller" was
  returned for "Jörg Müller"). Rejected: a contacts tool for the model,
  taking the top-ranked contact. Open: pronouns ("invite her"), capture.
- **A guest's address in sight** (2026-11-16, #335; rows 2026-12-02, #393)
  — every list of guests (the inspector, the iOS detail, a read-only
  guest list) shows the name over its address in the secondary ink
  (`nameAndAddress`); a line of text (a chip, the Assistant's card, a
  joined list) reads "Anna Lee (anna@example.com)" (`nameWithAddress`),
  so the address a picked or said name stands for is in sight. An
  address alone, or a name that is only the address, reads once. The
  one-line summaries (a phrase's "invites Anna Lee", a version row) keep
  the name alone. Rejected: parentheses in rows (hard to scan beside a
  status), a tooltip only.
- **People met** (2026-12-04, #401) — both guest lookups add the people on
  a year of the user's own meetings, a meeting's organizer included, and
  rank a match by how often and how lately they met (the typeahead's two
  letters found the right person first 32 times of 78, against 1). Only
  meetings on calendars the user owns count. Rejected: inviting the most
  familiar person on its own (35 right, 5 wrong of 77), all history counted
  once per series. Deferred: remembering a pick, names from Gmail headers
  (a restricted scope). Open: Apple rooms suggested as people, agents'
  `search_contacts` stays on the address books.
- **A full name answers an open guest question** (2026-12-06, #413) — a
  later phrase that names one person closes every older question she
  answers: one that offered her (by any of her addresses), or whose name
  says her words whole, since the offer is cut to five and is empty where
  nothing was found. Before, only the same name said again closed it.
  Rejected: closing by the words alone (a full name nobody has would drop
  the question); a name that only begins the guest's ("Jo" for john@…).
  Open: one full name closes two questions one phrase asked ("invite Tom
  and Lee", then "Tom Lee"); a guest typed in the form closes none; a
  turn that only closes a question reads "no change".

## Google Tasks and Apple Reminders

- **Google Tasks sync** — `updatedMin` watermark with tombstones plus a
  daily full pass; a separate `GoogleTasksClient`; the `tasks` scope is
  gated per account by `tasksEnabled` from the granted scopes, so
  calendar-only tokens keep syncing; `due` is date-only end to end.
  Creates live under a temp `local-` id the push swaps everywhere; an
  edit folds into a create only while it is undispatched, else queues
  behind it so the retry's adopt check still matches (2026-09-10); a
  later edit of another field merges field by field (#111).
- **Apple Reminders** (2026-09) — EventKit through the existing Swift
  helper on macOS and a local Expo module on iOS, one shared Swift source;
  `expo-calendar` rejected (no priority, no all-day/timed distinction). A
  synthetic `apple-reminders` account with provider-dispatched mutations
  and no pending-op queue (EventKit is local); per-provider forms. SQLite
  holds the complete snapshot (no date window) refreshed by an id-list +
  delta protocol; `EKEventStoreChanged` is latency, the 90 s pass is
  correctness. Writes are EventKit-first and EventKit is the truth: a
  mirror write failing after the commit is logged, not raised (a retry
  would duplicate); Save sends only dirty fields; read-only lists open as
  viewers and EventKit stays the enforcement. Timed reminders draw as
  compact move-only blocks on a fixed 24-hour wall-clock column and never
  go through a time zone.
- **By-day repeat rules** (2026-09-20, #81) — weekly weekday sets and one
  monthly ordinal for reminders and events, Nik's pick over weekly-only or
  reminders-only after his "Weekends" reminder opened as "cannot edit".
  One `ByDay` type shared by the structured rule, `TaskRecurrence` and
  the editors; the wire stays minimal — weekdays are sent only once
  explicit, so an untouched Save never rewrites a rule Reminders.app
  stored and moving a date never pins the weekday; a monthly rule on a
  plain weekday stays unsupported (Reminders.app cannot create one;
  rewriting it as weekly would be a silent change).
- **Move a task between lists and providers** (2026-09-21, #82) — one
  `moveTask` rpc mirroring `moveEvent`: Apple → Apple is EventKit's
  in-place list change, every other route creates in the target and then
  deletes the source (a failure leaves a duplicate, never a lost task);
  the rpc carries the editor's draft, so a task can gain a time on its way
  into Reminders; the loss preview is pure core, no preview rpc. Google →
  Google is not a server move (`parent`/`position` do not follow; since
  #201 it is, see below, with a preview rpc). The
  fake Google API became an app fixture for both e2e suites — no HTTP
  mock server; it sits behind effect's HttpClient with a memory
  TokenStore.
- **Task moves keep the hierarchy** (2026-10-13, #201) — inside one
  Google account a move is Google's `tasks.move` (id kept, subtasks along,
  a queued `moveTask` op like the event `move`) instead of
  copy-then-delete, which deleted a parent's subtasks with it on Google.
  Other routes copy the subtasks too, nested on Google, as reminders of
  their own in Reminders; `previewMoveTask` names a subtask leaving its
  parent and subtasks Reminders flattens. Rejected: refusing to move a
  task with subtasks, and flattening them on Google.
- **A parent's delete names its subtasks** (2026-10-14, #203) — Google
  deletes a parent's subtasks with it, so a Google task delete takes them
  first, each a delete of its own (discarding one keeps the parent too);
  the question counts them (`previewDeleteTask`), as do the task → event
  preview (`previewTaskToEvent`, now the backend's) and an agent's
  `delete_task` summary. Rejected for a conversion: carrying them along —
  an event holds no subtasks, so "along" meant leaving them un-nested (a
  same-list `tasks.move`, unverified live, a new queue path) or folding
  them into the description, where they stop being tasks. Open: nothing
  un-nests a subtask in place (a move to another list does).
- **Subtasks drawn under their parent** (2026-10-14, #209) — core
  `nestSubtasks` nests each inbox section on both apps: a subtask under
  its parent when both are in the section, siblings in Google's
  `position` order, top-level rows in the section's own order. A subtask
  whose parent is in another section, completed or filtered out stays a
  row where its date puts it. Rejected: pulling it under the parent (a
  late subtask would hide under an undated one) and repeating the parent
  as a header.
- **Reorder and re-nest tasks** (2026-10-15, #210) — `reorderTask` queues
  a same-list `tasks.move` (`parent`/`previous`); the row shows a key
  between its new neighbours at once. Google renumbers siblings and bumps
  no `updated` (probed live), so the landed move reads the list's order
  back. Desktop: drag within the section (half an indent sideways nests
  or un-nests), ⌘]/⌘[; iOS: swipe right for Indent/Outdent, as Reminders.
  Top-level rows keep day/title order and no drop leaves its section (a
  date bucket of lists whose positions do not compare). Rejected: local
  renumbering, an iOS long-press drag (not drivable in Maestro). Open:
  top-level order by position, iOS subtask reorder.
- **Order made elsewhere** (2026-10-15, #211) — a poll reads a list's
  order when the list's own `updated`, already fetched every pass, moved
  since the last read: probed live, every insert, delete, completion and
  move bumps it, a title or notes edit does not, and no task's `updated`
  moves. Nothing on an idle poll, one order-only listing otherwise; a full
  pass reuses its own. A landed create sorts first at once, as Google put
  it. Rejected: a read-back after each create (this device only), an order
  listing every poll or every Nth (a request per list per poll), a shorter
  full pass.
- **Moves made elsewhere** (2026-10-15, #217) — another device's move to
  another list sends the source no tombstone, but bumps its `updated`: the
  order read then names every live task, so a synced row it no longer
  names goes, subtasks with it (probed live: their `updated` moves too, so
  the destination's pull brings them). Pending rows stay; the pass holds
  the drain. A paged listing is no snapshot, so rows go only while the
  list's `updated` reads as before the pass (one tasklists.list more).
  Rejected: a `tasks.get` per vanished row, a full pass of the list when
  one vanishes. Open: the full pass's `deleteStale` trusts its paging.
- **Convert events ↔ tasks** (2026-09-28, #93) — the same copy-then-delete
  through a shared `crossStore` ordering. The confirmation asks only when
  a set field has no home on the other side: the end time never counts, a
  link finds a home; only a chosen time counts (the editor's default hour
  is neither carried nor asked about); a recurring event converts as its
  whole series (one occurrence alone since #288, below).
- **Back to "No due date"** (2026-10-13, #198) — `updateTask` takes
  `dueDate: null` on both providers and the editor offers "No due date"
  on existing tasks. A Google op carries `taskDue: null` behind a
  `task_due_cleared` column (a `''` sentinel in `task_due` rejected).
  A repeating reminder's rule goes with its day and Repeat hides while
  undated, as in Reminders.app — rejected: a save error asking to set
  Repeat to Never first; a rule the form cannot show keeps its day.
  Relative alerts stay on an undated reminder; moving an undated task
  to another list still asks for a day (todo.md).
- **Access lag after Allow** (2026-10-22, #236) — iOS can report a just-
  granted Reminders or Calendar prompt as notDetermined for seconds, and
  the Swift bridges refuse every read and write on that status, so the
  pass Connect starts flagged the new account "Access off". A refusal
  citing notDetermined after this process's granted prompt is now one
  failed call (a request error), never lost access; `bridgeMessage` drops
  the throw site Expo appends, which hid every iOS refusal's status.
  Rejected: relaxing the bridge's check (a store without access answers
  with no calendars, and an empty snapshot wipes the mirror). Open: lists
  wait for the next pass if the lag outlasts the first one.
- **Convert one occurrence** (2026-11-05, #288) — Convert on a series at
  "This event" takes that occurrence alone: the call names it by its slot
  beside the master id and deletes it with the instance delete, so the
  series skips the slot and keeps its rule. The task form keeps the scope
  its fields were carried for; Save converts that. Rejected: a
  `calendar.event` bridge method for the Apple read (a native change for
  one lookup — a ranged read reaching as far as the bridge's own does),
  the occurrence's own id as the source (Apple has none). Open: "This and
  following" does not convert (the cut plus a rule of its own for the
  rest). The delete by slot of an Apple occurrence moved over 31 days,
  open here, is #289 (Apple Calendar).
- **A lost task create and a delete** (2026-11-16, #338) — deleting a task
  whose create was sent keeps that create, the delete waiting on its temp
  id; the retry adopts what landed (reading every page) or, finding
  nothing, inserts nothing. The stamp is set only while the create is
  queued; for a delete only a task Google made open within two minutes
  of it, that no row here holds, is adopted (never the user's twin).
  Rejected: sending the create again, then the delete (a task made only
  to be removed). Open: a landed copy a pull already brought in stays.
- **Due as one control** (2026-12-08, #422) — the desktop task forms set
  the due row with a segmented None · Date · Date & time (None · Date on
  a Google task) and draw only that mode's fields; None stays offered
  while the task has no day, even where the day cannot be cleared.
  Rejected: a checkbox gating a disabled time field (read as off), a
  dashed "Add time" slot with an ✕ per field (None hidden in the ✕),
  switch rows (tallest) and a summary field with a popover (values behind
  a click). Open: iOS keeps its native switch row.

## Apple Calendar

- **Calendars mirrored, events read through** (2026-09-19, #78) — a third
  EventKit seam under one synthetic `apple-calendar` account. No local
  rows and no window: EventKit already is a local database and expands
  series itself — Nik wanted neither a rolling window nor drift from
  Calendar.app, and the backend rpc stays the one query surface for
  search and agents. Birthdays and sources named like a connected Google
  account are skipped. EventKit-first writes with scopes mapped to spans;
  guests and RSVP are Google-only, hidden in the editor and rejected by
  the mutation layer. Moves take the whole series: a server `events.move`
  inside one Google account, EventKit's own calendar change between Apple
  calendars, otherwise copy-then-delete that drops guests and modified
  occurrences after a confirmation (`previewMove`).
- **Invitees on Apple events** (2026-10-13, #189, desktop) — the field stays in
  sight, disabled, with a note and "Open Calendar", instead of vanishing:
  a missing field read as a bug. Rejected: writing attendees through
  private EventKit API (fragile, no reliable invitation) and AppleScript
  (attendees are read-only there too). The button opens Calendar.app, not
  the event (an invitation's opens the event since #461). Open: the same
  on iOS.
- **A delete by slot never takes a miss for "already gone"** (2026-11-05,
  #289) — EventKit keeps an occurrence moved any distance (probed on the
  simulator), the bridge finds it 31 days around its slot, and the delete
  read the miss as done: success with the event still drawn, "done" from
  the agent gateway. `deleteRecurring` reads first, as far as the delete
  looks, and refuses a miss; the gateway resolves no further. Rejected: a
  wider bridge lookup (a native build; a miss stays ambiguous once the
  occurrence was detached elsewhere), a second wide read to tell gone from
  out of reach.
- **One identity per Apple series** (2026-11-05, #292) — EventKit names an
  occurrence changed on its own `<series id>/RID=<n>`; the app took that
  for a series id, so "All events" from one wrote only it, search listed
  it twice, and its guests did not gate an agent's series write. A
  TypeScript layer under both clients names every occurrence by series
  and slot and writes a changed one by its own id, at any distance: #289's
  open point. Rejected: the Swift bridge (EventKit offers it no better
  lookup; a native build, no unit tests), computing the id from the slot
  (`<n>` goes out of date). Open: one moved over 31 days whose id is out
  of date stays "not found"; iCloud and Exchange sources are not probed.

## AI

- **The microphone shows what it hears: a halo, a stop square, "no
  sound"** (2026-12-09, #435) — listening, the red disc carries a stop
  square and two rings that swell with the level, which comes through
  the speech seam beside the words (the Mac measures its worklet's
  samples, the iPhone each tapped buffer: a native event). No signal at
  all for 3 s (under −120 dBFS, counted only between levels) says "No
  sound is arriving". Rejected: a ring that pulses by itself, a waveform
  bar and a tide along the sheet (the canvas's other two), a second
  audio tap, a quiet-room threshold. Open: the level under Voice
  Isolation on a phone; the iPhone's event has not run on a device.
- **Capture reads a text in pieces, every slot an event** (2026-12-10,
  #443) — a text past 4,000 characters or ten rows is cut where a row
  starts (a time or a range of hours, a dated short line, a day heading,
  "Day 2") into pieces of ten rows and 1,500 characters; a later piece
  carries the text's first lines, the last dated heading and the room
  under it. One call a piece, 16 events an answer, 60 a capture. Every
  listed slot is an event and ends at the next one (Nik, 2026-12-09); a
  full answer or an unread piece says events may be missing. Rejected:
  one call over the whole text (v6 found 3 of 28 sessions), windows
  with a merge. Open: to-dos and repeats from a capture.
- **Model v7: schedules, the coming two weeks, unlisted names**
  (2026-12-10, #443) — 25,167 rows (540 schedules in 1,624 pieces,
  unlisted calendars and lists, the recognisers' writing, find a time
  over two weeks); the adapter of 13,000 by held-back agreement. Both at
  `4b92cfce`: capture finds 302 of 310 events (v6 213), find a time 141
  of 149 without the word rules (131); phrases 502 of 546 (508) and Ask
  104 of 111 (108), within chance. Nik chose to publish it (2026-12-10).
  Rejected: the last adapter (1,144 to 1,148). Open: a name said in the
  other language, long phrases' guests and reminders, bookings' parts.
- **Capture reads an image as text first, measured** (2026-12-08,
  #424) — Vision's reading goes to the model, not the image: on v6 with
  Qwen3.5 0.8B's own vision tower, 22 drawn images read 17 right through
  Vision, 10 as the image alone and 12 as both. The image helped only
  where the layout carries the meaning and misread German most, at four
  times the prompt and a 205 MB projector. Rejected: the image instead
  of the text or beside it; real screenshots as cases (people's data).
  Open: real photos, a training round on images (blind image cases
  first), the iPhone.
- **Capture on the Assistant's model only, over several days**
  (2026-12-08, #421) — a pasted, shared or recognised text is a fourth
  job of the app's own model: events written as the draft job writes
  them (a last day too) and read by its code. Without the model capture
  offers the download (Nik, 2026-12-07). Readings (Nik): a deadline for
  the person and one proposed time are events, a date set for others
  and a choice nobody picked are not; a meeting's link and the writer's
  own place are no place. Rejected: Apple's or a served model as
  fallback. Open: to-dos and repeats.
- **Capture trusts a year only where the text writes it with that date**
  (2026-12-08, #426) — a whole date the model writes keeps its year when
  the year stands on its line with that date (its day before it or in
  its word, its day and month in numbers) or with no day beside it ("Pi
  day 2026"); else a date more than 30 days back moves a year on. A
  mail's sent line ("7 December 2026") put a January kickoff in the past
  (the capture image bench). Training labels write a day whole by the
  same rule. Rejected: header words or month names (word lists). Open: a
  day further than two words from its year ("7 de diciembre de 2026"), a
  month-name heading.
- **Model v6: capture, a stretch from the entry, the copy that waits**
  (2026-12-08, #421) — one run on 22,471 rows (`chunked_lora.py`: rows
  of 2,048 tokens fit, 4.5 h), the adapter of 16,000 by held-back
  agreement (level with the last, which looped once). A later turn's
  stretch is written `draft+2w` or `+2w` and worked out by code, a fixed
  holiday by name `MM-DD`. On v5's day: 497 of 529 cases (471), find a
  time 136 of 140, Ask 108 of 111, capture 56 of 78 (the teacher 73).
  Nik chose to publish it (2026-12-08); v5's hold (`worksOutDay`) stays.
  Rejected: mlx-lm's loop (2,048-token rows need over 48 GB). Open:
  capture's posters, several events and images; the iPhone's time.
- **What can be said, shown where it is said** (2026-12-07, #418) — a new
  item's empty Assistant offers three examples and "What can I say?", a
  guide in the conversation's place: the calendar and list names the
  prompt is given, examples by kind, Ask and three tips. Every example is
  an open bench case's words that the shipped model passed (Nik: none
  written for the guide); a new release checks them again. Rejected: an
  onboarding step, a tip under the card, a Help menu entry, a Rename
  button (Nik picked the guide alone), the user's own names put into an
  example (words never measured). Open: English only; no link on a
  saved item. Canvas: https://claude.ai/artifact/LceY4eKp14yj6rpxSZxb5c
- **A calendar or a list said in words: the prompt lists the names, the
  model writes one, code looks it up** (2026-12-07, #416) — the draft
  job's prompt lists the calendars that can be written and the lists on
  offer (the first twelve, a line only with two names or more; without
  them it is v4's to the byte), and the answer names one only when this
  turn says it. A list in a first phrase makes a to-do; later the
  draft's kind stands. Words refuse a move that would drop a reminder's
  fields or a stored event's guests, where a hand edit asks. Rejected:
  finding a name in the words (a word list); asking the switch's
  question from a turn.
- **Ask acts by words on one entry: another like it, or a change to
  it** (2026-12-07, #416) — a follow-up is answered `{"act":"new"}` or
  `{"act":"change"}`; code picks the entry (the answer's only row, the
  first for a last or next one), reads it from the store again and
  opens the editor, where the words are the first said to it. A copy
  waits on today with the title, times, place and calendar or list, and
  nothing is written before Save. Rejected: deleting or marking done by
  words (they stay taps, Nik 2026-12-05). Open: guests on a copy.
- **Model v5, published with two weak spots; a day the model works out
  in a later turn is held** (2026-12-07, #416) — one run from the base
  model on 19,002 rows, the last adapter by held-back agreement. It
  reads 466 of 509 bench cases (v4 442), 106 of 111 questions and
  titles every find-a-time sentence rightly, but 403 of the 436 older
  cases (v4 410), and a stretch of time said after the first phrase
  comes back as a wrong whole date. Nik chose to publish it; the app
  holds such an answer (a whole date past the days shown, its year
  unsaid) and asks for a date, a holiday said by its name with them.
  Rejected: reading the stretch by rule (a word list); letting it land.
- **Ask your calendar on the Assistant's model; code writes the answer**
  (2026-12-04, #407) — a question is a job of the app's own model
  ("Calendar question as JSON."): a short plan (words, a calendar or
  list, events or to-dos, the days as said; latest, next, count or list)
  that code holds to the words, runs over the search index and answers in
  its own sentence, so no number or date is the model's. The user picks
  Ask (its row, ⌘↩), no words route to it; on the Mac a mode of the
  search panel, not a `PanelState` kind. The Search lesson became Ask
  (id kept), answered by its demo until the model is here. Rejected:
  Apple's model, an Undo.
- **A question's plan copies the words; code reads them** (2026-12-04,
  #407) — the model copies the words that say when (`when`, or `from`
  and `to`) and the search's date reader reads them, so the prompt shows
  no days and no today. Names and places are `words`; a calendar or list
  is looked up by name, compounds in mind ("Einkaufsliste" finds
  "Einkauf"). Days it cannot read whole, a word not said or a calendar
  none is called fail the question rather than widen it; a word meets
  only its strongest match, a near spelling only the one it names.
  Rejected: a "Days:" line, `people` and `place` fields, past offsets.
- **Model v4: Ask and the German edits, published with a find-a-time
  title slip** (2026-12-05, #407) — v4 learnt the ask job and the 816
  German edit threads v3 lacked, in one run from the base model, its
  adapter picked by held-back agreement (12,000 of 12,867). It reads 410
  of 436 bench cases (v3 407) and 83 of 86 questions, but titles five
  find-a-time sentences that name nothing to plan with the window's
  words (111 of 124 with the word rules, v3 116). Nik chose to publish
  it; v5's data fixed the titles. Rejected: a rule that drops such a
  title (a word list); another adapter (all write it).
- **Model v3: three teacher answers a turn, a last day as said, the
  prompt tied to its release** (2026-12-03, #395) — the teacher is not
  the same run to run (24% of turns had more than one reading), so a
  turn's label is the answer of three that the others agree with most,
  part by part. A last day is written as it was said ("09", "03-14",
  "+2d"), and the tuned prompt shows a draft's last day: a prompt names
  the release trained on it, and a test holds the manifest to that
  name. v3 reads 407 of 436 bench cases (v2 360). Rejected: one answer a
  turn; parts merged across answers; a rule for an hour said without a
  part of the day, which v3 still reads both ways (todo.md).
- **The labelling conventions, and a last day in the answer**
  (2026-12-01, #390) — the teacher and the bench read five things
  differently, so a model trained on the one failed the other. Nik
  decided: a destination stays in the title and is no place; a to-do's
  place stays in its title; days said as a span are a draft of several
  days; something to do at a place at a clock time is an event there
  unless said as a to-do; what is done at a place (a hike up a hill)
  happens there. The teacher's prompt states them; an answer writes its
  last day (`endDate`, at its word).
  Rejected: a repeated last day as no news. Open: todo.md.
- **The way from a recording to a draft is measured** (2026-11-26, #385) —
  nothing said which step loses a dictated phrase: the model bench read
  written phrases, the place bench stored readings. Nik's 104 recordings
  are model-bench cases (`voice`), heard through the helper's listening
  as the app hears a phrase (Parakeet with the address book's names
  too), read by the model, their place asked of MapKit. English phone,
  v2: 50 pass with Parakeet (48 lost to the hearing, 6 after it; 97 as
  written), 13 with Apple alone. Rejected: a bench of its own, MapKit
  in every run, each clip heard in its own language. Open: real rooms,
  unscripted speech, where a phrase ends; todo.md has what the runs found.
- **Keep Assistant Sessions: real threads, kept on the device** (2026-11-26,
  #386) — off unless switched on (iOS Settings › Advanced › Diagnostics, Mac
  › AI Model): one record per thread, made by the shared thread hook as its
  editor closes, the last 200 as JSON lines; Export, Delete All. Real phrases
  can only come from use (Nik records no unscripted ones); an export becomes
  a `phone` case through `sessionsReport.ts`, names replaced by hand.
  Rejected: audio (a `SpeechBridge.swift` change, an EAS build, far more
  storage), records per turn, one logger per app. Open: threads begun from a
  saved item or a capture cannot become cases yet.
- **Words that change nothing are answered, not a version** (2026-11-16,
  #336) — a phrase that leaves every draft as it was (no field shown, no
  question, no day for an undated to-do, no slots of its own, an assumed
  time still assumed) makes no step: its words stay after the step they
  followed, answered "Nothing changed." (with a limit it met). Dictated
  ones try the recogniser's other readings after the answer, three at most,
  and offer two that would change something; said only when tapped.
  Canvas direction A with E. Rejected: a note at the bar (B), the version
  answering again (C), the card answering (D), naming the field ("already
  at 13:00": the answer says only the day). Open: readings for an
  unreadable phrase.
- **Dictation's two languages can be picked** (2026-11-23, #376) —
  Settings › Dictation on both apps: Language (Automatic, the device's,
  as before, or one of the recogniser's) and Second Language (Automatic,
  #375's rule, as before; Off; or one), so a phone kept in English can
  dictate in German. Kept on the device, like the noise switch. Rejected:
  in the settings file (a device's languages are its own), the second
  language among the first's variants. Open: releasing a language no
  longer picked (an app holds five at a time).
- **Dictation reduces background noise by default, on a page of its own**
  (2026-11-15, #325) — Settings › Dictation: Reduce Background Noise, on
  unless turned off (AVAudioEngine's voice processing; on the Mac
  Chromium's, its default all along), the iPhone's Mic Mode (shown; chosen
  in Control Center while dictating, the only time iOS offers it) and the
  languages (#376). Kept on the device. Evidence: one phone in real
  rooms. Rejected: off by default (only the iPhone lacked it); a switch in
  Advanced; a Mic Mode picker in Settings (may offer nothing with the
  microphone off). Open: todo.md, "Dictation follow-ups".
- **Dictation ends on its words, and shows them** (2026-11-14, #322) —
  each phrase streams, as it is recorded, into one speech session
  (`SpeechBridge.swift`, shared by the Mac helper and the new iOS module
  `solunivo-speech`): DictationTranscriber and SpeechTranscriber write its
  words as it is said, shown in the thread's pending line, and
  `listenForPhrase` sends it when the quick recogniser's words have stood
  still for 900 ms (the accurate one's for 1,200 ms while it has heard
  more). The text sent is the phrase read once more, whole, by plain
  SpeechTranscriber (the recogniser and the accuracy phrases always
  had), alternatives kept. Measured on synthetic phrases (eight macOS
  voices' phrases mixed with noise at set ratios, streamed at the
  microphone's pace on the Mac, then through the built helper): the
  loudness rule ended 8 of 8 phrases in quiet and with steady noise or a
  crowd 10 dB under the voice, 0 of 8 at 3 dB under it (never heard, so
  never sent); the words rule ended 8 of 8 in all five rooms, 1.0–2.5 s
  after the last word, the final reading taking about 0.1 s. A person
  talking nearby is not solved: 2–4 of 8, their words count too. iOS
  drops expo-audio and the temp file; Settings › Advanced › Voice
  Processing records through AVAudioEngine's voice processing, off by
  default, to compare on a phone (on by default since #325). Rejected: loudness as the judge; the
  live recognisers' words as the text sent (the quick one mishears more
  in noise: 59% of the words wrong in a loud crowd against 30%); native
  capture on the Mac (a new permission prompt, and the e2e fixture
  lost); vocabulary hints (only DictationTranscriber takes
  `contextualStrings` — names kept 6 → 9 of 14 in quiet — and its words
  are not the ones sent); Siri (no API for its recognizer in an app's
  own screen). Open: todo.md, "Dictation follow-ups".
- **The Assistant's own model, on both apps** (2026-11-13, #307) — a
  Qwen3.5 0.8B trained on the tuned prompt reads the Assistant's phrases,
  run by llama.cpp (llama.rn on the iPhone; on the Mac a bundled static
  `llama-server` on a UNIX socket) and downloaded once from GitHub after
  asking, the iPhone over Wi-Fi only unless allowed (App Review 4.2.3).
  Data from DeepSeek V4 (MIT, distillation allowed); Anthropic forbids
  training on Claude's outputs. The Assistant's phrase rules went (#182,
  #248, #302, #303 and three more) bar one day check; `grounding.ts`
  stays for Apple's model, finder routing and `extras.ts`. Rejected: the
  rules over Apple's model, llama.cpp in the helper, node-llama-cpp. Open: todo.md.
- **A to-do's alerts from the Assistant** (2026-11-13, #315) — "remind me
  to call the bank tomorrow at 9, 10 minutes before" gives the to-do an
  alert: the model wrote it, the thread dropped it. A to-do's
  notifications are its Reminders alerts, shown to the model as minutes
  before the due time (never a calendar's default); the picker names one
  its presets lack. Like the time, kept only on a Reminders list: a turn
  adding one on a Google list is refused, the card shows none. Rejected:
  the nearest preset (not what was said), moving the to-do to Reminders.
  Open: a to-do's repeat from the Assistant (todo.md).
- **A finder bench** (2026-11-13, #316) — find a time had no measure. 40
  cases state what a person means (length, window by name, weekdays,
  bounds, what for); the app's finder prompt on each model, read with the
  word rules (`grounding.ts`) and without, window and weekdays scored as
  the dates searched. Baseline: Apple's model as the app asks it 12/40
  with the rules (an empty answer scores 8), 0/40 without, 13 unanswered
  (10 ran out of context, about 170 s each); every field required 20/40;
  DeepSeek V4 Flash 39/40 either way. Rejected: scoring the slots found
  (they depend on a calendar), window and weekdays apart.
- **The editor's two views: Assistant and Form** (2026-11-12, #308) —
  the assistant is its own view, a conversation whose answers are the
  item as a card with what changed marked, and the form a second view of
  the same draft that needs no model. One history of steps under both (a
  phrase, an edit by hand, a pick): an older step is looked at, "Use
  this" keeps it. Saved items too; Save sends what differs by value. The
  iPhone sheet is full height, mic first. Reverses the header thread
  (#190, #191), the fleeting flash for a lasting mark, #188's half sheet
  and drafts behind it. Rejected: read-back, tracked changes, editing on
  the calendar. Open: the follow-ups in todo.md.
- **The form rises out of the card; one question at a time** (2026-11-13,
  #313) — switching views, the form's title starts on the newest card's
  and rides up (Web Animations on the Mac; one shared value on the
  iPhone, whose bar and pills share one capsule that changes its word);
  a tap back turns it round, Reduce Motion crossfades. A question is a
  real choice (two places, a name's contacts), numbered among those the
  phrase brought, with Skip. Type is a capsule like Form. Rejected: View
  Transitions, a sideways slide, every value travelling, chips, dots.
  Open: haptics, answering by voice (todo.md).
- **The form holds a step from the moment it shows** (2026-11-15, #329)
  — the form took a step in from a passive effect, a task after a turn's
  commit: "1 of 1" showed with the title a step behind and Undo still
  locked, and an Undo's agreed only because the day it reveals (a store
  write) pulled the form into one render; the e2e caught both under load.
  The take-in is a layout effect, and a to-do's own fields land with its
  item. Rejected: a wait in the spec (it hides the race), drawing the
  step control from the form's last step (a second copy of the thread).
  Open: a kind switch that asks nothing still lands a task later.
- **⌘Z and ⇧⌘Z step through the editor's steps on the Mac** (2026-12-04,
  #406) — as the footer's arrows do, from either view, unless the focused
  field holds what was typed into it since the focus came (Edit › Undo
  then undoes that typing), a dialog is open or the editor has no steps;
  a key the editor takes is stopped, so the stock Edit menu roles never
  run it twice. Rejected: every text field keeping ⌘Z (Chromium's undo is
  the page's: ⌘Z in an untouched title undid typing elsewhere), a custom
  Edit › Undo asking the window (an IPC hop per text undo, out of the
  e2e's reach). Open: ⌘Z can step while the menu could still undo or redo
  a field's text (an Undo through its first text, a step taken between).
- **Create with AI runs a demo until the model is here** (2026-11-13,
  #319) — nothing asks for the model at launch; the Create lesson says
  what the Assistant is and offers the download, the card's row shows its
  progress. Meanwhile the lesson runs the real editor over v1's recorded
  answers to its phrase and one change ("at 1 instead"); an iPhone that
  cannot run the model gets the demo, then the Form. Rejected: a setup
  step for the download, the lesson moved into the setup, a scripted
  animation, a Form lesson. Open: how a new model version reaches
  someone who had the last one (todo.md).
  Canvas: https://claude.ai/artifact/B2YsKc69MLbwGX8dNrNAYT, A picked.
- **Model v2: one model for the Assistant and find a time** (2026-11-14,
  #321) — one training run, one 834 MB release; the prompt's first line
  names the job ("Free time as JSON."). Times are written as said
  ("+30m", "45m") and a date only where a day was said, so code does the
  arithmetic and `statesDay` went; "no reminder" clears the default.
  Bench: Assistant 60/72 (v1 59), find a time 36/40 without word rules
  (Apple's model 12/40). A new version is an Update in the notice, never
  fetched unasked. Rejected: two models (two downloads, one loaded),
  adapters per job (the fallback), the lowest-loss checkpoint (a tie; it
  read "at 1" as 13:30), auto-update. Open: todo.md.
- **A larger model bench with a blind third** (2026-11-15, #327) — 72
  cases could not say whether a model version is better: v1 to v2 was 8
  fixed and 7 broke. Now 305 Assistant cases and 124 find-a-time
  sentences, every third new one blind (counted, never named), a score
  per tag, an exact sign test on the cases that flipped, and a run can
  name its day. v1 to v2 is 237 to 263 with 40 fixed and 14 broke (p =
  0.001). Rejected: phrases from real use only (too slow to steer v3;
  they join as they come, tagged `phone`), a held-out folder outside the
  repo (not reproducible). Open: recordings for the new cases.
- **On-device models only** — no data leaves the device, no API keys, no
  per-request cost, works offline; this matches the app's posture. Apple's
  ~3B Foundation Models handle extraction and classification, not
  multi-step reasoning, so **the model parses intent, deterministic code
  does the work** — which keeps the valuable logic in `packages/*`,
  unit-testable with a fake provider. iOS through `@react-native-ai/apple`,
  desktop through a Swift helper over stdio (Foundation Models is
  Swift-only); the renderer owns the microphone. The Assistant has read
  with the app's own model since #307, on the device as well.
- **Quick add, find a time, dictation** — one shared parser and a
  prefilled-editor hand-off, never an auto-save; find-a-time parses only
  the constraint sentence and a pure solver does the rest, chronological
  ranking v1; dictation availability is decided by attempting `prepare()`
  (the readiness flag is false until assets exist). The simulator has no
  speech assets.
- **Find a time is the event form's tool** (2026-10-10) — not a mode of
  the quick-add field: the two shared a field and a title and nothing
  else (different prompts, a calendar read and a solver only on one side,
  results of different shapes). Presets over the pure solver beside the
  date and times, the slots as buttons; it works without a model, and a
  phrase fills the same presets. What the save itself will move is not
  its own busy time; too busy is the safe side. Rejected: one prompt for
  both (tuned apart; one model since #321, still two prompts). Open:
  timed reminders do not count as busy, guests' free/busy is not fetched.
  Mechanism: `docs/architecture.md` → Platform seams, "Find a time".
- **The bench's `plain` arm** (2026-11-11, #306) — one prompt that states
  the conventions and asks for the whole draft, no code reading the words:
  what a capable general model does on its own, and the arm the training
  data's teacher answers. It was measured beside the app's phrase rules
  (their arms, `app` and `raw`, went with #307): through the rules a 1.7B
  model and Opus alike scored 53–62 of 70; without them Claude 65–66, a
  phone-size model 26 at most. Rejected: a plain prompt tuned per model.
- **A served model beside Apple's** (2026-10-12, #184)
  — the desktop can answer `generateJson` from a model served over HTTP
  on this Mac: Ollama through its own API (the schema as `format`,
  grammar-constrained like the helper's guided generation; `num_ctx` per
  call since Ollama's default context is small; `keep_alive` so a
  thread's turns do not reload the model) or any OpenAI-compatible
  endpoint; picked in Settings › AI Model, with a Test that lists the
  server's models. The choice, endpoint and model name are device-local
  (`userData/model-provider.json`, never the settings document); a key is
  safeStorage ciphertext only. Rejected: the provider in the renderer
  (the CSP and the window-level rule keep HTTP in main), Ollama-only (the
  OpenAI shape is free), an iOS endpoint over the LAN (another privacy
  posture; left out). The bench runs a phrase set through the models side
  by side — the evidence a Gemma download on iOS would need. Open: a
  per-model context from `/api/show`.
- **A served model thinks only to find a time** (2026-12-04, #405,
  #408) — both routes ask for every field (the strict schema) and send
  `think: false` / `reasoning_effort: "none"`, but for find a time's
  sentences. Gemma 4 E2B: capture 1.5 s a text, not 10, with its times
  over Ollama's API (15 of 15 events, 3 before); on the bench's plain
  arm, phrases 116 of 436, not 106, at 2.3 s a turn, not 11, though it
  fills more fields nobody said; find a time 70 of 124 at 12.5 s with
  thinking, 38 at 1.4 s without (an empty answer scores 33). Rejected:
  thinking for all (capture gains nothing at 7× the time).
- **A page that measures an open model on the iPhone** (2026-11-11, #307; it now measures the tuned models only)
  — the development variant can load a GGUF model into the app (llama.rn,
  compiled from the sources its npm package ships, linked into that variant
  alone) and run the bench's first phrases through quick-add (Settings ›
  Advanced › Model Spike); the Mac scores its report (`phoneReport.ts`).
  On an iPhone 16 LFM3 gets 61 of 70 first phrases at 3.6 s a phrase,
  Apple's own 55 at 1.6 s with six that never answer (60 s limit); an app
  may hold 3.5 GB, so Gemma 4 E2B (4 GB) does not load. Rejected: the
  package's prebuilt binary, a memory entitlement, scoring on the phone.
  Open: Apple's six hung calls, the prompt read again on every call.
- **A person's name replaces what Parakeet heard only when spelt 0.65
  alike** (2026-11-27, #385) — the list turned a first name said alone
  and the next word into a full name ("Sarah morgen" → Sarah Novak), six
  of 104 recordings lost. Each person's term carries 0.65; places keep
  FluidAudio's floor. 51 → 55 of 104, 57 → 61 with places listed.
  Rejected: another list (13–16 new wrong ones); one 0.65 for all (lost
  more right place readings than wrong ones, ignored by the spotter pass
  for ten names or fewer); a JS check (rules grown on made-up cases).
  Open: listed places' own wrong replacements ("Lunch" → "Munich").
- **Dictation reads each phrase with Parakeet** (2026-11-24, #378) — once
  downloaded (the Create lesson's Download Models, Settings › Dictation) and
  on (from the start), moondream's Parakeet Ultra reads the finished phrase
  with the user's people and places as its vocabulary, on iOS and the Mac;
  Apple's recogniser still shows the words live, ends the phrase and goes
  to the place lookup. Measured on an iPhone 16 (Speech Spike page): with
  the clips' names 7–16 % of words wrong against Apple's 16–30 %, 770 MB.
  Rejected: Parakeet only as a place reading (the names never reach the
  Assistant), v3 (worse turns), Redux. Open: a real list's wrong
  replacements ("nach acht" → "Naschmarkt" with every place listed).
- **The lesson and Settings say the Assistant stays on the device**
  (2026-11-24, #380) — the Create lesson's note is the promise (only models
  on the device, never an AI in the cloud) and the download; How it works
  and Settings (iOS › Assistant, Mac › AI Model) show four steps and the
  phrases and speech models (`assistantFlow.ts`). Download Models, and
  Download Only Phrases Model as the smaller button. Rejected: "nothing
  leaves the device" (a named place goes to Apple Maps). Open: the
  runtime's error texts and Diagnostics still say "the Assistant's model".
- **The draft thread** (2026-10-12, #183) — a new item is
  a thread of drafts, not a one-shot prefill: the first phrase makes the
  draft(s), every later phrase in the same field changes them, Undo takes
  a turn back, and the grid draws every event draft hatched in its
  calendar's hue before anything is written; the form is the focused
  draft's view, "Add all" writes several; capture's events open as one
  such thread, its review list gone. A refinement is stateless — the
  draft as JSON, what was said before and the change — not a
  `LanguageModelSession` transcript (4K context, session state across
  IPC, nothing the fixture could play).
  Rejected: a `draft` tint variant (pattern over color — the hatch reads
  in both schemes).
- **The draft thread on iOS, in the sheet** (2026-10-12, #187) — the
  desktop panel's logic became `useThreadEditor`, which the iOS edit
  sheet runs too: the field takes changes, the turns with Undo, the
  free-slot chips, the pager and "Add all", the desktop's test ids; a
  share opens the editor as one thread of drafts and the capture review
  sheet is gone, as on the desktop. The editor and the calendar talk
  through kept-alive draft atoms (drafts to draw, a day to show, a click)
  instead of props, the desktop moved onto them. Rejected: a second
  iOS copy of the panel's effects (the quick-add field's two copies
  drifted once, which is why `useQuickAddModel` exists).
- **Mixed drafts, each in its own place** (2026-10-13, #199) — a draft
  keeps its kind and the calendar or list picked for it (with a
  reminder's own fields) in its extras; "Add all" writes events and
  to-dos alike, each where it was put, after Save's checks. A draft the
  form never held goes where the form points, so one pick still reaches
  every untouched draft; showing another draft is no kind switch (paging
  from a reminder to an event used to ask about its priority). Rejected:
  pinning every draft to the default calendar at creation (a pick on the
  first would stop reaching the rest — the common capture case), one
  calendar for the batch (what this replaced).
- **A fleeting tint holds, then fades** (2026-10-13) — a 1.1 s fade was
  over before the eye reached it: the tint holds at full for 1 s and
  eases out over 1.5 s (`TURN_FLASH_HOLD_MS`, `TURN_FLASH_FADE_MS`), on
  the Settings row a link lands on.
  Rejected: just a longer fade (it spends its length half-faded and still
  reads as a blink). The editor's fields, which this was made for, keep a
  lasting mark instead since #308.
- **Editor forms as grouped cards, the header given room** (2026-10-17,
  #223) — the iOS editor draws its forms as iOS inset grouped cards on
  the Settings pages' rows (`GroupedList`, moved out of `settings/`), in
  Calendar's and Reminders' own order with the calendar card before the
  repeat card (picked far more often), a card's header uppercase
  ("CALENDAR", "REPEAT", "LIST"); the kind control scrolls with the form
  (the header's quick-add field and thread became the Assistant view in
  #308). The desktop panel gets a header that stays (title, Close),
  captioned sections (When, Where, Repeat, …) and a footer that stays
  with Delete · Cancel · Save. Rejected: a pushed calendar picker (the
  inline rows stay the flows' targets and one tap), Repeat inside the
  dates card (its conditional rows made it long). Open: the chips at the
  accessibility text sizes.
- **Location follows the event time on iOS** (2026-11-05, #294) — the create
  and edit sheets use the desktop order. The dates and “Find a time”
  come before Location, with the map under its row.
- **The iOS location is chosen on a screen of its own** (2026-11-25, #383)
  — typed into the form, the suggestions opened under the keyboard. The
  Location row opens a page sheet with the search field on top, writing
  each keystroke through as the field did (hands-free stops at the
  first); Done or the keyboard's ✓ keeps free text, Cancel undoes the
  typing but not a turn that landed meanwhile. The row's ⓧ removes the
  location in one press. Rejected: scrolling the field up on focus, and
  again as results arrive (the page moves under the finger). Open: the
  empty state as Current Location and recent places.
- **Slot proposals in the create thread** (2026-10-12, #185) — a phrase
  that asks for free time is routed by code (`isFinderPhrase`: English
  and German cues, a search verb or question beside a time word) to the
  finder prompt, never by the model, so the two prompts stay tuned apart;
  the solver places each gap's slot at the named part of the day
  (`preferredTime`, the middle of the bounds the finder settled on) and
  `rankSlotsAround` orders the slots around it, half an hour counting the
  same, soonest first among equals; the thread takes the best as the
  draft and keeps the rest on it — a "Free slots" chip row and fainter
  dotted "Option" blocks, either moving the draft; the next turn drops
  them, Undo restores them. Rejected: a slider over the slots, asking the
  model whether a phrase is a search, a centre without a named period
  (chronological stays, as in the form's finder), turning a to-do into an
  event on a finder turn (it moves to the slot's start, no row). Open:
  the iOS thread's chips and candidates, a centre for the form finder's
  own presets, proposals for several drafts at once.
- **Hands-free dictation keeps listening** (2026-11-23, #377; replaces
  #214's record) — one press opens the microphone until the user takes
  over (the microphone, the form edited by hand, the field typed into,
  30 s of silence). A pause sends the phrase as fast as before; words said
  before it landed join it and the grown phrase is read instead; words
  after it are the next phrase. Held, the microphone listens through any
  pause and lifting it sends. Rejected: closing the microphone while a
  phrase is read (#214: a thinking pause lost the next words); a session
  per phrase started again at each finish. Open: saying "undo"; an
  end-of-turn model (Smart Turn) if the pause still cuts.
- **The live recognisers pause while a phrase is read** (2026-11-24,
  #381) — iOS caps the recognisers an app runs at once ("Maximum number
  of recognizers reached"): the two live ones and #377's reading beside
  them failed every phrase on the iPhone, never on the Mac. The live ones
  stop for the reading and start again on the audio kept meanwhile, so
  the microphone stays open and nothing said is lost, only written a
  moment later. If a reading still fails, the iPhone adapter finishes the
  session and opens a new one; the module's error shows in Diagnostics.
  Rejected: closing the microphone for the reading (the fallback alone:
  words said meanwhile went unheard, up to Parakeet's 4 s).
- **The model says why it is unavailable** (2026-10-10, #168) —
  `ModelStatus` carries disabled / not-ready / unsupported (Apple
  Intelligence switches itself off on a Siri-vs-Mac language mismatch); a
  not-ready model is re-polled; no "Open System Settings" button, the
  tooltip names the pane.
- **iOS quick add says why the model is unavailable** (2026-10-16; the Assistant's part superseded by #307) — a
  local Expo module reads Foundation Models' reason, since the package
  answers only yes/no and patching it was declined (#31); generation stays
  in the package. A failed or timed-out check is worded as a check that
  failed, never as a model state; Check Again reports every answer (time
  stamped, announced) and the technical details are collapsed text to
  copy. The notice now shows for every status, a missing module and an old
  iOS included. Open: the answers on a physical iPhone in each state,
  checked only on the simulator.
- **Capture from text or photo** (2026-10-04, #107) — OCR first, not
  image input: Vision reads the image on-device and the text goes to the
  model, so `TextRecognizer` is its own seam rather than an image field
  on `LanguageModel` (measured on the Assistant's model in #424). An
  undated item is dropped, never placed on today. Its
  events open in the
  editor as drafts (a review list until #183), so "never an auto-save"
  holds. Desktop
  entry is ⌘V (a menu item and a main-process clipboard read were not
  worth it); iOS uses `expo-sharing`'s receive support with a wrapped
  plugin. Open: the real share sheet on a device (both variants), HEIC
  from Photos.
- **Capture keeps its text as notes** (2026-12-06, #415) — the text a
  capture read is the notes of every draft it makes, in the form from the
  start: nothing is added at save, a draft's own notes stay above it, and
  each draft holds all of it (code cannot tell whose lines are whose).
  Tidied as the model's text and cut where the model stops reading, lines
  kept, links whole; 6000 characters at most (Google holds 8192), cut at a
  word's end and marked `…`. Notes only added to read as the addition on
  a card and a version's row. Rejected: the text on the first draft only,
  a split by the model, a cap per provider. Open: no warning when guests
  get a pasted mail.

- **The model bench** (2026-10-25, #254) — `apps/desktop/e2e/bench/`
  grows the #184 phrase table into cases with turns (a phrase, then the
  changes a thread would make) through the app's own reading of a phrase
  (the tuned path since #307); a turn is text or a recording
  with its transcript; expectations per field, by where a person would
  put the event, a later turn held to leave what it was not about; a
  JSON report to diff two commits by. Measured, never gated. Rejected:
  exact-JSON snapshots (wording and dates drift), prompt variants as a
  parameter (two runs on two commits do), a CI gate (no model there).
  Open: the gaps the baseline shows, listed in todo.md.
- **Notes and notifications from the words** (2026-10-26,
  `todo/quick-add-notes-notifications`; the Assistant's part superseded by #307, a finder phrase keeps it) — `extras.ts` reads the offsets
  ("remind me 30 minutes before", "eine Stunde vorher", "the day before",
  "no reminder") and the note ("note: …", "notier, dass …", "add to the
  notes: …") from the phrase and takes the clauses off the words the
  model sees; the thread folds them into the draft (`draftExtras.ts`),
  the bench the same way; a turn about nothing else calls no model.
  Rejected: schema fields (a model invents notes and writes "unknown").
  Open: a to-do's alarms, "remind me at 9", a summed offset ("an hour
  and 15 minutes before" is two).
- **Every draft on the Mac's calendar** (2026-12-04, #404) — a to-do
  draft is drawn as its stored to-do would be, with the draft's hatch and
  dashed edge: on its day in the lane, at its time only on a list that
  keeps one, in the list's color or a Google list's neutral look, not at
  all without a due day. A new item's form is the draft before its first
  phrase; the month draws the drafts first in each cell, untagged; an
  all-day draft's "Was" takes a row of the lane. Rejected: a look of its
  own for a to-do draft, free-slot options in the month (a cell has no
  hours). Open: the iPhone's sheet covers its calendar, so none of this.

## Notifications

- **Event reminders** (2026-09-22, #84) — reminders are data on the
  record in Google's `useDefault`/`overrides` shape (also what EventKit
  alarms map onto), edited in both editors and delivered by
  `LocalNotifications`, two producers merged into one OS schedule; a
  producer whose setting is off returns nothing, so disabling one no
  longer wipes the other's schedule. `remindersChanged` on the op because
  Google's PATCH replaces the object; `useDefault:false, overrides:[]` is
  "none", distinct from the field being absent. Apple Calendar events
  notify only when switched on (Calendar.app already fires those). The
  desktop permission banner is posted once on first start.
- **iOS background refresh** (2026-09-27, #92) — a `BGProcessingTask`
  (not the `BGAppRefreshTask` the backlog named) runs a bounded pull then
  a notification pass, in `packages/sync` so the ordering is unit-tested;
  defined before the root component registers. Google tokens moved to
  `AFTER_FIRST_UNLOCK` (chosen by Nik) so a pull can run while locked.
- **Background launch without a scene** (2026-11-01, `todo/xcode-27`) —
  under SDK 58 only a scene starts React Native, so the background task's
  launch of a terminated app ran no JS. A local module starts the React host
  with no view when no scene has connected 2 s after launch, once
  expo-updates picked the bundle; a later scene adds its surface to that
  host, and its link (no `getInitialURL` there) is read from expo-linking.
  Rejected: the app-delegate life cycle (Xcode 27 requires scenes), an
  expo-task-manager app loader (consulted only with an app URL, which a bare
  app never stores), deciding on the next main-queue turn (the scene arrives
  as its own event). Open: only a device makes the cold launch.
- **Notification taps and zones** (#119, #142) — the text is in the
  device's zone, an all-day reminder counts from midnight in the
  calendar's; a planned notification carries a target the tap resolves
  through the range query and then by stored id. iOS reads the permission
  without asking; Electron has no query.
- **The primary zone's time in brackets** (2026-10-15, #212) — a timed
  event reminder keeps the device's clock and, when the primary zone
  reads another one at the start, adds it: "9:00 AM (3:00 PM Vienna)",
  with the weekday once the date differs. Compared by offset, so a
  primary that is the device's clock under another name adds nothing;
  a time zone save re-plans. Rejected: the text in the primary zone
  alone (it would contradict the lock-screen clock beside it). All-day
  and birthday text has no clock and stays as it was.
- **Delivered reminders leave with the event** (2026-10-29, #261) — iOS
  dismisses an event reminder once the event is over (all-day: midnight on
  the device's clock, not the grid's primary zone), never before
  `expiresAt`; a "Remove When Over" switch, on by default (Nik's ask),
  stored only once set so a Mac never exports one it made up. The end
  travels in the payload (`dismissAt`); each pass reads the delivered list
  back. Rejected: reconciling against stored events (a lookup each, a rule
  for gone ones). Open: an end edited after delivery keeps the old
  deadline; with the app closed it waits for the next pass; birthdays stay.
- **Task notifications** (2026-10-31, #272) — tasks and reminders notify
  on both apps: a reminder with a time at it, any other at a time-of-day
  setting (09:00) on its due day; Apple Reminders included by default
  (Nik's call: twice for one with an alert); two per-provider "Remove …
  When Done" switches on iOS, stored once set like Remove When Over. Done
  is state, not a payload deadline: the row gone (a minute's grace),
  completed or on another day, read by list then id (a move keeps it). A
  Mac shows a plan whose moment fell since its last pass or whose row
  predates it, never one created past it. Rejected: a settings-free
  reconcile. Open: an offline create whose id lands late stays silent.

- **Invitations awaiting a reply** (2026-12-11, #452) — an unanswered
  Google invitation on the account's primary calendar notifies as it
  arrives (never what a calendar's first full list brought), lists on the
  iPhone's calendar card and the Mac's Today rail, draws paler with an
  envelope and answers from there or the notification's buttons (iOS keeps
  a closed app's answer natively); an Invitations switch, on by default.
  Rejected: a Tasks section, a header button (Nik picked the card); `self`
  as the user (a shared calendar's owner); buttons that open the app.
  Open: the Mac keeps answered banners; the iPhone card has no swipe or
  ring; an Apple copy overlaps; the closed-app answer is checked on a simulator only.
- **Apple invitations, answered in Apple's UI** (2026-12-12, #461) — an
  Apple calendar's invitation awaiting a reply lists and draws like
  Google's (EventKit's mark, any calendar, 60 days ahead), is never
  notified (the system does), and is answered where the system sends the
  reply: iOS presents `EKEventViewController`, the Mac opens it in
  Calendar.app (`ical://ekevent/…`). Rejected: private EventKit API,
  AppleScript, replying over CalDAV/EWS ourselves (native accounts).
  Open: a `.unknown` reply reads as awaiting one; the Mac opens a drawn
  occurrence at its series' first; iOS's answer buttons await a device check.
- **Complete a to-do from its iOS notification** (2026-11-05,
  `todo/ios-reminder-editor-completion`) — the task or reminder editor
  offers a checkbox at the top. Checking it closes the sheet once the
  status is saved. If the user has edited the form, they can keep editing
  or discard those edits and change the completion status.

## Calendar mirrors

- **Calendar mirrors** (2026-10-02, #103) — a mirror, not a workflow: one
  way, the app owns the copies, three presets and an Advanced
  disclosure, no rule engine (a Zapier-style workflow rejected). A
  reconcile with no mapping table: the destination is the state, any
  device can run it, a cut-off run runs again; the price is that every
  input must be device-independent (own queries past local visibility,
  the mirror's own zone, portable keys — EventKit's external identifier).
  Google writes bypass the pending-op queue (copies are derived) and use
  PUT (a switched-off field must leave the copy); a derived id makes a
  second device's insert a 409. Markers are opaque: the destination is
  shared with people who can read both carriers. Two devices set up by
  hand do not cooperate — the settings file is the only way across, an
  imported mirror arrives switched off. Two backstops for what EventKit
  cannot confirm: a large removal waits ten minutes, a third identical
  write within a day pauses the mirror. Apple destinations are iCloud,
  CalDAV or local (Exchange drops the URL). The editor can create the
  destination under `calendar.app.created`. Rejected: iCloud key-value
  sync of definitions (a new entitlement in every build). Open: a
  narrow-scope sign-in creating a calendar, a real two-device run, the
  new Swift paths against real EventKit.

## Agent gateway

- **MCP and CLI access for other agents** (2026-10-01, #99) — one gateway,
  two front ends over the same `callTool`, a curated tool set (no
  accounts, settings, conflicts, queue, moves or conversions). MCP is
  served in Electron main and the relay only pipes, running under the
  app's own binary (`ELECTRON_RUN_AS_NODE`) so agents need no Node — at
  the price of keeping the RunAsNode fuse enabled until a Swift relay
  exists. Levels per calendar and list (none < free/busy < read < ask <
  write), guests and contacts as separate switches; `none` answers
  NotFound so a denial never confirms a hidden calendar; hidden in the
  app = `none`. The gateway resolves a write's real container first:
  EventKit and Reminders address items by id alone. Ask-first stores a
  summary the app wrote, re-plans from the stored input on approval and
  runs only a plan whose summary equals the approved one; never through
  MCP elicitation, which the agent's own client could answer; summaries
  are never shortened, inputs are capped. A separate `agents.db`: the
  phone never has agents, and grants must not ride along with anything
  that syncs or exports. Token stored as SHA-256 only; a guardrail for
  agents that connect through it, not a sandbox. The app took a
  single-instance lock and a `--background` start so the relay can launch
  it. Hidden text is refused, not stripped (#114). Open: a real
  Hermes/OpenClaw session, the relay under the notarized build, a real
  guest invitation at "ask".
- **Settings window** (2026-10-02, #102) — Settings left the main window
  for a window of its own opened from the application menu (⌘,), as the
  HIG asks; panes, not a System Settings sidebar at first (five panes),
  later a sidebar with search (#136). One bundle and a hash route
  (`#settings/<pane>`) rather than a second vite entry; the pane lives in
  the URL hash and the page never writes its own state over it (review
  found the two ways a request made while the window opened was lost).
  No gear in the main toolbar — the menu is the way in.
- **The `solunivo` command on PATH** (2026-12-04, #402) — Settings ›
  Agents links `/usr/local/bin/solunivo` to the bundled wrapper, behind
  macOS's administrator dialog where the folder is root's: the one folder
  on every shell's default PATH, so no shell profile is edited (Nik's
  pick). Rejected: `~/.local/bin` plus a `~/.zprofile` line (zsh login
  shells only; Remove edits a dotfile back), a copy-only `ln -s` line. A
  run from source offers nothing (no wrapper, and a link into a worktree
  breaks with it); another program's `solunivo` is left alone. Open: the
  shell example and MCP entry still name the full path.
- **A `search` tool for agents** (2026-12-05, #410) — the app's own
  search held to the grant: the calendars and lists an agent may read in
  full are the query's own filters, so hits, best matches and counts are
  worked out over those alone, and a side with nothing readable is not
  searched (an empty filter means "any"). Words are met as typed: a near
  spelling is tried only for a word nothing in the whole index holds, a
  yes or no about hidden calendars; `near` and `suggestions` stay out
  for the same reason. Rejected: filtering the hits afterwards, an index
  per grant. A query needs a word. Open: no typo tolerance for agents;
  a last day kept within two years, for a cost #411 removed.

## Review fixes (2026-10-04 … 2026-10-08, #110–#142)

Tier 0 of the 2026-10-02 read-only review, one PR each, a failing test
first. The decisions, one line each:

- The all-day switch on an existing series is refused, not supported —
  Google keys occurrences by date or date-time, so a real switch is a new
  series and needs a live-verified design; an all-day series moves one
  occurrence at a time (#110).
- A newer task edit of another field keeps the queued one's: latest wins
  field by field (#111).
- Read-only calendars: the mutation layer refuses writes, not just the
  UI; both apps stop the drag before it starts (#112).
- Only a Google account asks before removal, naming its unsynced changes;
  an Apple account only disconnects (#113).
- Agent text that would draw as nothing is refused, not stripped; a
  joiner or variation selector only inside a complete emoji (#114).
- Repeat-until ends in the series' own zone (#115).
- Notification text in the device's zone; an unloadable zone is read
  under its other spelling, else the device's (#119).
- The untitled placeholder stays in the record and is never written to
  Google (#120).
- Every editor write runs through one slot; `busy` only dims buttons
  (disabled swallowed the next click) (#124).
- A pulled event without a zone takes its calendar's, not UTC; a repeat
  end before the first day is refused by the editors (#126).
- Deletes confirm rather than undo — an undo would hold back the Google
  op and fake the row's absence, and an Apple delete is immediate (#129).
- One stack of dialogs; only the topmost answers Escape and traps Tab
  (#130).
- A calendar-list 410's full relist purges; an unreached request gets
  one retry, not five (#131).
- A sign-in can be cancelled, a cancellation is no error, and a reconnect
  sends `login_hint` (#132).
- The device zone is an atom read once a minute; Foundation's cached zone
  is reset per foreground/request (#139).
- A swipe that starts inside the previous commit animation takes that
  page at once; resizing needs the same hold as moving (#140).
- "New token" and "Remove" ask inline in the Agents pane (#141).
- Unsynced changes show why the last attempt failed and name their task
  (2026-10-10, #162).
- A key or a lost pointer capture mid-drag ends the drag instead of
  moving the drop; the e2e windows take CDP input only (Nik asked for the
  background over the top) (#166, #169).
- One availability rule, `blocksTime`: find-a-time, the agent's
  free/busy and slots skip events marked free and declined invitations;
  mirrors flag items with the same predicates and keep their own
  copy/skip filters. The finder reads account emails for the declined
  check, like the agent (2026-10-13, #197).

## Brand

- **24 behind the fold** (2026-12-09, #439) — option B keeps the 24
  centered and enlarges it by 18% across app icons and logo lockups.
  The fold covers the corner of the 4 while its crossbar stays clear.
  This replaces the clearance rule in #425. The icon always shows 24,
  so it no longer needs room for every day of the month.
- **App icons and brand kit** (2026-09-16, #67) — the "24" identity in
  soft ivory (lightened toward white, mint fold, blush backing); SVG
  masters are the source and every raster is generated by
  `pnpm brand:build`; the dark icon is the iOS dev variant's. An icon
  change alters the native fingerprint, so it reaches testers only
  through a TestFlight build.
- **Ink primary** (2026-10-18, #227) — the filled action, the today marker,
  the now-line, done checks and active chips take the text's warm charcoal
  (`primary` #2B2630 light / #ECE6EE dark); the focus ring is a grey-plum,
  selection and the changed-field flash are steps of each scheme's own grey. Replaces the
  darkened brand plum #584360 and the lilac tints, which weighed on the
  editor and colored its fields after a quick-add turn. Rejected: the brand
  plum as-is, mauve, green / blue / warm accents, and a charcoal button with
  plum or slate signals (needs an `accent` token the apps would have to
  split from `primary`). The plum stays in the identity only.
  Canvas: https://claude.ai/artifact/W3S5FxZcSjyBWaKgFsFYzZ, 01 Ink picked.
- **Text actions** (2026-10-19, #228) — with `primary` at the text's
  charcoal, text that acts gets a second cue: a link inside a sentence is
  underlined in the control-boundary grey, a standalone one (Make
  primary, Open in Maps, Add due date) takes the Button's medium weight
  (semibold on iOS, plus a hover underline on the desktop, where a red
  Remove beside it matches), and iOS Cancel / Close go secondary; iOS red
  rows keep the system's regular weight. Rejected: an underline on every
  text action (busy in rows of two or three) and `text-secondary` for all
  (reads as a caption). Fills, today markers, icons and checks keep plain
  `primary`. Open: iOS has no link inside a sentence yet.

## Website

- **solunivo.com as a static site in the monorepo** (2026-10-28, #259) —
  `apps/web`, design "B · Product" of the 2026-10-27 canvas, with
  `/privacy` rendered from the root `PRIVACY.md` so the policy has one
  source; prerendered HTML on the token utilities the desktop shares
  (`brand/tokens/tailwind.css`), one inline script for the color scheme
  and the per-platform download buttons, real screenshots of both apps on
  a fixture week, the AI demo as a CSS animation. Rejected: Astro, a
  client-rendered app, drawn screens (Nik: show the real thing). Open:
  hosting and DNS, public downloads (the page says "private testing").
  Canvas: https://claude.ai/artifact/PP491wkgu7sXvxuaEVQzHG.
- **Outlook and CalDAV through Apple Calendar, and a roadmap** (2026-10-30,
  #266) — the site says the Outlook, Exchange and CalDAV accounts Apple
  Calendar syncs work today, invitations aside, and lists what is
  planned, from `todo.md`: native Microsoft Outlook and JMAP, then
  Android, Windows and Linux. The download notes for those platforms
  point at it. Rejected: dates (none are set), a roadmap page of its own.
  Open: Microsoft 365 on the Mac waits on Apple moving Calendar off EWS;
  keep the section and `todo.md` in step.
- **Hero headline beside the screenshots** (2026-10-31, #269) — on screens wide
  enough for both (about 1070 px), the headline, buttons and sources sit
  left of the app screenshots, so the apps show without scrolling; the
  headline tops out at 52 px instead of 64 to stay on two lines there,
  which also makes it smaller above the screenshots on tablet widths (40
  px up to 1000 px, where it was 50). Rejected: letting the screenshots run
  past the page's 1200 px column (out of line with the nav).
- **Plain Astro for the website** (2026-11-05) — Help articles get a
  URL and the site's article layout from a Markdown file. Astro owns
  routing, Markdown and static rendering. The homepage keeps its React
  components and the privacy policy still comes from the root Markdown.
  Revisit a docs theme if the help section needs search and a sidebar.
- **One week across the website screenshots** (2026-11-05, #291) — the Mac
  shows school pickup on Monday, Wednesday and Friday, two mornings of
  focus time and a weekend train trip. The iPhone shows Wednesday from the
  same Google fixture. The capture exports that fixture so the two
  calendars stay in step when the screenshots are refreshed.
