# Solunivo

Client-only Google Calendar + Tasks client that also shows the device's
Apple Calendar (EventKit) calendars and Apple Reminders: an Expo iOS app
and an Electron macOS app over a shared, Effect-v4-first TypeScript core.
No backend: data syncs directly against the Google Calendar/Tasks REST
APIs with syncToken (events) and updatedMin-watermark (tasks) polling
plus an offline-tolerant pending-op queue. The editor's Assistant reads
what is said with a model of the app's own (a fine-tuned Qwen3.5 0.8B,
downloaded once when asked for, run by llama.cpp: llama.rn on the iPhone,
a bundled `llama-server` on the Mac), which also runs find a time, Ask
your calendar (a question the model plans and code answers) and capture
(the events in a shared text, or in what Vision reads off a photo). One
choice per device sends all four jobs to a model server instead (Ollama
or an OpenAI-compatible endpoint), asked with general prompts. Apple's
language model is not used; Apple's SpeechAnalyzer and Vision do
dictation and text recognition. Search uses no model: a text index over
everything stored.

This file is read whole by every agent; Codex stops at 32 KB
(`scripts/agentsSize.test.ts` fails past 30 KB). Keep each rule to what
to do and where it lives; the mechanism goes in the doc under Deep docs.

## Monorepo map

