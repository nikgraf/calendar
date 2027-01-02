# Backlog (reviewed 2026-12-06)

How to read: tiers are ordered by impact, top item first within a tier.
Each item is one `todo/<slug>` PR unless it says otherwise. When an item
lands it leaves this file and `docs/decisions.md` gets a short record of
the decisions it settled — this file stays a backlog. Evidence named in an item dates from when it
was written; re-verify before starting one.

## Production release (1.0)

What stands between private testing and a public, paid 1.0, in the order
to start it (planned 2026-12-27). How the apps are sold is settled:
`docs/decisions.md` → Product and distribution, "Pay once, per platform".
The first three items wait on others, so they start first.

- [ ] Google sign-in for everyone (Nik in the Google Cloud console; the
      state and the steps are in `docs/distribution.md` → Google's
      verification) — the project is in production but not verified:
      sign-in shows Google's warning and admits 100 accounts in all. The
      calendar, tasks and contacts scopes
      (`packages/google/src/oauth/scopes.ts`) go through Google's
      verification. The domain and the branding are verified, and the
      branding is published. The scope review's form has the reason
      from the doc. Left, in order: record both apps on builds that ask
      for the scopes as they are now; submit the scope review with the
      recording's link. Remove the Mac beta download section's warning
      and account limit once Google verifies the scopes.
- [ ] Google's request limits for one shared project — every release build
      signs in through the same Google Cloud project. Quiet calendars,
      lists and contacts are asked less often, and each app counts the
      requests Google answered (`docs/architecture.md` → Sync engine).
      Nobody has read a day's counts yet. Left:
  - [ ] Read a full day's counts off an install with real accounts
        (Settings › Advanced on the Mac, Diagnostics on the iPhone) and
        work out how many installs the limits carry: Calendar allows
        10,000 requests a minute for the project, Tasks 50,000 a day
        (`docs/architecture.md` → Sync engine says how to read them).
  - [ ] Ask Google for a higher Tasks limit before expanding the beta
        beyond the Google sign-in cap (Nik, in the Cloud console).
        It is the first limit a few hundred installs reach.
  - [ ] Probe whether Google answers an unchanged list with `304` for
        `If-None-Match`, and whether that counts against the limits.
  - [ ] Probe Google's CalDAV endpoint for one cheap "anything changed"
        marker per account in place of a request per calendar.
  - [ ] An event whose alert is due soon keeps its calendar asked often,
        so a move made elsewhere reaches the alert.
  - [ ] Later, if the limits still bind: push notifications from Google
        through a relay that only says "this account changed" and never
        sees calendar data. It needs a server, which Maytide has none of.
- [ ] Complete the [legal release checks](docs/legal.md) for the beta,
      the store submissions and each checkout. Verify provider settings,
      contact methods and the English and German wording before publication.
- [ ] The name and the store (Nik, no PR) — a trademark search for
      Maytide before money goes into the launch; in App Store Connect
      the agreement for paid apps with tax and bank details, and the
      Small Business Program, which is applied for and not given.
- [ ] The App Store build's own update channel — `apps/ios/eas.json` has
      one store profile, `testflight` on channel `main`, and every
      JavaScript change on `main` goes over the air to it
      (`.github/workflows/ios.yml`). The App Store build gets a profile
      and a channel of its own, and an update reaches it only once it
      has run on `main`'s. PR Preview (Settings › Advanced) stays out of
      that build: a pull request's channel has no place there, and a
      phone left on a closed one stops receiving updates.
- [ ] A report the person sends — the apps have no built-in analytics
      or crash reporting. Apple shares beta diagnostics through TestFlight
      (`PRIVACY.md`). One action on each app that puts the logs and the
      versions into a file or a mail the person can read first and
      sends themselves, and a support address on the website. Nothing
      is sent on its own, and `PRIVACY.md` says what the report holds.
      What is there to put in it: the Mac's `logs/main.log` holds the
      backend's warnings and errors; the iPhone keeps its last render
      error, its last dictation error and its launches (Diagnostics),
      and has no log file, so it gets one first.
