# Platform troubleshooting

Start with the symptom. For install steps see [builds and releases](distribution.md).
For test failures see [CI diagnostics](google-sync-and-testing.md#ci). For SQL,
atoms and RPC see [Effect notes](effect-v4-notes.md).

## iOS touches and layout

| Symptom                                   | What to check                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The tap after deleting a row does nothing | The row unmounted before touch delivery finished. Defer removal with `setTimeout(action, 0)` as in `GroupedList.tsx`.                  |
| A picker tap only closes the keyboard     | A modal inherits the outer scroll view's responder behavior. Set `keyboardShouldPersistTaps="handled"` on that scroll view.            |
| A swipeable row ignores presses           | Use Gesture Handler's `Pressable` inside `ReanimatedSwipeable`. `hitSlop` cannot extend beyond a parent. Enlarge the parent if needed. |
| A horizontal chip row grows or collapses  | Set `flexGrow: 0` and `flexShrink: 0`. Put flexible horizontal controls in a row wrapper.                                              |
| An input is unreadable in dark mode       | Set the text color explicitly. If the caret overrides a selection, apply the selection after focus settles.                            |
| VoiceOver announces icon names            | Hide decorative symbols from accessibility and label the row itself. Put test IDs on independently rendered elements, not nested text. |
| A banner loses taps near the bottom       | The native tab bar covers the content. Check the actual safe-area inset first. Search already includes the bar in its bottom inset.    |

## Gestures and animation

- **A drag stays active.** Two long-press pans can activate before UIKit chooses a winner. The losing pan may never finalize. Use one pan and choose move or resize from the touch position in `onBegin`, before the finger drifts.
- **A drag is cancelled the moment it starts.** Its `onDeactivate` reports `canceled`. A parent restyled on activation (an `opacity` below 1, a first `transform`) becomes a stacking context, and Fabric moves its children to a new native parent, which ends their touches. Set `collapsable={false}` on that parent.
- **Empty space around controls must take a hold.** Do not nest a second long-press pan around theirs. Lay a view with its own pan underneath and set `pointerEvents="box-none"` on the containers above it.
- **The pager jumps one column.** React positions the strips. The UI thread applies the pan transform. Do not reset that transform from a layout effect that can race the native mount.
- **A worklet crashes only on device.** Resolve defaults that use imported constants inside the function. Captured values are not available during parameter initialization. Do not spread gesture options into workletized object hooks. Use literal objects and mark shared callbacks with `'worklet'`.
- **A value stays at its first render in the app, though the source looks right.** The React Compiler keeps the result of a call without reactive arguments. A hook that subscribes with `useSyncExternalStore`, drops the value and then calls a getter returns the first answer for good. Work the result out from the value the subscription gives. `builtForIos.ts` lets a test run a hook as Expo builds it.
- **A module variable read and then cleared in an effect is always empty in the app.** The React Compiler (1.0.0) turns `const waiting = pending; pending = undefined; use(waiting)` in a hook into a read after the write. Take and clear it in a plain module function, which the compiler leaves as written (`takePending` in `invitationRequests.ts`).
- **Reanimated warns about reading `.value` during render.** Check whether the React Compiler memoized a closure over a shared prop. If confirmed, opt that hook out with `'use no memo'` and memoize gesture configs manually. A new config object resets native state.
- **Feedback disappears with Reduce Motion.** Keep a visible state cue that works without animation. Do not make a transition the only way to see what changed.

## Navigation and sheets

- Push a nested Settings route from outside its stack with `{ withAnchor: true }` to keep Back. `usePathname` can lag a push by a render. Track a requested navigation until it arrives.
- To return to the calendar from outside, call `router.dismissTo('/')`. From a route over the tabs (the editor, Settings), `router.navigate('/')` pushes a second copy of the tabs, and the next `router.back()` removes that copy instead of the sheet.
- Wait for a discard guard to clear before calling `router.back()`. A route can unmount before UIKit finishes dismissing its sheet. Let `EditorHost.tsx` delay the next presentation.
- A transparent header can give a scroll view a negative resting offset. A forced scroll to zero may cover short content. Clamp to the adjusted bounds and wait for the new content size before scrolling.

## Expo, Metro and the dev client

1. **Wrong JS or flags:** start Metro with `pnpm --filter @calendar/ios start --clear` and the intended `EXPO_PUBLIC_*` values. They are embedded at bundle time. `CI=1` disables watching. Relaunch after restarting Metro. The repacked CI app never reads Metro.
2. **Missing module or crash at bundle load:** run `pnpm --filter @calendar/ios check:devclient`. Install the [matching build](distribution.md#simulator-dev-client) with `pnpm ios:devclient`. For local builds, install pods after adding a native module.
3. **No logs:** Metro shows `console.log` and `console.warn` from development bundles, not the Effect logger or production bundles. Use the [simulator probes](../.agents/skills/ios-simulator/PROBES.md) for native logs.
4. **Crash before JS starts:** check the iOS 27 scene lifecycle. A normal scene starts React Native. `maytide-background-launch` starts a headless host for a launch without a scene. The simulator does not run `BGTaskScheduler` like a phone.

### Native boundaries

- Keep order-sensitive work inside the Expo `AsyncFunction` closure. Separate Swift tasks can run out of order. Type adapters against native exports. Build fakes from native behavior, not the adapter under test.
- Copy shared images into the app cache **before** `clearSharedPayloads()` removes the inbox. Keep the inbox on copy failure. Delete the temporary copy when capture finishes.
- After an `expo-sharing` upgrade, check the generated extension's display name and `MainTargetUrlScheme`. Verify camera and microphone usage strings with `APP_VARIANT=development npx expo config --type introspect` in `apps/ios`. Disabling the camera plugin's microphone permission can remove the string dictation needs.
- Keep `withLocalNotificationsOnly.cjs` last so it removes the push entitlement. Keep the location usage string for linked Maps APIs. Place search contacts Apple even though the app does not request the user's current location.
- A background notification action can arrive before JavaScript starts. Save the answer natively in `maytide-invitation-answers` first. Cancelling scheduled notifications does not remove delivered ones.
- FluidAudio reaches the Mac helper through SwiftPM and the iPhone through CocoaPods, pinned to one commit in both. After moving the pin, compile both: a library can build under SwiftPM and fail as a pod. Its 0.18.8 uses Swift's `package` access, which needs the `-package-name` flag that only SwiftPM passes; `withFluidAudioPod.cjs` sets it on the pod's target. A local compile takes about ten minutes and saves a failed EAS build: `pnpm --filter @calendar/ios prebuild`, then `xcodebuild` on `MaytideDev.xcworkspace` for the simulator with `CODE_SIGNING_ALLOWED=NO`.
- FluidAudio's Cohere pipeline reads audio past 35 s in overlapping windows when it finds the language itself, which loses sentences in Japanese and Chinese; it cuts at pauses by itself only for a language it is told. `ParakeetBridge.swift` asks for `.pauseAligned()` where dictation listens in one of them. A cut inside a sentence can leave a full stop there. FluidAudio's check that a model's files are whole (`ModelCache`) is internal, and for Cohere nothing public replaces it: the bridge keeps its own list of the files and sizes a finished download brought (`maytide-download-complete`, in `cohere-transcribe-2.0-nano/q8`).
- To run `ParakeetBridge.swift` on a Mac without the app or Apple's recogniser, make a throwaway SwiftPM executable outside the repo that links the helper's FluidAudio checkout (`.package(path:)` to `apps/desktop/helper/.build/checkouts/FluidAudio`, Swift 5 language mode), symlinks the bridge and calls `ParakeetEngine.shared`: `configure`, `choose`, `state`, `download`, `readPhrase` with an `AVAudioPCMBuffer` read from a WAV. `say -v Kyoko -o x.aiff` and `afconvert -f WAVE -d LEI16@16000 -c 1` make speech in a language nobody here records.

### Hermes

Node tests can pass while iOS fails. Use a copy and `sort`, `reverse` or
`splice` instead of `toSorted`, `toReversed` or `toSpliced`: the lint
(`no-restricted-properties` in `vite.config.ts`) rejects them in every source
the iOS bundle can include, the fakes and e2e fixtures too. For time zones,
use `runtimeZoneId` for the engine and `canonicalZoneId` for display. A valid
V8 spelling can fail on Hermes. Keep the [Intl compatibility layer](../packages/core/src/time/intl-compat.ts)
in place for Temporal.

`Intl`'s locale on the iPhone is the language the app runs in, not the one the
iPhone is set to ([Speech](#speech), The iPhone's language). Dictation and the
speech model offered go by one function, `dictationLocale` in
`apps/ios/src/dictationLanguages.ts`, which takes Automatic from
`automaticLanguage.ts`: change what Automatic comes to there, never in one of
the two. Automatic is unknown until the recogniser's languages were asked for:
whatever goes by it also listens for it becoming known
(`automaticLanguage.subscribe`), as the speech model's offer does.

Dictation can only listen in a language Apple's `SpeechTranscriber` has. On
macOS 27.2 it lists 45 locales in 25 languages (`supportedLocales`): Cohere
reads nine of them (de, en, es, fr, it, ja, ko, pt, zh), Parakeet six, and
none is one of the 16 languages only Parakeet reads. So the offer comes to
Cohere for every language that can be picked there; the rule for Parakeet
waits for Apple to add one. The iPhone's list was not read: the simulator's
recogniser lists none. `DictationTranscriber` has more (33 languages, Swedish,
Czech and Ukrainian among them), but the Language page lists the first's.

## MapKit

- A region biases results but does not restrict them. Check both name and distance. Offer uncertain matches instead of silently selecting a distant namesake. Ignore stale completions and limit requests.
- Use `oneLineAddress` to normalize multiline addresses. Prefer structured locality data to parsing postal strings.
- Do not build a place database from MapKit results. Nearby searches return a limited sample, not a complete list. Keep only temporary data needed for the feature.
- Set the point-of-interest filter on `preferredConfiguration`. Match the snapshot aspect ratio, leave space for the Apple Maps logo and avoid a street-level rectangle crossing 180° longitude. See [placeMap.ts](../packages/core/src/geo/placeMap.ts).

## Speech

Test dictation on a device. On the simulator, “Audio format is not supported”
can mean `SpeechTranscriber` is unavailable. Check `isAvailable` first.
`DictationTranscriber` returns words quickly. `SpeechTranscriber` can lag or
include nearby voices. Do not use `SpeechDetector` alone to decide when a
phrase ends. The user chooses Mic Mode in Control Center while recording. The
app can read the mode, not set it.

**The iPhone's language.** `Intl.DateTimeFormat().resolvedOptions().locale` is
the language the app runs in, not the one the iPhone is set to: English on every
iPhone while the app has no translations (`en-DE` on a German one). The
iPhone's own languages are `Settings.get('AppleLanguages')` from React Native,
first choice first. Dictation's Automatic takes the first of them the recogniser
has (`automaticLanguage.ts`) and falls back to the app's. A language counts as
one the recogniser has when its language part equals that of a listed locale. On
macOS 27.2 that agreed with `SpeechTranscriber.supportedLocale(equivalentTo:)`
for all 1,072 system locales, and it answered a locale for each of its 25
languages with every region an iPhone may add (`es-DE`, `zh-Hans-AT`), and for
ids that are no such pair (`es-419`, `hi-Latn`, `zh-Hant`, `en-001`). The
recogniser listed 45 locales there, among them no Swedish, Dutch, Hungarian,
Danish, Norwegian or Finnish, and `en-AT` came to `en-US`. The simulator's
recogniser lists none, so Automatic is the app's language there. A second
language stored in the language now listened in counts as Automatic
(`secondAfter`), in dictation and in Settings. To run the app as another device:
`xcrun simctl launch "$UDID" app.maytide.dev -AppleLanguages "(de-DE)" -AppleLocale de_DE`.

## On-device models

- **Assistant:** serialize requests on each llama.rn context. Concurrent calls fail with “Context is busy.” `stopCompletion()` signals cancellation, not completion. Strip template and reasoning text before parsing JSON. Measure reused tokens with `tokens_evaluated − prompt_n`, not `cache_n`.
- **Performance:** recurrent models can reread the whole prompt. The simulator runs llama.rn without Metal. Measure on a phone before drawing conclusions. Use the [bench](../apps/desktop/e2e/bench/README.md).
- **A model server from the iPhone:** App Transport Security allows plain http only on the local network (`.local` names, IP addresses, unqualified hosts). A server elsewhere needs https, as Settings → Assistant says. The first request to a host on the network asks for Local Network access (`NSLocalNetworkUsageDescription`). The simulator never asks and reaches the Mac at `localhost`.

## Electron

### Startup and credentials

- Chain `app.whenReady()` rather than awaiting it at module level. Keep the Swift helper's main thread in `RunLoop.main.run()` for EventKit notifications. Read standard input off that thread.
- For a sign-in Google "didn't renew" or "didn't accept (invalid_client)", check the [desktop OAuth client](../README.md#set-up-google-sign-in) before asking the user to reconnect.
- If token access hangs, look for a Keychain prompt. Only the user should answer it. `safeStorage` needs a ready app and access to the key. A test's `--use-mock-keychain` key changes at each launch.
- The Mac's log is `logs/main.log` in the app's data folder, 1 MB and one older file. It takes `console.warn` and `console.error`, Effect's warnings and errors, a crash and a window's render error. Effect prints every level with `console.log`, which the file leaves out, so a runtime's warnings reach it only through `fileLoggerLayer` (`electron/log.ts`): give it to any new `ManagedRuntime` in the main process.
- Handle wake and unlock via `powerMonitor`. A timer can run late after sleep: Chromium's do not count it, so wait for a time of day in a window with `atClockTime` or `watchToday` (`wallClock.ts`), which look at the clock once a minute. In tests, advancing system time alone does not advance `performance.now()`.

### Windows and input

- Wait for saves before closing. Destroying a window interrupts its RPC calls. Do not rely on `pagehide` to save. Disconnect the old client on a full navigation because request IDs restart on reload.
- `showInactive` can omit `show`. Listen for `ready-to-show` too. A `localStorage` change reaches another window asynchronously.
- Call `preventDefault` only when the renderer handled a shortcut. Otherwise the Mac Edit menu handles it. For undo, distinguish typing since focus from a draft change. CDP needs the editing command explicitly.
- If `position: sticky` fails, check ancestors for `overflow: hidden` or `auto`. Use `overflow: clip` when clipping alone is intended. A sticky element creates its own stacking context.
- A page cannot read the Mac's accent color. CSS `AccentColor` and the default focus ring are Chromium's own fixed blue (`#0075FF`) and orange (`#E59700`). Read `systemPreferences.getAccentColor()` and `getColor('keyboard-focus-indicator')` in main, and again on `nativeTheme`'s `updated`, which also fires for a new accent color. `accent-color-changed` does not fire on macOS, and `getColor` kept answering with the light appearance's color after `themeSource` went dark (Electron 45 probe), so the dark one is looked up. See [systemColors.ts](../apps/desktop/electron/systemColors.ts).
- Tailwind's `transition-colors` covers `outline-color`: a focus ring fades in from the text color unless the unfocused element already holds the ring's color.
- Test notification actions in a signed app. Keep the notification object alive until the user answers or closes it. `details.actionIndex` identifies the action.
- A page can refuse a trackpad scroll only at its first event. Once that one scrolls, Chromium sends the rest, momentum included, as not cancelable, and `preventDefault` does nothing. Set `overflow: hidden` on the scroller until the stream is quiet instead; `scrollTop` still moves it. Wheel events sent through CDP or `sendInputEvent` carry no phases and stay cancelable, so a test that uses them misses this (`monthView.e2e.ts` ignores the refusal itself).

### Updates

A signed macOS 27 probe confirmed these rules for [the updater](../apps/desktop/electron/updater/store.ts):

- Compare the feed's `currentRelease` with `CFBundleShortVersionString`, not the build SHA. Numeric components put `beta.10` after `beta.9`.
- Do not start a check while another runs or after an update is staged. A second request can return `304` and disable `quitAndInstall()` even though a normal quit still installs the update.
- `quitAndInstall()` relaunches without the original arguments. Check `~/Library/Caches/<bundle id>.ShipIt/` for install logs. A missing feed reports an error, not “up to date.”

## Lint and type checks

- Add rules in [vite.config.ts](../vite.config.ts). Ensure files belong to a strict `tsconfig`. Multiple `--deny` flags can appear to pass without checking the rules.
- The repo's own rules live in [scripts/lint/maytide.ts](../scripts/lint/maytide.ts), an Oxlint JS plugin in `lint.jsPlugins`, with `RuleTester` cases beside it. Import the plugin API from `vite-plus/lint/plugins`, not `oxlint`. Without types, `maytide/no-class-selector` knows a selector by where it goes: a new harness or page-kit method that takes one joins its lists, and a helper's selector parameter is named `selector`.
- For “Unknown plugin: effecttsgo” or an unknown Effect rule, check the root `prepare` script. `pnpm install` patches both Oxlint and tsrs. Upgrade Vite+ and `@effect/tsgo` together.
- [effectLanguageService.test.ts](../scripts/effectLanguageService.test.ts) prints the matching plugin blocks for `tsconfig.base.json` and `apps/ios/tsconfig.json`. For a justified exception use `// @effect-diagnostics-next-line <rule>:off -- <reason>`. An Oxlint disable does not reach the editor.
- Read mutable state inside `Effect.sync` or `Effect.suspend`, not when constructing a fake. Keep Node-specific code out of `packages/ai`.
- `no-base-to-string` also flags `String()` and `${}` of an `unknown` outside tests. Type a `.catch` callback's error `: unknown` (`use-unknown-in-catch-callback-variable`), since an `any` slips past it. Give a caught failure to `failureText` for a log and to `errorMessage` for a person, which leaves out the error's name. Lint keeps `failureText` out of the screens and `app-state`. A tagged error a person can meet needs a `message` in plain words, or it reads "Something went wrong."; add it to `packages/sync/src/failureWords.test.ts`. Narrow any other value (a JSON field, a `_tag`) with `typeof`. `scripts/` narrows too: CI checks it out alone, without core.
- React checks reject reading or writing refs during render. Use `useLatest` for callbacks, `useEffectEvent` for non-triggering reads and a store for clocks.
- `no-restricted-imports` refuses React's effect hooks outside [scripts/lint/effectFiles.ts](../scripts/lint/effectFiles.ts). React's own rules catch state set straight in an effect, not a step taken through a callback. `effectFiles.test.ts` fails when a listed file has no effect left: take it off the list. A new hook for a timer, an observer or a device may join it. An override's options replace the rule's, so every `no-restricted-imports` in `vite.config.ts` names all its groups again.
- Knip may miss environment-specific test globs or dynamic member access; it reads `vp pack` entries from `vite.config.ts` itself, and a redundant entry fails `pnpm knip`. Confirm a real caller before adding a documented exception in `knip.config.ts`.

### Effect checks for T3

T3 can start agents in the folder above the checkouts. Those sessions miss the project's Claude Code plugin and Codex hook. On a dedicated account with trusted checkouts, run `pnpm install` and then `node scripts/install-agent-tooling.ts` from the Calendar root. Restart the agents. Repeat the installer after changes to `scripts/agent-tooling/` or `scripts/agentTooling.ts`.

- Claude Code loads `~/.claude/skills/effect-language-service/` for every session. It runs one language server for all checkouts, preferring the session folder, then its `calendar/`, then the child with the most recently modified relay. Outside Calendar it can fail and leave TypeScript without a server. Remove that plugin directory to disable it.
- Codex runs the user hook in `~/.codex/hooks.json` after `apply_patch`. The installer asks `codex app-server` to approve the hook's current hash. Rerun the installer if that approval goes stale. The hook runs each affected checkout's own diagnostics script. Both launchers run scripts only in the Git worktrees of the repository selected at installation. New worktrees qualify automatically, so use trusted branches. A separate clone needs its own installation, which replaces the previous selection.
- Inside a trusted checkout, approving the project hook too can produce duplicate reports. Claude Code may list the second TypeScript plugin under `/plugin` errors.

## Shell and tooling

- In zsh, export each variable. `env $COMMON …` can pass all flags as one assignment and silently skip a benchmark. Use `printf '%s'` for JSON, not `echo`.
- Test Actions scripts under Bash with `set -o pipefail` and `jq -e`. Handle expected empty `grep` results explicitly. Use `RELEASE_ZIP`, not `ZIP` or `ZIPOPT`: the archive tool reads those as options.
- If plain Node cannot resolve a TypeScript script's imports, use `node_modules/.bin/jiti <script.ts>`.