- `packages/core` — domain types (Schema classes), the rpc contract
  (`backend.ts`), recurrence, drag/time math, meeting links, colors, the
  theme (`theme/tokens.ts`, generated from `brand/`; `eventTint`), up-next
  / task-inbox / agenda grouping, task order, search (`search/`: the
  folded text index, one hit per series, Ask's answer sentence), the
  settings document and its QR code (`settingsCode.ts`, imported by
  subpath to keep deflate out of Electron main), the mirror model, and
  `acknowledgements.ts` → THIRD_PARTY_NOTICES.md
  (`node scripts/third-party-notices.ts`). Pure; no IO.
- `packages/db` — SQLite repos, the custom migration runner, Reactivity
  keys + invalidation forwarding.
- `packages/google` — REST clients for Calendar, Tasks and People
  (TokenManager auth), Gcal↔domain mapping, OAuth scopes, token stores.
- `packages/sync` — `EventMutations` (op queue + optimistic writes),
  `SyncEngine` (poll/push/pull, tasks watermark, the Apple mirrors), rpc
  handlers and protocols, calendar mirrors, `SearchIndex` and Ask's
  runner, `LocalNotifications` over a platform `NotificationSink`.
- `packages/ai` — the on-device AI seams (`LanguageModel`,
  `SpeechToText`, `TextRecognizer`); the Assistant's tuned path
  (`phraseReader.ts`, `tuned.ts`, `tunedResult.ts`, `said.ts`), its
  model's release (`assistantModel.ts`) and Parakeet's
  (`parakeetModel.ts`, `parakeetStore.ts`); `assistantFlow.ts`; the
  find-time, capture (`tunedCapture.ts`, `parseCapture.ts`), Ask
  (`tunedAsk.ts`) and search-date pipelines; the general prompts a model
  server is asked (`general*.ts`, shared with the bench and the training
  data), the four jobs as one set (`assistantJobs.ts`: `tunedJobs` /
  `generalJobs`) and the server request (`served.ts`); the deterministic
  fixture model both e2e suites run on. Pure TS; adapters live in the apps. Its
  Swift sources (`swift/OcrBridge.swift`, `SpeechBridge.swift`,
  `ParakeetBridge.swift`) are symlinked like the bridges below.
- `packages/reminders`, `apple-calendar`, `contacts`, `geo` — one seam
  each over a native bridge: a `Context.Service` client, the JSON protocol
  both native hosts speak, an in-memory fake, and one Swift source under
  `swift/` symlinked into the desktop helper and an
  `apps/ios/modules/solunivo-*` Expo module. Reminders are mirrored into
  the tasks table; Apple events are read through, never stored; contacts
  are read-only, in memory (invitees, birthdays); geo is MapKit, and
  Google stores only location text (coordinates go into the event's
  private `extendedProperties`).
- `packages/agent` — the agent gateway's logic (desktop-only): grants
  (`AgentPolicy`), opaque refs, the tool contract, ask-first approvals,
  its own `agents.db`. `callTool` is the single entry point.
- `packages/app-state` — `@effect/atom-react` atoms, React hooks, the
  editor models both apps share, and the Assistant's model choice
  (`assistantChoice.ts`: which jobs a device asks, the server watch).
- `apps/desktop` — Electron (Forge, vite, `vp pack`); rpc over an IPC
  frame channel; the Swift helper (`helper/`, over stdio, owned by
  `electron/helperProcess.ts`); macOS 27 is the floor of both, so neither
  guards on the OS version; the Assistant's model
  (`electron/assistantModel/`, `scripts/build-llama-server.sh`); the
  agent gateway host (`electron/agent/`) and its relay `solunivo-cli`
  (`electron/cli.ts`, a `pack` entry); the updater (`electron/updater/`).
- `apps/ios` — Expo dev client on expo-router (`app/`: native tabs
  Calendar · Tasks · Search, Settings as a modal stack; `src/ui/EditorHost.tsx`
  owns every sheet); `@expo/ui` for native controls; zero-hop backend;
  llama.rn (`src/assistantRuntime.ts`) or a chosen model server
  (`src/modelChoice.ts`: the key in the Keychain, sent only to its origin);
  local Expo modules under `modules/`; `expo-maps`.
- `apps/web` — solunivo.com: Astro, static React, Tailwind on the brand
  tokens, one inline script; imports nothing from the packages. Its
  roadmap section lists the native-account and platform items of
  `todo.md`: change the two together. See docs/distribution.md → Website.
- `brand/` — SVG masters, fonts and `tokens/tokens.json`. `pnpm
  brand:build` (macOS) regenerates the app icons, `tokens.css` and
  `packages/core/src/theme/tokens.ts`; `brand:check` fails CI on stale
  exports. Edit the sources, never the generated files. The renderer's
  only colors are `tokens/tailwind.css`'s (`themeClasses.test.ts`); text
  actions use `ui/buttonStyles.ts`.

Rules of thumb: I/O, orchestration and validation are Effect (services +
Layers, no thrown exceptions in shared code); pure math and React
components are plain TS. Shared packages ship raw TS source via
`exports: ./src/index.ts` — no build step.

UI state: a value with more than one mode is one tagged union on `kind`
(`Probe` in `ModelSection.tsx`), never flags and nullables that have to
agree; a run that is one step of such a flow is a `kind` of it. An
async action on its own is `useAction`
(`packages/app-state/src/action.ts`), never a `busy` beside an `error`
(`stateShape.test.ts`). Transitions with three or more events, or worth
a test, are a pure function beside the hook (`actionReducer`,
`voiceLoop.ts`): nothing here renders hooks in a test. A value a handler
or an await reads from the latest render is `useLatest`, never
`ref.current = value` during render. An effect that runs on fewer values
than it reads lists only its trigger and reads the rest through
`useEffectEvent`, never a dependency left out under a disable. One
independent value stays a plain `useState`.

## Commands

The gate — `pnpm check`, `pnpm knip`, `pnpm typecheck`, `pnpm test` —
must be green before any commit; `pnpm fix` applies lint and format
fixes. The pre-commit hook (`vp staged`) commits the whole index, so
split commits by staging deliberately.

- `pnpm test` — vitest via vite-plus, in-memory SQLite; Effect code uses
  `@effect/vitest` with TestClock.
- `pnpm --filter @calendar/desktop build && pnpm test:e2e` — desktop e2e
  (CDP against the built app in an isolated profile).
  docs/google-sync-and-testing.md → "Desktop e2e".
- `pnpm test:e2e:ios` — Maestro flows against the installed dev client
  with Metro running; the Maestro version, the JDK and Metro's env:
  docs/google-sync-and-testing.md → "iOS e2e".
- `MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts`
  — the model bench (with `finderBench`, `askBench`, `captureBench`,
  `captureImageBench` beside it; `train/round.sh` makes the next model).
  Never a gate. A case marked `"blind": true` is counted and never named:
  do not read blind cases or a report's answers to them while writing
  briefs, prompts or checks, and a review round leaves them unopened.
  `apps/desktop/e2e/bench/README.md`.
- `GOOGLE_LIVE=1 pnpm exec vp test run` — the live Google suite (desktop
  and iOS variants too; its Node scenarios also run on the fake Google in
  `pnpm test`): docs/google-sync-and-testing.md → "Live Google suite".
- `pnpm dev:desktop` + `pnpm --filter @calendar/desktop dev:app` — a run
  from source (the dev variant, its own profile, settings file, socket
  and MCP name). Apple data is the Mac's: start it with
  `CALENDAR_APPLE_CALENDAR=off CALENDAR_REMINDERS=off
  CALENDAR_CONTACTS=off CALENDAR_NOTIFICATIONS=off` to keep away from it.
- `pnpm ios` — `expo run:ios` (dev variant; `pnpm --filter @calendar/ios
  prebuild` regenerates `ios/`).
- `pnpm --filter @calendar/web build` — the website into `apps/web/dist/`
  (`dev` on :5174, `preview` on :4174).
- `pnpm --filter @calendar/desktop build:helper` (Xcode 27), `package:app`
  (`SOLUNIVO_VARIANT=beta` for Beta), `make`. Releases:
  docs/distribution.md → Releases.
- `SOLUNIVO_AGENT_TOKEN=… node apps/desktop/dist-electron/cli.mjs <tool>`
  — the agent CLI against a running dev app: docs/agent-gateway.md.
- `pnpm brand:build` / `pnpm brand:check` (macOS); `pnpm reset:local`
  wipes every local store on this Mac (see README).

## Hard rules (each learned the hard way — details in docs/)

- Effect is pinned exactly to **4.2.1** (all `effect*` via the catalog;
  rpc/sql/http/reactivity are unstable). `Effect.fork`/`forkDaemon` do
  not exist: `forkChild`/`forkDetach`/`forkIn`. `Context.Service` is
  two-stage: `class X extends Context.Service<X, Shape>()('id')`.
  `Layer.effect(Tag)(effect)`. `Schema.Literals` takes an array.
  Reactivity is a deep import: `effect/reactivity/Reactivity`. More:
  docs/effect-v4-notes.md.
- Metro cannot parse effect's `Migrator` or barrels re-exporting it: keep
  `runMigrations` (`packages/db/src/migrate.ts`) and deep imports
  (`effect/sql/SqlClient`, `@effect/sql-sqlite-react-native/SqliteClient`).
- Electron main: never top-level-await `app.whenReady()` (deadlock);
  promise-chain it.
- Desktop SQLite is `node:sqlite` (`@effect/sql-sqlite-node`): no native
  module. better-sqlite3 is retired.
- Lint (Oxlint, type-aware, config and reasons in `vite.config.ts`;
  details in docs/platform-notes.md → Lint and type checks):
  - object keys and interface members sorted alphabetically;
  - cyclomatic complexity ≤ 40, no exceptions: split along a seam the
    code already names, never into numbered parts, never a disable
    (`scripts/noExceptions.test.ts`, which refuses one of
    `exhaustive-deps` too);
  - a promise is awaited, or `void`ed where the callee handles failure; a
    failure value becomes text through `failureText`, not `String()`;
  - a switch over a union names every case; no `any`, no narrowing `as`,
    no `!` in source: decode with Schema, narrow with core's guards, or
    type the producer. A disable says why the types can't;
  - Effect's recommended rules: a no-argument service member is an Effect
    value, not a thunk (`lazy-effect`); a Schema class is built with
    `X.make(...)`. They need the `prepare` patch, which pins
    `@effect/tsgo` to vite-plus's Oxlint and tsrs: move them together;
  - the Effect language service runs exactly those Effect rules for
    agents and editors (Claude Code after each edit, Codex after each
    patch): its block in `tsconfig.base.json` and `apps/ios/tsconfig.json`
    comes from `vite.config.ts` (`scripts/effectLanguageService.test.ts`
    prints it). Switch an Effect rule off with
    `// @effect-diagnostics-next-line <rule>:off -- <reason>`, never an
    `oxlint-disable`;
  - add rules in `vite.config.ts`, never with `--deny` flags.
- `pnpm knip` fails on unreached files, unread exports and undeclared or
  unused dependencies. Delete dead code; an entry point knip cannot see
  goes into `knip.config.ts`, and every ignore there says why.
- Desktop IPC: window-level concerns (the channel list:
  docs/architecture.md → Platform seams) use plain preload IPC; calendar
  data — reminders, Apple events and contact rows included — only the
  typed rpc seam.
- The desktop has two windows on one renderer bundle: the calendar and
  Settings (`#settings/<pane>`, ⌘,, one at most), each its own rpc
  client. Find the main window through `windows.ts` (`showMainWindow` /
  `hasMainWindow`), never `getAllWindows()[0]`; broadcasts go to all.
  The approval dialog, conflict banner and dropped-change toast live in
  the main window only.
- Tasks and events are provider-dispatched: Google through the pending-op
  queue; Apple writes EventKit synchronously. A field the provider cannot
  hold fails with `UnsupportedForProviderError` — never drop it silently.
  A move across accounts/providers is copy-then-delete, drops guests, and
  needs the UI to confirm `previewMove`'s loss; toward Google the source
  outlasts its queued copy (`PendingOp.copySource`).
- Calendar mirrors are the exception to both: their Google copies go
  straight through the REST client under the engine's gate (never the
  queue), and a copy is built from an allow-list of fields. A copy carries
  a marker (never register the `x-solunivo-mirror:` scheme) and is hidden
  from every shared read. docs/architecture.md → Calendar mirrors.
