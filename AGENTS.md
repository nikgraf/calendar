# Solunivo

Client-only Google Calendar + Tasks client that also shows the device's
Apple Calendar (EventKit) calendars and Apple Reminders: an Expo iOS app
and an Electron macOS app over a shared, Effect-v4-first TypeScript core.
No backend: data syncs directly against the Google Calendar/Tasks REST
APIs with syncToken (events) and updatedMin-watermark (tasks) polling
plus an offline-tolerant pending-op queue. The editor's Assistant reads
what is said with a model of the app's own on both platforms (a
fine-tuned Qwen3.5 0.8B, downloaded once when asked for, run by llama.cpp:
llama.rn on the iPhone, a bundled `llama-server` on the Mac), and with
it find a time, Ask your calendar (a question the model plans and code
answers) and capture (the events in a pasted or shared text, or in what
Vision reads off a photo) once it is downloaded; Apple's on-device AI
(Foundation Models + SpeechAnalyzer + Vision) powers find-a-time until
then, dictation and text recognition. Search uses no model: a text
index over everything stored, filters as tokens.

## Monorepo map

- `packages/core` — domain types (Schema classes), the rpc contract
  (`backend.ts`), recurrence math (expand/build/edit), drag/time math,
  meeting-link + color helpers, the theme (`theme/tokens.ts`, generated
  from `brand/`, never edited; `eventTint` turns a calendar color into a
  fill/text/edge per scheme), up-next / task-inbox / agenda grouping,
  task order (where a dropped row goes, provisional positions),
  search (`search/`: the accent- and case-folded text index with near
  spellings and best matches, one hit per series, Ask's answer
  sentence), the settings document and its QR settings code
  (`settingsCode.ts`, imported by subpath so its deflate stays out of
  Electron main), the mirror model. Pure; no IO.
- `packages/db` — SQLite repos (accounts/calendars/events/tasks/task_lists/
  pending_ops/sync_state/contacts/device_settings/…), the custom
  migration runner, Reactivity keys + invalidation forwarding.
- `packages/google` — REST clients for Calendar, Tasks and People
  (TokenManager auth), Gcal↔domain mapping, OAuth scopes and token stores.
- `packages/sync` — `EventMutations` (op queue + optimistic writes, event
  and task op kinds, moves and conversions), `SyncEngine` (poll/push/pull;
  tasks watermark sync; the Apple mirrors), backend rpc handlers, duplex
  rpc protocols, calendar mirrors, search (`SearchIndex`, the corpus in
  memory) and Ask's runner, `LocalNotifications` (event,
  task and birthday reminders, one merged OS schedule) over a platform
  `NotificationSink`.
- `packages/ai` — the on-device AI seams (`LanguageModel`,
  `SpeechToText`, `TextRecognizer`), the Assistant's tuned path
  (`phraseReader.ts`, `tuned.ts`, `tunedResult.ts`, `said.ts`) and its
  model's release (`assistantModel.ts`), Parakeet's state and store
  (`parakeetModel.ts`, `parakeetStore.ts`: the speech model dictation
  reads each phrase with once it is downloaded), how the Assistant works
  as the Create lesson and Settings show it (`assistantFlow.ts`: the
  on-device promise, the four steps, the phrases and speech models), the
  find-time prompt/normalize/parse pipeline, capture's prompt and
  reading (`tunedCapture.ts`, `parseCapture.ts`), Ask's prompt
  and plan reading (`tunedAsk.ts`), the search's date reader
  (`searchDates.ts`), and the deterministic
  fixture model both e2e suites run on. Pure TypeScript; platform
  adapters live in the apps. Its Swift sources
  (`swift/OcrBridge.swift`, Vision text recognition;
  `swift/SpeechBridge.swift`, dictation streamed into SpeechAnalyzer;
  `swift/ParakeetBridge.swift`, Parakeet through FluidAudio, pinned in
  the Podfile plugin and the helper's Package.swift) are symlinked into
  the desktop helper and the `solunivo-ocr` / `solunivo-speech` iOS Expo
  modules like the other bridges. Credits for what the apps ship or
  download: core `acknowledgements.ts` → THIRD_PARTY_NOTICES.md
  (`node scripts/third-party-notices.ts`).
- `packages/reminders`, `packages/apple-calendar`, `packages/contacts`,
  `packages/geo` — one seam each over a native bridge, all the same
  shape: a `Context.Service` client (`reminders.*`, `calendar.*`,
  `contacts.*`, `geo.*`), the JSON protocol shared with both native
  hosts, an in-memory fake for tests, and one Swift source under
  `swift/` symlinked into the desktop helper and the matching
  `apps/ios/modules/solunivo-*` Expo module. Reminders are mirrored into
  the tasks table; Apple calendars are mirrored and their events read
  through, never stored; contacts are read-only and in memory (feeding
  the invitee typeahead and, via `contacts.birthdays`, the birthday
  chips); geo is MapKit (typeahead, geocoding, map snapshots) — Google
  stores only location text, coordinates are derived on-device and
  mirrored into the event's private `extendedProperties`.
- `packages/agent` — the agent gateway's logic, desktop-only in use: the
  per-agent grant (`AgentPolicy`), opaque refs, the curated tool contract,
  enforced reads and planned writes over `EventMutations`, ask-first
  approvals, and the agent store (its own `agents.db`, never
  calendar.db). `callTool` is the single entry point for an agent.
- `packages/app-state` — `@effect/atom-react` atoms + React hooks
  (`useBackendMutations`, `useEventsInRangeStable`, `useSearch`,
  `useSearchField`, `useAskThread`, …) and
  the editor models shared by both apps.
- `apps/desktop` — Electron (Forge, vite, `vp pack` main bundle); rpc over
  an IPC frame channel; the Swift helper (`helper/`, Foundation Models +
  SpeechAnalyzer + Vision + EventKit + Contacts + MapKit + a screen-capture
  watch over stdio; process owned by `electron/helperProcess.ts`); macOS 27
  is the floor of both (`LSMinimumSystemVersion` in `forge.config.cjs`,
  `.macOS(.v27)` in `helper/Package.swift`), so neither guards on the OS
  version; the Assistant's own model (`electron/assistantModel/`: the
  download into the profile, offered by the Create lesson and the
  Assistant's notice, and the bundled
  `llama-server` on a UNIX socket, built by `scripts/build-llama-server.sh`);
  the agent gateway host
  (`electron/agent/`: Unix socket, MCP server, CLI runner) and its relay
  `solunivo-cli` (`electron/cli.ts`, a third `pack` entry in
  `vite.config.ts`); the app's update of itself (`electron/updater/`:
  Electron's Squirrel.Mac over the GitHub release of its variant, Restart
  to Update in the App menu and the "Update ready" card in the sidebar).
