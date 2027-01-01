# Architecture

Maytide has no server. Each device talks to Google over HTTPS and to Apple
through EventKit. Both apps use the same TypeScript backend. The main design
question is **which copy of an item is authoritative right now?**

| Data                               | What the UI reads                                  | Where edits go                                    |
| ---------------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| Google calendars, events and tasks | Local SQLite rows, including pending changes       | A local queue, then Google's APIs                 |
| Google contacts                    | Local SQLite cache                                 | Read-only                                         |
| Apple calendars                    | Local calendar list, events directly from EventKit | EventKit                                          |
| Apple Reminders                    | A local copy in the tasks table                    | EventKit first, then the local copy               |
| Device contacts                    | Memory                                             | Read-only                                         |
| Preferences                        | Device settings                                    | Local storage, optionally a file or settings code |

See the [package map](../AGENTS.md#monorepo-map), [provider behavior](google-sync-and-testing.md)
and [decision log](decisions.md) for ownership, external constraints and rationale.

## Data flow

1. React [hooks](../packages/app-state/src/hooks.ts) read [atoms](../packages/app-state/src/atoms.ts) and call the shared [backend contract](../packages/core/src/backend.ts).
2. On Mac, RPC messages cross Electron IPC. On iOS, `makeDirectBackendClient` calls the same [handlers](../packages/sync/src/backendHandlers.ts) in process.
3. Handlers read repositories or call [EventMutations](../packages/sync/src/mutations.ts). The storage layer uses `node:sqlite` on Mac and op-sqlite on iOS.
4. Repositories publish [keys](../packages/db/src/keys.ts) after the outer transaction commits. The `invalidations` stream forwards those keys to each UI. Subscribed atoms fetch again without polling the database.

A rollback must not notify readers. Changes outside SQLite, such as EventKit
updates, notify immediately. Start background work **after** the transaction.
See [Effect lifetimes and reactivity](effect-v4-notes.md).

## Pending-op queue

A Google edit changes the visible row and records the work to send in one
transaction. After commit, it asks the drain's [trigger](../packages/sync/src/trigger.ts)
to run, and `processPendingOps` sends due operations oldest first. One drain
runs at a time and one more waits, however many writes ask. The queue survives
restarts. A pending row is **not** a server snapshot.

### How local and remote edits combine

While work is pending, `event_copies` or `task_copies` holds the last known
Google version. The UI sees that copy with queued changes applied in order.
For example, if you rename an event offline and someone else moves it to 3 pm,
the next pull shows your title at 3 pm. Neither edit needs to overwrite the other.

- Identify an event by account, calendar and event ID. One shared calendar can appear under several accounts. A task keeps its ID across lists in the same account.
- Record only what an edit set or cleared, including changes back to the original value. Treat all time fields as one change and location plus coordinates as another. Keep RSVP answers separate from guest-list edits.
- Merge edits into an unsent create. Once dispatched, leave the create in place and queue edits behind it. Combine later edits into one waiting update **without moving it to the back**. Never merge away a move or RSVP.
- A pending delete hides the item. A pull updates the saved Google copy, not the visible row. Hold exceptions along with a deleted series. Release saved copies when no operation needs them.

See [heldEvents.ts](../packages/sync/src/heldEvents.ts) and
[heldTasks.ts](../packages/sync/src/heldTasks.ts).

### Sending and retrying

[applyOp.ts](../packages/sync/src/applyOp.ts) sends one operation at a time.
Recheck that it is still queued before sending. Backoff can let later work
run first, so explicitly block dependent operations. Wake them as soon as the
operation they need leaves the queue.

| Result                          | Action                                                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Success                         | Settle in a transaction. Never overwrite a newer pending edit. Advance later matching etags only if Google checked the previous etag.                                   |
| Lost response                   | Look for evidence that the write landed before sending again. A pull may provide the answer.                                                                            |
| `401`                           | Keep the queue. Mark the account `reauth_required`. Reconnect the same account to resume.                                                                               |
| `412`                           | Fetch the current item and [compare changes](#412-conflict).                                                                                                            |
| Temporary failure or rate limit | Retry with exponential backoff from 30 seconds, capped at 30 minutes. A user-triggered sync can retry sooner.                                                           |
| Permanent rejection             | Undo the failed change, repair dependent work and [keep a record of it](#rejected-changes). Do not retry a successful write just because its response failed to decode. |

<a id="rejected-changes"></a>**Rejected changes.** `drop` in `applyOp.ts` describes the change while its
row is still as the person left it, then stores one `RejectedChange` through
[RejectedChangeRepo](../packages/db/src/rejectedChangeRepo.ts): what it was
(`title`, `kind`, `diff`), why (`cause`) and Google's answer (`detail`). Not
stored: a write that landed with an answer that did not decode, a change the
person discarded while its request was out, a new item or copy they deleted or
moved on while its create was out, and one of an account that is no longer
there (checked in the transaction that stores it). The list is JSON in
the `rejectedChanges` device setting, so it needs no migration: 100 entries at
most, an account's entries go with the account, and each entry gets a time
after the newest kept. Entries older than 30 days go with every sync pass
(`prune`) and when the next one is stored. Both apps read the list with
`useRejectedChanges`. `useRejectedNotice` shows a toast for entries newer than
its first read, with Details leading to the same list: Settings › Unsynced
Changes on the iPhone, the sidebar's unsynced list on the Mac. A screen that
mounts while a toast is up does not show that toast; the list and its badge do.

**Creates differ by provider.** Google events have client-generated IDs. On
`409`, fetch that ID. A copy whose Google source waits to be deleted counts as
landed only if the ID holds a live event; otherwise the source stays. Tasks
have server IDs, so a task insert's `409` is a refusal like any other `4xx`.
Mark a task create as dispatched before sending. Before retrying, scan all
pages of recent changes for an exact match to adopt. A match this device already shows is another task, unless a pull brought its row after the create was sent (`PendingOp.taskPulled`). Replace the `local-…` row
with the server row and rewrite queued references. Do not update the primary
key in place: a pull may already have inserted the server row.

**Undo must win races.** Remove discarded work in the undo transaction, before
waiting for the drain lock. For an already sent move, mark it discarded and
check the destination under the lock. Never resend that move. If the source
returns `404`, the first move may have succeeded.

### 412 Conflict

An etag identifies a server version. A mismatch alone does not mean two people
edited the same field. Apply the same comparison on a pull and after a `412`.

- If Google already has the requested change, finish. A delete of an already missing or cancelled item is done too.
- If edits affect different fields, reapply the local changes and retry with the new etag. Send an RSVP again over the guests Google has now, on the new etag: an organizer's answer replaces the whole list. Never send again what the person discarded while its request was out.
- Pause an update when both sides changed the same field differently, or a guest-list replacement could overwrite a newer version. Pause a delete of a changed item because it may contain data the app does not model.
- Keep the user's version visible. A further edit to a paused change stays paused. Never turn a second edit into silent consent to overwrite Google.

**Keep mine** resends without `If-Match`. If the event is gone, recreate the
edit as a standalone event with a new ID and the same visibility. **Take
theirs** fetches the current Google version, removes the disputed change and
reapplies remaining edits. Resolve an earlier series move first. If a rule
change is abandoned, restore exceptions still in the rule and drop work for
slots that no longer exist.

### Moves and conversions

Call `previewMove` or the conversion preview before saving. Explain any loss
and ask for confirmation. Reject fields a provider cannot store with
`UnsupportedForProviderError` rather than silently ignoring them.

- **Same Google account:** queue the native move. Move the whole event series or the task with its children. Move dependent edits to the destination behind it. Do not send the source etag after an event move. A failed move takes dependent edits back to the source.
- **Apple to Apple, same item type:** change the calendar or list in EventKit. An event move affects the whole series. Only its “Free” mark can get lost, in a calendar that keeps none.
- **Different accounts, providers or item types:** create a copy and remove the source. Copies omit guests and changed occurrences. An event’s copy keeps the “Free” mark, except in an Apple calendar that keeps none. A copy on Google also keeps the visibility. Apple cannot store it, so a private event asks first on its way to an Apple calendar or a Reminders list. When copying to Apple, create there first. A failed delete may leave a duplicate.
- **Copying to Google:** keep `PendingOp.copySource` until the copy lands. Hold Google source deletes. For Apple, remove the original after queuing and keep a recovery snapshot. A failed delete keeps the snapshot, since it may have landed. On failure look for the original first, by the identifier it had, and recreate it with a new ID, without detached occurrences, only when EventKit says it is gone. If EventKit refuses, keep the copy queued with its snapshot: the drain retries, and a discard or account removal fails with `SourceNotRestoredError`. If its calendar or list can no longer be found (`SourceGoneError`: deleted, or given a new identifier by a full sync), a discard or account removal asks first (`ConfirmSourceLossError`) and, agreed with `confirmSourceLoss`, lets the source go. Never recreate it elsewhere or in a calendar matched by title. Pass recovery data along if the user moves the copy again. Release it before removing a destination account. From before that release through token removal and the database deletion, reject new copies into the account. Check the guard and account existence inside the transaction that queues the copy.

An event can become a task for one occurrence or the entire series, not
“this and following.” Converting one occurrence cancels only that slot.
A private event becomes a Google task without a question: nobody else sees a
task without a time, and the app's Google tasks have only a day.
A task conversion must account for children that deleting the parent removes.

The Assistant's “another one like it” is a new event, not a move, but it
keeps a private mark too (`askActCopy`, then `DraftExtras.visibility`). No
control shows the mark, so “public” is not copied. Save asks before an Apple
calendar drops the mark. Switching such a draft to a task or a reminder always
names it, because the list can still change without a question before Save.

When changing the queue, run the [seeded sequences](../packages/sync/src/queueSequence.test.ts)
as well as unit tests. Cover lost replies, discard, moves, reordering, restarts
and edits made while another request is in flight. Backfill existing operations
when their stored shape changes.

## Sync engine

[SyncEngine](../packages/sync/src/engine.ts) serializes passes and **pushes
before pulling**. A pass runs every 90 seconds. Wake, focus and foreground events
can request earlier passes, throttled by [syncKicker](../packages/sync/src/syncKicker.ts).
These requests, a new account and a connected Apple account use `requestSync`
or `requestSyncNow`: one pass runs and one more waits at most. `requestSyncNow`
first makes changes waiting out a backoff due. The timer's pass, Sync now and
invitation answers run their pass and wait for it.
A pass must stop writing if its account was removed while a request was pending.

A pass sends every queued change and reads Apple's stores, but asks Google
only for what is due ([pacing.ts](../packages/sync/src/pacing.ts)). Every
install shares one Google Cloud project and its request limits, so a quiet
scope is asked less often:

| Scope                                         | Soonest    | Latest     |
| --------------------------------------------- | ---------- | ---------- |
| The calendar list, and each calendar's events | 90 seconds | 15 minutes |
| All task lists of an account, as one          | 90 seconds | 30 minutes |
| Saved and other contacts, each                | 15 minutes | 6 hours    |

A scope waits a quarter of the time since it last changed, within these
bounds. A change it brings, and a change of ours sent to it, start it at
the soonest again. It is always read when:

- it was never read, or its sync state is missing or not `idle` (a failed or cut-short pull, a calendar that came back);
- a queued change writes to it, or one left the queue since the last pass, however it left;
- the pass reads everything (`syncAll`): Sync now, an invitation answer, a new calendar and the background refresh;
- the person came back to the app (`requestSyncNow`) and it was last read at least its soonest time ago. One read more recently is read by the first pass after it is that old;
- a mirror uses it. Mirrors name their calendars and task accounts with `keepFresh`. Those are read within half of the mirrors' five minutes, and at once when a new mirror names older data. A background launch's mirror run names nothing: a pass it asked for would outlast its budget;
- a pass that reads everything, or one for a return to the app, failed on it or ended before it. Each full pass and return gets a sequence number. A successful pull covers requests through its start, even if the device clock repeats or goes back. Later requests stay due.

The calendar palette is read only when a calendar-list page has an entry to
color. Pacing state lives in memory, so every launch reads everything once.
The live suites' shorter interval (`CALENDAR_SYNC_INTERVAL_MS`,
`EXPO_PUBLIC_CALENDAR_SYNC_INTERVAL_MS`) also switches pacing off.
While the app stays open and untouched, a change made elsewhere to a quiet
calendar can take up to its latest time to show. Reads through the agent
gateway see the same data.

What an install takes of those limits is counted
([googleRequestCounts.ts](../packages/sync/src/googleRequestCounts.ts)): the
request core tells `GoogleRequestCounter` of every answer Google gives the
Calendar, Tasks or People client, and the apps' layer adds one to that API's
row for the day in `google_request_counts`. A day is Google's, from midnight
Pacific Time, when its daily limits start over; a week of days is kept.
Settings › Advanced on the Mac and Settings › Advanced › Diagnostics on the
iPhone show them, read when opened.

- **Counted:** an answer of any status, a refusal for a limit included, and both answers when a stale token made the client ask twice. Calendar's quota page says error answers count against its per-minute limits; for Tasks' daily limit Google does not say.
- **Not counted:** a request that got no answer, and a token refresh, which asks Google's sign-in endpoint and none of the three APIs.
- **Reading it:** Tasks allows the project 50,000 requests a day, so that number over an install's Tasks count for a full day is how many installs it carries. Calendar allows 10,000 a minute for the project and 600 for one user; a day's count over 1,440 is an install's average minute, and a launch, which reads everything once, is its busiest.

- **Events:** fetch full history first, then use one sync token per calendar. Commit one page at a time and yield between pages. Save the new token and prune stale synced rows only after the full list succeeds, rows stamped later than now included. Never remove pending work. If a token expires, fetch full history again.
- **Calendar removal:** a single `404` is inconclusive. Refresh the calendar list in full. When a calendar disappears, remove its rows and sync state together so a returning calendar starts fresh.
- **Create, rename, delete, unsubscribe:** [direct provider calls](../packages/sync/src/calendarManagement.ts), never queued, so a refusal shows where the person asked. `CalendarInfo.removal` says what a calendar allows. After a removal the engine leaves the calendar out of Google’s list for 15 minutes, also across a restart, since Google goes on naming it. An item still being moved in or out blocks the removal.
- **Tasks:** refresh lists, pull changes since the last watermark with a 60-second overlap and run a daily full pass. Read [task order](../packages/sync/src/taskOrder.ts) separately when the list timestamp changes. Replay queued moves and reorders. List everything when the last pass is stamped later than now: the clock was set back, and its watermark hides changes. Reminders are read in full then too. Only drop missing synced tasks if the list stayed unchanged throughout pagination.
- **Contacts:** sync saved and other contacts separately when both scopes are available. Combine them with device contacts and past invitees for suggestions. Birthdays are derived items, not editable calendar events.
- **Apple:** refresh the calendar list and reminder snapshots on store changes and periodic passes. Check access every time. Keep the synthetic `apple-calendar` and `apple-reminders` accounts distinct. Events are [read live](../packages/sync/src/appleCalendarEvents.ts), so nothing repaints a view that a failed read left without them: ask EventKit again with growing waits and repaint once it answers. A restarted Mac helper counts as a change, since nothing watched the store while it was down.

## Recurring events

A Google series stores a master with recurrence lines and exceptions keyed by
original slot. [Expansion](../packages/core/src/recurrence/expand.ts) derives
`DTSTART` from the master and uses `rrule-temporal` with the app's Temporal
implementation. `assembleWindow` returns occurrences, not masters. Use
`recurringEventId` and `originalStartUtc` for identity, never the displayed start.

- **This event:** write an exception with Google's instance ID. A deletion leaves a cancelled exception so expansion cannot recreate it.
- **All events:** edit the master. Apply a time change as the wall-clock difference from the original slot, including seconds. Keep the end boundary from adding another occurrence. Project changed master text onto exceptions using [carriedText](../packages/sync/src/carriedText.ts). Preserve independent edits if the master change is discarded.
- **This and following:** check `canSplitRecurrence` before writing. Each rule must generate the split slot. An extra date outside the rule cannot safely anchor a new series. A set of dates without a rule can split. End the old rule before the slot, remove later extra dates and recompute the remaining count for the new master.

The [new series](../packages/sync/src/splitSeries.ts) waits for the cut to land,
and no longer depends on the original once it has.
If the cut was undone, check Google before sending the create. If the original
still covers those slots, discard the new series to avoid duplicates, unless
that is a change this device sent which landed unseen: the create records each
one before its request (`PendingOp.splitSent`). No later change or delete of the
original goes out while that check is open. When a
rule or start changes, [hold displaced exceptions](../packages/sync/src/takenExceptions.ts)
for undo. Google cancels them itself. Do not queue extra deletes.

A series switches between timed and all-day on the days it has, in its own
zone, with its rule's end rewritten ([kindSwitch](../packages/core/src/recurrence/kindSwitch.ts)).
Google cancels every exception then, so they are held for undo like a new
start. A rule naming dates or hours of its own, or a timed series whose days
in its zone differ from the user's, switches one occurrence at a time. Move an all-day series one occurrence at a time. Local expansion skips nonexistent spring
hours and uses the earlier instant for repeated hours. Google behavior for the
skipped hour has not been verified.

## Apple Calendar

EventKit expands events for the requested range. Do not cache Apple event rows
in SQLite. [Series identity](../packages/apple-calendar/src/seriesIdentity.ts)
maps detached events to the same series and original slot as ordinary ones.
The native bridge still uses Apple's exact identifiers.

For a single edit use `.thisEvent`. For following events use `.futureEvents`
at the selected slot. For the whole series use `.futureEvents` on the series
ID alone. A changed or deleted first occurrence is not a reliable lookup key.

A detached ID may be stale after a series shift. Verify the slot on a direct
lookup, then try a range of 31 days on each side. A missing result can mean
“moved too far,” not “deleted.” Read before deleting by slot and fail on a
miss. A miss after a successful lookup can count as done. See the
[EventKit findings](google-sync-and-testing.md#apple-calendar).

## Calendar mirrors

A mirror publishes a limited view of several calendars or lists to one
calendar. The [mirror runner](../packages/sync/src/mirrors.ts) compares desired
copies with marked destination events and writes only the difference. The
destination is the record of work already done. A stopped run can start again.

- Resolve every source and destination unambiguously. Ignore local visibility. Use the mirror's time zone and portable IDs. Require healthy accounts, Google data refreshed within five minutes and no pending source edits. Reject Exchange destinations and destinations with another mirror's copies.
- Copy only allowed fields. Never copy guests or reminders. Private events show only the busy label. Availability merges overlaps and leaves out events marked free. Hide marked copies from normal reads to avoid duplicates and loops.
- Google uses a deterministic `mtdemr` ID plus `maytide.mirror` in private properties. Apple uses an `x-maytide-mirror:` URL. Markers contain hashes and a revision, not source names. Never register that URL scheme.
- Write directly under `SyncEngine.exclusive`, not through the user queue. Use Google `PUT` so removed fields disappear. On `409`, inspect the existing copy before writing. A `412` is a refused write, never an applied one: it stays pending until a pull brings the copy's etag. Apple commits batches. Pause if another device wrote a newer revision.
- A pass reads the definition again before every plan, so a field switched off mid-fill stops with the plan in flight (at most 200 writes or a minute).
- With an unchanged definition, a delete above the larger of ten copies or 30% waits ten minutes or for **Run now**. A third identical create or update within a day pauses that device. Deletes do not count toward this limit.
- Moving a mirror to another calendar removes its old copies and stores it under the same lock a deletion holds. A move whose mirror was deleted while it waited is refused.
- Removing copies from Google pulls that one calendar first (`SyncEngine.pullCalendar`) and again before every batch of 200: a copy whose answer was lost is in no row until then. Only a read after a pull that succeeded, of a calendar still stored after it, may find nothing and let the mirror go. A failed pull, a destination that left the calendar list meanwhile, or a batch in which no delete landed fails the removal with the mirror kept. Lock order is mirrors, then sync, then the queue. Nothing holding the sync or queue lock waits for the mirrors' lock, and `pullCalendar` is never called inside `exclusive`.

Sync completion and midnight in the mirror's zone trigger checks. Definitions
travel with settings. Imported mirrors start off. Status, enablement and the
rewrite history stay on the device.

## Search

[SearchIndex](../packages/sync/src/searchIndex.ts) builds an in-memory index on
first use. It covers all visible stored Google events and tasks, plus Apple
events two years either side of today. Account, visibility and item changes
mark it stale. Rebuild on the next query or a new day. Searches that arrive
during a build wait for it. A search after a change starts a new build. Do not cache an
incomplete build or one invalidated while it was running. A sync pass that
changed no row marks nothing stale.

Ordinary search uses no model. It folds case and accents, tolerates spelling
mistakes and returns one result per series. Stop expanding once the next or
latest match is known. [Agent searches](agent-gateway.md#search) have stricter
filters and no spelling suggestions.

**Ask your calendar** is explicit. The model proposes a plan, not an answer.
Validate words, dates and calendar names against the request. Reject ambiguous
plans rather than broadening the search. [Ask](../packages/sync/src/ask.ts)
counts matching occurrences and computes dates. A follow-up action needs one
clear target. [Read it again](../packages/app-state/src/askAct.ts) before opening
the editor. Never act on stale results or guess between matches.

## Assistant and capture

The [AI package](../packages/ai/src/) defines model, speech and text recognition
interfaces. Both apps use the [same model manifest](../packages/ai/src/assistantModel.ts).
Download on request, verify size and SHA-256, then load on first use. iOS uses
llama.rn and releases the model in the background. Mac runs a bundled
`llama-server` over a private Unix socket, one request at a time.

One choice per device picks the model for all four jobs
([assistantJobs.ts](../packages/ai/src/assistantJobs.ts)): the app's own, asked
the tuned prompts (`tunedJobs`), or a model server, Ollama or OpenAI-compatible,
asked the general prompts the training data is labelled with (`generalJobs`,
`general*.ts`). Both feed the same readers. [served.ts](../packages/ai/src/served.ts)
builds the server request and probes the server. The choice and endpoint stay
on the device, never in the settings document. The key stays encrypted
(safeStorage on Mac, the Keychain on iPhone) and goes only to its own origin.
The Mac asks the server from the main process. The iPhone asks it with `fetch`.
While the server cannot answer, the own model answers in its place where it is
downloaded (`servedOrOwn` in app-state's `assistantChoice.ts`), and a note says
so; the server is checked again every 30 s until it answers. No Apple language
model runs.

- **Drafts:** `phraseReader.ts` reads the phrase in context. `said.ts` calculates relative values. `tunedResult.ts` validates the result. Resolve contacts and places against real data. Ask when a choice is unclear. The Form and Assistant edit the same draft. A to-do's time and repeat live in its item, as an event's do, and its alerts in its Reminders fields; only a Reminders list keeps any of them. A turn that gives one where the list keeps none is refused, a first phrase's repeat too (its time and alerts are left off the card instead).
- **Find a time:** the model extracts constraints. `findFreeSlots` computes gaps from local busy events, not guests' remote calendars. Without the app's model or a chosen server, the finder offers the download.
- **Capture:** read images with Vision, split long schedules into sections and parse events with the Assistant. Review drafts before saving. Source text becomes notes that Google guests can see.
- **Dictation:** Apple speech recognition produces live text. An optional speech model rereads completed phrases locally: Cohere Transcribe 2.0 Nano, or Parakeet where it alone knows the language dictation listens in or Settings › Dictation picks it (one engine, [ParakeetBridge.swift](../packages/ai/swift/ParakeetBridge.swift), each recogniser with its own files; the rule and both language lists are in [parakeetModel.ts](../packages/ai/src/parakeetModel.ts)). What the microphone is doing and what comes next is one pure reducer, [dictation.ts](../packages/app-state/src/dictation.ts), whose header lists the states. `dictationRunner.ts` carries out what it asks for: the speech adapter, the timers and the ear that hears a phrase end. Session logging is opt-in and excludes audio. See [privacy](../PRIVACY.md) and the [model bench](../apps/desktop/e2e/bench/README.md).

## Calendar views

Use `Temporal` from core. The primary display zone sets day boundaries, the
grid and edits. Up to two additional zones appear alongside it. Keep `device`
as a symbolic entry and resolve it at runtime. Floating Apple events, timed
reminders and local notifications follow the device zone, not the grid.

- **Day grid:** [dayGrid.ts](../packages/core/src/layout/dayGrid.ts) groups overlaps into columns. When space is tight, long events become narrow lines with title blocks before boxes overlap. Keep titles visible until events end. A block's place is the time since its day began; only a day the clocks change asks the zone. Size the all-day lane from visible days without shifting the time grid during a gesture.
- **Month:** [monthScroll.ts](../packages/core/src/layout/monthScroll.ts) scrolls a virtual list of weeks. The Thursday of the third visible row sets the title. Scrolling updates focus without requesting another jump. Mac fits chips per cell. [iOS](../packages/core/src/layout/monthWeek.ts) shares title lanes across the week and reserves the last lane for overflow. Tapping a day opens it.
- **Gestures:** use pointer capture on Mac and a single long-press pan per iOS block. Choose move or resize at the start. A gesture on a timed event never creates a new one. On Mac, a press ends on any release, and turning the page ends a block's drag, because its drop counts days from the column it started in. A press that has not moved can still click. An event over midnight is resized only on the day it ends. On Mac, a to-do's chip held where nothing takes it lies on its own day. On Mac, the editor's focused draft drags like an event, to the visible days only, and its drop changes the open form ([useEventDrag.ts](../apps/desktop/renderer/calendar/useEventDrag.ts), `useRequestDraftShift`). A press on the all-day lane's free space draws a new event, over several days when dragged ([useLaneDrag.ts](../apps/desktop/renderer/calendar/useLaneDrag.ts)). On iOS, a hold on free space draws the new event and the drag stretches it: in the grid within its day, in the all-day lane over days, where it starts on event and fold chips too ([useLaneDraft.ts](../apps/ios/src/ui/useLaneDraft.ts)). A drag changes day only once the finger has left its press, so one beside a column's edge stays on its day. Include edge scrolling in the drop calculation so the saved time matches the preview.

## Settings and onboarding

[Export](../packages/sync/src/settingsExport.ts) includes portable preferences,
not credentials, agent grants or onboarding state. [Import](../packages/sync/src/settingsImport.ts)
updates matching sections without deleting other data or connecting Apple
accounts. Keep unmatched visibility settings until the next provider list arrives.

The Mac watches a variant-specific JSONC file under `~/.maytide` and preserves
comments when writing back. The [settings code](../packages/core/src/settingsCode.ts)
compresses a portable subset for QR or text transfer. Validate size before and
after decompression, then use the same parser as a file import. On the
iPhone each screen that reads codes takes one code or file at a time: a code from
outside waits in the [inbox](../apps/ios/src/settingsCodeInbox.ts) until that
screen is free and in front, and a newer code replaces one that waits. A code
that waited while the setup went on to "Copied" is read on the way back, or in
Settings once the setup closes.

Show first-run setup only when no account is connected and setup has not ended.
Decide once per launch or window. Apply individual lesson changes under a lock
so two windows cannot overwrite one another's progress.

## Notifications and invitations

[LocalNotifications](../packages/sync/src/localNotifications.ts) runs separately
from sync. Merge event, birthday and task plans into one schedule, sorted by
time and deduplicated by key. An occurrence's key names its series and slot, so
an edit pulled later is the same reminder. Recompute after data, calendar,
settings or time-zone changes. One disabled source must not clear another's
reminders. On iOS a reminder that comes due while the schedule is replaced is
shown at once: the installed expo-notifications hands iOS the time left, which
Apple requires to be above zero (from their source and docs, not tried on a device).

Use calendar defaults for event popups, personal overrides for birthdays and
the device clock for due tasks. Skip temporary task IDs. On iOS, a later pass
can remove delivered notices for finished or missing items. Background delivery
is best effort.

[Invitations](../packages/sync/src/invitations.ts) show pending replies on
visible calendars, soonest first. Show each series once.

- **Google:** Only include the user's unanswered invitations on the primary calendar, not events they organize. Skip alerts on the first full sync. Remember hidden or muted invitations silently. Notification buttons queue an RSVP. iOS stores background answers until the backend can process them.
- **Apple:** Read the next 60 days from EventKit. The system handles alerts and replies. Resolve the specific occurrence before opening **Respond…** on iPhone or **Answer in Calendar** on Mac. Refresh the list when EventKit reports a change.

## Platform seams

- **Mac:** the calendar and Settings windows load one renderer bundle but have separate RPC clients. Use [windows.ts](../apps/desktop/electron/windows.ts) for window ownership. The [desktop RPC group](../apps/desktop/hostRpcs.ts) adds host controls and streams to the calendar RPCs on Mac. Preload carries frames. The main process checks the sending frame and supplies the window ID. Other programs go through the [agent gateway](agent-gateway.md).
- **iOS:** Expo Router owns navigation. `EditorHost.tsx` owns sheets. A completed async action can close only the editor that started it.
- **Editors:** both apps' forms share one model per kind. The form is one value, changed only by a pure reducer: [eventForm.ts](../packages/app-state/src/eventForm.ts) and [taskForm.ts](../packages/app-state/src/taskForm.ts), which also say what it shows and allows. What Save, Delete and a reply write, and what they ask first, is in `eventSave.ts` and `taskSave.ts`. The hooks (`editorModel.ts`, `taskEditorModel.ts`) only join these to the stored data and the backend. Put a new rule in those files and test it there, on the drivers in `testing/`.
- **Native services:** both apps share Swift bridge sources through symlinks. Mac uses a helper over standard I/O. iOS uses local Expo modules. Keep the shared protocol, fake and both adapters in sync.
- **Locations:** match coordinates to the exact location text. Use `withConsistentGeo` on writes and geocode on demand only. Keep a local cache for places that cannot be written back. See [MapKit](platform-notes.md#mapkit).