- Two synthetic `provider: 'apple'` accounts exist: branch with
  `isAppleRemindersAccount` / `isAppleCalendarAccount`, never on
  `provider === 'apple'` alone.
- e2e isolation: the desktop harness switches every native bridge, the
  updater, onboarding and the model downloads off (or to a fixture), so
  no run replaces seeded Apple rows, triggers a TCC prompt, reads a
  developer's data, depends on MapKit's network or asks GitHub; it points
  `CALENDAR_SETTINGS_FILE`, `CALENDAR_AGENT_SOCKET` and
  `CALENDAR_COMMAND_DIR` under its temp profile, since HOME is not
  isolated. Google and the model are real by default: a desktop spec
  opts into their fixtures (`google`, `model`); the iOS bundle switches
  them with `EXPO_PUBLIC_CALENDAR_GOOGLE` / `_MODEL=fixture` (on in CI),
  and MapKit, notifications and onboarding with `_GEO` /
  `_NOTIFICATIONS` / `_ONBOARDING=off`. `live` (the
  dedicated test account) is only for the opt-in live suites, never
  `pnpm test` / `test:e2e` / `test:e2e:ios`. The flags:
  docs/google-sync-and-testing.md.
- The settings document (Export/Import, the watched
  `~/.solunivo/solunivo*.jsonc`) never holds tokens or secrets; an
  import connects no Apple account and never removes anything.
