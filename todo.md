# Backlog (reviewed 2026-11-20)

How to read: tiers are ordered by impact, top item first within a tier.
Each item is one `todo/<slug>` PR unless it says otherwise. When an item
lands it leaves this file and `docs/decisions.md` gets a short record of
the decisions it settled — this file stays a backlog. Evidence named in an item dates from when it
was written; re-verify before starting one.

## Tier 0 — bugs

- [ ] Let agent refs resolve zero-duration Google series occurrences
      (`packages/agent/src/resolve.ts`, `ruleProduces`; found reviewing
      #365, present before it). Slot validation uses `[start, start+1)`
      overlap, so a zero-duration event's occurrence ref returns NotFound
      on update/delete in every scope. Check exact starts in a window
      containing the slot, without relying on event duration.

- [ ] File an Expo issue (worked around here; not filed yet): under SDK
      58's scene life cycle a background launch that connects no scene
      starts no React Native, so expo-task-manager tasks
      (expo-background-task, background fetch) never run after the app
      was terminated. Code path: `ExpoAppSceneDelegate.swift:66`,
      `EXTaskService.m` `_loadAppWithId` (its `react-native-experience`
      app loader is Expo Go's, and it is consulted only with an app URL,
      which a bare app never stores). Our workaround to point at:
      `apps/ios/modules/solunivo-background-launch`.
- [ ] File an Expo issue (worked around here; not filed yet): @expo/ui
      58's community `MenuView` sizes its host by Yoga and bounds the
      trigger by it, taking the trigger's own margin off the trigger's
      width, so the content is clipped (the view menu's "▾"; SDK 57's
      `matchContents` host ignored the margin instead).

## Tier 1 — CI and distribution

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

## Tier 2 — features (near-term, well-scoped)

- [ ] Per-calendar "keep only N years" switch — only should storage ever
      matter (2026-10-04: 303 events in 380 KB; the RDATE and COUNT
      follow-ups shipped, see `docs/decisions.md`). Google calendars only
      (Apple events are never stored). A `timeMin` token cannot be widened
      later, so turning the switch on/off or changing N drops the
      calendar's `events:<id>` `sync_state` row and re-lists; the windowed
      full list plus `deleteStale` removes the old rows. Events still age
      past the window afterwards, so a periodic local prune is needed too —
      keeping pending rows, endless masters (`recurrence_end_utc IS NULL`)
      and masters still in the window together with their overrides. A
      `calendars` column left out of `upsertMany`'s `ON CONFLICT`, like
      `is_visible`; a field on `GoogleCalendarPref` in `SettingsDocument`
      (the import's visibility-specific parking in `importedVisibility.ts`
      widens with it); the "History complete" label says what is kept.
- [ ] Calendar mirrors follow-ups — a merged "busy day" block for all-day
      availability is keyed by its dates, so a window edge sliding past
      one leaves a stale copy behind (harmless, past); a copy someone with
      write access edited is not reverted until its source changes; the
      Apple bridge does not read availability, so "marked free" is Google
      only; definitions could sync through iCloud key-value storage
      instead of the settings file (a new entitlement in every build).
- [ ] Reminders follow-ups — subtasks/flags/tags; location alarms (the
      bridge reads one as offset 0, "At time", and any alert write keeps
      only absolute alarms, so it is replaced: `RemindersBridge.swift`'s
      DTO and `apply`); multiple editable alarms in the form (`alarms` is
      `number[]` end to end, and the Assistant changes every one since
      #315, but the picker only the first); an alert said for an undated
      reminder (a relative alarm with no due date never fires); yearly
      positional rules, several rules, day-of-month lists and
      a monthly rule on a plain weekday without an ordinal still
      round-trip as `{unsupported:true}` (weekly by-day and monthly
      ordinals ship since 2026-09-20); creating/deleting Reminders lists
      (`REMINDERS_METHODS` has neither); moving an undated task to
      another list asks for a due day first (`moveTask` takes a
      `TaskDraft`, whose `dueDate` is required; only Reminders →
      Reminders re-homes in place and keeps it undated).

- [ ] Task drag follow-up — shrink `WEEK_SWIPE_BUFFER` once day-by-day
      paging has proven itself on device (seven columns each side is
      more than a flick reveals).

- [ ] Agent gateway follow-ups (shipped 2026-10-01, docs/agent-gateway.md)
      — a login item and a menu-bar item, so agents work without anyone
      having opened the app (today: it keeps running after the last
      window closes, and the relay launches it with `--background`, Dock
      icon included); an "Install `solunivo` on PATH" button (the wrapper
      already resolves symlinks); undo for an agent's write from the
      activity list; grants on calendars hidden in the app (range reads
      filter on `is_visible`, so today hidden = `none`); an Apple event
      marked free still counts as busy in free/busy and slots (Google's
      are skipped since #197; the Apple bridge does not read EventKit's
      `availability`, one fix with the mirrors entry; the app's own
      find-a-time counts them the same way);
      a Swift relay in place of the TS one so the RunAsNode fuse can be
      flipped (`@electron/fuses`); moves and conversions as tools;
      MCP `subscriptions/listen` fed by the invalidation bus; access from
      another machine (needs real transport auth — out of scope so far).
      Manual checks still open: a real Hermes/OpenClaw session, the relay
      under the notarized build from `/Applications`, relay auto-launch,
      a real guest invitation at "ask".

- [ ] Search follow-ups (shipped 2026-10-09, `docs/decisions.md`) — a
      `search` tool for the agent gateway (a read grant; a hidden calendar or
      list must answer nothing, as the range reads do), deliberately left out
      of the first PR; calendar and list names as search text; the matched
      words highlighted in the rows. Measure on a phone with a large calendar: on
      Node, 5,000 events in the window, 30 endless series and 3,000 tasks
      take 55–115 ms a search, on the JS thread on iOS — FTS (or a folded
      text column) is the way out if Hermes makes typing stutter. A list left
      open moves an event from Upcoming to Past only when the next change
      re-runs the search.

## Tier 3 — AI features

- [ ] Draft thread leftovers on the desktop (the Mac's grid draws the
      thread; the iPhone's sheet covers its calendar, `docs/decisions.md`
      → AI): drafts in the month view, a slot or ⌘N editor without a
      phrase drawing its form as a draft too, to-do drafts on the grid (a
      to-do draft draws nothing yet), the "was" outline for an all-day
      draft.
- [ ] Assistant view follow-ups (the editor's two views shipped,
      `docs/decisions.md` → AI): the Search thread on steps too (it keeps
      its turns and Undo); ⌘Z / ⇧⌘Z through the steps on the Mac;
      haptics on the iPhone's
      bar and on the switch between the views (a native build);
      answering the Assistant's question by voice ("the first one", a
      model task with bench cases, not a word list).
- [ ] Served-model follow-ups (shipped in #184, `docs/decisions.md` →
      AI) — a served model now answers only search sentences and capture,
      and find a time until the Assistant's model is here; search and
      capture have no bench: measure those first. Then: no thinking and
      the strict schema on Ollama (the app sends the schema as `format`
      with only the title required and turns thinking off on neither
      route; on Assistant phrases, 2026-11-11, Gemma 4 E2B scored 40 of
      70 at 4.1 s a turn asked that way, and 59 at 0.7 s over the
      OpenAI-compatible route with every field required and
      `reasoning_effort: "none"`); the model's own context from Ollama's
      `/api/show` instead of the fixed `num_ctx`; image input for a
      served model (Gemma 4 takes images, so capture could skip OCR); the
      `ModelInfo` capability record beyond the context (modalities,
      guided JSON) once a feature reads it.
- [ ] A to-do's repeat from the Assistant — "water the plants every
      Monday" as a to-do: its result keeps only the day, time and title
      (`answerResult`, `convertQuickAddItem`), so a repeat said for it is
      lost. A to-do's repeat is a Reminders field (`ReminderFields.repeat`,
      kept only on a Reminders list), as its alerts are since #315. Probe
      first whether the current model writes one for a to-do.