- `apps/ios` — Expo dev client on expo-router (`app/`: native tabs
  Calendar · Tasks · Search (a stack whose `Stack.SearchBar` is the system
  search field, with the Ask screen pushed on it), Settings as a modal
  holding its own stack of pages
  (`app/settings/`), `+native-intent.tsx` keeps share/OAuth URLs and
  settings codes off the router; `src/ui/EditorHost.tsx` owns every sheet;
  `src/settingsCodeInbox.ts` hands a code that arrives from outside to a
  reader); `@expo/ui` for
  drop-in native controls; zero-hop direct backend; @react-native-ai/apple
  for Apple's on-device model (find a time until the Assistant's model
  is here); llama.rn for the Assistant's own model, which then finds a
  time too, plans Ask's questions and reads captures
  (`src/assistantRuntime.ts`: the download, offered by the Create lesson,
  Settings › Assistant and the Assistant's notice, Wi-Fi
  only unless mobile data is allowed; the Model Spike page measures with
  the same runtime, in both variants); the local Expo modules under `modules/`;
  `expo-maps` draws the editor and event detail maps.
- `apps/web` — the website (solunivo.com): a static landing page and the
  privacy policy (rendered from the root `PRIVACY.md` at build time),
  Astro file-based pages with static React components and Tailwind on the
  brand tokens. Markdown help pages use `src/layouts/Article.astro`.
  The build writes `dist/` (`index.html`, `privacy.html`, Inter cut down
  to the characters the pages draw). One inline script in `<head>`
  (`src/inline/theme.js`) picks the color scheme (the OS, or the footer's
  choice) and the visitor's platform for the download buttons; nothing
  else runs in the browser. The hero shows real screenshots of both apps
  (`src/screenshots/`, light and dark, captured with
  `apps/desktop/e2e/websiteShots.e2e.ts` and the iOS fixture: see
  docs/distribution.md → Website); the on-device AI demo is a CSS
  animation. Its roadmap section lists the native-account and platform
  items of `todo.md`: change the two together. It imports nothing from
  the packages.
- `brand/` — SVG masters, logos, fonts and tokens; `pnpm brand:build`
  (macOS) regenerates the committed app icons, `tokens.css` (the desktop
  and the website import it; the hand-written `tokens/tailwind.css` maps
  the variables to Tailwind utilities for both — the renderer's only
  colors, `themeClasses.test.ts` fails on Tailwind's own palette and on a
  hand-made `hover:underline`; text actions take the shared looks in
  `ui/buttonStyles.ts` — `fonts/inter.css` declares the face for both,
  and `data-theme` on `<html>` follows the OS appearance) and
  `packages/core/src/theme/tokens.ts` (iOS reads it through `useTheme`),
  and CI fails on stale exports via `pnpm brand:check`. Edit
  `tokens/tokens.json` and the masters, never the generated files.

Rules of thumb: I/O, orchestration and validation are Effect (services +
Layers, no thrown exceptions in shared code); pure math (layout,
recurrence) and React components are plain TS. Shared packages ship raw TS
source via `exports: ./src/index.ts` — no build step.

UI state: a value with more than one mode is one tagged union on `kind`
(`Probe` in `ModelSection.tsx`, `ImportStep` in `CodeImportDialog.tsx`),
never flags and nullables that have to agree; a run that is one step of
such a flow is a `kind` of it. An async action on its own — running,
failed, done — is `useAction` (`packages/app-state/src/action.ts`), never
a `busy` kept by hand beside an `error`: `stateShape.test.ts` fails on a
new pair it can tell by its names and lists the ones found so far.
Transitions with three or more events, or worth a test, are a pure
function beside the hook (`actionReducer`, `voiceLoop.ts`), since nothing
here renders hooks in a test. One independent value stays a plain
`useState`. A value a handler or an await reads from the latest render
is `useLatest` (`packages/app-state/src/latest.ts`), never
`ref.current = value` during render, which Oxlint's React Compiler rules
fail on.

## Commands