- Other agents reach the app only through the agent gateway
  (`callTool`), never the rpc seam: nothing below the UI checks a caller,
  so the gateway enforces everything — it resolves an item's real
  container before a write, answers NotFound for a hidden calendar, keeps
  grants in `agents.db` (only over `agents:*` IPC, never exported), stores
  a token only as its SHA-256, and runs an ask-first write only if the
  re-planned summary equals the approved one, so a summary is never
  shortened. The RunAsNode fuse stays enabled. docs/agent-gateway.md.
- Variants that run side by side: three on the desktop (Solunivo, Beta,
  a run from source), two on iOS (`com.solunivo.app`, and
  `com.solunivo.app.dev` under `APP_VARIANT=development`; unset means
  production), never another. Anything two installed apps would both
  claim (a URL scheme, an OAuth client, a file under `~/.solunivo`) must
  differ per variant (the desktop's names: `variantNames.test.ts`);
  Apple data is shared.
  Compute a native fingerprint under the build's `APP_VARIANT`. Keep
  `app.config.js` plain CommonJS; any `apps/ios/package.json` script edit
  moves the fingerprint. docs/distribution.md.
- Event coordinates are valid only while `geo.source` matches the
  location text (`geoMatches`); every local write goes through
  `withConsistentGeo`; only vouched coordinates are pushed; geocoding
  runs on demand, never during sync. docs/architecture.md.
- The desktop helper's main thread runs `RunLoop.main.run()`, never
  `dispatchMain()` or a blocking `readLine()`.
- Dependencies: `effect*` exact through the catalog; `react`/`react-dom`
  pinned exactly to React Native's renderer; the Expo-bound stack moves
  only with the SDK (`npx expo install --check`); `vitest` equals
  vite-plus's; Babel stays on 7. The 2-day `minimumReleaseAge` is never
  bypassed; a `trustPolicyExclude` entry only by exact version after an
  audit (`pnpm-workspace.yaml`).
- Secrets: `google-oauth.local.json` is gitignored; OAuth tokens live
  only in TokenStore (Keychain/safeStorage), never in SQLite.
- Workflow: one PR per task on `todo/<slug>` off `origin/main` → review
  rounds (Claude Opus, then Codex) and screenshots → CI green → Nik
  merges. Follow the `ship-pr` skill for every PR. A shipped item leaves
  `todo.md` and gets a record in `docs/decisions.md` (ten lines at most:
  the decision, the rejected alternatives, what stays open, the PR); the
  mechanism goes in the current-state doc, the test list nowhere. A PR that reverses a decision
  deletes that record.
- e2e tests are date- and scroll-independent (seed relative to today,
  `locate`, relative counts). Desktop specs open events with
  `openInspector` / `openEditor`, locate by `data-testid` (never a class
  or a computed color), and write page code as typed functions
  (`e2e/page.ts`, `pageFunctions.test.ts`), never strings. Test emails are
  `@example.com`. docs/google-sync-and-testing.md.

## Working here

Sessions keep no memory: each may run on a fresh clone. What the next
session should know goes into the doc, skill or test it belongs to, in
the PR that learned it.

- Lead with the simplest correct design; an optimised variant is an
  alternative with its cost.
- A gesture tracks the input 1:1 and settles with an animation, never
  accumulate-then-jump (`packages/core/src/gestures/wheelPan.ts`).
- UI: Apple's HIG wins over discoverability; a rarely used setting gets
  no always-on chrome. Few borders, none on calendar items (a focus or
  selection outline is fine); colors only from the brand tokens. The
  `selection` tint never carries a state alone: pair it with a weight, a
  `primary` fill or a `focus` ring. Cancel and Save are large targets (44 pt capsules on iOS). A
  design canvas is no reason to restyle shipped screens.
- Never describe the app by comparison to another calendar product, or
  name one, anywhere in the repo.
- No Apple language model: the Assistant's jobs run on its own model or
  on a model server the person chose. Apple's SpeechAnalyzer and Vision
  stay for dictation and text recognition; replacing them is not on the
  backlog.
- Build on a Google or EventKit behaviour only once verified (the
  "Verified …" sections of docs/google-sync-and-testing.md, or a live
  probe — ask Nik before the first live run). A series' semantics never
  come from the fake Google server.
- A push that moves the iOS native fingerprint triggers an EAS build:
  ask Nik first. CI never runs `xcodebuild`. macOS minutes are limited:
  verify locally, push fixes in batches.
- When Nik forwards someone's input, assess it first and change the plan
  only once he picks.
- Dependencies: prefer the maintained library with the modern API
  (`rrule-temporal`, not `rrule`). Never `pnpm patch` native code; ask
  before a JS-only patch. "Upgrade all dependencies" means all of them,
  one commit per group.
- The Assistant reads meaning with its model: no word lists that decide
  what a phrase means. Code may check and compute; closed vocabularies
  (dates, times, repeats) may stay rules. Improve the schema, prompt or
  model, measured on the bench.
- Training data never holds Claude's outputs or those of any API whose
  terms forbid it; DeepSeek V4 through DeepSeek's API is the source.
  Measuring with Claude is fine.

## Deep docs

- `docs/architecture.md` — data flow, op queue, sync engine, Apple
  Calendar, mirrors, search, recurrence, platform seams.
- `docs/effect-v4-notes.md` — Effect v4 gotchas (symptom → fix).
- `docs/platform-notes.md` — the same for React Native, Expo, Metro, iOS,
  Electron, lint and tooling.
- `docs/google-sync-and-testing.md` — verified Google and EventKit
  semantics, testing conventions, CI and flakiness lessons.
- `docs/distribution.md` — CI builds and signing, desktop releases and
  updates, TestFlight, EAS updates, the variants, dev clients, website.
- `docs/agent-gateway.md` — MCP/CLI access for other agents.
- `todo.md` — ranked backlog. `docs/decisions.md` — the decisions that
  still hold, by area.

Skills (`.agents/skills/`, linked into `.claude/skills/` and
`.pi/skills/`): `ship-pr` for every PR; `ios-simulator` for hands-on
simulator work. The design and animation skills come from
emilkowalski/skills (`skills-lock.json`).
