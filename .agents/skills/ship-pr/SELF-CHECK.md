# Self-check

The bug classes review rounds kept finding here, from the 1,072 confirmed
findings on #176–#335, as questions to answer from your own diff
(`git diff origin/main...HEAD`). Skip a group the diff doesn't touch. Run
it before the first review round, and again on each round's fix commit:
about one finding in fifty was a bug the previous round's fix brought in,
and another sat in a sibling path of a bug already fixed ("the same race
in the inspector next to the editor").

A class this list misses that a round finds goes in here, in the PR that
found it.

## Words that must match the code

The class found in the most PRs (54), almost all by Opus.

- For every comment, doc line, commit message and PR-body sentence the
  diff touches or makes stale: does the code now do exactly that? A
  renamed thing still named the old way in captions, fallbacks or the
  README; a version or a guarantee no check proves ("only in the live
  test account").
- Copy that promises something (`PRIVACY.md`, the website, Settings
  text): which code proves each sentence? "Nothing leaves the Mac" was
  false once find a time could reach a server.
- The `docs/decisions.md` record: ten lines at most, citing the PR's
  number or branch (never a placeholder), the decision rather than the
  mechanism.

- A rule that goes by "the device's language": where does the code read
  it? `Intl`'s locale on the iPhone is the app's language (`en-SE` on a
  Swedish iPhone), and the fixture port names none, so a walk on the
  simulator with fixtures shows nothing of it (#594, found by a
  reviewer's doubt). Launch once with another language.
- Two features that go by "the language" (dictation, the speech model
  offered): do they read it from one function? In #594 the offer went by
  the device's first language while dictation listened in the app's, each
  right by its own comment.

## Tests

- Revert the non-test part of the change: does this exact assertion fail?
  A string-built CDP wait like `` `${x} ?? null === 'v'` `` parses as
  `x ?? (null === 'v')` and passes on any text (#230, #317).
- Which branch, ordering or failure path did you add that no test fails
  without? Name the test for each.
- Two guards over one outcome (a filter inside a query, and a check of
  what comes back): a test that reads only the outcome passes with
  either one gone. Test each through what only it changes: for a search
  held to a grant, the best matches and `truncated`, which are counted
  before the second check (#410).
- `toEqual` on an error such as `BackendError.make({ message, tag })`: it
  passes when only the messages differ. Assert `error.message` and the
  other fields one by one (#498).
- An assertion that pins a design you rejected ("the row is kept, so no
  full pass ran"): did you run it against that design? Under `it.effect`
  the clock stands at 0, so a full pass's `deleteStale`, and every other
  "older than this pass" check, drops nothing until the test moves the
  clock (`TestClock.adjust`).
- A round trip between mounted editors or models: does each side change
  to distinct values before switching? Reusing the original values can
  hide missing field adoption even when every assertion passes.
- Does the test rely on a fake behaving like the real thing (a released
  recorder that throws, EventKit's DST hours, a clock frozen through
  sleep)? Does the fake?
- For website media, build the site and run `pnpm --filter @calendar/web preview`
  locally. Can the browser seek when the server returns the whole file?
  Does a theme change preserve the frame during playback and on pause?
  Do linked animations hold their last frame during a loop seek (#589)?
- A test, a walkthrough or a screenshot that shows a value being chosen
  (a calendar, a list, a day): is it another one than the default the
  item opens with? "Put it in my Family calendar" proved nothing on a
  profile whose new events open in Family; the "before" shot on `main`
  showed the same card (model v5).
- For generated fault sequences, does an assertion prove each required
  fault reached a write? Does the model allow the engine's documented
  intermediate states, including a conflict after our own lost write?
- Does a seed or an assertion depend on UTC versus local time, "today", a
  weekday or the Sunday week edge, or millisecond ordering of `createdAt`?
- If an e2e spec or a live flow dies at any step and is retried, does the
  rerun start clean, and does the teardown still run after a hang (a
  `finally` after a hang never ran Delete)?
- An `expect` between a press and its release (a look at a drag under
  way): when it fails, the pointer stays down, and the retry starts
  inside the open drag and can pass on what the failed attempt left.
  Read the values, release, then assert (#448).
- Adding a test id: did you search existing specs for selectors that rely
  on its absence, such as `:not([data-testid])`, and update those consumers?
- An `expect` that looks once at something a timer is about to change
  (the fixture microphone's 800 ms of quiet before its tone, a toast on
  its way out): does everything before it fit into that window on a slow
  runner? Wait for the state where it lasts instead (#435).

- A cache of rows in the backend (the search corpus): which write
  changes what it holds without a key it listens to? Removing an account
  deletes its events and tasks under the accounts key alone.

## Answers that arrive late

- For each await whose answer lands in a draft or on screen (a turn, a
  probe, the typeahead, MapKit, a write's reply, a series' late rule):
  what if the user switched draft, edited the field, changed scope or
  closed first? Does the answer carry and check its target and inputs (the
  `landRefinement` / `landPlacement` pattern)?
- Does every offered chip, slot, pin or question go away when the input
  it was computed from changes (`livePlaceChoice`)?
- A new guard that drops a late answer (a stopped download's look at its
  files): which other path counted on that answer landing? The switch
  going off as a download ended said "not here" for files that were
  (#594). And a field of a kept choice that makes something start on its
  own later (a download asked for): which write rebuilds the choice
  without it, and which keeps it past the state that justified it?
- Does a write send a whole struct from an earlier read (settings editor,
  onboarding, a token cache), or read a row outside the transaction that
  writes it? Would two quick changes lose one?
- An async status or probe (a model provider's Test, a download check):
  does it re-validate its inputs after the await, and is its result
  tagged with what it tested, so a URL edited meanwhile isn't shown as
  tested? A field that Save empties reads as before the test again, so
  comparing it with what was tested is not enough. A stored secret
  records the origin it belongs to.
- Can it be started twice, stopped twice, or torn down while starting? Is
  the slot taken before the work starts (`useAction`)?
- Does a hidden but mounted screen still listen, take keys or feed a
  comparison? Does a window opened late get the current state when it
  subscribes (`notifications:take`, `lesson:take`)?

## Forms and drafts

- Is everything derived from live form fields fine with `''` and partial
  values?
- A form showing one of several items (the draft thread, a capture's
  drafts): does it keep a per-item snapshot of every field it holds?
- Work that reads "the form" after an await: does it check the form still
  shows its target? Keep such landers pure, so the race is a unit test.
- Does a removal prune the undo history that refers to it?
- A Save of two writes (an update, then a move) whose second fails: what
  does Save again send? What landed must not be applied twice, and a
  field set back to its opening value is a change by then. Nor is what
  the form showed stored everywhere: an occurrence with an end or a title
  of its own keeps it through a write to all events.
- Does a snapshot keep what Save validates, in the form Save validates it
  (the raw repeat text), not a normalised value?

## Failures and "don't know"

- For each new failure path: does the user see it where they are? Is the
  failure kept out of every cache? Is it scoped to the case or turn rather
  than the whole run? Does the step after it still run?
- Does any read take a lost answer, a 404 on a retry, an empty or failed
  read, a capped expansion, `0` or `[]` as "no", "gone", "done" or
  "forever"? EventKit's `[]` on a failed read is not "deleted"; a move
  whose answer was lost may have landed. Do a read's reach and its
  write's reach agree?
- Does each call get its own time budget, started when the call starts,
  and does a timeout keep what already finished?
- A new signal read off data another path consumes (the microphone's
  level beside the recogniser's audio): does it read all that path reads
  (every channel, every row)? "Nothing there" from a part of it is a
  false alarm: the iPhone's level read the first channel alone (#435).
- Where code drops a part of a request it cannot read (a date the reader
  does not know, words not said, a name nothing is called): does the
  rest then answer a wider question, stated as fact? Ask counted "since
  March" over all time and answered a near spelling as the name asked
  for; fail, or say what was read instead (Ask's first Opus round). The
  same for a part read only in part ("the first week of June" read as
  June), a reading named as one that met several, and a model's answer
  with none of the shape's fields (`{}` read as "list everything"; Ask's
  Codex rounds).

## The sync queue (`applyOp.ts`, `mutations.ts`, the engine)

- For each op kind touched, on discard, a 4xx, keep-mine or keep-theirs,
  and a pull landing meanwhile: what does it take along or give back
  (subtasks, a series' exceptions, ops queued behind it)? What snapshot
  does each survivor end with? Can a pending row be left with no op that
  owns it?
- For each op the diff queues, replaces or re-sends: what must land
  first? Does a replacing op, or a re-send after a 412 or 503, keep
  `dropsFrom`, the carried text and the etag?
- Does any write rebuild the item from a subset of its fields and drop
  the rest (guests' optional fields, a Meet link, attachments, every alert
  but the first)?
- Does any path make something Google's copy of an item (the reply to a
  write sent without If-Match, a move's or a create's answer, a page's
  record) while another change of the item still waits? Is that change
  laid over it first (`heldEvents.take`), or does the copy just move on
  (`advanceBefore`) and leave the change's stale fields to read as the
  user's own, sent back over another device's? Test it with a value
  already on Google: a stale field that is absent is not sent by a PATCH,
  and hides the bug (#374, six findings of this one shape).
- What does each queued change store as its own? Only what its edit set:
  measured as "the row minus Google's copy" it also holds what an earlier
  change of the event set, or a series' carried text, and sends that on
  after its owner was replaced or discarded; and it loses a value set
  back to the one Google has while the first write is out (#374, Opus
  round 3).
- A check for "Google changed this": does it leave out what an earlier
  change of ours put there (its landing, sent without If-Match) and what
  only stopped being laid under the change (a series' carried text)?
  Both parked conflicts nobody caused (#374, seeds 2368 and 1782).
- Does the diff queue a second update of an event, or a request for
  something Google does itself with another write (a delete for each
  exception a cut's PATCH cancels)? An event has one waiting update, and
  what Google's own order would decide is settled when the edit is made
  (#374: each of the other shapes took review rounds to keep correct).
- Does the code assume what Google does with a series' exceptions, ids or
  etags? Probe it against the live test account first: "a retimed series
  keeps its exceptions" stood unverified for weeks and was wrong (#374).
- A discard or a rejection of a change that may already have landed (its
  answer lost): what does the app show until the next pull, and where
  does a change made in between go? A move's goes to the wrong calendar
  unless the move waits for Google's answer (`PendingOp.discarded`);
  other changes ask Google on the discard (`finishDiscard`).
- An answer to a lookup by id (`events.get`): is it kept (`learned`,
  take-theirs), or used for one question and thrown away while the row
  shows the older version? And for an occurrence id: is it an exception
  Google holds, or only the series drawn at that slot, which must not be
  stored as a row?
- Does anything read the queue or a copy and then write a row in two
  steps outside a transaction? The desktop's store answers within the
  fiber's turn; the iPhone's does not, and a discard gets in between.
- Does every write path (Save, Add all, an Assistant turn, a finder
  phrase, Mark as Done, a title trim) apply Save's gate:
  `UnsupportedForProviderError`, the Reminders-only fields, validation?
- Does an agent write's new refusal happen before ask-first approval,
  and does a refusal after approval still return an actionable error?
- Is every part of an identity or dedupe key stable for the item's life
  and unique in its scope? Not the list, a zone-derived day, an id without
  its calendar, the original start, or a prefix.

## Dates and times

- If a recurrence check needs only occurrence starts, does it still work
  for a zero-duration event rather than relying on visible overlap?
- Which zone does each date computation use, and is it the one its
  consumer means? Does it hold in DST's repeated hour and its skipped
  one, for all-day rows, at 23:59 and 24:00, and for `Etc/UTC` aliases?
  A reminder's due time is wall-clock: its draft, label or row never
  goes through the zone (#404).
- Does every path that changes a draft's times keep its end date
  (overnight, 25-hour and Friday-to-Saturday drafts)?
- Does each turn, slot, rename or kind switch date or undate a to-do on
  purpose (`saidDay`)?
- Where one item stands for another (a saved item's block for its
  draft), does the match compare the kind, not only the place? A to-do
  on a day is not the all-day event it is turning into (#404).

## "Changed" and the UI

- Does revealing an item already on screen preserve the current window,
  including a panned week, the second of two days and an agenda's later
  days, or an event continuing from an earlier day? A focus update can
  move a view whose first day follows the focus.
- Is "changed" decided by meaning (values, sets, folded text, an explicit
  value against the default), not by representation (`JSON.stringify` key
  order, a UTC `UNTIL`, alert order)? Does an edit put back read as no
  change, and "Repeat → None" as one?
- After Undo, Redo and "Use this", does Save target exactly the items
  the restored form names? Check the write in both directions. A single
  reminder once replaced a whole series after Undo (#606).
- Did you look at it at 1024×768, in a 400 px-tall window, in the 560 px
  Settings window, at 320 px wide, with a long string, and after a scroll
  or the keyboard was left over?
- A field that held a line and now holds a page (notes that became a
  whole pasted mail): which surfaces show it cut from its start (a card,
  a version's row, a list, a notification), and does each still show
  what a step did to it? And where does it travel once saved (a Google
  event's notes reach its guests)? The card, the row and `PRIVACY.md`
  each took a finding (#415).
- iOS: something drawn at the bottom of a screen: did you look at it with
  the keyboard up? Search opens with its field active, and a toast behind
  the keyboard still counts as `visible` to Maestro.
- iOS: something drawn narrower than a finger (a line, a stripe): where
  does its `hitSlop` take the touch? A neighbor with a higher `zIndex`
  and a later sibling (the next day's column) take it first. Tap beside
  it on the simulator, a few points each way (`tapOn: point`). A declined
  event's line opened over 6 pt, not the 16 its slop asked for (#611).
- What happens on a second press mid-slide, Escape mid-drag, Cancel
  mid-fade, a lost pointer capture, or a gesture that starts at its end
  state?
- Where does focus go on every way out (Escape, Decline, the scrim)? Is
  each state change announced, and each control its own accessibility
  element?
- iOS: can this push, present or dismiss interleave with another sheet's
  dismissal, a pending push, or a URL routed to `/`? Does `EditorHost` own
  it?
- iOS: does code after a `router.push` take the screen to be out of focus?
  Expo Router queues the push, so `useIsFocused` stays true for another
  render. `unstable_useIsNavigating` covers the gap.
- A changed `overflow` on a container: what did the old value clip that
  the new one lets through, on each axis? `overflow-x: clip` leaves the
  other axis visible, and a block dragged past midnight then made the
  week's grid longer with every frame it scrolled (#448).
- A z-index that has to count among an element's cousins (a rail's head
  between the blocks' layers): which state gives an ancestor an
  `opacity`, a `transform` or a `filter`? Each makes that ancestor the
  stacking context the z-index counts in. A declined event's fade put its
  head under every block (#448).

- A z-index taken from a count behind a cap (`15 - min(rank, 4)`): what
  lets the count grow past the cap? A rank handed on along a chain (one
  more than the item before, which overlaps the one before it) grows with
  the day, not with how many overlap at once, and the two items past the
  cap then stack in paint order. Count only the items this one can
  actually meet, and give the cap every level that is free (#449).
- Taking a z-index off an element to free a descendant's (a selected
  rail's line, for its head): what else did that z-index bring up? Its
  resize edge went back under another rail's head (#449).

## Resources, upgrades and hot paths

- Is each resource (mic, recorder, camera, the helper, `llama-server`, a
  model context) released on every exit: stop, failure after it started,
  window close, JS reload, backgrounding? Are its `'error'` events
  handled, and can only its owner end it?
- What does the previous build leave that this code now reads: queued
  ops without a new column, `device_settings` rows, old-shape settings or
  answers, a dev client without a new native function?
- Can iOS suspend the app between two steps and let it go on hours later?
  A step that acts on the plan made before (show a reminder, replace a
  schedule) then acts on old news, and on what the person has cleared.
- What does this compute per keystroke, turn, move or pulled page? Is it
  linear, and cached where it repeats?

## Scripts, CI and the bench

- For each matcher or classifier (`maestroRetry.ts`, a flake rule, a
  guard script or lint): which input it isn't meant for also matches, and
  which form of what it guards slips past?
- A guard held to some files (a lint override's `files` and
  `excludeFiles`, a test's glob): does each file it leaves out really
  never reach what it guards? Follow the imports. The iOS backend bundles
  `@calendar/sync/testing` and `apps/ios/e2e/fixtures`, which the Hermes
  check had left out as test code (Opus).
- A file Node runs as-is (a `scripts/*.ts`, the live sidecar's
  `packages/sync/src/testing/liveScratch*.ts`): does the diff give it, or
  a file it imports, a workspace import? A package barrel stops Node
  before the script starts: core's pulls in `jsonc-parser`, whose ESM
  imports have no extensions (#493, Opus).
- Does each script end through `process.exitCode`, never `process.exit`
  with output still piped? Does each shell step `set -o pipefail` and use
  `jq -e`?
- A bench scorer check: which wrong answer still passes? Does any output
  name a blind case? Can two runs in one minute overwrite a report?
- A new way of writing practice phrases (a register, a recogniser's
  capitals, commas and full stops): do `nearBench`, the said-twice rule
  and the brief-example rule still see the same words? A full stop kept
  on a word hid every recognised phrase from the bench guard (#395).
- Training threads and bench scorers that rebuild what the app does (a
  follow-up's turn before, a plan held to the words): do they call the
  app's own function, or a copy that drifts? The training copy dropped a
  refused question's partial plan the app keeps (Ask's Codex round).
- A scorer fed a model's raw answers: which value written like a valid
  one that is none (a date "2027-02-30", a month 13) reaches arithmetic
  that throws? Are the answers on disk before they are counted (#395)?

## The Assistant

- Does the diff add a word list or a regex that decides what a phrase
  means? That is out (`AGENTS.md` → Working here). A closed vocabulary
  (dates, times, repeats) that stays: run it over negation, German and
  compound forms, a venue named like a weekday, words a caller already
  knows are a date (Ask's `to: "May"`), and the bench.
- A check on what the model answered (a hold, a drop, a correction):
  what else does it catch? Ask the published file, and the one before
  it, phrases the check is not meant for and phrases next to the ones
  it is. The hold on a day the model worked out was written for "another
  one in two weeks", said to a copy; the probe showed the same wrong
  date for "push it back two weeks" in any later turn, far named days
  passing, and holidays by name held with them (model v5). The docs,
  the release notes and the PR say what was measured, not what was
  first seen.
- A reason shown under the Mac's Assistant field is one line (about 55
  characters at 1280 px, the rest behind a tooltip): does the part that
  says what to do come first, or fit?
- A turn that settles something open (a guest question, a place
  choice): can one answer settle several at once, and is that meant for
  the ones a single phrase opened together? "invite Tom Lee" closed both
  "Which Tom?" and "Which Lee?" (#413, Opus).
- A new field that takes dictation: does typing into it end hands-free
  dictation, and does leaving its screen (another tab) end it, as the
  Assistant's fields do? Ask's missed both (Codex round 2).
- The place gate: do MapKit's spellings (short forms, region codes, a
  city in the name, "12a") still pass, distinct places (branches) stay
  distinct, and a refusal stay out of the miss cache?