The gate — `pnpm check`, `pnpm knip`, `pnpm typecheck`, `pnpm test` —
must be green before any commit; `pnpm fix` (`vp check --fix`) applies
lint and format fixes. A pre-commit hook (`vp config`, installed by
`pnpm install`) runs `vp staged` and commits the whole index, so split
commits by staging deliberately.

- `pnpm test` — vitest via vite-plus, unit tests against in-memory
  SQLite; Effect code uses `@effect/vitest` with TestClock.
- `pnpm --filter @calendar/desktop build && pnpm test:e2e` — the desktop
  e2e suite (`apps/desktop/e2e/`, CDP against the built Electron app in
  an isolated profile; the windows open at the back and take CDP input
  only). Spec inventory, launch options and flakiness rules:
  `docs/google-sync-and-testing.md`, "Desktop e2e".
- `pnpm test:e2e:ios` — Maestro flows (`apps/ios/e2e/flows/`) against
  the installed dev client (`pnpm --filter @calendar/ios ios`, or the EAS
  simulator build — `docs/distribution.md`) with Metro running
  (`pnpm --filter @calendar/ios start`). Needs the Maestro CLI at the
  version CI pins (`MAESTRO_VERSION` in `.github/workflows/ci.yml`),
  installed from its release zip as CI's "Install Maestro" step does
  (Homebrew's tap installs the latest release instead), and a JDK 17 or
  later (`JAVA_HOME` set, or `java` on PATH; with Homebrew,
  `brew install openjdk`, then `JAVA_HOME=$(brew --prefix openjdk)`).
  Start Metro with `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture` for the Google
  halves of the flows (and `EXPO_PUBLIC_CALENDAR_MODEL=fixture
  EXPO_PUBLIC_CALENDAR_ONBOARDING=off EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off`
  to match CI's bundle). Flow
  conventions: `docs/google-sync-and-testing.md`, "iOS e2e".
- `MODEL_BENCH=1 E2E=1 pnpm exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts`
  — the model bench: the Assistant's cases under
  `apps/desktop/e2e/bench/cases/` (text, or recordings with transcripts)
  through the tuned path on any served model (the app's file on
  `llama-server`, a teacher on the plain arm), scored by where a person
  would put the event; a table and a report under `output/bench/`, never a
  gate. A recording is heard as the app hears a phrase (the helper's
  listening; Parakeet too when the run names its files) and its place can
  be asked of MapKit, so the `voice` cases (Nik's recordings) measure the
  way from the voice to the draft and say which step lost a phrase.
  `finderBench.e2e.ts` beside it scores find a time's sentences
  (`finder.json`) on the same models, with the word rules and without;
  `askBench.e2e.ts` scores Ask your calendar's questions (`ask.json`)
  part by part, as the app reads each plan. `captureBench.e2e.ts`
  scores capture's texts (`capture/`), and `captureImageBench.e2e.ts`
  its images (`capture-images/`, drawn by `bench:capture-images`):
  Vision's reading, the app's way, against the model looking at the
  image itself.
  `apps/desktop/e2e/bench/train/round.sh` makes the next version of
  that model, step by step (data on DeepSeek V4, the run, the
  checkpoint, the file, the bench, the release, the published data):
  its README, "Running a round", says what to settle first.
  A case marked `"blind": true` is counted and never named: do not read
  the blind cases or a report's answers to them while writing briefs,
  prompts or checks, and a review round leaves them unopened (its
  findings are read by the author). Format and variables:
  `apps/desktop/e2e/bench/README.md`.
- `GOOGLE_LIVE=1 pnpm exec vp test run` — the live Google suite
  (`packages/sync/src/live/*.live.ts`) against the dedicated test account
  over the real API; desktop
  `E2E=1 CALENDAR_E2E_GOOGLE=live pnpm exec vp test run apps/desktop/e2e/googleLive.e2e.ts`;
  iOS `pnpm --filter @calendar/ios test:e2e:live`. Setup and isolation
  rules: `docs/google-sync-and-testing.md`, "Live Google suite".
- `pnpm dev:desktop` — renderer dev server, paired with
  `pnpm --filter @calendar/desktop dev:app`. A run from source is the
  **dev variant** and shares nothing with an installed Solunivo.app: its
  own profile (`~/Library/Application Support/@calendar/desktop`:
  `calendar.db`, `agents.db`, tokens), settings file
  (`~/.solunivo/solunivo-dev.jsonc`), agent socket (`agent-dev.sock`) and
  MCP server name (`solunivo-dev`) — so it can stay signed in to test
  accounts while the installed app holds the real ones. Apple data is
  the exception: Calendar, Reminders and Contacts are the Mac's. To keep
  a dev run away from them (and from sending a second copy of every
  reminder), start it with `CALENDAR_APPLE_CALENDAR=off
  CALENDAR_REMINDERS=off CALENDAR_CONTACTS=off CALENDAR_NOTIFICATIONS=off`.
- `pnpm ios` — `expo run:ios` on the simulator (the dev variant;
  `pnpm --filter @calendar/ios prebuild` regenerates `ios/`).
- `pnpm --filter @calendar/web build` — the website as static files in
  `apps/web/dist/` (`dev` serves it on :5174 with live reload, `preview`
  serves the built output on :4174).
- `pnpm --filter @calendar/desktop build:helper` — build the Swift helper
  (needs Xcode 27 for the macOS 27 SDK; `make` / `package:app` run it
  automatically).
- `pnpm --filter @calendar/desktop package:app` — unsigned .app via Forge
  (signing/notarization activate via `APPLE_*` env vars;
  `SOLUNIVO_VARIANT=beta` packages Solunivo Beta);
  `pnpm --filter @calendar/desktop make` — zipped distributable. CI
  publishes both apps as GitHub releases, which they update themselves
  from (`node scripts/desktop-release.ts`, docs/distribution.md →
  Releases).
- `SOLUNIVO_AGENT_TOKEN=… node apps/desktop/dist-electron/cli.mjs <tool> [--flag value]`
  — the agent CLI against a running dev app (`mcp` serves MCP over stdio,
  `tools` lists the schemas); the packaged app ships it as
  `Solunivo.app/Contents/Resources/solunivo-cli`, which Settings › Agents
  can link as `/usr/local/bin/solunivo`.
- `pnpm brand:build` / `pnpm brand:check` — regenerate / verify the brand
  exports (macOS only: needs `iconutil`).
- `pnpm reset:local` — wipe every local store on this Mac (all three
  desktop variants, keychain keys, e2e profiles, the iOS app on booted
  simulators); see README.

## Hard rules (each learned the hard way — details in docs/)

- Effect is pinned exactly to **4.1.4** (all `effect*` via catalog — the
  rpc/sql/http/reactivity modules are `@stability unstable` and may break
  in a minor). Use `Effect.forkChild`/`forkDetach`/`forkIn` — `Effect.fork`
  and `forkDaemon` do not exist. `Context.Service` is two-stage:
  `class X extends Context.Service<X, Shape>()('id')`. `Layer.effect` is
  curried: `Layer.effect(Tag)(effect)`. `Schema.Literals` takes an array.
  The Reactivity class + `layer` live at
  `effect/reactivity/Reactivity` (deep import).
- Metro (iOS) cannot parse effect's `Migrator` or barrels re-exporting it:
  keep the custom `runMigrations` (`packages/db/src/migrate.ts`) and deep
  imports (`effect/sql/SqlClient`,
  `@effect/sql-sqlite-react-native/SqliteClient`).
- Electron main: never top-level-await `app.whenReady()` — 'ready' fires
  only after module evaluation, so it deadlocks. Promise-chain it
  (`apps/desktop/electron/main.ts`).
- Desktop SQLite is Node's built-in `node:sqlite` (via
  `@effect/sql-sqlite-node`) — no native module, no Electron-ABI
  rebuilds. The whole better-sqlite3 apparatus is retired.
- Oxlint enforces alphabetically sorted object keys/interface members —
  write literals sorted or `vp check` fails.
- Oxlint caps a function's cyclomatic complexity at 40 (`complexity`),
  with no exceptions. When a change takes a function past it, split it
  along a seam the code already names (a gate, a step, a sub-component),
  not into numbered parts, and into pieces of 40 or less. Never switch
  the rule off inline: `scripts/complexityCap.test.ts` fails on a
  directive that names it.
- Oxlint lints with type information (`lint.options.typeAware` and the
  `typescript/*` rules in `vite.config.ts`): a promise is awaited, or
  `void`ed where the callee handles its own failure. A failure value that
  may be a plain object becomes text through `failureText` (core), not
  `String()`, which prints `[object Object]`; `no-base-to-string` flags
  only a value typed as an object, never one typed `unknown`. A switch
  over a union names every case, so a new member fails the lint until
  each switch handles it (`switch-exhaustiveness-check`; a `default`
  only beside them, for input from outside), and `any` stays out of
  typed source (`no-unsafe-*`; iOS's `process.env` is typed by
  `apps/ios/process-env.d.ts`). Source takes no type on trust: no `as`
  that narrows without looking (`no-unsafe-type-assertion`) and no `!`
  (`no-non-null-assertion`); both are off in tests. Decode what comes
  from outside with Schema, narrow with core's guards (`isRecord`,
  `isOneOf`, `NonEmpty`), or type the producer so the reader needs
  neither; a lazy `require` on iOS is typed by
  `apps/ios/native-require.d.ts`, a DOM target by `isElement`
  (`@nkzw/no-instanceof` refuses `instanceof`). A disable says why the
  types can't. Beyond @nkzw's config, `vite.config.ts`
  lists Oxlint's rules that fit and why the rest stay off. Add rules in
  `vite.config.ts`, not on the command line: `vp lint` given several
  `--deny` flags prints nothing and exits 0. The root's own TypeScript
  (`vite.config.ts`, `knip.config.ts`, `scripts/`) is in the root
  `tsconfig.json`: outside a tsconfig, the type-aware linter would lint
  with TypeScript's non-strict defaults and call a needed `!` unnecessary.
- Oxlint runs Effect's recommended rules (`@effect/tsgo`'s preset in
  `vite.config.ts`, every one an error, with the rules beyond it that
  fit and why the rest stay off). A service member that takes no
  argument is an Effect value, not a thunk (`lazy-effect`): a fake reads
  its state inside the Effect (`Effect.sync`), never when it is built,
  and an implementation does no work outside it (`Effect.suspend`). They work
  only once `effect-tsgo patch --oxlint --tsrs` (the root `prepare`, run by
  `pnpm install`) has patched the Oxlint that vite-plus bundles and tsrs,
  its type-aware linter since vite-plus 1.7: an unpatched Oxlint fails
  `vp check` with "Unknown plugin: 'effecttsgo'", an unpatched tsrs with
  "unknown rule: effecttsgo/…". Each `@effect/tsgo` release patches only
  some Oxlint and tsrs versions (its README, "Supported Package
  Versions"), so it moves with vite-plus, by hand: 0.76.0 takes vite-plus
  1.9's Oxlint 1.96 and tsrs 7.1.0-beta.tsrs7, and Oxlint 1.97 (vite-plus
  1.10) waits for a release that names it. Schema classes carry a brand
  (`Schema.Class<X, { readonly brand: unique symbol }>`): build one with
  `X.make(...)` (`new-schema-class`; it checks the fields as `new` does,
  and hands back an instance it is given unchanged), never an object
  literal or a spread.