- [ ] Dictated place names (two iPhone recordings, 2026-11-06,
      `docs/decisions.md` → "Calendar: editing, gestures, views",
      "Places nearby first", "A misheard place is looked for as its other
      readings"; each its own PR, in this order) — a name dictation
      mishears and the user has never been to finds nothing (MapKit's
      search reads a doubled letter, not "Cafe Meek" for Kaffemik, and
      the Assistant's model keeps the name as heard). The final reading's
      alternatives are searched too since #324, and the phrase as the
      user's other language reads it (place bench, Nik's recordings).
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
      MapKit's structured city/region/country fields in a native build.
      The voice cases say what a change does to the whole way
      (`apps/desktop/e2e/bench/README.md` → Recordings): on an English
      phone with Parakeet, 27 of the 83 places asked are missed and 20
      are only offered (2026-11-27, #385). A list of the area's names
      is not the way (`docs/decisions.md` → "No list of an area's place
      names"). Two things its spike turned up, each to measure before it
      is built: its ranking by letters and sound over the user's own
      places (counted offline on the spike's 83 heard place texts, the
      40 places they mean put in as past places: on the location text
      alone the place meant comes first for 76, for 51 with
      `rankPastPlaces`; with the hearing's other readings for 79, for
      62 at most in the app, which only offers what a reading finds;
      none is wrong from a score of 0.90; the bench's lookup knows only
      home and work as history, so the whole way is unmeasured, and
      Parakeet already corrects some of these hearings), and the places the
      lookup takes unasked that are not the place meant (12 of 46 in
      the spike's run of 2026-11-29, "Bölton" took Bolton; six of the twelve are
      MapKit matches by words alone, a kind that was right once and
      wrong six times on the heard texts, unchecked on the written
      ones).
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
      2026-10); keep listening and hold to talk on an iPhone (#377: the live
      reading beside the listening, a sheet's pan taking a hold).
- [ ] The Assistant's own model, follow-ups (#307, v2 in #321) — search
      sentences and capture still need Apple's model (data and a tuned
      prompt each, in the next version's one training run); they have no
      bench yet (capture's schema leaves the time and place optional,
      and Apple's model filled no optional field on any quick-add phrase
      in the bench, 2026-11-11, unmeasured for capture). v2 reads 263 of
      305 bench cases (v1 237; the bench as it grew on 2026-11-15, #327) and
      misses, heaviest first: a place narrowed to its city or street
      (eight flows: "it's in Vienna" after a venue writes the city
      alone; the data has no such turn, only real replacements); guests
      in a later turn ("invite Sarah instead of Tom", "Jörg doch nicht",
      "invite him too", two names joined by "and") and in a long phrase;
      "a week later" counted from today, not from the draft's day; an
      end said on its own ("it ends at 11", "from 10pm to 2am"); a long
      phrase's note; a typo in the day ("tomorow", "wendsday"); "Call
      tomorrow at 4, invite Max" as a to-do; a title that keeps "event
      for". Find a time (109 of 124) titles a sentence that names no
      purpose with its own words ("Find 30 minutes") and reads "the next
      two weeks" as starting next Monday. The five conventions the
      teacher and the bench read differently are decided (#390): a
      destination stays in the title and is no place, a to-do's place
      stays in its title, days said as a span make a draft of several
      days, something to do at a place at a clock time is an event
      there unless it is said as a to-do, and what is done at the place
      named (a hike up a hill) happens there. The teacher's prompt
      states them (`plain.ts`) and
      an answer can write its last day (`endDate`), which v2 was never
      trained to: the next version's labels are made with that prompt.
      Left for that run: the tuned prompt does not show a draft's
      last day (`buildTunedRefinePrompt` keeps v2's bytes; the teacher's
      prompt shows it, and a label leaves out one the turn only
      repeated), so a turn that counts from it ("a day longer") has
      nothing to count from: a model trained on drafts that show the
      day is shown it. Asked with the day shown, v2 answered nine probe
      turns as well or better (#390). A last day beyond the days
      listed is not yet written as said in the training rows
      (`train/asSaid.ts` rewrites `date` only, `said.ts` reads both);
      v2 fails the four recorded "to München / Zürich" sentences as
      written until then. One reading of the teacher's is still off
      before the labels are made: "David am Praterstern abholen, morgen
      um halb sechs" is 05:30 to it in every second run (the English sentence
      17:30), an hour said without a part of the day. In
      the thread, a full name does not close an open choice of guests
      ("invite Anna", then "invite Anna Lee" leaves Anna to pick from:
      `flow-lunch-guests` fails on it for every model). For the next
      run, the calendar said in words ("put it in my Work calendar",
      "in den Familienkalender", a later "move it to Family"): the draft
      has no calendar part, the prompt names no calendars, and v2's data
      holds no such phrase (none of the 11,103 training rows, nor any
      bench case that is not blind), so only the form's picker changes
      it. Needs the writable calendars' names in the prompt, a
      `calendar` part in the answer that the code looks up among them
      (a lookup, no word list), teacher data with names in the prompt,
      and bench cases in both languages, first phrase and later turn.
      Also open: a model for 6 GB iPhones (Q4_K_M, 1.2 GB loaded,
      or a smaller base); "next Friday" and deadlines ("before Friday")
      are read as the teacher read them, which wavers; notes over 200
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

- [ ] Find-a-time follow-ups — the finder keeps a whole Apple series
      busy through a series edit (its rows are read through EventKit, no
      master to read, detached occurrences not told apart): an
      EventKit-aware exclusion; timed reminders do not count as busy;
      guests' free/busy is not fetched (Google freeBusy), which is where
      "when everyone is free" would go.

- [ ] Capture follow-ups (shipped 2026-10-04, OCR-first; see
      docs/decisions.md) — keep the source text as the event's notes
      (both editors have a notes field; capture does not fill it); shared
      web URLs (the activation rule leaves them out — nothing fetches a
      page); multi-day events (capture's schema has no end day); a
      File-menu entry if ⌘V proves undiscoverable. What only Apple's
      model would gain (native image input, its own context size) is
      left: capture moves to the app's model first (above).
- [ ] Day briefing (iOS-first) — a short generated summary of the day
      (its scope: the morning, evening and week notes under Later); a
      widget or Live Activity candidate once it earns its place.
- [ ] Ask your calendar — plain search shipped (2026-10-09, see
      `docs/decisions.md` → Search): every-word matching over what the views
      show, events two years either side of today. Recall beyond that window
      is this item: SQLite FTS5 over the stored events and tasks (no virtual
      table exists yet), which honestly covers most recall; on-device
      embeddings only if fuzzy recall proves necessary. Apple Calendar events
      are read through, so they keep a window (EventKit answers only bounded
      queries).
- [ ] Week planning / rescheduling assistant (desktop) — "make room for 3h
      of deep work" proposes a _diff_ of moves to approve, executed through
      the op queue so it stays inspectable and undoable. Weakest fit for a
      small model: keep the solving deterministic (`findFreeSlots` exists).
- [ ] Invite triage (desktop) — summarize a backlog of invitations, suggest
      accept/decline (per-event RSVP exists; no inbox view).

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
- Prefetch week±1 in the range LRU (noted when the LRU landed; today the iPhone's week view loads seven days each side, its day views one or two, the desktop two)
