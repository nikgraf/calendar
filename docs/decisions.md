# Decision log

These choices still shape Maytide. For how they work, see the
[architecture guide](architecture.md). For the full history, run
`git log --first-parent --format='%as %s'`. To find a removed entry, run
`git log -S 'entry title' -- docs/decisions.md`.

## Product and distribution

- **Separate Google projects for development and releases** (2027-01-02, #640).
  Use `maytide-dev` for dev sign-in and nightly tests. Publish its OAuth
  audience without submitting verification so a grant lasts beyond a week.
  This removes the test-user allowlist. Keep `maytide` for signed builds
  and explicit release checks. Reusing the release grant in nightly tests
  would hide development configuration errors. Retire the old iOS dev
  client after active checkouts and builds have moved and sync works.
- **VAT included in both price estimates** (2026-12-31, #626).
  Show about €40 for Mac and €20 for iPhone, including VAT, alongside
  each download so visitors can see the expected total. Both imprints
  identify Naisho as operator and media owner and give the Maytide
  address for direct contact.
- **Show pricing beside both homepage downloads** (2026-12-30, #623).
  Two steps separate the free beta from the later one-time purchase per
  app. Keeping the estimates visible saves visitors a click and makes the
  timing clearer than a caption beneath the buttons. Final prices and
  the duration of the published beta remain open.
- **Pay once, per platform** (2026-12-27, #569). Everything is in the app
  for a trial, then it is read-only until bought, once for the Mac
  and once for the iPhone. A purchase is kept for good and
  covers every update to version 1; a new platform is a new purchase.
  Support is not part of the price. Rejected: a free tier with paid extras
  (more accounts and mirrors are too little to pay for, and the Assistant and
  the agent gateway are for everyone), a subscription, and one purchase for
  both apps, which needs an entitlement carried between devices without a
  server. Open: the trial's length (31 days at most, #570), what read-only
  still does, and priority support as a yearly plan or a business licence.
- **Source to read and try, not open source** (2026-12-27, #570). The repo
  is under the PolyForm Free Trial License 1.0.0: anyone may build and change
  Maytide to evaluate it for less than 32 days, and nobody may distribute it.
  The terms of sale will license a buyer to build from source on the platform
  bought, and on the iPhone to switch the purchase check off in their own
  build. No outside pull requests. Rejected: an open-source licence, a grant
  that cannot be withdrawn for an app that is the whole product; PolyForm
  Shield, which lets anyone keep a self-built copy unpaid; a licence written
  for us. Open: the terms of sale, and Nik confirming Naisho GmbH as the
  copyright holder.
- **Official beta builds** (2026-12-31, #627). Cover the free testing
  period separately from PolyForm's source evaluation period. Show the
  terms beside the download because a click can go directly to the ZIP.
  Keep sale terms for the actual checkout. Explain website requests,
  email and TestFlight separately from sync so readers know which data
  reaches Naisho. Review the outstanding provider and licence decisions
  in the [release checklist](legal.md).
- **The apps are called Maytide** (2026-12-26, #561). They take the website's
  name with the bundle IDs `app.maytide` and `app.maytide.desktop`, a new Expo
  project and new Google clients. A clean break: nothing the test builds
  stored is read, so people sign in again, and mirror copies those builds made
  show as ordinary events unless deleted first. Rejected: moving old profiles
  over and reading old mirror markers, code to keep forever for a handful of
  installs. The repo and its `@calendar/*` packages keep their names.
- **Separate installs** (2026-12-08, #100, #423). Mac users can run Maytide,
  Beta and Dev side by side. iOS has production and Dev. Separate profiles let
  people test changes without opening their usual database in a newer build.
  Apple calendars and reminders are still shared through the OS.
- **Mac releases** (2026-12-08, #423, #428). Ship signed, notarized Apple
  silicon builds. Stable follows versioned GitHub releases. Beta follows one
  rolling prerelease. Hosting the update feeds there avoids sending each Mac's
  version to another service. The updater ignores the minimum OS version.
- **No Mac release without Google sign-in** (2027-01-01, #638). A release
  build stops when the Google client is missing, and CI looks for it in the
  finished ZIP. A warning in a green run is not read, and such an app looks
  fine until someone adds an account. A copy packaged by hand can still lack
  it, so the app then names the download instead of the developer setup.
  Rejected: shipping `google-oauth.local.json`, which would put a developer's
  own client in any app they hand on.
- **iOS previews** (2026-11-17, #229, #231, #348). Each PR has its own update
  channel. A preview needs a compatible native build. Launch the installed
  version without waiting for an update so a slow network can't block startup.
- **Portable settings** (2026-10-24, #97, #243). A file or QR code transfers
  settings without pairing devices or running a server. Compressed base32 is
  compact in a QR code and survives pasting. Never transfer credentials or
  agent permissions.
- **A settings code waits its turn** (2026-12-23, #523). On the iPhone a code
  opened from outside while another code or file is being read stays in the
  inbox until that screen is free; the newest one wins. It was dropped without
  a word. Rejected: refusing it with a message, which makes the person scan
  again. The wait covers a queued screen change through Expo Router's
  experimental `unstable_useIsNavigating`. Open: a code that waited while the
  setup went on to "Copied" is read on the way back or after Finish, and one
  opened during an import on Settings File still opens Read Code over it.
- **Copying settings on the Mac, when steps overlap** (2026-12-24, #528). The
  code reader keeps reading behind the open file panel. A chosen file beats a
  code, and a cancelled panel takes nothing away. A failed import keeps its
  preview, so it can be tried again; it used to close it. On "Copied" a Google
  sign-in and macOS's permission questions run side by side, and the sign-in
  has a Cancel. Rejected: one action at a time, as on the iPhone, where the
  sign-in covers the app. On the Mac a forgotten browser tab would block every
  other button for five minutes. Open: one Google sign-in runs at a time.
- **Startup failures** (2026-12-01, #374, #392, #505). Check each migration's
  ID and name. Append new migrations rather than renaming old ones. If a
  database has an unknown history, explain the failure instead of deleting
  local edits: the Mac in a dialog, the iPhone in place of its tabs, which
  read the start's own answer rather than each read's failure. No retry in
  the same launch, since the runtime keeps a failed build. Open: after a good
  start, a SQL error on one of the calendar's settings reads still leaves it
  loading.

## CI and dependencies

- **Dependencies** (2026-09-14, updated 2026-11-01). Pin Effect packages
  together because the app uses unstable APIs. Match React and React DOM to
  the native renderer, even for patch releases. Upgrade related packages in
  separate groups so a broken group can be rolled back on its own.
- **Code checks** (2026-12-10, #297, #298, #442, #444, #446). Cap complexity
  at 40 without exceptions. Use type-aware lint and the Effect language
  service to catch unsafe assumptions and missing dependencies before runtime.
- **Effect checks for T3** (2026-12-10, #447). Sessions that start above
  the checkouts miss the project plugin and hook. Install launchers once
  per user so new worktrees get diagnostics without separate approvals.
  Keep the checks in the checkouts so installed copies cannot drift.
  Restrict both launchers to that repository’s registered worktrees.
- **Hooks are checked in every PR** (2026-12-24, #525). Before the reviews, a
  changed hook or component is modelled with react-tla and the real code run
  against the model: 18 of the first 20 checked had a bug. `PR complete` wants
  every changed React file named, state logic checked, and a new check when
  checked code changes after the commit it names. Models and the library stay
  out of the repo, bar the skill's frozen example: a model goes stale with the
  code. Rejected: a CI job over kept models, and a check the author decides on
  alone, as #514 and #518 fixed bugs in lines no pattern spots. Nik waives a
  mechanical edit with `skip-hook-check`. Open: after about five PRs, whether
  it finds what the reviews miss.
- **Check the order of events outside React** (2026-12-30, #621).
  A changed protocol is modelled with TLA-ts before the reviews and the real
  code replayed against it. Models stay out of the repo, where they go stale.
  On five trial PRs the checks found lost events, to-dos and guests that the
  tests had not; the reviewers still found some 26 order bugs, nearly all in
  steps the model left out.
- **The protocol check is required** (2027-01-01, #636). Nik's decision after the
  trial. `PR complete` wants it for sync, the database and Google requests, by
  the hook check's rules, plus a line on what the model leaves out. Nik waives
  it with `skip-protocol-check`. Rejected: leaving it to the author. Open: the
  script sees that a check is reported, not that it was a good one.
- **It covers agent access and the Mac's main process too** (2027-01-02, #644).
  A lost step there loses a sign-in or settings, or lets an agent do more than
  it was allowed. The model and dictation services of `packages/ai` count as
  well. Left out: packages with next to no order of events, and Swift, which
  TLA-ts cannot read. Existing code there is audited once, an area a night from
  2027-01-03: unchanged code gives the same answer, so there is no standing
  schedule.
- **Guards as lint rules** (2026-12-20, #491, #493, #497). A guard a built-in
  Oxlint rule can state lives in `vite.config.ts` with its reason: the array
  methods Hermes lacks, Effect's migration runner, and failure text through
  `failureText` (`no-base-to-string` with `checkUnknown`, outside tests). A
  promise's caught error is typed `unknown`, since that rule ignores `any`.
  The lint names the line and reads code, not text. Rejected: tests that grep
  the source, and custom JS plugin rules, which get no type information; write
  one only for a mistake that keeps arriving. Agents get a failure's own
  message, never its fields. Open: tests and the bench keep `String()`.
- **Own lint rules** (2026-12-18, #492). Class selectors in the desktop e2e
  specs were such a mistake: the written rule had not stopped 26 of them. So
  `maytide/no-class-selector`, the repo's first JS plugin rule, fails them.
  Without types, it knows a selector by where it goes, since `'.json'` reads
  as one too. Rejected: a one-off cleanup alone, and flagging every dotted
  string. Open: a selector passed through other names or built by `+` goes
  unread.
- **Short contributor guide** (2026-12-10, #445). Keep `AGENTS.md` under
  30 KiB so the 32 KiB reader limit doesn't cut off project rules. Put examples
  and troubleshooting in the relevant guides.
- **One CI result** (2026-12-13, #467). GitHub counts a skipped job as passed,
  so a broken condition or a cancelled run looked green. One job now compares
  every result with what the change needed. Listing every job in a branch rule
  was rejected: skips still pass there and each new job needs a settings change.
- **Green CI before a merge** (2026-12-24, #532). The rule on `main` requires
  CI result, so a merge can't outrun its tests. Rejected: requiring each PR to
  contain the latest `main`, since every merge would then cost the other open
  PRs a full CI run. Open: two PRs that are green apart can still break `main`
  together, as #516 and #520 did.
- **Provider tests** (2026-12-11, #450). Run the same Google scenarios against
  the fake and the live service. The fake gives fast feedback on PRs. Only a
  live run can tell us whether the fake still matches Google.
- **Generated tests** (2026-11-18, #341, #353, #356). Generate short, repeatable
  sequences of edits and syncs. They catch interactions that single examples
  miss. Keep focused examples for known regressions.
- **iOS test builds** (2026-12-07, #117, #420). Reuse a simulator build for
  each native fingerprint and replace its JavaScript bundle. This avoids
  rebuilding native code for every change or depending on Metro during CI.
- **Worktree cleanup** (2026-12-13, #470). The tool that made a worktree
  removes it once its pull request is merged. T3 Code does so by its project
  settings, a day after the thread settles, and only while the worktree is on
  the thread's own branch. `scripts/prune-worktrees.sh` removes the siblings
  made by Claude and Codex outside T3. Rejected: a settle script in T3, which
  would repeat its checks. Open: T3 also deletes ignored files, so training
  runs have to be copied out first.
- **Checked native fingerprints** (2026-12-13, #466). Take the fingerprint from
  one script that fails when a source is missing. Expo's own command hides a
  failed autolinking or config step and prints a different hash, so a native
  change could ship as an over-the-air update. Stop instead of building, since
  the cause stays until someone fixes it and each push would use up a build.
  Counting sources instead was rejected: it misses half of the failures.
- **Fingerprint diff before a push** (2026-12-13, #468). One local script
  says whether a branch moves the iOS native fingerprint and which sources
  move it, so an agent can ask before a push that costs EAS builds. Rejected:
  a label on every PR, which nobody acted on and which cost a CI job per PR.
- **Supply chain and safety follow-ups** (2026-12-17, #480). Every action is
  pinned to a commit; Dependabot moves the pins in one PR after two days.
  Its security alerts are on since 2026-12-24 (#532), without automatic fix PRs.
  Knip config hints fail the gate. A production publish stops when GitHub
  cannot say which release is latest. `reset:local` resets only dev unless
  builds are named. Rejected: removing the duplicate gate in `ios.yml` (about
  3 Ubuntu minutes per push; waiting for CI's gate holds a runner as long,
  and `workflow_run` runs PR code with secrets), and fewer test workers (the
  reported timeouts did not reproduce).
- **Simulator dev client in one command** (2026-12-18, #488). Install the
  existing EAS build that matches the working tree. The command never orders a
  build, because the monthly quota is small. A branch that changed native code
  still needs its own build first.
- **Live test queue** (2026-12-18, #488). Let every requested live Google run
  wait its turn. GitHub used to drop a waiting run when the next one arrived.
  Runs for closed PRs and outdated pushes skip themselves.

## Architecture and sync path

- **Remember what a pull brought while a to-do was being made**
  (2026-12-31, #633). Google picks a to-do's ID, so a retry can only look for
  one that matches, and must not take one that was here before. The pull notes
  its look-alikes on the queued create, in the database to survive a restart.
  Rejected: the row's last sync time, which every pull renews. No backfill: a
  create sent before the update may be made twice, where a guess lost one.
- **Queue order never steps back with the clock** (2026-12-31, #633). A to-do
  change gets at least the time of the last one queued, and a new to-do waits
  for a drag ahead of it. Rejected: a sequence number, which needs every queued
  change migrated. Open: a clock that stays ahead misses changes for a day.
- **An organizer's answer replaces the guest list** (2026-12-31, #633). Send it
  over Google's current guests, with `If-Match`. Sent from this device's copy, it
  removed guests added elsewhere. Rejected: refusing the answer.
- **A split-off series stands alone once Google has the cut** (2026-12-31, #633).
  Tied to the first half for longer, it went when a later change of that was
  given up.
- **A split-off series knows what was sent for its first half** (2027-01-01, #634).
  Before each request, its create records what goes out and the etag Google
  had. A change discarded during its request, or before the app quit, can have
  landed: then the second half stays. One recorded on the etag Google still has
  never landed: then it goes, and no day is on Google twice. Google is asked
  before the series is written again. Rejected: noting the change when it is
  discarded, which cannot tell sent from unsent. Open: a change that never
  landed but draws the same days leaves both series when another device, or a
  move that landed unseen, changed the series meanwhile.

- **Moves into an account being removed** (2026-12-30, #624).
  Refuse incoming copies throughout removal. Checking only at the start
  let a move arrive after recovery ran and lose its original. Keeping
  the queue locked through credential removal would stall other accounts.
  An unconfirmed write can still leave two copies if its reply was lost.
- **Sync after clock corrections** (2026-12-30, #624). Order refresh
  requests independently of the clock. Comparing timestamps could skip
  a retry after the clock moved back. Keep elapsed time for pacing.

- **Async boundaries** (2026-12-12, #463). Run composed Effects at the host
  boundary. Starting a Promise for each in-process request detached the
  work from caller cancellation and required a second error translation.
  Share native response decoding, not provider error policy. Keep Promise
  interfaces for native APIs and UI callbacks that need them.

- **Mac host controls** (2026-12-12, #464). Keep window controls, device
  access and agent management in a desktop-only Effect RPC group. Sharing
  the calendar connection gives both processes the same schemas and ties
  subscriptions to each page. Separate preload handlers duplicated the
  contract, and adding Mac controls to the shared group would burden iOS.
  Electron supplies the sender identity. Agent tool calls still enter
  through the gateway.
- **Google token writes** (2026-12-17, #487). Every write of an account's
  tokens (a refresh, a sign-in, an invalidation, the removal) goes through
  the token manager and holds the account's lock. A refresh in flight wrote
  removed tokens back, or older ones over a new sign-in. Rejected:
  re-reading the store before the refresh writes, which leaves a gap on the
  iPhone's async Keychain. Open: a removal waits for a stalled refresh.
- **Failed sign-ins in plain words** (2026-12-20, #498). Both apps and the
  token exchange fail with one `SignInFailedError`: a sentence for the user
  that names what went wrong, and the detail for the log. Google's short code
  stays in the sentence, as all there is to look up.
- **Failures without the error's name** (2026-12-20, #499). People read
  `errorMessage` (the message alone), logs get `failureText` (name and
  message), and `BackendError.tag` carries the name for code. An error class
  people can meet has a sentence of its own; one without reads "Something went
  wrong.". Lint keeps `failureText` out of the screens. Rejected: a table from
  name to sentence in the screens, which each new error would have to find,
  and taking the name off in the screens alone, which leaves classes without a
  message as a bare name. Open: a request Google refuses still shows Google's
  own JSON.
- **One way for a screen to load its own state** (2026-12-20, #502).
  `useLoaded` numbers its reads, so the newest answer wins, and gives the
  screen the failure to show beside "Try again". The Mac no longer reports a
  helper that did not answer as "Unavailable in this build." React's effect
  hooks are refused outside `scripts/lint/effectFiles.ts`, where 96 files
  keep theirs until someone works in them. Rejected: rewriting them all now
  (most listen to something outside React, and need an effect), and a data
  library for a handful of reads.
- **Dictation's steps in one reducer** (2026-12-20, #503). What the microphone
  is doing is one value, and what comes next is returned with it and carried
  out by a runner, where effects used to watch flags change. Answers name the
  phrase or listening they are for, and timers follow from the state. On the
  way: holding the iPhone's microphone right after a thumb slipped off it no
  longer turns it off. Rejected: `useReducer`, which needs an effect again to
  carry out each step, and shows a second press in one frame the old state.
- **The editors' forms in reducers** (2026-12-29, #609). An editor's form is
  one value. Pure functions say what an edit makes of it, what it shows and
  what Save writes, and the hooks only join them to the data and the backend.
  Before, the rules sat in the two hooks, and seven of their conditions could
  be broken with every test green. Rejected: edits that carry finished values,
  which leave the rules in the hooks, and one reducer for events and to-dos,
  which share little but the repeat. Open:
  `threadEditor.ts` still tracks applies and previews with flags that effects
  watch, and should follow in a PR of its own.
- **When a settings editor lets go** (2026-12-23, #517). It shows what it
  sent until its saves are back and the setting has been read again, then
  whatever is stored. Waiting for the stored value to equal the sent one hid
  a change another window made while the permission prompt held the save, and
  the next save wrote over it. A failed read doesn't count. Rejected:
  comparing values as well, which cannot tell an old value from another
  editor's. Open: an editor still saves the whole setting, so two windows
  changing it before either has read the other's keep the later one.
- **Full event history** (2026-09-14). Download Google events in pages, with
  no start date. A single initial sync takes longer, but older events work
  offline and we don't need a second backfill process.
- **Local edits and conflicts** (2026-11-22, #85, #374). Keep Google's version
  separate from pending edits. This lets users compare changes and undo an edit
  without losing a newer server value. A new etag alone isn't a conflict.
- **Uncertain writes** (2026-11-23, #374). After a delete, move or series
  change was sent, a lost response doesn't mean it failed. If the user gives
  up while offline, wait for Google before restoring anything it may have
  removed. Otherwise users could edit an item that no longer exists.
- **Moves to Google** (2026-11-16, #338, #481, #483, #489, #633). Keep enough
  to recover the source until Google confirms the copy. Delay Google source
  deletes. Save an Apple snapshot before removal; a failed copy recreates it
  with a new ID, unless Apple still has it. If Apple refuses, the copy stays
  queued and retries; a discard or account removal fails. If its calendar or
  list is gone, they ask, then let it go. A 409 confirms a copy only when
  Google holds it live at its ID; a task insert's 409 is a refusal. Rejected:
  deleting the Apple original only after the copy lands (queued Apple deletes);
  recreating in the default calendar or one matched by title (it may be
  shared). Open: 409 frequency; a lost restore answer can recreate twice.
- **A private event made again** (2026-12-22, #508). An insert without a
  visibility gets the calendar's default, so a copy for another Google account,
  a split's new half and an edit kept after Google's delete send the event's
  own. EventKit has no such field: a move to an Apple calendar and a conversion
  to a reminder name the mark as lost. No question for a Google task, which
  only its owner sees, or for "public". Rejected: asking only for shared Apple
  calendars, which EventKit does not tell apart. Open: an Apple event's own
  private mark can't be read, so a move to Google drops it unnamed.
- **A private event the Assistant copies** (2026-12-23, #512).
  "Another one like it" keeps the mark on its draft, whatever calendar is
  picked. Saving it in an Apple calendar asks first, and so does a switch to any
  to-do: its list can still become a shared Reminders list. "Public" is not
  copied, as the form shows no mark. While Save asks, the form can be edited
  (#520), but the Assistant's words wait: an answer landing as the yes is given
  would be saved unseen. A switch of kind writes nothing, so what is being read
  lands under it (#516). Rejected: letting the Apple calendar refuse the event;
  no Save while a phrase is read, as a slow model server would block it. Open:
  nothing in the form shows or removes the mark.
- **Recurring events** (2026-11-23, #281, #374). Google keeps exceptions whose
  original dates and times still occur under the new rule. Preview the actual
  edit in a transaction and roll it back. That way the warning about lost
  exceptions uses the same rules as Save.
- **Series boundaries** (2026-11-20, #365, #371). Refuse “This and following”
  on an extra date outside the repeat rule. Starting the rule there could
  shift every later event. When changing the time of a series, check its last
  occurrence so the new time doesn't add an extra day.
- **When updates become visible** (2026-12-11, #451, #453). Notify readers
  only after a transaction commits. Otherwise they can read stale data and
  miss the change. Stop each background loop when its owning service closes.
- **A rejected change is told where the person is** (2026-12-24, #537). On the
  iPhone the toast shows on every tab, Ask, Settings, a lesson, the setup and
  a fold's list, not only the calendar, since the queue sends an edit after
  its screen was left. Rejected: one overlay over the whole app, which native
  modals cover; the toast on the editor, where it reads as if the open draft
  had been discarded. Open: under an open editor the toast is heard with
  VoiceOver but not seen.
- **A rejected change is named and kept** (2026-12-25, #545). The toast says
  which change and has a Details button; the change stays on a list for 30
  days (100 at most) or until removed. The toast reads that list, which
  replaces #537's broadcast, so the two never disagree. The list is a device
  setting: a table needs a migration, and an older build cannot open a
  database with one. Only real rejections are listed, not a write that landed
  or a change the person gave up meanwhile. Rejected: a separate detail sheet;
  "Try Again" and "Edit…", which need a way back from a queued change to its
  write. Open: a screen opened while a toast is up does not show it; on the
  iPhone Details does not scroll to a change far down a long list.
- **Repeated background requests** (2026-12-11, #460). A burst of requests for
  the same job (sending queued changes, a sync pass, notifications, mirrors)
  runs it once more after the current run, not once per request. Callers that
  need the result (the poll, Sync now, invitation answers) still run the pass
  and wait. Rejected: a fiber per request, which repeated the same work, and a
  busy flag, which drops a request made during a run. Open: the RPC protocol
  still starts a fiber per message.
- **Calendars are made, renamed and deleted in the app** (2026-12-27, #565).
  Ask Google for the full `calendar` scope (Nik). It also covers sharing, which
  the app never changes, and may be harder to justify at verification. Rejected:
  the narrower `calendar.calendars` and `calendar.calendarlist` beside today's
  scopes. Changes go to the provider at once, not through the queue: a refusal
  shows where the person asked. Deleting drops queued edits, the default
  calendar and agent grants; mirrors stay and say it is missing. It waits while
  an item is on its way in or out. Agents cannot rename or delete. Open:
  EventKit does not say whose a shared calendar is.
- **Quiet Google data is asked less often** (2026-12-27, #571). Installs in
  one Google Cloud project share request limits, so a pass asks Google only
  for what is due: a calendar, the task lists or the contacts wait a quarter of
  the time since they last changed, up to 15 minutes, 30 minutes and 6 hours.
  Our own writes, a return to the app, Sync now and a mirror's sources are
  read sooner. Rejected: one longer timer, which slows active calendars too;
  reading only on wake and focus, which leaves an open window stale without
  limit; a push relay, which needs a server. Open: Tasks' 50,000 a day needs
  a higher limit from Google, and an alert due soon does not keep its
  calendar read often.
- **Each app counts the requests Google answered** (2026-12-28, #591). What one
  install takes of the project's request limits was unknown, so each app keeps
  a count per API and per day and shows a week of them in its diagnostics. A
  day is Google's, from midnight Pacific Time, when its daily limits start
  over, so a count can be held against a limit. Every answer counts, a refusal
  included; a request without an answer and a token refresh do not. Maytide
  sends the counts nowhere. Rejected: the device's own day; a count kept in
  memory, which loses a closed app's day; counting in the HTTP client by URL.
  Open: nobody has read a full day off real accounts yet, and the busiest
  minute is not kept.

- **The Mac's log takes the backend's warnings** (2026-12-29, #602). Effect
  prints every level with `console.log`, and `logs/main.log` took only
  `console.warn` and `console.error`: a failed sync left no line. The
  backend's runtime has a logger that writes warnings, errors and fatals to
  the file. Rejected: sending every level through `console.error`, which
  files an info line as an error. `PRIVACY.md` names the log: a line can
  hold a calendar's ID, and Disconnect leaves the file. Open: a warning that
  repeats is written each time; the iPhone has no log file.

## Calendar: editing, gestures, views

- **Save only changes** (2026-10-14, #208). Send only fields the user edited.
  Sending the entire form could overwrite changes that arrived while it was open.
- **A yes is to the form as it is then** (2026-12-23, #520). The Mac asks
  Save's questions under a form that can still be edited. A form changed
  meanwhile is saved as it is when the yes comes, and asks again only what
  was not answered. After a refused calendar move, a field is sent when it
  differs from the form as it opened or from what that Save stored. Rejected:
  locking the form under the question; taking what was stored as the new
  opening, since an occurrence keeps its own values through an edit of all
  events. Open: the time is still written before the move, so Cancel leaves it.
- **A kind switch names what was typed, not only what was stored** (2026-12-24,
  #529). A move or conversion copies the form and deletes the source, but Save's
  question came from the stored item, so a priority typed on a reminder was lost
  without a word when it became a Google task. Save adds the forms' own fields to
  the backend's preview. A Google task shown as a reminder asks at the switch
  back: that Save is a plain update. Rejected: sending the form to the backend,
  which only knows the store's part better (subtasks, alerts at a place). Open: a
  field cleared and not saved is still named.
- **A look at another kind changes nothing** (2026-12-24, #531, #542). A new item
  keeps its end, its all-day days or its missing due date while the day and
  time stay as they were on the other form. A saved item finds what was typed
  on the other kind until its own form is edited, which carries it over again.
  A repeat given to the event dates the to-do, since only a dated one repeats;
  one changed for all events goes along, not the stored one, and at This event
  it stops the switch and says why. The last kind tapped wins over one still
  loading. Rejected: merging both forms field by field; locking the kind
  control while a preview loads. On the Mac, “Convert to task” without any
  task list still opens the event with no reason given.
- **Choose what to replace on iPhone** (2026-12-29, #606). Event details
  name the two destinations separately. Picking the last used list could
  send a tap to the wrong one. Edit starts on one date, but converting asks
  which dates to replace unless the person already chose a compatible scope.
  Assuming that default lost the repeat. The native action sheet gives
  “This and Following Events” room in Edit and Delete. Conversion offers
  one date or the whole series. The editor previews the result once,
  avoiding the custom sheet’s repeated explanations. Reminders must be
  able to keep the rule. Tasks keep just the date.
- **What Save can't keep, it refuses by name** (2026-12-25, #549). A due day the
  month does not have, and a repeat that ends on a date whose date was cleared,
  stop Save and “Add all” with the reason. The first was stored and could not be
  drawn; the second became an endless repeat without a word. Rejected: filling in
  a day or going back to “Never”, which guess. A draft keeps its typed repeat
  until a phrase gives it another rule. Open: tasks already saved with such a day
  are not repaired, and an event with an emptied end shows “Never” as a reminder.
- **Closing an editor** (2026-12-27, #230, #232, #333, #417, #546, #568). Ask
  before discarding edits, on the iPhone also when a tapped notification, a
  share or a settings code wants the editor's place. Keep Editing drops the
  request, but a share's drafts wait until the editor closes. On save, wait
  for the grid so the old event doesn't flash. A late save must never close a
  different editor. On the Mac, a save made while the question stands goes on
  to what was asked for, as Discard does, but not to the item just written or
  its series. Rejected: closing and dropping the request, which lost pasted
  events. Open: on the Mac, Keep Editing drops them, and Discard during a
  running save can reopen the same to-do on its old values.
- **Deleting asks in a popover at the source, on Mac** (2026-12-23, #476, #515).
  The Delete key asks beside the selected event's block, the Delete button above
  itself. A second click in place can't delete: when the side panel moved the
  event from under the pointer, the question slides up or down off it. Return
  deletes, Escape keeps. A repeating event's scope is picked in the question and
  travels with the answer, so cancelling leaves the sidebar's scope alone.
  Rejected: a window-blocking alert, press twice, undo afterwards, and another
  side of the event picked from a guessed height, which put Delete under a
  pointer that had been clear. Open: the key does nothing for a to-do. iOS keeps
  its alert.
- **Multiple time zones** (2026-10-10, #95, #174). Show up to three zones.
  The primary zone defines the date and time on the grid. Resolve `device`
  each time so it follows travel. Notifications and floating Apple times
  still use the device zone.
- **Dragging on iOS** (2026-10-25, #216, #250). One gesture handles moving
  and resizing so two recognizers can't both take control. Use the preview's
  position for the drop, including after the grid scrolls.
- **Drags across days, and new events in the all-day lane** (2026-12-14, #471).
  Sideways, events on iOS and drafts on Mac move between visible days only. On
  Mac, the open editor's draft drags like an event. Before, that press opened
  another new event where it was released. A draft's start stops at midnight,
  and a repeating one keeps its day, because its rule sets the days. Both lanes
  draw a multi-day event. On iOS a hold starts over other chips too. On Mac a
  chip keeps its press, so the lane leaves a strip free under the last one.
  Open: dragging a stored all-day event, a to-do draft or a draft out of focus.
- **A task drag on iOS stays on the days on screen** (2026-12-30, #619). Past
  the hours or the right edge it lands on the nearest visible day, like an
  event; it used to land on the day off screen. A hold let go by the place it
  began, which scrolls with the grid, changes nothing; it used to count as a
  drop at the finger. Rejected: no drop beside the days, and taking any scroll
  for a move. Open: a second finger tapping another task hides the drag's ghost
  and stops its edge scroll. On Mac a task can still land off screen.
- **A press given up on Mac changes and opens nothing** (2026-12-24, #527).
  Escape takes the click that follows, moved or not, on an event and on a free
  slot. Turning the page ends a block's drag, since its drop counts days from
  the column it started in; a press that has not moved keeps its click, so a
  click during a swipe still opens the event. A swipe turns the page once the
  button is up. Rejected: carrying the block over to the new days, which would
  need another way to drop it. Open: a sync that moves an event during its drag
  is overwritten by the drop, counted from the old time.
- **An event over midnight is resized where it ends** (2026-12-29, #597). Every
  day's block had an edge, so pulling the first day's from midnight cut hours
  off the next day. On both apps that edge now moves the event, as for a draft.
  Rejected: letting it set the end on the first day, which drops hours out of
  view. On Mac a to-do held over the day headers lies on its own day, where a
  drop leaves it. Open: an end pulled back past midnight shows its result only
  on release, for a draft on Mac and for any event on iOS.
- **A new event given up on Mac, and double clicks** (2026-12-27, #576, #578,
  #581, #595). A slot being drawn ends when a turned page takes its day away or
  the pointer capture is lost. Escape ends the drawing, not the panel. The second
  click of a double click does nothing on a button whose place another can take
  (a conflict's answers, the unsynced list, the speech model's download, the
  screen-sharing pause, a time zone's Remove), since it acted unread. Rejected:
  ending a drawing at every page change, as a week can move on and still show its
  day; turning the buttons off, as the next still comes up under the click. Open:
  a double click on a color swatch acts on what is behind.
- **A double click in the Mac's calendar acts once** (2026-12-30, #622). The
  panel a click opens narrows the days, a ticked to-do moves down and a day of
  the month opens, so the second click opened, ticked or made whatever came up
  there. The week and the month drop it, wherever it lands. A second press that
  moves still drags. Rejected: opening only once a second click is ruled out,
  which slows every click; keeping the days' width while the panel slides in, as
  they jump later all the same. Open: a click without a press, as VoiceOver
  sends, on a timed event makes a new event instead of opening it; Return opens
  it.
- **A custom calendar color on Mac** (2026-12-28, #581). It is saved once, as
  the system's picker closes; Escape gives it up. The popover stays, or a
  swatch pressed over the picker would lose its click. Rejected: saving every
  color passed on the way, a change sent to Google for each move.
- **A crowded day: rails, then overlap** (2026-12-11, #448, #449, replacing
  #400). In narrow columns, draw long events as lines with a horizontal title
  instead of rotating text. Pin the title while the event is in view. Overlap
  blocks only when they still won't fit. On iPhone, overlaps can hide handles.
- **A declined event: washed, and aside** (2026-12-29, #611). Every view of
  both apps draws it in paler colors of its own with the title struck through.
  Beside an event the user attends it takes a slim column at the right edge,
  three tenths of the width, and only the blocks in its way move over. Where
  they would lose their titles, or the column is too narrow, it lies under
  them, as in the overlap, or is a block 12 pt thin when they would cover its
  title. Rejected: opacity (what lies under shows through), an even split, a
  line (reads as broken) and narrowing the whole cluster. Open: a shared
  calendar shows its owner's reply, and the thin block is hard to tap.
- **All-day events** (2026-12-11, #456). Size the all-day area for the visible
  dates. Adjust the scroll position as its height changes so the same hour
  stays under the user's finger.
- **A revealed hour on the iPhone** (2026-12-26, #556). The day grid glides to
  it on the UI thread and follows the grid's height until the person touches
  it, so an evening hour stops at midnight. The height changes with the reveal
  and is known only afterwards. Rejected: a native animated scroll, which keeps
  the end it was given, and sending a second one, which got stuck on the
  simulator. A place VoiceOver scrolled to stays. Open: Today pressed as a swipe
  settles lands one page further.
- **An invitation's hour on the iPhone is asked for once per Show day**
  (2026-12-28, #586). It holds as asked, whatever occurrence the list has by
  then, until the calendar leaves the day, the card or the list lets the
  invitation go, the time zone changes, or a focused draft moves the grid.
  Rejected: reading it off the shown invitation, which sent the grid back there
  after a save and on other days, and not at a second Show day.
- **A repeating event switches between all-day and timed** (2026-12-16, #473).
  One occurrence or the series. A series keeps its days in its own zone, so
  its rule stays true, and its end is rewritten (no provider retypes `UNTIL`).
  Google drops changed occurrences on a series switch, so the editor asks
  first. One occurrence at a time: rules with listed dates or hours, timed
  series whose days differ from the user's, and Apple series with changed
  occurrences (EventKit duplicates them). Rejected: moving the days along,
  re-creating dropped changes. Open: Apple on macOS, iCloud and Exchange is
  unprobed; Repeat still says "Does not repeat" for rules it can't show.
- **Month view** (2026-12-12, #457, #459). Scroll through weeks instead of
  paging between months. On iPhone, show titles and a count of hidden events.
  Tap a day to see its events instead of aiming at a tiny title.
- **The Mac's month list reports from where it is** (2026-12-24, #526). Its
  scroll event comes a frame after it moves, so a month or a pick read from
  the last event could cut a 31st short or lose the picked day. A pick on
  screen now stops a coasting trackpad like every other jump, and a rebuilt
  list says its weeks itself. Rejected: no report at a glide's end, which
  leaves the title to a scroll event that may not come.
- **A jump stops the Mac's month list from scrolling by hand** (2026-12-25,
  #547). Today, the arrows or a picked day during a coasting flick lost to its
  momentum: Chromium lets a page refuse only a trackpad scroll's first event.
  The list is now `overflow: hidden` until the flick is quiet for 150 ms.
  Rejected: scrolling the list by script, which gives up native scrolling.
  Open: only system events made by a program were tried, no real trackpad.
- **Going somewhere ends a swipe on Mac** (2026-12-24, #530). Today, the arrows
  or a picked day in the week, day and two-day views stop the days, momentum
  included, until the trackpad has been quiet for 150 ms, as in the month view.
  Today can leave the first day where it is, so the strip listens to the count
  of jumps, not only to its first day. Rejected: only resetting the position,
  which the next momentum event undoes. Open: only simulated swipes were tried.
- **Going somewhere brings the Mac's small month back** (2026-12-30, #616).
  Today, the arrows or a day gone to end browsing it, also within the month
  the calendar is in; it goes by the count of jumps, like the strip. Rejected:
  going back on every move, which takes the month away during a swipe.
- **Screen sharing** (2026-11-13, #314, #317, #318). Hiding details is opt-in.
  A temporary pause ends on wake or restart so it can't silently carry into
  the next meeting.
- **Search** (2026-12-06, #407, #411). An in-memory index handles accents
  and minor typos without native SQLite changes. Apple event search
  covers two years in either direction. Stop expanding repeats once the next
  or most recent match is known.
- **A failed search takes the results down** (2026-12-23, #522). The message
  stands in their place on both platforms, and the Mac's keys and read-out
  no longer reach them. That holds for the same words searched again after an
  edit: a list that could not be refreshed may be wrong. Rejected: keeping the
  results under the message, which reads as an answer to the new words. Open:
  a failed search is not tried again until the words or the data change.
- **The highlight in the Mac's search belongs to a row** (2026-12-26, #553),
  not to a place in the list: new results keep it on that row, a series counts
  as one, and any change to the field drops it. Before, every new answer
  cleared it, which lost an arrow pressed right after typing. Rejected: only
  dropping it on each keystroke, which leaves that and a sync that moves it.
- **Only a mouse that moves highlights a suggestion** (2026-12-29, #605). On
  the Mac a row that slid under a resting pointer took the highlight, so Enter
  invited another guest and the arrows never left the time zones in view.
  Turning the wheel leaves the highlight where it was, too. Rejected: letting
  the wheel move it, which takes telling the scroll of a wheel from the arrows'.
- **A held Delete and a composed word leave the guests alone** (2026-12-30,
  #612). On the Mac a Delete held to clear the Invitees field went on to the
  guests, and the Return that takes a Japanese word invited the highlighted
  one, or picked a place in Location. Only a new press removes a guest now. A
  press let go beside a timed to-do's checkbox, a draft or an offered slot
  opens no new event, and one that slides off a month chip no day. Rejected:
  holding the pointer on the checkbox, which ticks wherever it is let go.
  Open: the iPhone's keyboard does not say a key is held.
- **A place filter is kept as typed, and compared on one line** (2026-12-27,
  #562). Whoever searches trims it; a line break in a saved place reads as a
  space, in the search and where it decides whether a place is already a
  filter. Before, the Mac and the iPhone dropped each space as it was typed.
  Rejected: a copy of the text in each app's form, which could drift apart.
- **A sync pass that changed nothing tells nobody** (2026-12-17, #485).
  Writes a pass repeats (calendar and task lists, pulled tasks, Reminders
  snapshots, stale-row deletes) notify only when a row changed, so search
  stops rebuilding its index every 90 s. Searches share a build. An open
  list re-runs when an Upcoming hit ends. Rejected: narrowing the index's
  keys (views and mirrors share the false alarms), diffing rows in JS, and
  incremental index updates. Open: measure the index build on a phone.
- **Places nearby first** (2026-11-06, #299). Unless the user says where to
  look, only pick a matching place within 150 km of a recent event location
  or the time zone's city. Offer distant matches instead of guessing.
- **A misheard place is looked for as its other readings** (2026-12-08, #375,
  #430). Search alternative transcriptions, including a second language,
  even when the first search finds a place. Offer alternatives without
  silently changing the user's words.
- **No list of an area's place names** (2026-12-02, #394). A regional index
  helped 8 of 104 recordings. That wasn't enough to justify building, hosting
  and licensing a separate dataset for each region.
- **No likeness score over the user's own places** (2026-12-04, #412).
  Fuzzy matching past locations improved only one of 104 recordings with
  Parakeet. We set a minimum of five improvements before the experiment.
- **Events are placed by the time since their day began** (2026-12-20, #500).
  Asking the zone for every event's start and end was most of what a key in a
  new event's title cost in a crowded week. A 24-hour day keeps one offset, so
  subtracting gives the same minute. Only a day the clocks change asks the
  zone. Rejected: caching the boxes in the week view, which leaves the costly
  step in every other render, and a component per day column on Mac, which
  hardly helped because the draft changes every column's input with each key.
  Open: not measured on an iPhone.

## People, tasks and Apple accounts

- **What failed is said where it was asked for** (2026-12-29, #610). On the
  iPhone, the pages of Settings, and those of the setup, share one last
  failure of a sign-in or an Apple connect. Each page shows only those of what
  it offers, an account's page only its own; Settings' first page shows them
  all. The setup's Google step has no Continue while a sign-in runs: no later
  page would say that it failed. Rejected: clearing the failure when the page
  changes, which loses it on the way back. Open: a sign-in started from a
  calendar's page says that it failed only on the account's page.
- **Google Contacts is a choice at sign-in** (2026-12-28, #587). The setup has
  a Google Contacts box, ticked at first: suggestions and birthdays make the
  product more useful, and Google's review wants no scope asked for unused. A
  sign-in for a known account asks for what it has; each Allow button adds
  its own. One that Google answers as another account adds nothing. The
  contact address is `maytide@naisho.org`: Google checks the site's domain,
  not the address. Rejected: unticked with an ask in context; asking for
  everything on every later sign-in. Open: Maytide cannot take Contacts back
  itself; a nameless account whose session ran out is asked for everything.
- **Asking macOS again in the setup** (2026-12-27, #567). An Apple step whose
  permission was refused offers "Try again" beside Continue, as Settings ›
  Accounts does. Access allowed in System Settings connects nothing by itself:
  only the request creates the account. No button where a device policy or a
  build without the bridge decides. Rejected: reading the permission again when
  the window comes back and connecting without a press. Open: on the iPhone a
  refused step still has only Continue.
- **Guests** (2026-12-06, #401, #413). Rank contact suggestions, but let the
  user choose. Even a strong match can invite the wrong person. Notify guests
  of changes, including removals.
- **An address still in the Invitees field** (2026-12-23, #524). The editor
  model holds the field's text, and whatever reads the form counts a whole
  address in it as a guest: Save, the discard question, a switch to a task.
  The iPhone's Save button takes no focus, so no blur turns it into a chip
  first. Rejected: blurring from Save, whose event arrives after the form was
  read. On the Mac, Enter takes a row only when it is tinted. A whole address
  tints none until the arrows pick one, since a look-alike contact is another
  person. Open: a contact sync can move rows under the highlight.
- **Birthdays** (2026-10-04, #108). Match people by normalized name, month
  and day to avoid showing one birthday twice. Use the same key for personal
  reminder settings so they survive a change of source. A rename resets them.
- **Birthday reminders for everyone and for one person** (2026-12-29, #599).
  Settings shows one list of people with the defaults as its first entry, so
  an exception is made where the defaults are. Rejected: the exceptions below
  the defaults with a separate picker for people. A lead is any number of days
  up to 8 weeks. Maytide still only reads contacts: a Google contact without a
  birthday links to Google Contacts, since write access to every account for
  one date is a poor trade. A person's own reminders count from the last
  change to the exceptions, so one added after its time stays silent. Open:
  setting a birthday on a device contact needs native code, and "Use defaults"
  on the Mac can still show a default reminder whose time has passed.
- **Contacts access taken back** (2026-12-17, #486). When an account loses
  the People scopes, sync deletes its contacts, birthdays and People sync
  tokens instead of keeping a stale copy on show. A lost scope found during
  sync triggers it, and so does a sign-in that unticks the scopes. The drop
  runs during sync rather than at sign-in, so caches left behind by older
  revocations go too. An account signed out as a whole keeps its cache, like
  its events, until it signs in again or is removed.
- **Reminders' alerts at a place** (2026-12-21, #504). The bridge reads an
  alarm with a proximity as its own kind, `locationAlarms`, beside the minute
  offsets, and each write replaces only its own kind, so an alert change keeps
  the place. The forms show it read-only and point to Reminders. A move to
  Google Tasks or into an event names it as lost; a Google create refuses it.
  The update reads every reminder once: the watermark goes and each stored
  version steps back 1 ms past the mirror's newer-only guard. Rejected: a union
  inside `alarms`, which every reader would carry for a Reminders-only field;
  version 0, read elsewhere as a completion time. Open: setting one in the
  form; Apple Calendar events' alarms at a place, not probed.
- **A to-do's repeat from the Assistant** (2026-12-21, #506). Model v8
  already wrote one; the app dropped it. The rule lives in the to-do's item,
  as its time does, and only a Reminders list keeps it. On a Google list a
  phrase or turn that gives a repeat is refused, a first phrase's too: a lost
  repeat surfaces only weeks later. Checked against where the to-do lands
  (`todoLanding`). A rule written back unchanged stays whole, day and end.
  Rejected: `ReminderFields.repeat` as its home, a second place for one rule;
  leaving it off the card like a first phrase's time (#315).
- **A double tap in the task list counts once** (2026-12-30, #617). Ticking
  or indenting a task moves the rows, and the second tap hit whatever came
  up under the finger. The iPhone's Tasks tab and agenda ignore a tap in
  the same place for half a second, as after an invitation's answer (#592);
  the Mac's rail ignores the second click, on a checkbox or a row. Rejected:
  the whole list taking no tap meanwhile, which swallows quick ticks on one
  row after another; keeping ticked rows in place. The all-day lane and the
  month followed in #622.
- **Task order** (2026-10-15, #210, #211, #217). Use the list's update time
  to detect reordering. Moving a task between lists may not leave a deletion
  record in the old list. Check both lists and keep children with their parent.
- **Event and task conversion** (2026-11-05, #93, #288). Convert one occurrence
  or the whole series. Don't offer “This and following” for conversion.
- **Apple Calendar** (2026-11-05, #78, #289, #292). Store the calendar list,
  but read events from EventKit. Identify an occurrence by its series and
  original time, even after it moves. A failed lookup isn't proof of deletion.

## AI

- **One draft** (2026-11-12, #308). Assistant and Form edit the same draft.
  Users can switch between them without losing a correction or starting over.
- **A kind picked by hand wins** (2026-12-23, #516). An answer read while the
  person switched the item's kind lands on the new kind: its day, time, title
  and notes count, guests, a place and a calendar said of the old kind do not.
  What the new list can't keep is refused as if said to it. Rejected: letting
  the answer switch the kind back, and dropping the answer. Notes and links
  typed before the first phrase follow it to either kind, and what the phrase
  gives goes over what the switch carried. Open: a place whose coordinates
  arrive after paging to another draft clears that draft's pin.
- **The form fills what a first phrase leaves out** (2026-12-25, #544). A
  title, place or repeat typed in a new event stays where the words give none;
  the words' own win. The day and times are the phrase's or the slot's, as an
  answer does not say which it assumed. A monthly weekday that is the form's own
  day moves to the phrase's day. Rejected: a typed title over one the phrase
  names. Open: "just once" or "no location" in a first phrase does not clear
  what the form held, and a monthly weekday picked by hand moves too when it is
  the form's own day.
- **Model and code** (2026-12-08, #307, #407, #416, #421). The Assistant's
  on-device model interprets the request. Code reads the calendar, calculates
  dates and checks the result. Ask acts on one entry at a time and doesn't
  copy guests.
- **Own model or a model server** (2026-12-18, #429, #490). The own model is
  the default; the person may choose Ollama or an OpenAI-compatible server
  instead (Nik, 2026-12-18): one choice per device, Mac and iPhone, for all
  four Assistant jobs, asked the training data's general prompts. While it
  cannot answer, the own model answers where it is downloaded, with a note.
  Apple's language model is not used; its speech recognition and Vision stay,
  and replacing them is not planned. The choice and key stay on the device;
  the key goes only to its server. Rejected: a choice per job, Apple's model
  as a fallback, the tuned prompts on a server, no fallback, a silent one.
  Open: Ollama's context per model.
- **Four settled readings** (2026-12-18, #494). "Next Tuesday" is the coming
  one. A deadline is a to-do. A weekday said on that day is today until its
  time has passed, then a week later. A week or month without a day is its
  first day still to come. The model writes a same-day weekday as `TH`, and
  code picks the date from the clock. Model v8 learns all four: 538 of 570
  cases, against v7's 519. Leaving the split turns out of the data, without
  settling them, changed nothing. Weak spots: Find a Time's days with some
  taken out, and a span said from today's weekday. v8's labels kept its last
  day whole, which depends on the clock; the export now counts it (`+2d`).
- **Image capture** (2026-12-08, #424, #426). Read text with Vision first.
  This worked on 17 of 22 examples, versus 10 with the image alone. Use an
  explicit year only when the source gives it with the date.
- **Schedules** (2026-12-10, #443). Split long schedules into smaller pieces
  and create one event per time slot. A single pass missed entries.
- **The answer's shape, not its fields** (2026-12-17, #479). llama.cpp
  holds the Assistant's model to one JSON object, and a capture to at most
  16 events, on both apps and the bench. A valid answer stays the same;
  a stray quote or a list past 16 no longer loses a schedule piece.
  Rejected: the fields' strict schema, which would force every field.
- **Capture notes** (2026-12-06, #415). Show the source text in each draft
  before saving. We can't reliably assign each line to just one event.
  Users can remove private details before sharing notes with guests.
- **Dictation ends on its words, and shows them** (2026-11-14, #322).
  Show the live transcript and submit when the words stop changing. This
  handles steady noise better than a volume threshold. Background speech
  can still keep the microphone listening.
- **Hands-free dictation** (2026-11-24, #377, #378, #381). Pause live speech
  recognition while processing a phrase, then resume. Parakeet can reread
  a finished phrase locally when installed.
- **Cohere reads dictation by default** (2026-12-29, #594). Cohere
  Transcribe 2.0 Nano is the speech model both apps offer: 64 of the bench's
  104 recordings against Parakeet's 57, more place names taken. Parakeet
  stays a choice in Settings › Dictation, and is offered where it alone (25
  languages against 14) knows the language dictation listens in. A download
  or a pick settles it; whoever downloaded Parakeet keeps it. Nik chose the
  default before it was measured on an iPhone. Open: Apple's recogniser has
  none of the 16 languages only Parakeet reads, so the offer is Cohere today.
  Rejected: Whisper large-v3-turbo (59, six times as slow), the best of three
  readings, an offer that reads the device's language apart from dictation's.
- **The iPhone's measuring pages are in the development app alone**
  (2027-01-01, #639). Model Spike and Speech Spike time a model and read its
  memory on a device, for the next model we try; they have no place in a
  build people buy. A production bundle leaves the pages' code out, so
  TestFlight, which ships what the App Store does, has neither. Rejected:
  removing them, which leaves no way to measure a model on an iPhone; a hidden
  switch in production, which ships 3,000 lines nobody opens. Gone with it:
  scoring a phone's answers on the Mac, since a model file answers the same on
  both, and Parakeet v3, which Ultra replaced.
- **A closed field sends no more words** (2026-12-23, #518). A field that goes
  drops what was said into it and not sent yet, also while it is still read:
  on the Mac, words left behind in Ask opened the editor over the search.
  Rejected: a check in Ask alone, since every field had it.
- **Dictation loses no words** (2026-12-25, #541). Words typed and not sent
  stay in the field while phrases are said; a refused phrase goes after them.
  Stopping reads words said after the 60-second cut with the phrase. The
  Assistant reads one phrase at a time, the oldest first, and Return does
  nothing while words are heard or on their way. Rejected: replacing the
  typed words, and keeping the microphone closed until a phrase landed.
  Open: Return doesn't say why it does nothing.
- **Automatic dictation language is the iPhone's own** (2026-12-29, #601). On
  the iPhone, Automatic listens in the first of the iPhone's languages that
  Apple's recogniser has, read in JS from `AppleLanguages`, and in the app's
  language when it has none of them: the app's own locale is English on every
  iPhone. A stored second in the language listened in counts as Automatic.
  Rejected: resolving it in Swift (a new build for a few lines), the first
  language unchecked (the recogniser lacks Swedish and Dutch, so dictation
  would stop there), and showing the app's language until the list is in.
  Open: not run on an iPhone; the Mac's Automatic and stored second are as they were.
- **Assistant history** (2026-11-26, #386). Saving sessions is opt-in. Keep
  at most 200 on the device as text, not audio.
- **Model evaluation** (2026-11-15, #327). Reserve a blind set to measure
  generalization. Never inspect its prompts or answers while developing or
  reviewing a model. Bench results guide decisions, not CI pass or fail.
- **A double tap on Download stays on Wi-Fi** (2026-12-29, #604). On mobile
  data the button turns into Use Mobile Data in the same place, and the second
  tap fetched 834 MB. The offer takes no tap for its first half second, in both
  models' stores rather than in each of the five screens. Open: the button does
  not look off meanwhile.

## Notifications, mirrors and agents

- **Reminders** (2026-09-27, #84, #92). Schedule alerts from one combined
  list. Apple alerts are opt-in to avoid duplicates from system apps. On iOS,
  refresh in the background when the OS allows it.
- **Reminders and Apple events when things overlap** (2026-12-31, #632). A
  reminder that comes due while the iPhone replaces its schedule is shown at
  once, and one refusal costs no other. After a failed read the app asks
  Apple's store again and redraws once. An import goes by the accounts and
  mirrors stored when it writes, not when it planned. Rejected: redrawing the
  views to find out whether the store answers, which starts a mirror and a
  reminder pass each time. Open: that iOS refuses a past time is from source
  and docs, not a device; a day reminder can repeat after a time zone change;
  a Google task still unsent at its reminder time gets none.
- **Invitations awaiting a reply** (2026-12-11, #452). Alert only for new
  invitations on the Google account's primary calendar. Don't alert on the
  initial sync. On shared calendars, `self` can mean the owner, not the user.
  iOS saves replies while the app is closed. Mac banners can outlast a reply.
- **Apple invitations** (2026-12-12, #461). Show pending replies for the next
  60 days. EventKit makes replies read-only, so use Apple's own interface
  instead of private APIs. Leave alerts to the system to avoid duplicates.
  The Mac link can open the first occurrence instead of the selected one.
- **A refusal by macOS stays on show** (2026-12-29, #605). A window
  hears it only as one of its notification switches turns on. The answer holds
  for all three sections there: each with something on says so until macOS says
  yes to any of them. Other changes used to take the line away. Open: a window
  opened anew says nothing until a switch is turned on again, and an answer to
  a settings import, the first start or the other window is not heard.
- **A double tap answers one invitation** (2026-12-28, #592). The next one
  comes up in its place, and the second tap answered it unread. The answers
  stay off for half a second once one is stored, as a tap on the iPhone does
  not say that it is a second one; the Mac also ignores the second click, as
  for conflicts (#576). Open: a slower double tap on the iPhone is two taps.
- **Nor does it press what follows the answers in the open event** (2026-12-29,
  #598). The answered card goes and the details move up, so a second tap could
  decline, join the meeting or pick "All events". The iPhone's details take no
  tap for half a second, the Mac's no second click. Rejected: keeping the
  answered card for a moment, which looks as if the answer was not taken.
- **Calendar mirrors** (2026-10-02, #103). Copy events one way. Read the
  destination to see which copies need changes instead of keeping a local
  mapping table. Another device can finish an interrupted run.
- **Agent gateway** (2026-12-05, #99, #410). CLI and MCP use one permission
  check through `callTool`. Only the app can approve writes. Recheck the full
  proposed change before applying it. Never suggest close matches for hidden
  names: even a suggestion would reveal private data.
- **Agent reads and undated tasks** (2026-12-09, #431). An agent's read of
  an Apple calendar EventKit can't open fails and names the calendar, so a
  busy hour never comes back free. The agent can leave it out with
  `calendars`. Rejected: an `unavailable` list beside the answer, which an
  agent can skip. `list_tasks` adds open undated tasks only with
  `includeUndated`, and `create_task` takes no `dueDate`. Open: `search` and
  the app's own find a time still read such a calendar as empty.
- **Agents create calendars** (2026-12-09, #432). `create_calendar` always asks
  in the app, whatever the grant: it is the one write that widens a grant.
  Approving gives the agent write access to the new calendar, so the events
  that follow don't each need a question. It works only in an account where
  the agent can already write. Grant changes apply to the saved grant in one
  transaction, so an approval and a Settings edit can't undo each other.
  Rejected: a "may create calendars" switch, and leaving the new calendar at
  the agent's default level. Open: the time
  zone Google gives a new calendar.
- **An agent's request takes only a press made for it** (2026-12-29, #596).
  Later, Escape and a click beside the dialog wait 0.7 seconds, as Approve
  and Decline did, and it opens with no button focused: typing pressed Later,
  and a double click put the next request aside too. A second click beside
  any Mac dialog, or a held Escape, closes nothing more. Rejected: only
  moving the focus off Later. Open: a drag that begins as the dialog comes
  up and ends beside it still puts the request aside.
- **Apple events marked free** (2026-12-22, #507). Only EventKit's `free`
  leaves an event's time open; busy, tentative, unavailable and calendars
  that keep no availability block it. A move or a split carries the mark,
  also on a Google insert. `previewMove` names it where the Apple calendar
  can't keep it. Mirrors that skip free events delete such copies on their
  next run. Rejected: naming the mark lost on every move to Apple, since a
  source remade after a failed copy needs the write anyway. Open: a real
  iCloud, CalDAV or Exchange account is unverified, the app has no Free/Busy
  control, and a device on an older version can put such copies back until
  its mirror pauses.
- **Security audit of the Mac's local entry points** (2026-12-23, #509). A
  forged answer no longer ends a Google sign-in: it waits for the real one.
  The approval queue checks its limit and duplicates in one transaction. The
  administrator step for the `maytide` command refuses a folder other users
  can change. Rejected: refusing links to a missing copy, as the audit asked,
  since a deleted copy leaves one behind and Settings must be able to replace
  it. Open: a copy is known by its path, not its code signature.
- **Editing mirrors on the Mac** (2026-12-26, #558). One editor at a time:
  Edit is off while one is open, and Cancel is off while a save runs, since
  the save can't be called back. A move that waited behind its mirror's
  deletion is refused. Rejected: asking whether to discard changes, and
  locking the Delete dialog, which can take minutes and would not help the
  iPhone. Open: the iPhone's editor still has the slow-save and months bugs,
  and moving a mirror twice within a day pauses it.
- **New agent tokens stay on show** (2026-12-26, #559). Each new token stays
  in Settings until its Done, or until its agent is removed. Done, Approve
  and Decline are off for a moment after the panels move. A calendar that
  became read-only keeps offering the level it was given, since the agent
  can still read it. Rejected: blocking Add until the last token is put
  away. Open: closing Settings still drops tokens that were not copied.
- **Deleting a mirror on the iPhone** (2026-12-27, #563). The page says
  Deleting… and goes back only while it is the screen on top. A deletion can
  take minutes, and its late step back closed whatever was open by then.
  Rejected: going back at once, as removing an account does, since a failure
  would then have no page to show on. Open: one that fails after its page was
  left says nothing; the mirror is still in the list. Cancel in the iPhone's
  editor should wait for its save, as on the Mac.
- **Removing a mirror's copies** (2026-12-31, #631). Pull the destination
  calendar before every read and go by the pull's own outcome. A copy whose
  answer was lost is in no local row. A failed pull or a refused delete fails
  the removal and keeps the mirror, also offline. Rejected: a pass over every
  account, and comparing sync stamps with the clock. Not built: a stored
  "being removed" state that later passes finish. Open: two devices racing
  over an Apple copy, and an adopted duplicate, need a probe on a real iCloud
  calendar. Mirror settings are per device, so another device can fill the
  calendar again.

## Brand and website

- **The browser page after a Google sign-in** (2027-01-01, #643). It shows
  the app icon, a title and one line, in the app's colors, for every
  outcome. Rejected: a check mark that leads with the outcome, the message
  on an enlarged calendar page, and the message as an event in a day view,
  which needs the person's clock and hour format. It uses the system font:
  embedding Inter would add 350 KB to a page seen for a moment.
- **Website language menu** (2027-01-01, #641). Show the current language
  as EN or DE and put both full names in the menu. A single destination
  code leaves the active language unclear. Showing both codes or keeping
  the globe and full name takes more space beside Download. Switching
  takes one extra click and still opens the matching page without scripts.
- **Other accounts on the website** (2026-12-31, #629). A home page section
  and a page in both languages say what works with Outlook, Exchange and
  CalDAV through Apple Calendar, limits included, so nobody finds out about
  invitations after the setup. The summary counts the table's rows so the
  two agree. Rejected: only longer copy in the feature card, and drawn
  images, which neither translate nor wrap on a phone. Open: no test covers
  a real Exchange or CalDAV server that syncs.
- **Legal notices in Settings** (2026-12-31, #628). Link both apps to
  the same English pages with German available on the site. Bundling the
  text would tie corrections to app updates. Keep the existing credits.
  The terms page from #627 must be live before shipping these links.
- **App icons** (2026-12-09, #427, #439). Tuck the 24 behind the fold. Give
  Beta an ultramarine corner instead of a label that disappears at Dock size.
- **The logo in the setup** (2026-12-27, #566). The welcome screen shows the
  app icon on both platforms, the same one in every build. It was a calendar
  symbol. Rejected: a separate image exported for iOS, which ships the icon
  file already. Symbols that mean a calendar stay, "Set up" included.
- **Focus ring on the Mac** (2026-12-16, #474). Draw keyboard focus as
  macOS does: 3 px in the system's focus color, which follows the accent
  chosen in System Settings, from one rule for every control. Checkboxes
  take the accent. Nik chose this over a brand grey, charcoal, a soft halo
  and mint. Main sends the colors because a page cannot read them, and
  looks up the dark appearance's ring, which Electron does not report.
  Rings around a chosen or highlighted item stay the grey `focus` token.
  Open: an app accent of its own for Macs left at Multicolor, and a click
  in System Settings (the live change was checked with a written setting).
- **The up next card on the Mac** (2026-12-17, #477). The card is the rail's
  neutral `fill` and leads with the start time in large numerals, beside a
  bar in the color of the event's calendar. It was lilac whatever the
  calendar, the only purple surface in the window. Nik chose this from
  twelve mock-ups. Rejected: the calendar's tint over the whole card, a
  white card with an edge, an ink card, a progress line for an event under
  way, the icon's ivory paper, a Join button in the calendar's color. Open:
  iOS has no such card.
- **Website** (2026-11-05, #259, #291). Build static pages with Astro in
  this repo. Use the root privacy notice for the English page so it can't drift.
  Show the same fixture week on both platforms so screenshots are comparable.
- **Website languages** (2026-12-31, #625). Keep existing English links and
  give German pages their own URLs under `/de`. An explicit switch keeps
  shared links predictable and works without scripts, so we skipped browser
  detection and a saved preference. Translate the demos using informal German.
  Keep the actual captures and settings paths and say by the downloads that
  the app is in English. Update the German privacy policy with the English one.
  Use i18next at build time for typed keys, placeholders and plurals. This
  keeps copy together by language without adding a browser dependency.
- **Mac beta on the website** (2026-12-29, #589). Offer the current ZIP
  from the rolling release. Pinned builds disappear after two updates and
  the site deploys independently. Look up the ZIP only on click so a
  page visit stays between the visitor and Cloudflare. The release page
  works on its own if the lookup fails. The iPhone app stays in private testing.
- **Homepage demos** (2026-12-29, #589). Show iPhone dictation through to
  dinner on the Mac. Use real captures with smoother transitions because a
  drawn editor drifted from the app and the original recording stalled.
  Compare birthday schedules side by side so changing one person leaves
  the defaults in view. Both demos start still for reduced motion.
- **Birthday demo** (2026-12-29, #607). A fixed two-week reminder hid the
  choice of days added in #599. Let visitors pick any unused day up to
  eight weeks ahead for Mom. A native menu keeps the example usable without
  JavaScript and leaves contact search to the apps.
- **Assistant languages** (2026-12-30, #608, #618). A short note beside
  the demo replaces the separate section. English and German get first-class
  support because we fine-tune and test in both. Visitors can look up any
  of [Qwen3.5’s 201 languages and dialects](https://qwen.ai/blog?id=qwen3.5)
  without scrolling past the list. We expect them to work well for event
  descriptions. Schedule questions and finding a time still depend on
  English or German wording. The 30 languages of the optional speech
  models are already included. Apple decides what each device can dictate.
- **maytide.app on Cloudflare** (2026-12-24, #533, #534). GitHub Actions
  builds the website and uploads static files,
  free at any traffic; Cloudflare gets no access to the repo, so PRs have no
  hosted preview. Its cookieless Web Analytics counts visits; the app has none.
  Rejected: Vercel (the free plan excludes commercial use), Netlify (deploys
  use up credits), GitHub Pages (not for business sites), and Maple on our own
  ClickHouse, a server to run for one static site. Wrangler is a locked dev
  dependency, about 190 MB, so the tool that holds the deploy token can't
  change unseen. Open: downloads aren't counted.
- **Buttons and fields on the Mac** (2026-12-16, #475). Every action is a
  button with a shape: a light `control` face with a half-pixel edge, one
  `primary` fill per surface, a red fill only for the answer that confirms a
  removal. Fields stay a grey `fill` with no edge, so the two never look
  alike. Text-only and ghost buttons hid what could be clicked. Rejected: a
  grey fill for buttons (it is a field's look), a 1 px outline, a raised
  face with a shadow, an edge on fields too, capsules. Open: iOS keeps its
  own buttons, and a dark field is only slightly lighter than its panel.