- The Effect language service is the same rules as an editor's or an
  agent's language server: the `@effect/language-service` plugin in
  `tsconfig.base.json` (repeated in `apps/ios/tsconfig.json`, which
  extends Expo's base) turns on exactly the Effect rules the lint holds
  as errors, with its per-file overrides (`scripts/effectLanguageService.test.ts`
  derives the block from `vite.config.ts` and prints it on a mismatch:
  change a rule there, then paste). Both agents see those errors, and
  the type errors, right after an edit, once the folder is trusted.
  Claude Code loads the server from `.claude/skills/effect-language-service/`
  (its `LSP` tool also hovers, jumps and finds references on
  Effect-aware types: an Effect's Success, Failure and Requirements);
  tsgo answers a file's diagnostics only when asked, so the server runs
  behind `scripts/effect-language-server.ts`, which asks after each edit
  and pushes the answer. Codex has no language server: its `PostToolUse`
  hook (`.codex/hooks.json`, approved once in `/hooks`) runs
  `scripts/effect-diagnostics-hook.ts` after each `apply_patch`, the
  Effect-patched `tsc` on each project the patch touched. Switch an
  Effect rule off with
  `// @effect-diagnostics-next-line <rule>:off -- <reason>`, which all of
  them read; an `oxlint-disable` naming an `effecttsgo/` rule hides it
  from the lint only, and the test fails on one.
- `pnpm knip` (`knip.config.ts`) fails on a file nothing reaches, an export
  nothing reads, and a dependency nothing imports or an import nothing
  declares. Delete dead code rather than ignore it. An entry point knip
  cannot see (a `vp pack` entry, a spec or script run only under an env
  var, by hand or by Maestro) goes into `knip.config.ts`, and every ignore
  there says why.
- Window-level concerns (screen privacy, logging, open-external, the
  `model:*` AI-helper channels (dictation's `model:speech-*` among them),
  `assistant:*` (the Assistant's own model:
  its state, the download, a prompt), `parakeet:*` (Parakeet's state, its
  download, the switch, and a phrase's start, which main answers with the
  names it reads from the backend itself), `sessions:*` (Keep Assistant
  Sessions: the switch, a finished thread kept, Export, Delete All), the
  `reminders:*` / `contacts:*` /
  `appleCalendar:*` permission-status channels, `appleCalendar:open`
  (brings Calendar.app forward), `settings:open`,
  `settingsFile:*`, `auth:cancel` (stops a sign-in waiting on the
  browser), `notifications:take` (the notification clicked last — a
  ref to its event or task, read over rpc), `camera:ask` /
  `camera:read-qr` (the settings-code reader: the camera's TCC status,
  then a frame read by the helper's Vision), `update:*` (the app's update
  of itself: its state and Restart), `onboarding:enabled`,
  `lesson:open` / `lesson:take` (a lesson Settings opened, kept in main
  until the calendar window takes it) and `agents:*`) use plain
  preload IPC; calendar data — reminders, Apple events and contact rows
  included — goes through the typed rpc seam only.
- The desktop has two windows on one renderer bundle: the calendar and
  Settings (`#settings/<pane>`, App menu › Settings… / ⌘,, one at most).
  Each is its own rpc client. Find the main window through `windows.ts`
  (`showMainWindow` / `hasMainWindow`), never `getAllWindows()[0]`;
  broadcasts go to all windows. The agent approval dialog, the conflict
  banner and the dropped-change toast are mounted in the main window
  only.
- Tasks and events are provider-dispatched: Google goes through the
  pending-op queue; Apple writes EventKit synchronously (Reminders mirror
  the result, Apple Calendar events are read through and never stored).
  A field the provider cannot hold (Reminders-only fields on a Google
  list; guests, RSVP or an EXDATE/BYHOUR rule on an Apple event) fails
  with `UnsupportedForProviderError` — never drop it silently. Moving an
  event across accounts/providers is copy-then-delete and drops guests,
  after the UI confirmed `previewMove`'s loss; toward Google the source
  outlasts its queued copy (`PendingOp.copySource`), which Google can
  still turn down.
- Calendar mirrors (`packages/sync/src/mirrors.ts`, core `mirror/`) are the
  one exception to two rules above: their Google copies are written
  straight through the REST client under the engine's gate, never through
  the pending-op queue (copies are derived — the next run recomputes what
  did not land, and the queue would list every copy as an unsynced
  change), and a copy is built from an allow-list of fields, so leaving a
  field out is the point, not a silent drop. A copy carries a marker (a
  derived Google id plus the private `solunivo.mirror` property; an opaque
  `x-solunivo-mirror:` URL on Apple — never register that scheme) and is
  hidden from every read the UI, find-a-time, search, notifications and
  agents share (`EventRepo.getWindow`, the Apple read-through). A mirror
  runs on a device only when every source and the destination resolve
  there, the Google data was pulled minutes ago and no source holds an
  unsynced edit; definitions travel in the settings document, on/off and
  status stay in `mirrors.local`. See docs/architecture.md → Calendar
  mirrors.
- Two synthetic `provider: 'apple'` accounts exist (`apple-reminders`,
  `apple-calendar`): branch with `isAppleRemindersAccount` /
  `isAppleCalendarAccount`, never on `provider === 'apple'` alone.
- The e2e harness sets `CALENDAR_REMINDERS=off`, `CALENDAR_CONTACTS=off`,
  `CALENDAR_APPLE_CALENDAR=off`, `CALENDAR_GEO=off`, `CALENDAR_CAMERA=off`,
  `CALENDAR_CAPTURE_WATCH=off`, `CALENDAR_UPDATER=off` (no run asks
  GitHub for a new version; `updater: { offer }` runs the fixture) and
  `CALENDAR_ONBOARDING=off` (no first-run
  setup or Getting started card over a seeded profile; the onboarding
  spec opts in with `onboarding: 'on'`, and the CI and live iOS bundles
  set `EXPO_PUBLIC_CALENDAR_ONBOARDING=off`, which flow 26's
  `onboarding-fixture` link overrides for its own launch): seeded Apple
  rows must never be replaced
  by a real EventKit sync, no bridge may trigger a TCC prompt or read a
  developer's data, no run may depend on MapKit's network, and a
  developer's screenshot mid-run must not draw the capture hint
  (`captureWatch: 'fixture'` drives it instead). The iOS bundle's
  `EXPO_PUBLIC_CALENDAR_GEO=off` (on in CI) does the same for MapKit; only
  the local `14-location` flow uses the real one. The iOS bundle's
  `EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off` (on in CI and in the live
  bundle) leaves expo-notifications out, as `CALENDAR_NOTIFICATIONS=off`
  does on the desktop: the fixture's task due today would otherwise be
  scheduled and iOS's permission alert would cover the next flow. Apple events come from a fixture
  (`CALENDAR_APPLE_CALENDAR=fixture`), since nothing stores them. Google
  is real by default (a seeded account has no token, so writes stay
  queued); `CALENDAR_GOOGLE=fixture` (desktop) /
  `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture` (iOS bundle, on in CI) swaps in the
  in-process fake API with a signed-in fixture account. The on-device
  model is real by default too; `CALENDAR_MODEL=fixture` (desktop, a
  spec's `model: 'fixture'`) / `EXPO_PUBLIC_CALENDAR_MODEL=fixture` (iOS
  bundle, on in CI) answer with the deterministic model and text
  recognizer from `@calendar/ai` instead, the Assistant's tuned prompt
  included (its grammar: `docs/google-sync-and-testing.md`); the
  harness also sets `CALENDAR_ASSISTANT_MODEL=off`, so no run asks to
  download the Assistant's model unless a spec points it at a file, and
  `CALENDAR_PARAKEET=off` (a spec's `parakeet: 'fixture'` for its
  screens); an iOS bundle on the fixture model leaves Parakeet out unless
  `EXPO_PUBLIC_CALENDAR_PARAKEET=fixture`. `…=live` signs
  the real API in as the dedicated live test account — only the opt-in
  live suites use it (`GOOGLE_LIVE=1` Node files, `CALENDAR_E2E_GOOGLE=live`
  desktop spec, `apps/ios/e2e/live` flows; `google-live.yml` nightly),
  never `pnpm test` / `test:e2e` / `test:e2e:ios`. Live tests create
  their own `e2e-<ts>-<runTag>` calendars and lists (one set per job —
  Google caps calendar creation per day) and assert only on their own
  ids; guest mail is muted (`GuestNotifications`).
- The settings document (`SettingsDocument`, Export/Import and the
  desktop's watched `~/.solunivo/solunivo.jsonc` — `solunivo-dev.jsonc`
  for a run from source) never holds tokens or secrets: accounts are a
  sign-in checklist (kind + email + visibility), an unknown Google
  account imports as `reauth_required`, Apple accounts are never
  connected by an import, and an import never removes anything. The
  desktop e2e harness always points `CALENDAR_SETTINGS_FILE` under its
  temp profile — HOME is not isolated, a run must never touch a
  developer's real file.
- Other agents reach the app only through the agent gateway
  (`packages/agent` `callTool`, hosted in `apps/desktop/electron/agent/`),
  never the rpc seam: nothing below the UI checks a caller or a
  permission, so the gateway enforces everything. Before authorizing a
  write it resolves the item's real container (`resolve.ts`) — EventKit
  and Reminders address items by id alone and ignore the calendar/list a
  caller names. A calendar the grant hides answers NotFound, never
  PermissionDenied. Grants live in `agents.db` and are edited only over
  `agents:*` IPC: never part of `SettingsDocument`, never importable. An
  agent token is shown once and stored only as its SHA-256. Ask-first
  approval is given in the app, never via MCP elicitation; it re-plans
  the write from the stored input and runs it only if the plan's summary
  equals the one the user approved — so a summary must describe the
  whole write and is never shortened (cap input sizes instead). The relay
  runs under `ELECTRON_RUN_AS_NODE`, so the RunAsNode fuse must stay
  enabled. The desktop e2e harness always points `CALENDAR_AGENT_SOCKET`
  and `CALENDAR_COMMAND_DIR` (where Settings › Agents links the
  `solunivo` command) under its temp profile — a run must never listen
  in a developer's `~/.solunivo` or write to `/usr/local/bin`. See
  docs/agent-gateway.md.
- Variants that run side by side: three on the desktop, two on iOS,
  never another. Desktop: Solunivo (`com.solunivo.desktop`), Solunivo
  Beta (`com.solunivo.desktop.beta`, its own icon, CI's build of every
  desktop push to main) and a run from source (dev). Forge packages
  production unless `SOLUNIVO_VARIANT=beta` (`electron/variants.json`
  holds both ids, names and icons) and writes `productName` and
  `solunivoVariant` into the packaged package.json; `electron/variant.ts`
  reads it (a run from source is dev, `!app.isPackaged`) and
  `variantNames` names everything per variant: the profile in
  Application Support (`Solunivo` / `Solunivo Beta` /
  `@calendar/desktop`), the settings file (`solunivo.jsonc` /
  `solunivo-beta.jsonc` / `solunivo-dev.jsonc`), the agent socket
  (`agent.sock` / `agent-beta.sock` / `agent-dev.sock`), the MCP entry
  and linked command (`solunivo` / `solunivo-beta` / `solunivo-dev`) and
  the update feed (the release marked latest / the `beta` prerelease /
  none). `variantNames.test.ts` fails when two variants would claim the
  same thing. iOS: `com.solunivo.app`
  (TestFlight) vs. `com.solunivo.app.dev` (the dev client), switched by
  `APP_VARIANT=development` in `apps/ios/app.config.js`. Unset means
  production, so release jobs set nothing; every dev consumer sets it
  (eas.json's development and `e2e-simulator` profiles, the
  `start`/`ios`/`prebuild` scripts, the iOS e2e jobs,
  `check-devclient.mjs`). The share extension and its app group derive
  from the bundle id (`<id>.share`, `group.<id>`, pinned in
  `plugins/withShareExtension.cjs`), so they differ per variant too.
  CI's `ios-e2e` drives the dev variant as a Release build with the
  commit's JS embedded (`e2e/ci/repack-app.sh`, expo-updates switched
  off), in two shards and without Metro; the dev client with Metro is
  for local runs and the live suite. The variants have different native
  fingerprints: compute one under the `APP_VARIANT` of the build it must
  match. Maestro flows and `simctl` grants name the dev id. Anything two
  installed apps would both claim (a URL scheme, an OAuth client, a file
  under `~/.solunivo`) must differ per variant. Apple data is the
  device's and is shared by both. Keep `app.config.js` plain CommonJS:
  Expo evaluates it on every manifest request, and a `.ts` config is
  transpiled with Babel each time — on CI that pushed the dev client's
  first request past its 10 s budget. Any `apps/ios/package.json` script
  edit moves the native fingerprint too. See docs/distribution.md.
- Event coordinates are only valid while `geo.source` matches the
  location text (`geoMatches`); every local write goes through
  `withConsistentGeo`, and an update PATCH touches the private geo keys
  only when the record has coordinates (values) or the edit dropped them
  (`PendingOp.geoCleared` → nulls). Only vouched coordinates are pushed:
  a typeahead row the user picked, a place candidate the draft thread
  took or the user picked from its chips (`applyPlace`), or ones already
  mirrored; the open-time lookup of free text stays on the device.
  Geocoding runs on demand, never during sync.
- The desktop helper's main thread runs `RunLoop.main.run()`, not
  `dispatchMain()`: MKLocalSearchCompleter never calls back without
  run-loop timers, and a main thread blocked in `readLine()` never
  delivers `EKEventStoreChanged` (stdin is read on a background thread).
- Dependencies: `effect*` exact through the catalog (Dependabot ignores
  them); `react` and `react-dom` pinned exactly to the React Native
  renderer's version (react-dom throws unless it equals react); the
  Expo-bound React Native stack moves only with the SDK (`npx expo install
  --check` is the oracle); `vitest` equals the version vite-plus bundles;
  Babel stays on 7 (the worklets plugin throws under 8).
  The 2-day `minimumReleaseAge` gate is never bypassed, and a
  `trustPolicyExclude` entry is added only by exact version after an audit
  (the comments in `pnpm-workspace.yaml` say how).
- Secrets: `google-oauth.local.json` is gitignored — never commit OAuth
  client config. OAuth tokens live only in TokenStore
  (Keychain/safeStorage), never in SQLite.
- Workflow: one PR per task on a `todo/<slug>` branch off `origin/main` (a
  feature across packages and both apps, or a batch of fixes from one
  origin, is one PR with ordered commits, not a stack) → review rounds
  (Claude Opus, then Codex) and screenshots before anyone can merge → CI
  green (gate, macOS e2e, `PR complete`) → Nik merges. Direct pushes to
  main are blocked. The whole sequence, the PR body's shape and the
  commands: the `ship-pr` skill (`.agents/skills/ship-pr/`); follow it for
  every PR. A shipped item leaves `todo.md` and gets a short record in
  `docs/decisions.md` under its area: the decision, the alternatives
  rejected, what it leaves open, and the PR for the detail — ten lines at
  most. The mechanism goes in the current-state doc it belongs to, never
  in the log, and the test list goes nowhere. The log keeps only what
  still holds: a PR that reverses a decision deletes that record (its own
  names the PR it replaced), and closes an open point by cutting it.
- e2e tests must be date- and scroll-independent: seed relative to "today
  minus N days", locate elements via `scrollIntoView` (harness `locate`),
  and assert relative counts. Desktop specs open an event through the
  harness's `openInspector` / `openEditor` (a grid click shows the
  inspector; Edit opens the editor) and locate by `data-testid`, never by
  a Tailwind class or a computed color (`data-color` carries a block's
  calendar hex). Their page code is a typed function (`cdp.evaluate`,
  `waitUntil`; `e2e/page.ts`), never a string of JavaScript, also not
  through `cdp.send('Runtime.evaluate')`: it names only its own bindings,
  its arguments, the page kit and the page globals `page.ts` lists, and
  `pageFunctions.test.ts` in the gate refuses anything else. Test email addresses
  are made up (`@example.com`), never a real person's. See
  docs/google-sync-and-testing.md.

## Working here

Sessions keep no memory: each may run on a fresh machine with a fresh
clone. What the next session should know (a tool's quirk, a recipe, a rule
Nik stated) goes into the doc, skill or test it belongs to, in the PR that
learned it, never only into a chat or a local memory file.

- Lead with the simplest correct design. A staged or optimised variant is
  an alternative with its cost, not the recommendation.
- A gesture tracks the input 1:1 while it lasts and settles with an
  animation, never the accumulate-then-jump variant
  (`packages/core/src/gestures/wheelPan.ts`,
  `apps/desktop/renderer/calendar/useWheelPan.ts` are the pattern).
- UI: Apple's HIG wins over discoverability (Settings is a window behind
  ⌘,, with no gear in the toolbar), and a rarely used setting gets no
  always-on chrome. Few borders, none on calendar items (a focus or
  selection outline is fine); colors only from the brand tokens, never
  invented ones. The neutral `selection` tint never carries a state alone:
  pair it with a weight, a `primary` fill or a `focus` ring. Cancel and
  Save are large targets (44 pt capsules on iOS). A design canvas only
  approximates the shipped screens: it is no reason to restyle them.