- [ ] Buying the app (several PRs: the trial and the read-only state in
      shared code first, then each platform's purchase) — a trial with
      everything in it, then read-only until bought. iPhone: one
      purchase in the app through StoreKit, checked on the device. Mac:
      sold on the website through a merchant of record, who handles VAT
      and invoices, with a signed licence the app checks offline
      against a public key it ships with (to confirm first: that
      StoreKit is closed to a build from outside the Mac App Store).
      The terms of sale also license a buyer to build, change and run
      Maytide from source on the platform bought, for their own use:
      the README's Licence section promises it, and until the terms
      exist nobody outside may keep a build past the trial. The Mac's
      signed licence verifies in a build from source as it is. A
      self-built iPhone app cannot see an App Store purchase, so the
      terms let a buyer switch the check off in their own build. Open:
      the trial's length (31 days at most, so the app and the repo's
      licence agree), what read-only still does (sync, alerts, an
      invitation's answer), which merchant, and what issues the
      licence. If we add a licence server, update the README and
      explain what it receives and keeps in both privacy notices.
      Check the homepage and page descriptions in both languages.
      Replace the website’s estimates with final prices, terms of sale
      and refund instructions.
- [ ] Public downloads — replace the Mac beta with the stable release
      and add the iPhone App Store link as each becomes available.
      The website does not count downloads (`docs/decisions.md` →
      "maytide.app on Cloudflare").
- [ ] Decide whether to run a four-to-eight-week sync test before 1.0.
      The Mac beta is free and the website shows estimated launch prices.
      The test would cover calendars the fixtures and our own accounts miss.

## Tier 0 — bugs

## Tier 1 — AI features

- [ ] The Assistant's own model, follow-ups (#307, v2 in #321) — v3 (#395) reads
      407 of 436 bench cases (v2 360; the bench since the recordings and
      the conventions of #390, each model on its own prompt) and misses
      among the open ones, heaviest first: a long phrase's note,
      reminders or guest (six cases); an hour said without a part of the
      day, read both ways wrong ("morgen um halb sechs" at 05:30 and
      "Drinks … um neun" at 09:00, "Yoga every day at 7" at 19:00, "move
      it to 1" at 01:00 after a picnic at 12); "a week later" counted
      from today, not from the draft's day, and "a week from today" on
      today; a day corrected inside a phrase ("tuesday sorry wednesday");
      a typo in the day ("wendsday"); "doch nur am Montag" leaving a
      span its days; "no specific time" leaving a to-do its time; "the
      Berlin one" as a place of its own; "zu Mittag" at 12:00 where the
      cases say 12:30. v4 (#407) reads 410 of 436 (17 fixed, 14 broke:
      level) and 83 of 86 questions to Ask your calendar. v5 (#416)
      reads 466 of the 509 cases there are now (v4 442) and 106 of 111
      questions (v4 87), but 403 of the 436 older cases (v4 410: 12
      fixed, 19 broke, four of them a weekday kept in the title, "Flight
      Sunday"). v6 (#421) reads 497 of the 529 cases there are now
      (v5 471 on the same day: 36 fixed, 10 broke): a stretch said after
      the first phrase 8 of 9 (written `draft+2w` or `+2w`, the day
      worked out by code), a copy 5 of 5, a holiday by name 4 of 4. Of
      the open cases it lost: two calendar picks and a list (an unlisted
      name answered with a listed one), two long phrases' notes, a
      German place, a dinner's title that keeps who it is with. v7
      (#443) reads 502 of the 546 cases there are now (v6 508 on the
      same day: 17 fixed, 23 broke, not told from chance): it keeps an
      unlisted calendar and list as said, but misses a calendar and a
      list said in the person's other language ("my work calendar" for
      Arbeit) and four long phrases' guests, reminders or notes. The app
      still holds a later turn whose whole date the model worked out
      (`worksOutDay`), which v6 no longer writes for a stretch; a whole
      date before today is not held ("the last Friday of January" came
      back a year early on v5). Find a time (v7: 141 of 149 without the
      word rules, 142 with) reads the coming two weeks and every day but
      some without the rules, and misses days with some taken out ("30
      Minuten an einem Werktag, nur nicht mittwochs", "this week, not the
      weekend") and "Monday or Wednesday"; Ask your calendar 104 of 111
      (v6 108). Capture on v7 finds 302 of the bench's 310 events (v6
      213), a schedule's 186 of 190, but reads 52 of 93 texts right in
      every part (v6 56): a booking's or a chat's title, place or times
      slip. Capture's
      iPhone time on a long text is not measured on a device.
      The hour without a part of the day is the teacher's: it wavers
      where both hours are plausible ("Zug nach Linz am Freitag um
      sechs" is 18:00 in 18 of 26 answers, "David am Praterstern
      abholen, morgen um halb sechs" 17:30 in 22 of 26), and three
      answers a turn settle a label, not what the hour should be: a
      reading for Nik to decide, as the five of #390 were. Two more of
      its labels to weigh: something to hand in at a place at a clock
      time is often a to-do, against the fourth reading ("Paket bei der
      Post abgeben, Montag um fünf" in 20 of 25); a later turn can give
      a to-do a last day ("bis freitag", nine labels). v4 learnt the 816
      German edit threads v3 was short of. Count a round's rows by
      language and topic before training. In the thread, a guest
      added in the form leaves the question he or she answers standing
      ("Which Anna?" after Anna Lee is typed under Invitees), and a turn
      that only closes such a question (the name taken back, a full
      name for someone already on the list) is a step that reads "no
      change". Of a calendar or a list said in words (#416), left:
      a name of the other kind (a list said to an event, a calendar to
      a to-do) is dropped without a word.
      Also open: a model for 6 GB iPhones (Q4_K_M, 1.2 GB loaded,
      or a smaller base); notes over 200
      characters or on several lines are not shown to the model, so the
      Assistant only adds to them; a new version removes the last one's
      file at launch, so someone who had it has no Assistant until they
      tap Update (keeping it until the new one is checked costs a second
      834 MB). Not checked on a device: the iPhone's transfer across a
      quit and a network change. On the voice cases (#385) the model
      reads a recogniser's writing other than the same words typed: a
      comma and a period turn a concert's "um acht" from 20:00 into
      08:00, and "Zurich" for "Zürich" keeps a flight's destination in
      the title, so the next version's phrases should be written as the
      recognisers write them (their punctuation, numbers and spellings),
      measured on those cases. They also show "David am Praterstern
      abholen, morgen um halb sechs" read as a to-do at 05:30 without
      its place (the English sentence is an event at 17:30), "Drinks …
      um neun" at 09:00, and "from Friday to Sunday" as one day.
- [ ] Dictation follow-ups (`docs/decisions.md` → AI, "Dictation ends
      on its words, and shows them"; measured on synthetic phrases
      only) — the pauses (900 / 1,200 ms), Reduce Background Noise and
      Mic Mode's Voice Isolation (Settings › Dictation) measured on a
      phone in real rooms (a café, a street); iOS's Mic Mode picker
      offered from the bar while it listens
      (`AVCaptureDevice.showSystemUserInterface`; Settings only shows the
      mode, since iOS offers the modes while recording, #325);
      real-room recordings in the bench (it hears a recording through
      the session since #385; what ends a phrase is not replayed, and
      the recordings so far are read aloud in a quiet room), replayed
      through the rule too (and whether a quick recogniser that goes
      deaf one word behind the accurate one ever cuts a phrase short:
      the rule ends on the quick words then, a case constructed in
      review but never seen in the recordings, where both cures cost
      more than they saved, #322); a phrase said in the other language
      altogether (it is read in it, but only its place is used); a
      person talking nearby (their
      words count: Voice Isolation measured first, then a speaker
      match learned from phrases already said); Siri as a way in (an
      App Shortcut that asks for the phrase; iOS 27's calendar schema
      where Siri AI is available, not in the EU nor in German as of
      2026-10); hold to talk on an iPhone, where a sheet's pan may take
      the hold (#377; its other iPhone gap, a reading beside the live
      recognisers, #381 closed).
- [ ] Dictated place names (two iPhone recordings, 2026-11-06,
      `docs/decisions.md` → "Calendar: editing, gestures, views",
      "Places nearby first", "A misheard place is looked for as its other
      readings"; each its own PR, in this order) — a name dictation
      mishears and the user has never been to finds nothing (MapKit's
      search reads a doubled letter, not "Cafe Meek" for Kaffemik, and
      the Assistant's model keeps the name as heard). The final reading's
      alternatives are searched too since #324 (beside the words,
      whatever they find, since #430), and the phrase as the user's
      other language reads it (place bench, Nik's recordings).
      Since #378 Parakeet reads each phrase with the calendar's people
      and places as its vocabulary, once downloaded. Left: the venues
      and surnames neither language has as a word that the calendar has
      never named (Kaffemik before the first event there) and street
      addresses; Parakeet's wrong replacements from a real list
      (a first name said alone no longer takes the next word into a
      full name since people's names ask 0.65, #385; with the voice
      cases' places listed, `MODEL_BENCH_PLACE_NAMES=cases`, places make
      their own: "nach acht" → "Naschmarkt", "Lunch" → "Munich",
      "Coffee with" → "Coffee Hawelka", 14 judged wrong of 69, at
      FluidAudio's floor, since one 0.65 for all lost more right place
      readings than wrong ones; with forty made-up address books a full
      name said in full can still become another with the same first
      name, "Tom Baker" → "Tom Bauer"; recordings of names said alone,
      short, hyphenated and split ones would test the threshold).
      Since #594 Cohere Transcribe 2.0 Nano is the speech model
      offered, Parakeet a choice in Settings › Dictation (64 of the 104
      recordings against 57; bench README → "Another recogniser").
      Still to do for it: measure its load time, reading time and
      memory on an iPhone, the English words it turns into others ("at
      three" → "at Free"), the session log naming which recogniser
      read, and the size the download offers (609 MB even when the
      names model is already there).
      MapKit's structured city/region/country fields in a native build.
      The voice cases say what a change does to the whole way
      (`apps/desktop/e2e/bench/README.md` → Recordings): on an English
      phone with Parakeet, 27 of the 83 places asked are missed and 20
      are only offered (2026-11-27, #385). A list of the area's names
      is not the way, nor its spike's likeness score over the user's
      own places (`docs/decisions.md` → "No list of an area's place
      names", "No likeness score over the user's own places"). One
      more thing that spike turned up, to measure before it is fixed:
      the places the lookup takes unasked that are not the place meant
      (12 of 46 in the spike's run of 2026-11-29, "Bölton" took Bolton;
      six of the twelve are MapKit matches by words alone, a kind that
      was right once and wrong six times on the heard texts, unchecked
      on the written ones).
- [ ] Find-a-time follow-ups — the finder keeps a whole Apple series
      busy through a series edit (its rows are read through EventKit, no
      master to read, detached occurrences not told apart): an
      EventKit-aware exclusion; timed reminders do not count as busy;
      guests' free/busy is not fetched (Google freeBusy), which is where
      "when everyone is free" would go.
- [ ] Capture follow-ups (shipped 2026-10-04, OCR-first, on the
      Assistant's model since #421; see docs/decisions.md) — shared web
      URLs (the activation rule leaves them out — nothing fetches a
      page); to-dos and repeats from a capture (it writes events only);
      a paste or share kept across the model's download (made again now);
      captures kept in the Assistant's sessions; iPhones under 8 GB,
      which have no capture until a smaller model exists; a File-menu
      entry if ⌘V proves undiscoverable.
- [ ] Assistant view follow-ups (the editor's two views shipped,
      `docs/decisions.md` → AI): haptics on the iPhone's
      bar and on the switch between the views (a native build);
      answering the Assistant's question by voice ("the first one", a
      model task with bench cases, not a word list).
- [ ] Ask your calendar follow-ups (shipped in #407 and #416,
      `docs/decisions.md` → AI) — a copy made from an answer takes no
      guests; deleting or completing what an answer found is a tap on
      its row, not words.
- [ ] Model server follow-ups (`docs/decisions.md` → AI, "Own model
      or a model server") — the model's own
      context from Ollama's `/api/show` instead of the fixed `num_ctx`.
- [ ] Day briefing (iOS-first) — a short generated summary of the day
      (its scope: the morning, evening and week notes under Later); a
      widget or Live Activity candidate once it earns its place.
- [ ] Week planning / rescheduling assistant (desktop) — "make room for 3h
      of deep work" proposes a _diff_ of moves to approve, executed through
      the op queue so it stays inspectable and undoable. Weakest fit for a
      small model: keep the solving deterministic (`findFreeSlots` exists).
- [ ] Invite triage (desktop) — summarize a backlog of invitations, suggest
      accept/decline (the list with its answers shipped in #452).

## Tier 2 — features (near-term, well-scoped)

- [ ] Search follow-ups (the text index and tokens shipped in #407,
      `docs/decisions.md`) — measure on a phone with a large calendar: the
      index is built on the JS thread on iOS, on the first search after
      every change, and each word scans the whole vocabulary.
- [ ] Reminders follow-ups — subtasks/flags/tags; location alarms set
      in the form (#504 shows them read-only and keeps them through a
      write); multiple editable alarms in the form (`alarms` is `number[]`
      end to end, and the Assistant changes every one since #315, but the
      picker only the first); an alert said for an undated reminder (a
      relative alarm with no due date never fires); yearly positional
      rules, several rules, day-of-month lists and a monthly rule on a
      plain weekday without an ordinal still round-trip as
      `{unsupported:true}` (weekly by-day and monthly ordinals ship since
      2026-09-20); creating/deleting Reminders lists (`REMINDERS_METHODS`
      has neither); moving an undated task to another list asks for a due
      day first (`moveTask` takes a `TaskDraft`, whose `dueDate` is
      required; only Reminders → Reminders re-homes in place and keeps it
      undated).
- [ ] Crowded day on the iPhone (left by #400, `docs/decisions.md` → "A
      crowded day: rails, then overlap") — in Week and 2 Days, and in Day
      once enough lie abreast (five on a 393-pt iPhone), a block whose end
      a later one covers cannot be resized from the grid: the hold on its bottom edge moves the block
      on top (the editor still changes its times). iOS has no
      selected block to bring forward as the desktop has, so it needs a
      way in first: a resize handle on the opened event, or a block
      brought forward by its first hold. With it, what a tap on a week's
      stripe opens (the event, or the day): the sliver of a declined
      event at a day's right edge takes a tap only where it shows, since
      the block beside it and the next day take the touches around it.
- [ ] Agent gateway follow-ups (shipped 2026-10-01, docs/agent-gateway.md)
      — a login item and a menu-bar item, so agents work without anyone
      having opened the app (today: it keeps running after the last
      window closes, and the relay launches it with `--background`, Dock
      icon included); undo for an agent's write from the activity list;
      grants on calendars hidden in the app (range reads filter on
      `is_visible`, so today hidden = `none`);
      a Swift relay in place of the TS one so the RunAsNode fuse can be
      flipped (`@electron/fuses`); moves and conversions as tools;
      `search` days past the window's end (a last day capped there for a
      cost #411 removed); MCP `subscriptions/listen` fed by the invalidation bus; access from
      another machine (needs real transport auth — out of scope so far).
      Manual checks still open: a real Hermes/OpenClaw session, the relay
      under the notarized build from `/Applications`, relay auto-launch,
      a real guest invitation at "ask".
- [ ] Calendar mirrors follow-ups — a merged "busy day" block for all-day
      availability is keyed by its dates, so a window edge sliding past
      one leaves a stale copy behind (harmless, past); a copy someone with
      write access edited is not reverted until its source changes;
      definitions could sync through iCloud key-value storage
      instead of the settings file (a new entitlement in every build).
      Open question (Nik, 2027-01-01, not decided): should deleting a mirror
      on one device stop it on the others too? Each device keeps its own
      mirror settings, so another one that still has the mirror fills the
      cleared calendar again. Stopping it everywhere needs the definitions
      shared between devices, or a sign of the removal the others can see.
  - [ ] Run the mirror probe on a real iCloud calendar (needs an iCloud
        account on a simulator or a spare device; none free on
        2027-01-01). Two devices that copy an edited event at the same
        time may leave a second copy for good, and a duplicate someone
        made of a copy may be taken for the copy and deleted with its
        source. Both happen in tests; whether iCloud allows them is
        unknown. The steps are in
        `.agents/skills/ios-simulator/PROBES.md` → Probing mirrors on
        iCloud.
- [ ] Task drag follow-up — shrink `WEEK_SWIPE_BUFFER` once day-by-day
      paging has proven itself on device (seven columns each side is
      more than a flick reveals).
- [ ] Per-calendar "keep only N years" switch — only should storage ever
      matter (2026-10-04: 303 events in 380 KB; the RDATE and COUNT
      follow-ups shipped, see `docs/decisions.md`). It would also narrow
      what search and Ask find, which read the whole stored history since
      #407. Google calendars only (Apple events are never stored). A
      `timeMin` token cannot be widened later, so turning the switch
      on/off or changing N drops the calendar's `events:<id>` `sync_state`
      row and re-lists; the windowed full list plus `deleteStale` removes
      the old rows. Events still age past the window afterwards, so a
      periodic local prune is needed too — keeping pending rows, endless
      masters (`recurrence_end_utc IS NULL`) and masters still in the
      window together with their overrides. A `calendars` column left out
      of `upsertMany`'s `ON CONFLICT`, like `is_visible`; a field on
      `GoogleCalendarPref` in `SettingsDocument` (the import's
      visibility-specific parking in `importedVisibility.ts` widens with
      it); the "History complete" label says what is kept.

## Tier 3 — CI and distribution

- [ ] PR videos (designed, not built; screenshots are the proof a PR owes
      since #337) — a short recording for a PR whose change is a motion:
      `gh pr comment --attach` (`gh` ≥ 2.99.0; 10 MB on Free plans, so
      ≤ 20 s at 720p), iOS through `simctl io recordVideo` around a
      Maestro flow, the desktop through CDP `Page.startScreencast` (OS
      capture is blanked while screen privacy is on) and a pinned ffmpeg.
- [ ] Live suite follow-ups (review of #88/#90, 2026-09-26; the findings
      themselves shipped in `todo/review-findings`, the sweep's account
      check and the split test's occurrences in `todo/live-sweep-guard`).
      The people test passes on an empty address book and the RSVP test
      only exercises the organizer guard — decide whether a known contact
      fixture and a second live account for guest-side RSVPs are worth
      their upkeep. A carried text's queued instance ops keep their
      payload: rewrite it on restore if the pull-converges gap ever shows
      up.

## Upstream issues to file (unranked)

- [ ] File an Expo issue (worked around here; not filed yet): under SDK
      58's scene life cycle a background launch that connects no scene
      starts no React Native, so expo-task-manager tasks
      (expo-background-task, background fetch) never run after the app
      was terminated. Code path: `ExpoAppSceneDelegate.swift:66`,
      `EXTaskService.m` `_loadAppWithId` (its `react-native-experience`
      app loader is Expo Go's, and it is consulted only with an app URL,
      which a bare app never stores). Our workaround to point at:
      `apps/ios/modules/maytide-background-launch`.
- [ ] File an Expo issue (worked around here; not filed yet): @expo/ui
      58's community `MenuView` sizes its host by Yoga and bounds the
      trigger by it, taking the trigger's own margin off the trigger's
      width, so the content is clipped (the view menu's "▾"; SDK 57's
      `matchContents` host ignored the margin instead).
- [ ] File an effect issue (worked around here; not filed yet): in 4.2.1
      the atom `Atom.withReactivity` makes stops listening as soon as
      nothing reads it, while the atom beneath keeps its value for the
      registry's idle time, so an invalidation in that time is lost and a
      read soon after returns the value from before it, with no refetch
      (`withReactivity` in `effect/src/reactivity/Atom.ts`; the repro is
      the "missed while unread" test in `packages/app-state/src/atoms.test.ts`).
      Our workaround to point at: `reactive` in
      `packages/app-state/src/atoms.ts`.

## Later / ideas (unranked)

- Morning briefing made with AI
  - Weather during the day and what to wear (also take other locations into account and especially weather changes)
  - Get an overview over the most important meetings
  - AI can understand how busy the day will be and judge what to do with reminders e.g. move to another day
    - allow to choose if you want an easy or focus day to help you guide
    - allow to go through reminders yourself (easyly adept the changes) and allow to prioretize what's important and what not based
- Evening briefling
  - Caputure one to two sentenced about the day
    - where to store it? encrypted in google or apple notes?
  - Caputure one to two sentenced about the day (what was good, what did you achieve)
  - Caputure one to two sentenced about the day (what was bad)
- Week briefing
  - What was accomplished
- Personal Dashboard: Pull in data from manu sources
  - Strava
  - Weather (also show on the day?)
  - Food tracking (nutrition data + macros)
  - Garmin data e.g. body battery
  - Different views:
    - Business view(s) with certain selected calendar
      - What can other people see e.g. impersonation of a colleage
    - Personal dashboard view shows everything
      - allow to block time
- Habit builder (setup as remiders?)
- Linux support (AI support?)
- Android support (what does Android offer as local AI?)
- Integration with Microsoft Calendar (more relevant for Windows)
- Native JMAP calendars (CalDAV and Outlook accounts work today through
  Apple Calendar; the website's roadmap lists this, Microsoft and the
  three platforms here)
- Windows support (Copilot support?)
- Priority support as a yearly plan, or a business licence once
  Microsoft accounts are native (support is not part of the app's price,
  `docs/decisions.md` → "Pay once, per platform")
- Prefetch week±1 in the range LRU (noted when the LRU landed; today the iPhone's week view loads seven days each side, its day views one or two, the desktop two)
