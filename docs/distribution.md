# Desktop distribution: Solunivo and Solunivo Beta

The Mac app ships as two apps that install side by side, both **signed +
notarized, Apple Silicon (arm64)** zips published as GitHub Releases of
this repo, which each app updates itself from:

- **Solunivo Beta** follows `main`: every push that changes desktop code
  builds it (`desktop-build` in `.github/workflows/ci.yml`) and publishes
  it into the rolling prerelease
  [`beta`](https://github.com/nikgraf/calendar/releases/tag/beta).
- **Solunivo** ships when `apps/desktop/package.json`'s version on `main`
  is bumped past the latest release: release `v<version>`, marked latest.

Both build on `xcode-27`, GitHub's macOS 27 image — the Swift helper
needs the macOS 27 SDK, and the packaged app needs macOS 27 or later:
`LSMinimumSystemVersion` in `forge.config.cjs`, which Finder enforces
with the system's own alert. Arm64 only: Intel Macs are out of the
target group.

## Three desktop variants

|                   | Solunivo                                 | Solunivo Beta                          | Run from source       |
| ----------------- | ---------------------------------------- | -------------------------------------- | --------------------- |
| Bundle id         | `com.solunivo.desktop`                   | `com.solunivo.desktop.beta`            | Electron's            |
| Profile           | `Application Support/Solunivo`           | `Application Support/Solunivo Beta`    | `…/@calendar/desktop` |
| Settings file     | `~/.solunivo/solunivo.jsonc`             | `solunivo-beta.jsonc`                  | `solunivo-dev.jsonc`  |
| Agent socket      | `agent.sock`                             | `agent-beta.sock`                      | `agent-dev.sock`      |
| MCP name, command | `solunivo`                               | `solunivo-beta`                        | `solunivo-dev`        |
| Icon              | `assets/icon.icns`                       | `assets/icon-beta.icns`                | Electron's            |
| Version           | `X.Y.Z`                                  | `X.Y.Z-beta.N`                         | `X.Y.Z`               |
| Updates from      | `releases/latest/download/RELEASES.json` | `releases/download/beta/RELEASES.json` | nothing               |

`SOLUNIVO_VARIANT=beta` packages Beta (`forge.config.cjs`, from
`electron/variants.json`); unset is production. The packaged
`package.json` carries `productName` and `solunivoVariant`, which
`electron/variant.ts` reads; `electron/variantNames.ts` names the rest.
Keychain items (safeStorage), TCC grants, Squirrel's ShipIt job and cache
all follow the bundle id or the name, so the two apps share nothing of
their own: Beta asks for its own permissions and sign-ins, and downloads
its own Assistant model. Apple data is the Mac's, shared by all three: a
Mac running both apps signed in to one account gets every reminder twice
(turn notifications off in one) and runs an enabled mirror twice. The
settings document moves between them through Export and Import.

## Identifying a build

`CFBundleShortVersionString` is the version, the one the updater
compares; `CFBundleVersion` is the short commit SHA (`BUILD_VERSION` →
`packagerConfig.buildVersion` in `apps/desktop/forge.config.cjs`), which
Squirrel ignores (docs/platform-notes.md → Electron):

```
defaults read "/Applications/Solunivo Beta.app/Contents/Info.plist" CFBundleShortVersionString
defaults read "/Applications/Solunivo Beta.app/Contents/Info.plist" CFBundleVersion
```

## One-time secret setup (repo admin)

The job fails loudly (a dedicated `::error` preflight step — Forge would
otherwise silently degrade to an unsigned build) until all six secrets
exist under **GitHub → repo Settings → Secrets and variables → Actions**:

| Secret                       | Value                                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `MACOS_CERTIFICATE_P12`      | Base64 of the "Developer ID Application" cert + private key: export both from Keychain Access as a `.p12`, then `base64 -i cert.p12 \| pbcopy` |
| `MACOS_CERTIFICATE_PASSWORD` | The password chosen during the `.p12` export                                                                                                   |
| `APPLE_SIGNING_IDENTITY`     | The cert's full common name, e.g. `Developer ID Application: Nik Graf (TEAMID)` (`security find-identity -v -p codesigning` shows it)          |
| `APPLE_ID`                   | Apple Developer account email                                                                                                                  |
| `APPLE_PASSWORD`             | An **app-specific password** created at appleid.apple.com (not the account password)                                                           |
| `APPLE_TEAM_ID`              | 10-character team id from the Apple Developer membership page                                                                                  |

Requires a paid Apple Developer membership; create the Developer ID Application
certificate at developer.apple.com → Certificates if none exists yet. The
same `APPLE_*` variables activate signing/notarization for local
`pnpm --filter @calendar/desktop make` runs — the forge config is env-gated.

## OAuth config in the build

Developers supply the desktop OAuth client through env vars or the
gitignored `google-oauth.local.json` (see README). For the builds it
publishes, CI writes `apps/desktop/google-oauth.json` from the
`GOOGLE_DESKTOP_CLIENT_ID` and `GOOGLE_DESKTOP_CLIENT_SECRET` repository
secrets before `make` (`loadOAuthConfig` reads it as its last source, and
Forge ships it inside the package). Without them the job warns and the
build can only show the UI. The desktop client secret is not
confidential (RFC 8252 — it is a public client), which is why embedding it
is fine.

## Versions

The apps are `0.1.0` (root, `apps/desktop`, `apps/ios` and its local
modules; the iOS `expo.version` is its CFBundleShortVersionString); a CI
desktop build's CFBundleVersion is the short commit SHA, Solunivo Beta's
version is `<version>-beta.<commits on main>` (written by `node
scripts/desktop-release.ts stamp` before the build), and iOS build
numbers come from EAS (`appVersionSource: remote`, auto-increment). Bump the
versions together when a release is worth a number: the push to `main`
that changes `apps/desktop/package.json`'s version publishes Solunivo
`<version>` (below), and Beta's next version starts above every earlier
one. The iOS one is not
part of the native fingerprint (Expo's `balanced` preset leaves versions
out), so a bump alone ships as an OTA update: for a build that carries the
new number, run the `iOS` workflow by hand (`workflow_dispatch`) or put the
`testflight` label on the PR. `CHANGELOG.md`
collects what changed between bumps; the decision log in
`docs/decisions.md` has the detail.

## Installing (testers)

The app needs macOS 27 or later; an older Mac refuses to open it with the
system's own alert.

1. Download the zip from the release page:
   [`beta`](https://github.com/nikgraf/calendar/releases/tag/beta) for
   Solunivo Beta, the [latest release](https://github.com/nikgraf/calendar/releases/latest)
   for Solunivo.
2. Unzip it and drag the app to `/Applications`, then open it from there.
   It's notarized and stapled — no Gatekeeper hoops.

From then on it updates itself. An app opened from anywhere but
`/Applications` does not (Check for Updates… says so): Squirrel replaces
the app where it lies. The testing builds from before the releases (an
Actions artifact, version 0.1.0, named Solunivo) are replaced once by
hand; they share the production app's bundle id, but not its data: they
kept it in `~/Library/Application Support/@calendar/desktop`, the folder
a run from source uses, and Solunivo starts empty in `Solunivo`. Before
switching, wait for "All changes synced" (a change still queued there
never leaves) and export the settings; then sign in again, import them
and download the Assistant's model again. The old folder stays.

A database from before the schema baseline refuses to open: the app says so
in a dialog that names its data folder (`~/Library/Application
Support/Solunivo`, or `Solunivo Beta`) and quits. Delete `calendar.db` and
the `calendar.db-*` files beside it there, or run `pnpm reset:local` on a
developer Mac. Deleting the app alone keeps the folder, and with it the
old data.

## Releases and updates

**In the app** (`apps/desktop/electron/updater/`): Electron's
`autoUpdater` (Squirrel.Mac) on the variant's JSON feed, `RELEASES.json`
(`{currentRelease, releases: [{version, updateTo: {name, notes,
pub_date, url}}]}`). It checks a minute after launch, then every hour and
when the Mac wakes. A newer version downloads in the background, checked
against the app's own signature, and installs when the app quits; until
then the App menu's Check for Updates… reads Restart to Update and the
main window's sidebar shows an "Update ready" card with Restart. Nothing else
interrupts: a failed check is only logged (`[updates]` in
`logs/main.log`), and after a failed download the hourly checks pause
until the next launch or a manual check. The rules come from a probe of
Squirrel on macOS 27 (docs/platform-notes.md → Electron). The updater is
off in a run from source, outside `/Applications` and in an unsigned
build; `CALENDAR_UPDATER=off` turns it off, and `=fixture` answers from
the profile (the e2e spec `updater.e2e.ts`).

**On GitHub** (`desktop-release` in `ci.yml`, on ubuntu, the only job
with a write token, never near the signing keychain;
`scripts/desktopRelease.ts` holds the rules and is tested in the gate):

- Solunivo: release `v<version>`, marked latest, with the zip and
  `RELEASES.json`. Its notes are the `## <version>` section of
  `CHANGELOG.md`, else GitHub's generated notes. The `changes` job asks
  for it on a push to `main` whose version is newer than the release
  marked latest and has no tag `v<version>` (before the first release:
  the push that changes the version). GitHub replaces a run that waits
  in main's concurrency group with the next push's, so a bump's own run
  may never run; the next push releases it then. A run that failed is
  redone by rerunning it: the release job leaves a published release
  alone, makes a draft an interrupted run left behind again, and never
  publishes a version older than the latest (that would move the feed
  back).
- Solunivo Beta: one rolling prerelease, tag `beta`, never latest. Each
  push uploads its zip, then replaces `RELEASES.json` (the feed never
  points at a zip that is not there yet), and deletes all but the two
  newest zips, so a download that began a push ago still finishes. A run
  that finishes after a newer one leaves the feed alone, and one that
  cannot read the feed stops rather than guess. The tag stays at
  the first Beta's commit (moving it with the workflow token can be
  refused when workflows changed); the notes name each build's commit.

Watch for:

- **Any release marked latest is production's feed.** Mark nothing else
  latest by hand.
- **A Mac user who is not an admin** gets ShipIt's password prompt when
  an update installs.
- **Raising the OS floor**: Squirrel does not read `LSMinimumSystemVersion`,
  so an update that needs a newer macOS would install on an older one.
  Such a bump needs its own plan (a feed per floor, or a last release
  that says so).
- **The repo must stay public.** Squirrel asks for the feed and the zip
  without credentials, and GitHub answers that for a private repo's
  release assets with a 404: every check would fail.
- **The zips' names carry no platform** (`Solunivo-<version>-arm64.zip`,
  `zipName` in `scripts/desktopRelease.ts`). The 0.1.0 builds still ask
  update.electronjs.org every hour, and it hands a Mac any zip of the
  latest release named `-darwin`, `-mac` or `-osx`: they would install
  the first release on their own and open with an empty profile,
  skipping the switch Installing describes.

## Manual build

Actions → CI → **Run workflow** (`workflow_dispatch`) builds Solunivo Beta
from any branch, signed and notarized, and publishes nothing: the
`desktop-beta` artifact (kept 3 days) holds its zip. Useful after adding
or rotating secrets, and to try a change to the build before it merges.
Its version counts main's commits up to where the branch leaves main, not
the branch's own, so it is numbered like main's Beta of that commit and
main's next Beta updates it.

## CI details worth knowing

- `desktop-build` `needs: gate` (lint/typecheck/unit) but not `e2e` — merge protection
  already required e2e on the PR; a flaky e2e rerun shouldn't block builds.
- The in-CI verification step runs `codesign --verify --deep --strict`,
  `spctl --assess --type execute` (expects "Notarized Developer ID"),
  `xcrun stapler validate` and `solunivo-cli --version` (which must print
  the build's version) against the app extracted from the exact ZIP to be
  published, checks the bundle id, name, version and commit in its
  Info.plist, and checks that the app and helper remain executable.
- The same step checks the app and Swift helper signatures for the Address Book
  and Calendars entitlements, and the app's for the camera
  (`apps/desktop/scripts/check-privacy-entitlements.sh`): the settings-code
  reader opens the camera in the renderer, and the helper only reads the
  frames it is sent. Hardened runtime needs these for the Contacts,
  EventKit and camera permission prompts, even without App Sandbox; usage
  descriptions in Info.plist alone (`NSCameraUsageDescription` sits in
  `forge.config.cjs`) are insufficient.
- `llama-server` rides in Resources beside the helper. It runs the
  Assistant's own model (`apps/desktop/electron/assistantModel/`), and it
  is llama.cpp at the commit llama.rn vendors (`vendor/VERSIONS`), so the Mac
  and the iPhone run the same llama.cpp. `pnpm --filter @calendar/desktop
  build:llama` (`scripts/build-llama-server.sh`, run by `make` and
  `package:app`) fetches that commit and builds one static arm64 binary
  with Metal embedded. It fails if the binary links anything outside the
  system, and keeps a build whose commit and script are unchanged.
  `LLAMA_CPP_SRC=<checkout>` builds from a local clone. CI caches only the
  binary, keyed on the script and `apps/ios/package.json`. osx-sign signs it
  under the hardened runtime with an empty entitlements list
  (`optionsForFile`), not osx-sign's default plist. Both packaging jobs run
  `llama-server --version` from the app.
- The Developer ID cert lives only in a temporary keychain created from the
  secret for the duration of the job and is deleted in an `always()` step.
- Notarization adds ~2–10 minutes; the job timeout is 30.
- Builds ship the Solunivo icon from `apps/desktop/assets/icon.icns`, generated
  from `brand/` by `pnpm brand:build` (see `brand/README.md`).

# iOS: TestFlight + per-PR previews

Every push to `main` triggers the `iOS` workflow (`.github/workflows/ios.yml`),
which is **fingerprint-gated**: the `decide` job computes the commit's native
fingerprint (`npx expo-updates fingerprint:generate`) and compares it against
the `runtime.version` of the latest finished main-channel build
(`eas build:list`). With `runtimeVersion.policy: fingerprint` those are the
same hash, so equality means an OTA update reaches every install of the
latest build. The app needs iOS 27 or later (`ios.deploymentTarget` in
`app.json`; the local modules' podspecs say the same, so their Swift has no
OS availability checks), which the App Store and TestFlight enforce.

- **Unchanged** (JS/TS/docs-only merges — most of them): publishes
  `eas update --branch main` in ~30s; installed TestFlight builds download
  it in the background on their next launch and run it from the cold start
  after that (`updates.fallbackToCacheTimeout: 0`: a launch never waits
  for the update check). No cloud build, no build number.
- **Changed** (native deps, config plugins, SDK bumps, the app icon,
  `ios.infoPlist`, `apps/ios/package.json` scripts): a full EAS build and
  TestFlight submit. The fingerprint runs Expo's default `balanced` preset
  (SDK 58): a native package under `node_modules` counts by name and
  version (the local modules in `apps/ios/modules` and the Swift bridges
  still count by their files), and `eas.json` and the app's `version` are
  left out, so neither alone builds. An icon change can never ship as an
  OTA update, and a PR preview channel does not show it either.
- **Fail toward building**: if the fingerprint or the build lookup errors,
  the workflow builds and emits a warning — a wasted build is visible and
  cheap; a wrongly skipped one strands testers on a stale binary silently.
- `workflow_dispatch` always builds — the manual rebuild escape hatch.
- ios.yml runs the same gate as ci.yml through the reusable
  `.github/workflows/gate.yml` (`workflow_call`) — GitHub can't `needs:` a
  job in another workflow file, so each workflow calls it; the check
  reports as "Gate / Lint, typecheck, unit tests".

The native bridges (`packages/*/swift`) reach the app through symlinks in
`modules/*/ios`, which the fingerprint hashes without following, so
`apps/ios/fingerprint.config.cjs` adds those directories as extra sources
— without it a Swift-only change shipped the previous binary.

When a fingerprint moves and nothing native changed, diff the sources:
`APP_VARIANT=development npx expo-updates fingerprint:generate --platform
ios` in `apps/ios` on the branch and on `origin/main`, then compare the
`.sources` lists (`jq '.sources'`); the one that differs names the
culprit. Seen so far: an edit to any `apps/ios/package.json` script (in a
JS-only PR, leave a dead flag there rather than edit it), and a `.ts` app
config, which pulled Babel's modules in as loaded sources. The `balanced`
preset leaves out a _string_ `runtimeVersion` but hashes app.json's
`{ "policy": "fingerprint" }` object, so pinning that moves the
fingerprint too.

`expo-notifications`' config plugin adds the `aps-environment` (push)
entitlement, which the App Store profile does not carry. Notifications are
local only, so `apps/ios/plugins/withLocalNotificationsOnly.cjs` (listed
last in `app.json` plugins) removes the entitlement again; the resolved
entitlements are visible with `expo config --type introspect`.

`expo-camera` (the settings-code scanner) and `expo-clipboard` (its Copy
as Text) are native modules, so adding them moved the fingerprint. The
camera plugin is configured with `cameraPermission` only and sits before
`withShareExtension.cjs`: passing `microphonePermission: false` would
delete `NSMicrophoneUsageDescription`, which dictation needs. Check both
strings with `APP_VARIANT=development npx expo config --type introspect`.
The JS requires both modules lazily, so an OTA preview on an older binary
does not crash: the scanner says there is no camera and leaves the paste
field, and Copy as Text goes through the share sheet.

`apps/ios/app.json` declares `NSLocationWhenInUseUsageDescription`
although nothing in the app asks for location: App Store Connect's static
scan sees `CLLocationManager` referenced by expo-maps and the CoreLocation
links of the geo and apple-calendar pods, and warns (ITMS-90683) without
it — do not delete the key as unused, the warning returns on the next
upload. Its wording must not claim "nothing leaves your device": place
search is `MKLocalSearch`, a call to Apple's servers. It is declared
directly rather than through expo-maps' `requestLocationPermission`
option, which would also claim Android location permissions. `ios.infoPlist`
feeds the fingerprint, so a change there forces a TestFlight build.

llama.rn (the Assistant's model, and the Model Spike page) is linked in
both variants and compiles llama.cpp from the sources the npm package
ships (`plugins/withLlamaFromSource.cjs`); its postinstall, which would
download a prebuilt framework, never runs (`allowBuilds`). The pod brings
no privacy manifest of its own, and needs none from the app: llama.cpp
touches two kinds of API Apple asks a reason for, file timestamps
(`fstat` in `llama-mmap.cpp`) and boot time (`mach_absolute_time` in its
vendored `miniaudio.h`), and the manifest Expo generates from the other
pods already declares both. A processing mail citing ITMS-91053 after an
upload would mean that changed. The model itself is data the app
downloads (`solunivo-model-download`, a background `URLSession`), not code.

FluidAudio (Parakeet, which reads dictation's phrases:
`packages/ai/swift/ParakeetBridge.swift`, compiled into
`modules/solunivo-speech`) is linked in both variants too, as a pod from
its git repository pinned to a commit (`plugins/withFluidAudioPod.cjs`):
its releases on CocoaPods trunk stop at 0.7.8. Moving the pin moves the
native fingerprint. It brings no privacy manifest either; the API it
touches that Apple asks a reason for is file timestamps (its model cache
and downloader), which the generated manifest already declares. Its
models are data, fetched from Hugging Face into the app's caches when
the user agrees, at pinned commits. The Mac helper links the same
commit as a SwiftPM dependency (`apps/desktop/helper/Package.swift`,
`Package.resolved` committed); the helper's build fetches it from
GitHub.

Two comparison caveats, both fail-safe. The baseline is the latest
_finished_ build, not "what testers run": installs still on an older
fingerprint silently stop receiving updates until they install the newer
build (and a finished build whose TestFlight submission failed already
failed CI loudly, so it can't go unnoticed). And `testflight`-label builds
from PR branches also land on channel `main`, so an unmerged native PR's
label build shifts the baseline — JS-only merges then full-build until
that PR merges, after which its merge ships as an OTA on top of the label
build instead of rebuilding.

Every PR push publishes an **OTA preview update** with
`eas update --channel pr-<number>` in ~30s and comments the channel name on
the PR. The first push creates channel `pr-<number>` pointing at a
same-named branch; a later one publishes to the branch the channel points
at. (`--branch` alone creates only the branch, and the app, which asks for
a channel, gets a 404.) Closing the PR deletes the channel, then the branch
with its updates (`preview-cleanup`). Deleting a channel also deletes the
EAS builds on it, so a preview whose channel has one is left in place,
branch included; no profile builds on a `pr-*` channel. A PR's runs share
a concurrency group keyed on its number (label runs a second one), not on
`github.ref`, which is `refs/heads/main` for a merged PR's close and would
put it in main's group.

## Two iOS variants: production and dev

The app exists twice, and the two install side by side on one device:

|               | Production                       | Dev                                                     |
| ------------- | -------------------------------- | ------------------------------------------------------- |
| Bundle id     | `com.solunivo.app`               | `com.solunivo.app.dev`                                  |
| Name, icon    | Solunivo, the light icon         | Solunivo Dev, the dark icon                             |
| EAS profiles  | `testflight`                     | `development`, `development-simulator`, `e2e-simulator` |
| Distribution  | TestFlight, later the App Store  | internal (ad hoc) and the simulator CI drives           |
| URL schemes   | `solunivo`, its Google redirect  | `solunivo-dev`, its Google redirect                     |
| Google client | `app.json` → `googleIosClientId` | `DEV_GOOGLE_IOS_CLIENT_ID` in `app.config.js`           |
| Meant for     | the real accounts                | test accounts, Metro, Maestro                           |

`apps/ios/app.json` is the production app as written;
`apps/ios/app.config.js` layers the dev variant on top when
`APP_VARIANT=development`. **Unset means production**, so a release job
that forgets the variable can never ship the dev identity — `ios.yml` sets
nothing. The dev side sets it everywhere it is needed: the two development
profiles and `e2e-simulator` in `eas.json`, the `start` / `ios` / `prebuild`
scripts, the `ios-e2e` and `live-ios` jobs, and `check-devclient.mjs`.
Keep `app.config.js` plain CommonJS: Expo evaluates it on every manifest
request and transpiles a `.ts` config with Babel each time, which pushed
the dev client's first request past its 10 s budget on CI.

What that buys and what it does not:

- iOS keys the database, the Keychain (OAuth tokens), permissions and
  notification settings on the bundle id, so the two apps share nothing of
  that. Sign the dev app in to test accounts and leave the real ones to
  production.
- **Apple data is the device's, not the app's.** Both apps see the same
  Calendar, Reminders and Contacts once granted. To keep the dev app off
  real Apple data, do not grant it those permissions — and leave its
  notifications off, or birthdays and Apple events remind twice.
- The variants have **different native fingerprints** (name, bundle id,
  schemes, icon and `extra` are all hashed). A fingerprint only matches a
  build when it is computed under that build's `APP_VARIANT`; `eas update`
  for TestFlight runs without it and is therefore production's.
- Two installed apps must not claim the same URL scheme — iOS picks one
  arbitrarily, and a Google sign-in could return to the wrong app. Hence
  the separate scheme and the separate OAuth client (an iOS client is
  bound to one bundle id, and its redirect is its reversed client id).
  Production also drops expo-dev-client's generated `exp+solunivo` scheme,
  which only a dev launcher can answer.
- The dev client is a debug build that loads from Metro. Away from the Mac
  it opens to the dev launcher, so it is a development tool, not a second
  everyday app. A separate "beta" app in App Store Connect is deliberately
  not part of this.

### One install per variant

Within a variant the platform rule still holds: iOS allows one installed
copy of `com.solunivo.app`. You can't have several PR builds side by side.
Instead:

- **JS/TS changes (almost all agent PRs)** — keep the installed TestFlight
  build and switch channels in-app: **Settings › Advanced › PR Preview** → enter
  `pr-<number>` (from the PR comment) → Load, and the app restarts into the
  PR's update. Running Now › Branch names the branch the running update
  came from; Channel is the one the build asks for at every launch, kept
  on the device until "Back to Main". If the PR already runs, Load says so;
  if it has no update for this build's runtime (natively behind or ahead
  of the build), Load says that and keeps the previous channel. Before
  CI's first publish the channel doesn't exist: Load shows EAS's 404 and
  keeps the previous channel too. Back to Main offline runs the build's own
  bundle until main answers; if the cache already dropped that bundle, the
  page asks for a force-quit, since only a cold start stores it again. Once the PR closes its channel is gone, and a
  phone still on it gets no updates until "Back to Main".
- **Native changes** (new native deps, config plugins, Expo SDK bumps) change
  the update **fingerprint** (`runtimeVersion.policy: fingerprint`), so OTA
  previews from such PRs are invisible to the installed build — deliberately,
  they'd crash it. Add the **`testflight` label** to the PR: CI ships a real
  TestFlight build; install it (replaces the current one), then load the PR
  channel in-app.
- TestFlight itself also lets you switch between any processed builds
  (TestFlight app → Previous Builds).

## One-time setup (done — kept for re-setup)

The EAS project id is in `app.json`, the ASC app id (`6803542567`) is in
`eas.json`, `EXPO_TOKEN` is set, and TestFlight builds ship. If
credentials ever need recreating:

1. Expo account: `pnpm exec eas login` in `apps/ios`, then `eas init` (writes
   the project id into app.json) and `eas update:configure` (fills
   `updates.url`).
2. App Store Connect: run the first `eas build --profile testflight`
   interactively — EAS creates + stores the distribution cert and an ASC API
   key; `eas submit` can create the ASC app for `com.solunivo.app`. Put the
   ASC app id into `eas.json` → `submit.testflight`.
3. Repo secret **`EXPO_TOKEN`** (expo.dev → Account settings → Access
   tokens). Until it exists, a `preflight` job emits a `::warning` and
   **every publishing job skips quietly** — deliberate, so agent PRs
   aren't blocked before setup, but it means a missing/expired token
   shows up as skipped jobs, not red ones.
4. Google OAuth: one iOS client per variant, each matching its bundle id
   (`com.solunivo.app`, `com.solunivo.app.dev`; see README) — sign-in
   needs the one that belongs to the installed app.
5. TestFlight internal testing: add yourself (and teammates) as internal
   testers in App Store Connect — internal builds need no Apple review.

## When an EAS build fails before building

`eas build` stopping in its credentials step with Apple's 403 "PLA
Update available … your team's Account Holder … must agree to the latest
Program License Agreement" (seen registering the share extension's
bundle id) is not the code: Apple blocks the App Store Connect API until
the Account Holder accepts the new agreement at
developer.apple.com/account. That is Nik's action; once he has, rerun
the failed jobs (`gh run rerun <run> --failed`; one right after accepting
still got the 403, so give it a few minutes). Each failed attempt still
takes a build number from EAS's remote counter, which is harmless.

eas-cli 27 also stops `eas build` when pulling the project's EAS
environment variables fails (24 went on without them); the reasons are on
stderr.

## Costs / quotas

EAS free tier: ~30 cloud builds/month; OTA updates are effectively free at
this scale. The fingerprint gate means main merges only consume builds on
native changes; JS-only merges and the per-PR path cost no builds at all.
The CI jobs run on ubuntu; the actual iOS builds run on EAS.

## Simulator dev client (EAS build — preferred)

Build in the cloud, download, install:

```sh
cd apps/ios
pnpm exec eas build --platform ios --profile development-simulator
pnpm exec eas build:run --platform ios --latest   # downloads + installs on a booted simulator
pnpm --filter @calendar/ios start                 # Metro, then open the app
```

This is the dev variant (`com.solunivo.app.dev`, "Solunivo Dev"): the
profile sets `APP_VARIANT=development`, and so does the `start` script —
Metro has to serve the dev variant's config (its Google client id) to the
dev client. No Xcode toolchain, no signing (simulator builds are
unsigned), and the artifact is a URL anyone on the team — or an agent —
can install from. Costs one build from the EAS quota. `build:run` picks a
booted simulator; the downloaded `.tar.gz` also works by extracting and
dragging the `.app` in.

**Rebuild the dev client only when native code changes** (a new native
module, config plugin, Swift bridge change, or Expo SDK bump). JS-only
changes reload over Metro. `apps/ios/scripts/check-devclient.mjs` (run by
`pnpm test:e2e:ios`) warns when the installed client's fingerprint differs
from the working tree's (what a stale client looks like:
`platform-notes.md`; installing the matching build by fingerprint: the
`ios-simulator` skill). A dev build loads from Metro: **Settings ›
Advanced › PR Preview** still shows the channel controls there, but
expo-updates refuses the override and the page shows its error.

Maestro e2e (`pnpm test:e2e:ios`) runs against this dev client, so install a
fresh one before those flows after a native change.

Both simulator profiles (`development-simulator`, `e2e-simulator`) build
only arm64 through Fastlane's `GYM_XCARGS=ARCHS=arm64`. They run on Apple
silicon Macs, including the CI runners. `@react-native-ai/apple` 0.13's
Spotlight tool compiles for devices and arm64 simulators but references a
type absent from the x86_64 simulator SDK; EAS's default universal
simulator build fails in `AppleLLMImpl.swift`. This is a build-profile
setting, not a patch to the dependency. Check the package's Swift sources
against both simulator architectures before restoring Intel builds.

The same profile has a second consumer: the nightly `live-ios` job
(`google-live.yml`) fetches the `development-simulator` build whose
fingerprint matches the commit (`eas build:list --fingerprint-hash`, then
the archive URL) and keeps the extracted `.app` in the Actions cache keyed
on that fingerprint.

CI's `ios-e2e` job does the same with a third profile, `e2e-simulator`:
the dev variant (same bundle id, so not a third variant) built in Release
configuration for the simulator, without the dev client. The job embeds
each commit's JS into that build (`apps/ios/e2e/ci/repack-app.sh`) and
runs it with no Metro — see docs/google-sync-and-testing.md. Only a commit
with a **new** native fingerprint and no finished build for it makes a job
request one, so the quota cost is one simulator build per native change
and profile — the same economics as the TestFlight gate. Running `eas
build --profile e2e-simulator` locally after a native change means CI
finds it ready. The jobs compute the fingerprint under
`APP_VARIANT=development` (job-level env); without it they would look up
production's hash and never find a build. The `balanced` preset leaves
`eas.json` out of the fingerprint, so an edit to a build profile alone
still finds the old build: run `eas build --profile <profile>` for it by
hand.

## Device dev client (next to the TestFlight app)

The same variant on a phone, installed beside the production app:

```sh
cd apps/ios
pnpm exec eas device:create                              # once per device: registers its UDID
pnpm exec eas build --platform ios --profile development # interactive the first time
```

Internal distribution is ad hoc: the device has to be in the provisioning
profile, and the first build for `com.solunivo.app.dev` needs an
interactive Apple login so EAS can create the App ID and the profile.
The same goes for the share extension (`com.solunivo.app.share` /
`com.solunivo.app.dev.share`, declared by `plugins/withShareExtension.cjs`
through `extra.eas.build.experimental.ios.appExtensions`) and the app
groups both targets share (`group.com.solunivo.app` /
`group.com.solunivo.app.dev`): the first build after adding them — one
`--profile testflight` and one `--profile development`, run
interactively from the branch — creates the extension App IDs, adds the
App Groups capability to the main ones and regenerates the profiles.
`ios.yml` runs the TestFlight build non-interactively on a fingerprint
change, so this has to happen before that merge lands.
Install from the build page's link or QR code. It needs no App Store
Connect record. With Metro running on the same network
(`pnpm --filter @calendar/ios start`), the dev launcher lists the server.

### Local Xcode build (fallback)

```sh
pnpm --filter @calendar/ios prebuild   # regenerate ios/ + install pods
pnpm --filter @calendar/ios ios        # expo run:ios — compiles locally, boots the simulator
```

Useful for debugging native code or working offline. First compile takes
~10-20 minutes. `apps/ios/ios/` is generated and gitignored — if it gets into
a weird state, rerun prebuild with `--clean`. Xcode 27 has no Simulator.app:
`expo run:ios` and `expo start --ios` bring the device up in Device Hub
instead (Expo CLI 57.0.28 and later), and `simctl` works as before.
CocoaPods dies with "Unicode Normalization not appropriate for
ASCII-8BIT" (prebuild still reports success) in a shell without a UTF-8
locale, which is what an agent's shell often has: `export
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` first. A build that crashes before
any JS on iOS 27 is the scene check (`platform-notes.md`).

A new local module needs its pods before the build (`expo run:ios` does
not install them again): in `apps/ios`, `APP_VARIANT=development npx expo
prebuild --platform ios --no-install`, `pod install` in `ios/`, then
`APP_VARIANT=development npx expo run:ios --device <simulator> --no-bundler`,
about 15 minutes clean since llama.rn compiles from source. To install a
build without touching the client already on the simulator (a "before"
to keep), build with `xcodebuild -workspace ios/<Name>.xcworkspace -scheme
<Name> -configuration Debug -sdk iphonesimulator -derivedDataPath
<scratch>/dd build` (about 6 minutes incremental) and `xcrun simctl
install` the `.app` from there.

An iOS module's Swift can be typechecked without CocoaPods: `swiftc
-typecheck` against a stub `ExpoModulesCore` module. Swift 6 makes
`NSLock.lock()` unavailable in async code; use `withLock`.

# Website (solunivo.com)

`apps/web` is the public site: the landing page and `/privacy`, which is
the root `PRIVACY.md` rendered at build time (edit the Markdown, never the
page). Astro renders file-based routes to static HTML. The landing page
uses React components at build time and shares the desktop renderer's
Tailwind utilities in `brand/tokens/tailwind.css`.

```sh
pnpm --filter @calendar/web build     # → apps/web/dist/ (index.html, privacy.html, assets/)
pnpm --filter @calendar/web preview   # serve dist/ on http://127.0.0.1:4174
pnpm --filter @calendar/web dev       # live-reloading dev server on :5174
```

The output is static files, so any static host serves it: GitHub Pages,
Cloudflare Pages, Netlify and `preview` all serve `/privacy` from
`privacy.html` without a redirect, which keeps the canonical URL and the
links slash-free. The only script is inlined in `<head>`
(`src/inline/theme.js`): it sets `data-theme` on `<html>` from the OS
appearance or the footer's Auto / Light / Dark choice (kept in
`localStorage`), rewrites each `<picture>`'s dark `<source>` to follow
that choice, and sets `data-platform` from the user agent so the
stylesheet shows the right download buttons (macOS and iPhone get their
own; Windows, Linux and Android are told the platform is on the roadmap,
linked to the page's roadmap section, and offered the nearest one). Without JavaScript the page follows the OS for its colors and pictures
(`tokens.css` carries the dark set for a page with no `data-theme`),
hides the scheme switch and shows the macOS buttons.

The build cuts the brand's variable Inter down to printable ASCII,
Latin-1, typographic punctuation and every character the pages draw
(about 91 KB instead of 344 KB, both axes kept), names it after its new
bytes and preloads it. Astro serves the full font in development. Anything in
`apps/web/public/` (robots.txt, a host's `_headers`) is copied into
`dist/` as it is, and the build stops if a page or asset would overwrite
one. It also stops on a rendered class no CSS rule selects and on a CSS
variable nothing defines, which is how a token renamed in `tokens.json`
but not in `brand/tokens/tailwind.css` shows up.

Checking the built page in headless Chrome: it keeps a window at least
about 500 px wide, so a phone width needs CDP's
`Emulation.setDeviceMetricsOverride`; each concurrent run needs its own
`--user-data-dir`, or it exposes no page target; and it never focuses the
page, so `:focus` styles are checked with a forced style. Two Tailwind
`leading-*` classes on one element resolve by their order in the CSS,
not in the class list.

## Adding a help article

Create a Markdown file under `apps/web/src/pages/help/`. For example,
`connect-google.md` publishes at `/help/connect-google`. Use the shared
article layout and put the visible heading in the body.

```md
---
layout: ../../layouts/Article.astro
title: Connect a Google calendar
description: Add your Google account to Solunivo.
---

# Connect a Google calendar
```

## Screenshots on the page

The hero shows the real apps on a fixture week (`src/screenshots/`, WebP,
one file per scheme; nothing on them is a real account or person).
Recapture them when the apps' look changes:

- **Mac:** `pnpm --filter @calendar/desktop build`, then
  `SHOT_OUT=<dir> E2E=1 pnpm exec vp test run apps/desktop/e2e/websiteShots.e2e.ts`
  writes `desktop-light.png` and `desktop-dark.png` (a 1440 × 900 window,
  the Google fixture, an iCloud calendar and a Reminders list from the
  Apple fixtures, dark through `Emulation.setEmulatedMedia`). It also
  writes the week's Google events and tasks to `google.json` for the
  iPhone capture. The spec skips without `SHOT_OUT`.
- **iPhone:** the dev client on the booted simulator with Metro
  started from the repo root as `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture
  EXPO_PUBLIC_CALENDAR_MODEL=fixture EXPO_PUBLIC_CALENDAR_ONBOARDING=off
  EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off CI=1 pnpm --filter @calendar/ios
  start --clear --no-dev --minify` (the `start` script sets
  `APP_VARIANT=development`). Use a clean capture worktree for the
  temporary fixture edit. Before starting Metro, create the ignored directory
  with `mkdir -p apps/ios/build`, copy `google.json` there and
  temporarily replace `apps/ios/e2e/fixtures/google.ts` with
  `export { default as googleFixture } from '../../build/google.json';`.
  Use a fresh simulator profile in the same time zone as the Mac fixture
  (Europe/Vienna). Select Wednesday of the captured week so the day view
  shows user interviews, the dentist and school pickup. Capture with `xcrun simctl
  io <udid> screenshot` once per `xcrun simctl ui <udid> appearance
  light|dark`, then restore the regular iOS fixture.
- Convert with the root's `sharp` (`.webp({ quality: 84 })`, the Mac at
  2400 px wide, the iPhone at 900) into `apps/web/src/screenshots/`.

Hosting and DNS for solunivo.com are not set up yet. Until a public build
exists (`releases` in `src/links.ts`), the download buttons lead to the
download section, which says the apps are in private testing. CI's path
classifier treats `apps/web/` as neither app's code: a website-only
change runs the gate (which builds the site), not the macOS jobs.