- Never describe the app by comparison to another calendar product, in
  code, docs, the website or a PR: Nik wants no competitor's name in the
  repo.
- Apple's on-device models are on their way out: the app moves to its own
  model. Paths only Apple's models use (their availability notice, the
  "not ready" fallback, prompt workarounds for them) get no polish; name
  such a gap and leave it, but keep them working while they still run
  the find-a-time fallback.
- Build on a Google or EventKit behaviour only once it is verified: the
  "Verified …" sections of `docs/google-sync-and-testing.md`, or a probe
  against the live test account (ask Nik before the first live run). The
  fake Google server mirrors what those sections record of a repeating
  event and nothing more (where Google's answer is not recorded it
  answers as it always did and says so in `unverified`): a series'
  semantics still come only from them and the live suite, never from the
  fake.
- A push that moves the iOS native fingerprint makes CI request an EAS
  build, and the month's builds are few: ask Nik before each such push.
- When Nik forwards someone else's input and asks what you think, assess
  it first (what improves the plan, what to push back on, a better
  alternative) and change the plan only once he picks.
- Dependencies: prefer the actively maintained library with the modern
  API over the popular stale one (`rrule-temporal`, not `rrule`). Never
  `pnpm patch` a dependency's native code: upstream it, work around it in
  JS or live with the limit; ask before a JS-only patch. "Upgrade all
  dependencies" means all of them (Effect, the Actions majors, pnpm
  itself) up to the technical ceilings in the Dependencies rule above, one
  commit per group so any one can be dropped.
