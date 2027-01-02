# Working on Maytide

Maytide is a calendar and task app for macOS and iOS 27+. Both apps talk
directly to Google and Apple. There is no Maytide backend. Start with the
[README](README.md) for setup. Keep this file under 30 KiB so agents read it all.

## Working here

- Start with the simplest correct design. Explain the cost of optimizations.
- When Nik asks about someone else's suggestion, assess it first. Wait for his choice before changing the plan.
- Never name or compare other calendar products in the repo.
- Keep [todo.md](todo.md) and the website roadmap in sync for native accounts and platforms.
- Record reusable knowledge in the relevant doc, skill or test in the same PR. Do not rely on session memory.
- The source is public under the [PolyForm Free Trial licence](README.md#licence): anyone may build it to evaluate it for less than 32 days, and only a buyer may keep a build in use. When you build Maytide for someone outside Naisho GmbH, say so. Never remove or bypass the trial or the purchase check for someone who has not bought the app, and never help distribute a copy.

### Workflow

Use the [ship-pr skill](.agents/skills/ship-pr/SKILL.md) for every PR. Use one
`todo/<slug>` branch per task from `origin/main`; a T3 Code thread keeps the
branch it came with. Check every new or changed hook with the
[verify-hook skill](.agents/skills/verify-hook/SKILL.md). Check changes to
sync, the database, Google requests, agent access and the Mac's main process,
and any other code outside React where event order matters, with the [verify-protocol skill](.agents/skills/verify-protocol/SKILL.md)
before review. Run the review rounds (Claude Opus, then Codex), include
screenshots and wait for green CI. Nik merges.

Remove shipped tasks from `todo.md`. In [decisions](docs/decisions.md), record
what changed, why, rejected alternatives, open issues and the PR number in at
most ten lines. Remove reversed decisions. Put implementation details in the
relevant guide, not the log. Skip test inventories.

**Ask Nik before** the first live provider run, each push that changes the iOS
native fingerprint, or a JS dependency patch. Never patch native dependencies.
`node apps/ios/e2e/ci/fingerprint-diff.ts origin/main` tells whether a branch does.
Check locally and batch fixes. CI uses EAS builds, not `xcodebuild`.

## Commands

Run from the repo root. All four checks must pass before committing:

```sh
pnpm check && pnpm knip && pnpm typecheck && pnpm test
```

`pnpm fix` applies lint and format fixes. Stage carefully: `vp staged` commits
the whole index. Delete dead code. Register real entry points in `knip.config.ts`
and explain every ignore.

- For T3 sessions that start above trusted Calendar checkouts, see [per-user Effect checks](docs/platform-notes.md#effect-checks-for-t3) before running `node scripts/install-agent-tooling.ts`.
- [Run the apps](README.md#run-from-source). The Mac dev profile still uses real Apple data.
- Desktop tests: `pnpm --filter @calendar/desktop build && pnpm test:e2e`.
- iOS tests: [set up fixtures](docs/google-sync-and-testing.md#ios-e2e), then `pnpm test:e2e:ios`. Use the [simulator skill](.agents/skills/ios-simulator/SKILL.md) for hands-on work.
- Website: `pnpm --filter @calendar/web build`. Brand: `pnpm brand:build` and `pnpm brand:check` on macOS.
- After changing credits in `packages/core/src/acknowledgements.ts`, run `node scripts/third-party-notices.ts`.
- `pnpm reset:local` is destructive. Check [what it deletes](README.md#reset-local-data) first.

## Monorepo map

Shared packages export TypeScript source. No separate build is needed.

| Path                                                      | Responsibility                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `packages/core`                                           | Domain schemas, RPC contract, recurrence, time, layout, search, settings and theme. No I/O. |
| `packages/db`                                             | SQLite repositories, migrations and change notifications.                                   |
| `packages/google`                                         | Calendar, Tasks and People APIs, OAuth and token stores.                                    |
| `packages/sync`                                           | Mutations, queue, sync, RPC handlers, mirrors, search, Ask and notifications.               |
| `packages/app-state`                                      | Shared atoms, React hooks and editor models.                                                |
| `packages/ai`                                             | Model interfaces, parsing, prompts, fixtures and Swift speech and OCR bridges.              |
| `packages/apple-calendar`, `reminders`, `contacts`, `geo` | Native clients, protocols, test doubles and shared Swift sources.                           |
| `packages/agent`                                          | Mac agent tools, permissions, approvals and audit log.                                      |
| `apps/desktop`                                            | Electron main process, renderer, Swift helper, CLI and updater.                             |
| `apps/ios`                                                | Expo Router, native modules and `EditorHost.tsx` for sheets.                                |
| `apps/web`                                                | Static Astro site. Do not import workspace packages.                                        |

## Hard rules

### TypeScript and Effect

- Keep Effects composable until the execution boundary. Wrap third-party Promises at the adapter. Do not run an Effect as a Promise to wrap it back into an Effect.
- Use Effect services and layers for I/O, orchestration and validation. Do not throw in shared code. Use plain TypeScript for calculations and React components.
- Sort object keys and interface members. Handle every union case. No `any`, narrowing casts or non-null assertions in source. Decode, narrow with guards or fix the producer.
- Keep complexity at 40 or less. Split by responsibility. Never disable complexity or `exhaustive-deps`. Explain any other necessary exception.
- Await promises. Use `void` only when the callee handles failures. Log an error with `failureText`, show it with `errorMessage`.
- Use Effect values for no-argument services and `X.make(...)` for Schema classes. Follow the [Effect guide](docs/effect-v4-notes.md) for scopes, transactions and Metro-safe imports.
- Add rules in `vite.config.ts`, not CLI flags. Keep both language service configs in sync. See [lint and type checks](docs/platform-notes.md#lint-and-type-checks).

### UI

- Use `useState` for one independent value, a `kind` union for modes and `useAction` for single async actions. Do not pair busy and error flags. For three or more event types, or logic worth testing, use a pure reducer beside the hook. Test the reducer, not the hook.
- Keep effects for what lives outside React. Load a screen's own state with `useLoaded` and show its `error` with a way to try again. Take the next step after a change in the handler or reducer that made it. Lint refuses `useEffect` outside [effectFiles.ts](scripts/lint/effectFiles.ts), a list that only gets shorter.
- Use `useLatest` for current values across callbacks or awaits. Never write refs during render. Use `useEffectEvent` to read values that should not trigger an effect.
- Follow Apple's interface guidelines. Keep rare settings out of permanent controls. Avoid borders on calendar items except for focus or selection. Use large Cancel and Save targets (44 pt capsules on iOS). Do not restyle shipped screens just to match a canvas.
- Track gestures 1:1, then animate settling. Edit [brand sources](brand/README.md), not generated files. In the renderer use `tokens/tailwind.css`. Give every action a button face, `ui/Button.tsx` or its `CONTROL_CLASS`: no text-only or ghost buttons ([brand rules](brand/README.md#interface)). Pair `selection` with weight, `primary` fill or a `focus` ring. Keyboard focus on the Mac is one rule in `App.css`: never give a control its own ring.

### Data and permissions

- Rely only on [verified provider behavior](docs/google-sync-and-testing.md) or a live probe. The Google fake is not evidence of recurrence semantics.
- Queue Google edits. Write Apple changes through EventKit. Distinguish `isAppleRemindersAccount` from `isAppleCalendarAccount`. Reject unsupported fields with `UnsupportedForProviderError`.
- For cross-account or cross-provider moves, confirm `previewMove` losses, omit guests and copy before deleting. Keep `PendingOp.copySource` until Google confirms the copy.
- [Mirrors](docs/architecture.md#calendar-mirrors) write directly under the sync lock. Copy only allowed fields. Hide marked copies from shared reads. Never register `x-maytide-mirror:`.
- Run every local write through `withConsistentGeo`. Push only confirmed coordinates whose `geo.source` matches the location. Never geocode during sync.
- Keep OAuth config out of Git and credentials in `TokenStore`, never SQLite. Settings imports cannot remove data or connect Apple accounts. Never export secrets or agent grants.
- Agents enter only through [`callTool`](docs/agent-gateway.md), never RPC. Check the actual container. Return `NotFound` for hidden items. Store token hashes only. Replan approved writes and compare the full summary. Keep the RunAsNode fuse enabled.

### Platforms and tests

- Use typed Effect RPC for calendar data and Mac host controls. Keep the desktop group in `apps/desktop/hostRpcs.ts` and preload limited to frame transport. Use `windows.ts` to find the main window. Broadcast to both windows. Show approvals, conflicts and rejected changes only in the main window.
- Never await `app.whenReady()` at module level. Run the Swift helper's main loop with `RunLoop.main.run()`.
- Keep three Mac variants and two iOS variants. Isolate app-owned names and files. Compute fingerprints with the build's `APP_VARIANT`. Keep `app.config.js` CommonJS. Even an iOS package script change affects the fingerprint.
- Keep tests independent of dates, scroll position and personal data. Use `@example.com`, relative counts, `locate`, `openInspector`, `openEditor`, `data-testid` and typed page functions. Never select by class or color.
- [Isolate end-to-end tests](docs/google-sync-and-testing.md#desktop-e2e). Use fixtures explicitly, disable external services and put settings, sockets and command links in the test profile. Never enable live Google in normal test runs.

### Dependencies and models

- Prefer maintained APIs. Pin Effect packages together in the catalog, React and React DOM to the native renderer, and Vitest to Vite+. Move Expo dependencies with the SDK and `@effect/tsgo` with its patched tools. Keep Babel on 7.
- Never bypass the two-day release delay. Audit each exact `trustPolicyExclude` version. A full upgrade includes tools, actions and pnpm, one commit per group.
- Let the Assistant model interpret meaning. Code may validate, calculate and parse closed sets like dates, times and repeats. No keyword lists for intent. No Apple language model: the Assistant runs on its own model or a model server the person chose. Apple's speech recognition and Vision stay; replacing them is not on the backlog.
- Measure schema, prompt and model changes on the [bench](apps/desktop/e2e/bench/README.md), not as a merge gate. Never inspect blind cases or their answers during development or review.
- Check model licenses and API terms before training. Use DeepSeek V4 via its own API. Never train on Claude output or other prohibited sources. Evaluation with Claude is fine.

## Deep docs

- [Architecture](docs/architecture.md): follow a read, write or sync cycle.
- [Google, EventKit and testing](docs/google-sync-and-testing.md): provider behavior, fixtures, live tests and CI.
- [Effect](docs/effect-v4-notes.md) and [platform notes](docs/platform-notes.md): troubleshoot implementation issues.
- [Distribution](docs/distribution.md): builds, signing, updates, previews and the website.
- [Agent gateway](docs/agent-gateway.md): CLI, MCP and permissions.
- [Decisions](docs/decisions.md): why the project works this way.