- The Assistant reads meaning with its model. No word lists that decide
  what a phrase means (bare turns, command words, place kinds): code may
  check and compute (dates, lookups, shapes, whether a value occurs in the
  words), and a better reading comes from the schema, the prompt or the
  model, measured on the bench. Closed vocabularies (dates, times,
  repeats) may stay rules.
- Training data for a model never holds the outputs of Claude, or of
  another API whose terms forbid training on them: check the weights'
  licence and the API's terms before generating any. DeepSeek V4 through
  DeepSeek's own API is the chosen source. Measuring models with Claude
  (the bench's arms) trains nothing and is fine.
- CI fetches iOS builds from EAS by native fingerprint and never runs
  `xcodebuild` on a runner. macOS minutes are limited: verify on the
  machine first and push fixes in batches.

## Deep docs

- `docs/architecture.md` — data flow, op queue, sync engine, Apple
  Calendar, mirrors, search, recurring model, platform seams.
- `docs/effect-v4-notes.md` — the Effect v4 gotcha catalog (symptom → fix).
- `docs/platform-notes.md` — the same for React Native, Expo, Reanimated,
  Gesture Handler, Metro and the dev client, iOS itself, and Electron and
  the macOS runtime.
- `docs/google-sync-and-testing.md` — verified Google and EventKit
  semantics + testing conventions, CI and flakiness lessons.
- `docs/distribution.md` — CI build/signing pipeline, the desktop's
  releases and updates, TestFlight, EAS updates, the variants, dev
  clients.
- `docs/agent-gateway.md` — MCP/CLI access for other agents: tools,
  permission levels, ask-first, transport, storage, threat model.
- `todo.md` — ranked backlog (tiers by impact, one PR per item).
  `docs/decisions.md` — decision log: the decisions shipped items settled
  that still hold, by area.

Skills (`.agents/skills/`, linked into `.claude/skills/` and `.pi/skills/`):
`ship-pr` for every PR (review rounds, screenshots, the body, the record);
`ios-simulator` for hands-on simulator work (CI's iOS job run locally, a
clean app state, Maestro by hand, race hunts, recordings, lldb, EventKit
probes). The design and animation skills come from emilkowalski/skills
(`skills-lock.json`).
