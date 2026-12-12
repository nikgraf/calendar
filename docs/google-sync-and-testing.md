# Google API semantics & testing notes

## Verified Google Calendar API semantics

Everything below is either verified against the reference docs, proven by
the implementation + tests, or probed against a real account (the live
suite). When touching sync code, treat these as invariants.

### Events & recurrence

- **Instance / exception ids**: an occurrence of a recurring event has id
  `<masterId>_<YYYYMMDDTHHMMSSZ>` (basetime = original start in UTC,
  compact); all-day: `<masterId>_<YYYYMMDD>`. Exception events created by
  modifying an occurrence keep that id — which is why our local override
  rows use it (`googleInstanceId` in `packages/core/src/recurrence/editing.ts`):
  the later sync pull upserts over them idempotently.
- Patching an instance id creates/updates the exception server-side;
  deleting an instance id cancels that occurrence (even if no exception
  row exists yet).
- **RRULE editing**: `UNTIL` must be UTC-basic format
  (`YYYYMMDDTHHMMSSZ`) for timed events, `YYYYMMDD` for all-day; `COUNT`
  and `UNTIL` are mutually exclusive (RFC 5545) — truncation drops COUNT.
  Recurrence lines never include DTSTART; it derives from the event start.
  Google draws DTSTART as the first occurrence even on a day the rule
  skips, outside COUNT (probed live) — see architecture.md, Recurring
  events, for how `buildRuleString` matches that.
- **Client-generated event ids** (base32hex) make creates idempotent: a
  409 on insert means the create already landed — treat as success. A
  deleted event keeps its id reserved (re-insert → 409) and comes back by
  a PUT with `status: 'confirmed'`.
- **PATCH semantics**: omitted fields stay unchanged; PUT (`events.update`)
  clears what the body leaves out. Attendee arrays merge by email for
  non-organizer callers, and `responseStatus` changes for entries other
  than your own are ignored — RSVP therefore sends an attendees-only body.
- **PATCH merges `start`/`end` field by field** (verified live): a timed →
  all-day edit that sends only `{date}` keeps the stored `dateTime`, and a
  time carrying both is a 400 "Invalid start time". `toGcalTimesPatch`
  sends the unused form as null (`{date, dateTime: null, timeZone: null}`
  and the reverse); the fake merges and refuses the same way.
- **A master edit reaches the exceptions** (verified live): when a
  master's title, description or location **changes**, Google copies the
  new value onto every exception of the series, overridden ones included;
  a field re-sent with its old value leaves the exceptions' own values
  alone. `updateRecurring` (series scope) mirrors the changed fields onto
  the local override rows at save, as a projection of the queued op
  (`carriedText.ts`: the op keeps the text Google's master had and each
  exception's own text, so "changed" is measured against Google's text
  across coalesced edits, an empty field equals a missing one, and
  discard, take-theirs and a permanent rejection put the exceptions' text
  back except where the user has since edited the exception or a pull
  replaced the row). Once the series edit lands, an occurrence edit
  queued before it takes the carried text into its payload too
  (`advanceCarried`): the series edit came later and wins on what it
  carried, as when the two land in order, and sent as it was, the
  occurrence edit put the old text back. One queued after it takes the
  carried text in the fields it did not change itself (a landing or a
  pull may have put Google's copy over the row's carry before it was
  made). While the series edit waits, the carried text is not the
  exception's own: a change of the exception queued under it is laid over
  Google's copy with that text carried onto it (`carriedChangesOf`), names
  only what the user set, and no longer sends the text of a series edit
  that was given up. A text the series edit sets itself wins over a
  queued change of an occurrence that had set the same field
  (`carryOntoQueued`: that change sends the series' text from then on),
  also while the series' own create is still unsent, and the occurrence's
  own comes back if the series edit is given up.
- **A PATCH of an occurrence without an exception names what changed**
  (verified live 2026-11-22, `recurring.live.ts`): `events.patch` on an
  instance id Google has no exception for creates the exception from the
  series as Google has it then, with the named fields over it. The app
  sends only those (`changedBody` against the series drawn at the slot),
  so a rename of the series on another device that this device has not
  pulled is not written over by an older title.
- **A new rule keeps the exceptions it still draws** (verified live
  2026-11-03, `recurring.live.ts`): a PATCH of a master's `recurrence`
  leaves an exception whose original slot the new rule still draws as it
  was — a moved occurrence stays moved, a cancelled one cancelled (more
  occurrences, or WEEKLY → DAILY). An exception the new rule no longer
  draws becomes `status: cancelled`: one the rule skips, one past an
  UNTIL (a this-and-following cut), and all of them once the rule is
  cleared (`recurrence: []`). A later rule that draws such a slot again
  shows a plain occurrence there: the move and the cancellation are gone.
  Every exception gets a new etag and `updated` with the PATCH (so the
  next delta sends them all), and a DELETE with the etag from before
  meets a 412; a DELETE of an exception already cancelled meets a 410.
  `updateRecurring` drops only the exceptions the new rule skips, and
  queues nothing for them: Google cancels them with the PATCH. The series
  update holds Google's copies of them until it lands or is given up
  (`PendingOp.beforeOverrides`, takenExceptions.ts).
- **New times redraw a series like a new rule** (verified live
  2026-11-22, `recurring.live.ts`): a PATCH of a master's `start` cancels
  every exception whose original slot the series no longer draws — moved
  an hour, all of them: a moved or renamed occurrence is gone and a
  cancelled one's day is drawn again — and a write to an old occurrence
  id is refused (400). A PATCH of its `end` alone leaves every slot
  drawn, and the exceptions as they were, their own times included. The
  app follows: a series edit with a new start drops the exceptions it no
  longer draws and the queued changes of those occurrences with them.
- **Attendee editing**: `attendees` on `EventDraft`/`UpdateEventChanges`
  is a replacement guest list (`[]` clears). Google **replaces the whole
  array** on write and our copy lacks fields we never model (`optional`,
  `comment`, `additionalGuests`), so the array rides only on inserts and
  on updates whose op is flagged `attendeesChanged` (a coalesced later
  edit inherits the flag); a title-only patch omits it. Rooms
  (`resource: true`) are kept in the record flagged `isResource`, hidden
  from the editor, and carried over by `mergeAttendees`, which also keeps
  the server facts (response, organizer, self) of retained emails so a
  guest edit never resets an RSVP. Inserts/patches send `sendUpdates=all`
  when guests exist (rooms alone do not count) or the guest list was
  edited (removed guests get their cancellation). An API insert never
  adds the organizer to `attendees` (the web UI does): the organizer is
  the calendar itself (`organizer.self`), so the app refuses an RSVP
  there (`NotAttendeeError`).
- **412 (etag mismatch)**: we use If-Match on content updates/deletes and
  RSVPs when an etag is known; on 412 Google's copy is fetched
  (`events.get`) and an update is laid over it: sent again when the two
  changed different things, parked when they changed the same one or the
  update edits the guest list, for the user to keep theirs (re-sent
  without If-Match) or take Google's (re-fetched live). A delete parks,
  unless the fetch finds the event gone or cancelled already: then it is
  done; an RSVP is resent unchecked. A stale-etag PATCH of a deleted event and a stale If-Match
  DELETE are 412s too. `events.get` answers a deleted event with 404 or
  410 — the client maps both to `NotFoundError`, and a 410 on any write
  means "gone", like a 404 (never an expired sync token there). A series
  PATCH (a rename, a new rule) gives every exception a new etag, so an
  occurrence edit queued behind it meets a 412 with nothing changed
  (verified live, `recurring.live.ts`). Such a 412 on an update is
  re-sent on Google's etag like any other that does not clash; a delete
  or a guest-list edit still parks. An exception's own write leaves the master's etag alone:
  a rename queued behind it lands (verified live).
- **events.move** (`POST …/events/{id}/move?destination=`): re-homes an
  event into another calendar _of the same account_, keeping its id,
  guests, conference data and exceptions, and leaves a tombstone at the
  source. Organizer only (403 `forbiddenForNonOrganizer` otherwise) and
  whole events only — an instance id is refused. We send
  `sendUpdates=all` when the event has guests.
- **reminders**: `{useDefault, overrides?: [{method, minutes}]}` on
  every event resource. `useDefault: true` means the calendarList entry's
  `defaultReminders` apply; `useDefault: false` with no overrides means
  none — keep the two apart. `overrides` holds at most five, `minutes`
  0..40320 (four weeks); methods `email` and `popup` (an `sms` override
  from an old account is dropped on read). PATCH replaces the whole
  object, so a flagged update always sends `useDefault` plus every
  override, email ones included, and an unrelated edit sends none. For
  an all-day event `minutes` count from local midnight of the start day
  in the calendar's time zone. Local delivery only fires `popup`
  reminders; `email` is Google's to send.
- **Rate limits**: a burst of writes gets 403 `rateLimitExceeded`; the op
  backs off like any transient failure. Google also caps secondary
  calendar creation per account and day (403 `usageLimits` /
  `quotaExceeded` after ~40).

### calendarList

- `calendarList.patch?colorRgbFormat=true` accepts arbitrary
  `backgroundColor`/`foregroundColor` hex; send **both** (foreground is
  not documented optional; omitting it has 400 reports). Google sets the
  nearest palette `colorId` automatically and subsequent lists return the
  custom `backgroundColor` — `mapGcalCalendar` prefers `backgroundColor`
  over `colorId`, so custom colors round-trip. Colors must be full
  6-digit hex; Google normalizes casing — we store lowercase
  (`normalizeHexColor`) so pull-after-push is byte-identical. The
  calendarList entry is per-user metadata: color patches work for any
  accessRole, including read-only calendars.
- **URL-encode calendar ids** in paths: birthday/holiday calendars contain
  `#` (`addressbook#contacts@group.v.calendar.google.com`) — unencoded,
  the id is truncated as a URL fragment.
- **A deleted calendar lingers.** Google's replicas disagree about a
  deleted calendar for minutes. Probed 2026-10-22 (one calendar, every
  15 s): a full `calendarList.list` still named it on some polls 5½
  minutes after `calendars.delete`, and `events.list` answered 200 on
  some and 404 on others. A delta on a token from before the delete
  reported it `deleted` for the first second, then named it as listed
  (+2 s), then left it out (+4 s), and a delta that missed the deletion
  never reports it later. A client can meet only lagging answers for
  minutes: on three of fifteen nightlies the calendar's `events.list`
  never answered 404 within three minutes. A 404 is no proof of
  deletion either (Google's error guide says to retry it; it also covers
  "a calendar the user can not access"). So the engine skips that calendar for the pass,
  keeps its rows, and drops the calendarList token so the next pass
  lists calendars in full — which removes the calendar once Google stops
  naming it, and keeps it, retrying its events, if it recovers. How soon
  is Google's to decide: `calendarList.live.ts` polls six minutes, then
  skips while Google itself still lists the calendar or serves its
  event. A `tasks.list` 404 skips that list the same way.

### Misc

- Locations: `location` is free-form text and the only location field
  on a regular event — no place id, no coordinates. The app mirrors
  coordinates it derived into `extendedProperties.private`
  (`solunivo.geo` = `lat,lng`, `solunivo.geoName`, `solunivo.geoSource` =
  the exact location text). Limits: keys ≤ 44 chars (longer keys are
  silently dropped), values ≤ 1024 chars (silently truncated — so a
  longer location is never mirrored), ≤ 300 properties / 32 kB per
  event. PATCH merges private keys; a key is deleted only by sending it
  as `null`. Private properties belong to one copy of the event: an
  attendee's copy on a calendar we cannot write never gets them, which is
  why a local `location_geo` cache exists.
- Meeting links: `hangoutLink`, else `conferenceData.entryPoints[]` with
  `entryPointType === 'video'`; `meetingUrl()` in core also scans
  location/description for Meet/Zoom/Teams/Webex/Whereby URLs (Zoom and
  Webex only from the domain itself or a dotted subdomain).
- Sync: incremental via syncTokens; 410 → drop token, full resync,
  `deleteStale`. A sync token is bound to the query parameters of the list
  that issued it: a token from a `timeMin` list only ever reports changes
  inside that window and cannot be widened later. The events pass
  therefore sends no `timeMin` at all (full history), and a stored token
  is only ever one from such a list. `singleEvents=false` +
  `showDeleted=true` on the full list; `maxResults=2500` (the API's cap).
  The Birthdays calendar is skipped (see contacts).

### Google Tasks

- Separate API with no syncTokens: we poll with an `updatedMin` watermark
  (stored per account in `sync_state`, advanced to now−60s for clock
  skew) + `showCompleted/showHidden/showDeleted` so completions and
  deletions arrive as tombstones; a daily full pass catches anything a
  watermark can miss, then `deleteStale` (only `sync_status='synced'`
  rows). `updated` stamps can lag a write by a moment.
- `due` is **date-only** (RFC 3339 with a meaningless time part) and
  there is **no recurrence exposure** — Google materializes the next
  occurrence of a repeating task when the current one completes.
  `parent`/`position` are stored (`TaskRecord.parentId`/`position`); a
  subtask's parent is always in its own list.
- Moves and deletes in a hierarchy (verified live, 2026-10-13):
  `tasks.move?destinationTasklist=` keeps the task's id and takes its
  subtasks along, still nested; a subtask moved on its own lands as a task
  of its own; afterwards the source list lists none of them, not even as
  tombstones, and answers 404. The move bumps the subtasks' `updated` with
  the task's (verified live 2026-10-15), so the destination's pull brings
  them all; the source's order read drops them. Deleting a parent
  deletes its subtasks (both come back as tombstones). An insert with
  `?parent=` nests the new task first among its siblings.
- Moves inside a list (verified live, 2026-10-15): `tasks.move` without
  a destination puts the task under `parent` (omitted: the top level)
  right after `previous` (omitted: first), which must be a sibling under
  that parent — else 400 "Invalid task id"; `parent` = the task itself
  is 400 too. `position` is a dense 20-digit ordinal ("…00", "…01") per
  sibling group, renumbered on every insert and move, and **no `updated`
  changes** — neither the moved task's nor its renumbered siblings' — so
  an `updatedMin` pull never brings a new parent or order, from this
  device or another; the list's own `updated` does (next bullet), and a
  landed reorder reads the list back. The API nests any depth (a task
  with subtasks under another, a task under a subtask); one level is
  Google Tasks' own UI and the app's rule. The fake API renumbers and
  leaves `updated` the same.
- A list's own `updated` (tasklists.list, verified live 2026-10-15) and
  its `etag` move on every insert (a subtask's too), delete, completion
  and move — inside the list, out of it and into it — and not on a title
  or notes PATCH. Every renumbering comes with it: a delete closes ranks
  among the siblings it left, as a move to another list does in the
  source (that move, unlike a same-list one, bumps the moved task's
  `updated`). A renumbered task's `etag` changes though its `updated` does
  not; the tasks listing has an `etag` too, and `If-None-Match` with the
  current one answers 304 (still a request). `fields=` partial responses
  work on the listing. The engine reads a list's order when its `updated`
  moved, and drops the synced rows that read no longer names (a move to
  another list made elsewhere); the fake keeps a list `updated` the same
  writes move.
- **Task ids are server-assigned** — creates are NOT idempotent (no
  client-id trick like events). See architecture.md for the temp-id +
  adopt-before-retry protocol.
- Completing sets `status: 'completed'` (Google also sets `hidden`);
  un-completing must clear `completed` via `status: 'needsAction'`.
- PATCH `due: null` takes the due day away (verified live 2026-10-13):
  the response and later reads carry no `due`. The fake Google API
  clears a null field the same way.
- A 403 insufficient-scope (grants that predate the tasks scope) disables
  tasks for the account instead of retrying.
- A write to a task that is gone (verified live): PATCH of a task deleted
  on Google answers **200** with `deleted: true` (the edit lands on the
  tombstone; `mapGcalTask` maps it to null and the op settles); a task
  moved to another list answers **404** at its old list, and so does any
  task of a deleted list.

### Google People API (contacts cache)

- Two endpoints, two scopes: `people/me/connections` with
  `personFields=names,emailAddresses,birthdays` needs `contacts.readonly`;
  `otherContacts` needs `contacts.other.readonly` and only accepts a
  `readMask` of names/emailAddresses/phoneNumbers (no birthdays there).
  Changing `personFields` expires the stored sync token — People answers
  400 `EXPIRED_SYNC_TOKEN` and the engine runs one full pass, so a field
  added later self-heals on every install. Birthdays arrive as
  `birthdays[].date {year?, month, day}` with `year` 0 or absent for
  year-less dates; the primary entry wins, text-only entries are ignored.
- Both are _sensitive_ scopes: existing accounts stay
  `contacts_enabled=0` until "Add Google Account" is re-run (in-place
  upgrade, same as tasks), Testing mode grants them to test users,
  Production needs Google's app verification. The _People API_ must be
  enabled in the GCP project — not the library's _Contacts API_ (the
  retired GData product); a disabled API answers 403 `SERVICE_DISABLED`,
  a plain `GoogleApiError` (logged, flag left on), not the scope error
  that disables contacts.
- `requestSyncToken=true` returns `nextSyncToken` on the last page;
  incremental lists return tombstones as persons with
  `metadata.deleted: true`. Sync tokens expire after ~7 days; the People
  API reports that as **400 with `EXPIRED_SYNC_TOKEN`** (Calendar uses 410) — `GooglePeopleClient` folds both into `SyncTokenExpiredError`.
  `pageSize` max is 1000; the cache holds one row per (person, email),
  lowercased email for identity, original casing for display.

### OAuth

- The consent screen in Testing status issues refresh tokens that expire
  after seven days; Production needs Google's verification for the
  sensitive `contacts.*` scopes.
- Adding a scope later does not touch accounts already signed in: their
  tokens never carried it. Re-running **Add Google Account** for the same
  address re-consents and upgrades the account in place (`finishAddAccount`,
  case-insensitive on the email); a reconnect sends `login_hint`.

## Verified Apple Reminders (EventKit) semantics

- **Access**: `requestFullAccessToReminders` (macOS 14 / iOS 17+);
  `authorizationStatus(for: .reminder)` distinguishes fullAccess /
  writeOnly / denied / restricted / notDetermined. Access can be revoked
  in System Settings at any time — treat every pass's status check as the
  account's health, not the initial grant. Right after a prompt the
  status can still say notDetermined (seconds; 20 s+ on a CI runner), and
  the bridge's check before every read and write reads it too: the TS
  clients take this process's granted answer over that notDetermined,
  for `status` and for a refusal (one failed call, never lost access —
  else the pass started by Connect flags the account it just made),
  until the system first reports a definite status; a notDetermined
  after that is a real reset (`tccutil reset` on a running Mac).
- **The helper is a bare executable**, so its usage strings ride in an
  embedded `__TEXT,__info_plist` (Package.swift `-sectcreate`); the app's
  Info.plist carries them too (forge `extendInfo`). Hardened runtime
  needs the Address Book and Calendars entitlements on the app and the
  helper even without App Sandbox.
- **Ids**: `calendarItemIdentifier` is stable enough for a mirror but can
  change after an iCloud sync — the snapshot reconciliation makes that a
  delete + reinsert, never a stale row. `calendarItemExternalIdentifier`
  is the portable key (the same on every device) and is what calendar
  mirrors use. Ids are server-assigned: no client-side idempotency trick,
  hence no queue. Deleting something Reminders.app already deleted
  answers notFound — treated as done.
- **Errors cross Expo as an envelope**: expo-modules-core rethrows a Swift
  throw as `FunctionCallException … → Caused by: RemindersBridgeError:
  <message> (at SolunivoReminders/SolunivoRemindersModule.swift:36)`; the
  client unwraps the last `Caused by:` segment and drops the throw site
  before matching the `accessDenied:` / `notFound:` prefixes (the helper
  sends the message verbatim). With the site left on, every iOS access
  error named an unknown status.
- **Store lifetime**: the `EKEventStore` is created by the pre-prompt
  status call and `reset()` after a successful grant — a store created
  without access can keep answering with no calendars.
- **Due**: `dueDateComponents` with no hour ⇒ all-day (`dueDate` only);
  with hour/minute ⇒ timed (`dueTime` 'HH:MM' in the device zone). The
  bridge keeps `startDateComponents == dueDateComponents`, as the
  Reminders app does; `dueDate: null` clears both (the time goes with the
  day). EventKit refuses a repeating reminder without a due day
  (`recurringReminderRequiresDueDate`), so `reminderMutations` refuses
  that pair before the bridge and the fake agrees.
- **Priority**: EventKit 0…9; the Reminders app shows 1–4 high, 5 medium,
  6–9 low. We keep the buckets and write back 1/5/9/0.
- **Alarms**: only relative-offset alarms are surfaced (minutes, ≤ 0 =
  before/at); absolute-date alarms are preserved untouched by writes.
- **Recurrence**: freq/interval/count|until, weekly by-day sets and one
  monthly ordinal ("2nd Tuesday", "last Friday") round-trip through
  `TaskRecurrence` (one `ByDay` type shared with events); the bridge
  reads a monthly ordinal whether EventKit stored it as the day's week
  number or as a set position and writes it as the week number. Yearly
  positional rules, several rules, day-of-month lists and a monthly rule
  on a plain weekday without an ordinal come back as `{ unsupported:
  true }`, the form shows them read-only, and writes never overwrite
  them.
- **Fetch**: one `predicateForReminders(in: nil)` — every reminder, open
  and completed, dated and undated. EventKit is local, so the fetch is
  cheap; the cost is the bridge payload on desktop, so `reminders.snapshot`
  returns all (listId, id) pairs plus full rows only for reminders whose
  `lastModifiedDate` ≥ `changedSince − 60 s` (re-reading the overlap is
  harmless — upserts apply only when strictly newer).
- **Change push**: `EKEventStoreChanged` fires for any EventKit change in
  any process (reminders and events alike), including our own
  write-throughs and iCloud bursts; the engine debounces it (1 s) and
  runs a reminders-only delta pass under the sync gate. It only reaches a
  live observer (the helper child can be respawned; iOS is suspended in
  the background), which is why the 90 s pass stays. EventKit posts it on
  the main queue, so the helper reads stdin on a background thread and
  keeps its main thread in `RunLoop.main.run()`.
- **Wire dates are Gregorian** whatever the device calendar; Foundation
  caches the system zone until it is reset, so the iOS module resets it
  on each foreground and the helper on each request.

## Apple Calendar (EventKit events) semantics

Designed from Apple's EventKit documentation; the real-EventKit CI spec
(`appleCalendarReal.e2e.ts`) asserts connect, change push, edit and
delete through the helper, and the identifiers of a changed occurrence
on a Mac. "Probed" below means: read off a real store with a throwaway
binary on the iOS 27.2 simulator (local source, 2026-11-05), not on an
iCloud or Exchange source.

- **Access** is its own TCC entity: `requestFullAccessToEvents` /
  `authorizationStatus(for: .event)`, independent of the Reminders
  grant. Same lifecycle as Reminders: `store.reset()` after a grant, the
  status check is the account's health, the same notDetermined lag after
  a prompt (a refusal then is one failed call), `writeOnly` is not
  enough. `store.reset()` invalidates the `EKCalendar` objects fetched
  before it (a later `removeCalendar` fails with EKError 11): fetch them
  again. A question like these is settled on the simulator's own store
  with a throwaway binary (the `ios-simulator` skill).
- **Bounded queries only**: `predicateForEvents(withStart:end:calendars:)`
  matches a four-year span at most, so the bridge chunks longer ranges
  and de-duplicates events spanning a chunk edge by
  (`eventIdentifier`, `occurrenceDate`). EventKit expands series itself.
- **`eventIdentifier`** is shared by every occurrence a series' rule
  draws; `occurrenceDate` is the occurrence's slot, unchanged when the
  occurrence is moved on its own. An occurrence changed on its own
  (detached: moved, or only renamed) gets an identifier of its own,
  `<series id>/RID=<n>`, with `hasRecurrenceRules` false;
  `calendarItemExternalIdentifier` gets the same suffix (probed).
  `event(withIdentifier:)` answers such an id only for the occurrence
  that carries it, at any distance and from a fresh store; a made-up
  one — a slot the rule draws, a deleted or invented slot, `RID=abc` —
  answers nil. The series id answers the series' first occurrence as
  the rule draws it, with its rules, also when that occurrence was moved
  or deleted on its own. Ids can change after an iCloud sync — harmless
  for a read-through store (nothing to reconcile).
- **`<n>` is not the slot** (probed). It is the slot in seconds since
  2001 at the moment the occurrence is detached — for an all-day or
  floating event its wall clock read as UTC (UTC midnight of the day) —
  and EventKit never rewrites it: after a series-wide time change the
  occurrence's `occurrenceDate` follows the new slot, the identifier
  keeps the old number. So the identifier tells the series, never
  reliably the slot, and one built from a slot is a guess to check
  against a read. The app names every occurrence by its series' id and
  its slot (`withSeriesIdentity` — docs/architecture.md → Apple
  Calendar).
- **An occurrence can sit any distance from its slot**: saved with
  `.thisEvent` 40 and 200 days off (past the series' end, or onto
  another occurrence's day), EventKit refused nothing (probed). A range
  read returns it where it sits. The bridge's lookup by slot compares
  the identifier literally and reaches 31 days either side: with the
  series id it finds what the rule draws, never a changed occurrence.
  By its own identifier a changed occurrence is edited and removed at
  any distance; removed with `.thisEvent`, the series skips its slot.
- **All-day events** end at the last day's end (some sources: the next
  midnight); the wire carries an exclusive `endDate`. A floating event
  has no `timeZone` and reads in the device zone.
- **Spans** (probed): saving an occurrence with `.thisEvent` detaches
  it. `.futureEvents` on a later occurrence — one the rule draws or a
  changed one — ends the series before its slot and continues it as a
  new event from there: a title change leaves the following ones on
  their slots, a time change anchors the new series at the saved
  occurrence's new start, and the later changed occurrences come along
  under the new series' id. Removing with `.futureEvents` cuts the
  series at the slot (a changed first occurrence: the whole series).
  `.futureEvents` on the series' first occurrence — as the rule draws
  it, changed on its own, or through the series id alone — writes the
  whole series in place and keeps the changed occurrences: each takes
  a field it had not changed itself — when it sits inside the series'
  span — and a time change brings back an occurrence deleted on its
  own. Setting `event.calendar` and saving the series' first occurrence
  with `.futureEvents` moves the series with its changed occurrences,
  identifiers unchanged; saving one changed occurrence that way with
  `.thisEvent` moved the whole series too.
- **A split can leave an orphan** (probed, twice): after `.futureEvents`
  on an occurrence the rule draws, one later changed occurrence kept its
  `/RID=` identifier but was no longer detached, and the new series drew
  its slot again (two events). The bridge sends such an event without a
  slot, so the app shows a single event under that identifier and
  writes it by it — never cut down to the series id, which would name
  the series' first occurrence.
- **No attendee writes**: `EKEvent.attendees` is read-only; guests are
  shown, never edited. The organizer is matched by email.
- **Structured location**: `EKStructuredLocation.geoLocation` carries
  coordinates; assigning a structured location can rewrite the location
  text, so the bridge writes coordinates first and the text last. A new
  place name without new coordinates drops the old ones.
- **Alarms**: `EKEvent.alarms` holds relative (`relativeOffset`,
  seconds, negative = before) and absolute-date alarms. The bridge lists
  relative ones at or before the start as whole minutes and, on write,
  replaces that set while keeping absolute ones and alarms after the
  start (Calendar.app's all-day default "day of event, 9:00" is
  +540 min, which Google cannot express) — never shown, never dropped. For an
  all-day event the offset counts from local midnight, which matches
  Google's convention. There is no per-calendar default alarm in
  EventKit, so a Google "calendar default" is resolved into explicit
  popups when an event is copied to an Apple calendar, and `useDefault`
  or an email reminder on an Apple event is refused with
  `UnsupportedForProviderError`.
- **Exchange** drops the URL field, which is why an Exchange calendar
  cannot be a mirror destination.
- **The user's reply is read-only** (`EKParticipant.participantStatus`,
  like every attendee field): an app cannot answer an invitation through
  EventKit. On iOS, EventKitUI's `EKEventViewController` shows Apple's
  Accept / Maybe / Decline for an invitation and the system sends the
  reply through the calendar's account; the app hears it as an
  `EKEventStoreChanged`. AppKit has no such view. On the iOS 27.2
  simulator (local source, 2026-12-11) the app's `showEvent` presents it
  over an event sheet in a navigation controller, filled in a moment
  later, and it closes by Done or a swipe down and opens again;
  `allowsEditing = false` still offers Delete Event. Its invitation
  buttons need a server calendar, so they are unprobed: an invitation on
  an iCloud calendar on a device is the check.
- **Opening one event in Calendar.app (macOS)**: `open
  "ical://ekevent/<eventIdentifier>?method=show&options=more"` brings
  Calendar forward on that event, its details open. Probed on this repo's
  macOS 27 Mac on 2026-12-11 with a throwaway event in a local calendar,
  watched by Nik: the full `eventIdentifier` (`<store id>:<item id>`)
  works; `calendarItemExternalIdentifier` only brings Calendar forward
  (checked twice, the second time from another week). A series' link
  opens its first occurrence: every occurrence shares the identifier.

## Testing conventions

Email addresses in tests are made up: `@example.com`, the fixture
account's `@solunivo.test`, or one of Google's own formats
(`…@resource.calendar.google.com`, `…@group.calendar.google.com`) where
the shape matters. Never a real person's or domain's address. Nothing
needs one: the live suites take their account from `GOOGLE_LIVE_EMAIL`
and generate their guests (`guest-<runTag>@example.com`).

**Date-independence is a hard rule for every test involving "now"**:
inject the clock (`nowUtc` parameter) or build dates relative to today
with wall-clock times via Temporal in an explicit zone — never pinned
dates or UTC-offset literals. Three CI breakages came from tests that
passed on the day they were written and decayed. The desktop e2e seeds
place "today" at local wall-clock hours (the harness's `localDayAt`;
date-only records take `localIsoDaysAgo`, an instant's day
`localIsoOf`): the app's days are the machine's local days. Seeds at an
hour of the UTC date used to sit on another local day whenever that
hour, read locally, fell on another date — in any run between local
midnight and 01:00 CET (02:00 CEST), for most hours in UTC+12 (the
earlier ones before local noon, the later ones after) — and failed
`convert` there. A spec that pins the zone the grid draws in seeds in
that zone instead: the device zone (`env: { TZ }`, `searchFilters`) or
the primary display zone (`deviceSettings.timeZones`, `agentGateway`),
both UTC there: check for a pinned zone before "fixing" a spec's dates.
`flows`' daily series has `startTimeZone: 'UTC'`, so its instances count
in whole days from its start. `TZ=Pacific/Kiritimati` (UTC+14)
reproduces date-boundary bugs, and the test process and Electron both
inherit it. A drag moves an event by the wall clock in the zone the
grid draws in (`moveEventTimes`; the device's in e2e, whatever the
event's own zone), so a spec computes the expected start with Temporal
in the device zone: a `DAY_MS` sum is an hour off on the eve of a DST
change there. Ask of every test: does it pass on a Monday, on a Sunday
(today is the week's last column, so `+1` is next week and a span that
starts today runs into the hidden columns past it), in November, next
year? To try another weekday without touching the clock, run a throwaway
copy of a spec with its pinned `TZ` swapped (`Etc/GMT+12` reads as
yesterday, `Pacific/Kiritimati` as tomorrow after 10:00 UTC).

### Unit tests (`vp test`, @effect/vitest)

Property tests (`*.property.test.ts`) use Effect 4's native generators and
shrinker through `@effect/vitest`: `it.prop` for pure rules and
`it.effect.prop` for effects. Inputs are bounded Schemas describing valid
domain values, with an independent oracle or invariant for the result.
Recurrence walks plain dates as its reference; free-slot search checks
busy intervals and a minute-grid oracle; ordering generates successive
insertions; settings codes preserve portable fields; gateway reads check
all 25 grant pairs, while write gates use generated capabilities.
Mirror properties enumerate visibility and field policies, compare occupied
minutes and days with an independent oracle, and replan interrupted write
prefixes while protecting foreign and out-of-window copies.

`packages/sync/src/engine.property.test.ts` generates create, edit, delete
and retry commands over the real engine and HTTP clients. Every case
first exercises a lost create response, a refused edit and a lost delete
response. It compares retained items with local intent after each command, then repeatedly
drains and pulls to check convergence and absence of extra events. A lost
write can leave a later edit or delete parked on its stale etag; conflicts
are allowed only for items with a recorded landed-but-lost write, then
resolved with Keep mine before the final exact comparisons. Every
evaluation, including shrinking, builds fresh in-memory SQLite and fake
Google services; property runners do not reset mutable layers themselves.
Writes stay offline between retry commands so automatic background drains
cannot bypass a fault. Each forced fault must be observed, and queue
snapshots are taken under the mutation gate after kicked drains settle.
An acknowledged server copy may be visible while its delete is queued;
the final comparison, with the queue empty, permits no such extra rows.
Titles here are well-formed Unicode, as SQLite stores UTF-8 text.

`packages/sync/src/localNotifications.property.test.ts` drives the real
`LocalNotifications` pass, once per sink: the Mac's immediate one and
iOS's schedule, with a fake OS that delivers pending notifications as
time passes. Each case starts up to 60 hours before a home zone's
transition (New York, Santiago, Sydney, Vienna; forward or back) and
generates event, series and task edits, completions and deletions, rows
pulled from another device, settings saves, waits, sleeps and trips to
another zone, with a pass after each. An oracle restates the rules from
the stored intent, reading wall clocks through `Intl` rather than
Temporal: after every pass iOS holds exactly the plans still ahead (the
soonest 60, current titles and deadlines), each delivered notification
leaves exactly when its switch says, and the Mac shows exactly what came
due since its last pass or whose row (for tasks, also the settings save)
predates its moment, while it is still worth showing, once per key and
moment. A fixed script around the zone's other transition then makes
every case notify on both sides of it and at 09:00 on the 23- or 25-hour
day, catch up on a pulled row, test both edges of that day's expiry,
clear a delivered event and task, move a delivered reminder to another
time the same day and, on iOS, hold more than 60 plans ahead with a task
far down the list, so the soonest must win the slots. A series' oracle omits an occurrence
whose wall time a transition skips, as the expander does (architecture
→ Recurring events).

Run these with `pnpm exec vp test run .property.test.ts`
or as part of `pnpm test`. Failures print the shrunk input and a replay
token. For the sync property, pass that token unchanged in
`SYNC_PROPERTY_REPLAY` and run that file alone; for the notification
properties, `NOTIFICATION_PROPERTY_REPLAY` with the failing test's name
in `-t`. Replay tokens belong to
the pinned Effect release; keep a concrete regression example when a
property exposes a bug. The broader seeded queue suite below remains
separate: it also covers tasks, moves, discards and other-device writes.

- Layer recipe: `EventMutations.layer` + `reposLayer` +
  `Layer.effectDiscard(runMigrations)` +
  `SqliteClient.layer({ filename: ':memory:' })` + reactivity layer +
  `Layer.succeed(GoogleCalendarClient, stub)` (+
  `Layer.succeed(GoogleTasksClient, tasksStub)` where tasks are
  exercised). The stubbed client shapes are **complete records** — every
  new client method must be added to every stub (typecheck enumerates
  them).
- The engine reads `Clock`, and `it.effect` runs under `TestClock` —
  advance it between passes or `passStartedAt` never moves. Two-mutation
  queue tests pin the fiber yield point with the `noYield` helper (a
  migration can move it and flip the test): `kick` forks the drain
  detached once the write's transaction committed, Effect yields every 2048 ops, and `Effect.provide(layer)`
  runs the migrations in the same fiber, so a new migration lets the drain
  run between two calls and a coalescing test reads "expected 1 op, got
  2" with nothing wrong in the code.
- From an agent's shell vitest picks a reporter that prints nothing a
  passing test wrote (no `Effect.log`, no `console.log`). Before
  concluding that something never logged, rerun with
  `--reporter=default`, which is what CI prints; a replay that must print
  while it passes writes to `process.stderr`. A file outside the config's
  `include` globs is skipped even when it is named on the command line.
- An engine test's stub client models Google's delta semantics (a token
  returns only what changed, `engine.test.ts`): a stub that sends
  everything on every pass hid a calendar that a delta never sends again.
- `setClock(iso)` in `localNotifications.test.ts` adjusts the
  `TestClock` by the whole instant, so it is called once; later passes
  move on with `TestClock.adjust`.
- The pending-op queue has a seeded sequence test
  (`packages/sync/src/queueSequence.test.ts`): 50 seeds of 40 steps each
  against the fake below — user edits, creates, deletes and moves of
  events and tasks (a parent with subtasks among them), discards and
  conflict choices; drains that land, refuse (503) or lose the answer
  after the write landed; pulls, an expired token, time passing; another
  device's edits and deletes — then the network recovers, every conflict
  is settled, the queue drains and a pull runs. Repeating events are in:
  a series created, one occurrence edited (its time, its text) or
  deleted, all events edited (text or time), another rule or none, "this
  and following", the series
  deleted or moved, each of them discarded while queued, and another
  device renaming or deleting a series, changing or cancelling an
  occurrence. A series is judged by what it draws: every occurrence is an
  item under Google's id for it, shown on the client by its exception row
  or else by its master's rule, on Google by the fake's `instancesOf`.
  The steps keep to what is recorded of Google (Events & recurrence
  above): no rule draws a slot
  again that an earlier one dropped, nobody edits an occurrence Google
  holds cancelled, and nothing sends an exception's etag from before its
  series moved (a series is not moved while a queued change of one of
  its occurrences has not seen Google's exception of it, and another
  device leaves such an occurrence alone while the move waits:
  `unseenOccurrenceNews`); a sequence that leaves that ground anyway fails as such
  (the fake's `unverified`), and what a client shows of the exceptions of
  a series a list reported gone is not judged (`goneWithExceptions`).
  After every step, with no drain running: every pending row is owned by
  a queued op; a synced row at Google's etag has Google's content, and
  what Google last told the client about an item no op holds is what
  shows; no write meets a 404 or another 4xx unless another device, or a
  lost answer of ours, removed the item; no conflict parks on an item
  nobody else changed. At the end the rows equal Google's, and what the
  user did last to an item nobody else touched is what Google has. Kicked
  drains run whenever the test fiber suspends (setImmediate order), ids
  come from a seeded `crypto.getRandomValues`, so a seed replays exactly;
  a failure prints the whole sequence and the requests of the failing
  step. The gate runs the first 50 seeds; the `Queue search` workflow
  (`queue-search.yml`) runs 7,000 every night main has moved, and on
  demand. Run a wide search before pushing any change to the queue
  (`QUEUE_SEQUENCE_RUNS=7000 QUEUE_SEQUENCE_KNOWN=1`): a change in the
  requests the app sends reshuffles every seed, so compare the count and
  the classes of failures, never seed numbers. Longer sequences find
  what 40 steps do not (`QUEUE_SEQUENCE_STEPS=80`, 2,000 seeds: review
  round 11 of #374 found seven bugs that way); a test file cannot set
  the variables for itself, they are read when it is imported.
  `QUEUE_SEQUENCE_SEED=<n>` runs one seed, `QUEUE_SEQUENCE_RUNS` and
  `QUEUE_SEQUENCE_STEPS` widen the search (1,000 seeds take about a
  minute), `QUEUE_SEQUENCE_VERBOSE=1` prints every step's requests. What
  a pull's events page brings for an item an op holds must show once the
  op is gone (docs/architecture.md → Google's copy of a held item). A conflict parked
  on a delete after a PATCH of its series is the recorded decision, not a
  failure (`World.retagged`). Seeds that still fail are listed in
  `KNOWN_FAILING` with the gap each meets, skipped
  (`QUEUE_SEQUENCE_KNOWN=1` runs them; none in the first 7,000 since
  #374, nor in 2,000 at 80 steps); a change to the steps, or to the
  requests the app sends, reshuffles every sequence, so search again
  after one. A bug a sequence finds gets
  a scripted test of its own beside them (`writesDown` holds every write
  at a 503), and a gap that stays open a skipped one ("open gaps the
  sequences found", "… in series" for what the series steps found): it
  shows the gap alone and goes into the gate once a change closes it.
- AI pipelines never hit a real model: the seams take a fake
  `LanguageModel`/`SpeechToText`/`TextRecognizer` returning canned JSON
  (`packages/ai/src/*.test.ts`). The e2e suites use the shared fixture model
  (`makeFixtureLanguageModel`, `fixtureTextRecognizer`): one event per
  line, `Title | +N or YYYY-MM-DD | HH:MM-HH:MM | Location`, with `+N`
  counted from today so no spec computes a date. It answers the
  Assistant's tuned prompt as the trained model does, the whole draft
  after the turn: a first phrase in the grammar, extras after a fifth
  bar (`invite Anna Lee and Tom`, `remind 30`, `calendar Work`,
  `list Shopping`, `note: bring the card`),
  `todo:` in front for a to-do, any other phrase a title on the day on
  show; a later turn is the draft it was shown, changed only by what the
  turn names — the grammar with empty parts unchanged (`| | 10:00-11:00`
  moves the times only) or one extra (`invite Tom`, `remove Anna`,
  `remind 60`, `note: …`, `due +0`, `repeat weekly`, `repeat none`,
  `calendar Family`, `list Errands`); any
  other sentence changes nothing. A calendar or a list is written as the
  turn names it, and the app keeps one whose name the prompt listed (two
  or more writable calendars, or lists, in the profile). `new:` or
  `change:` in front of a turn is left out: Ask hands those words on
  (below). Like the trained model it writes a day
  only where the words give one, and never the last day of several the
  draft it was shown has (the code keeps those days, and moves them with
  the first). A find-a-time sentence (`find 30 min
  tomorrow morning | Focus`, the title after the bar) is answered on the
  Assistant's finder prompt with what the finder's word rules read in it,
  so the search is the one the app's own prompt gives on Apple's model;
  it offers one slot per free gap per day, so a check that wants several
  chips names a window of several days ("next week mornings"). A
  question to Ask your calendar is `words | when | answer | calendar`
  (`lunch sarah | last month | count`), a follow-up the parts it changes
  (`| this year | count`), `nothing` words that ask nothing; `new:` or
  `change:` in front of a follow-up (`new: | +7`) asks to plan another
  one like what was found, or to change it, and the editor's Assistant
  then reads the same words as a turn. A capture text (`Events from a
  text as JSON.`) is one event per line of the grammar, a span's day
  part `+N..+M`, its first and last day.
  Real models are measured, never gated:
  the model bench (`apps/desktop/e2e/bench/`, `MODEL_BENCH=1 E2E=1 pnpm
  exec vp test run apps/desktop/e2e/bench/modelBench.e2e.ts`) runs the
  cases under `cases/` — a phrase, then the changes a thread would make
  to it, as text or as a recording with its transcript — through the
  tuned path (the plain arm for a general model) on any served model
  (`MODEL_BENCH_OLLAMA`, `MODEL_BENCH_OPENAI`: the app's file on
  `llama-server`, a teacher over its API), resolves guests
  against `contacts.json`, scores each field by where a person would put
  the event (a later turn must also leave what it was not about), prints
  a table and writes a JSON report with the raw answers under
  `output/bench/`; `MODEL_BENCH_COMPARE` diffs two runs. Its README has
  the case format and every variable.
  Desktop
  `launchApp(seed, { model: 'fixture' })`, iOS
  `EXPO_PUBLIC_CALENDAR_MODEL=fixture` in the bundle (CI), which also
  accepts `solunivo-dev://capture-fixture?text=…` as a stand-in for a
  share (flow 22: the events open the editor's Assistant as one thread,
  `draft-*`, `assistant-*` and `step-*` ids as on the desktop; the
  full-height sheet covers the calendar, which draws no drafts on the
  phone), and `capture-fixture?assistant=absent&text=…` as one on an
  iPhone without the Assistant's model, for this launch (its notice).
- Apple Calendar never hits EventKit in tests: `makeFakeAppleCalendarClient`
  (`packages/apple-calendar/src/fake.ts`) answers like the bridge. It
  keeps series the way EventKit does (master + rules, detached and
  deleted occurrences), expands them with core's expander and implements
  the identifier and span semantics above, so scope and move tests
  assert what EventKit "saw" via `fake.state`. A changed occurrence
  carries `<series id>/RID=…`, the series id with its slot does not find
  it, and a lookup by slot reaches 31 days (`APPLE_WRITE_REACH_MS`).
  `fake.client` is that bridge under `withSeriesIdentity`, the layer the
  real bridge runs under, so every test goes through the production
  handling of the identifiers; `fake.bridge` is the bridge itself. A
  test that makes EventKit race (an occurrence removed between a read
  and a write) wraps `fake.bridge` and puts the layer on top; an
  identifier that went out of date is set on `fake.state`.
  Layer recipes that build `EventMutations` provide
  `appleCalendarServicesLayer(unavailableAppleCalendarClient('test'))`.
  The desktop e2e reuses the fake under `CALENDAR_APPLE_CALENDAR=fixture`.
- Reminders never hit EventKit in tests: `makeFakeRemindersClient`
  (`packages/reminders/src/fake.ts`) is an in-memory store with the
  bridge's semantics (server-assigned ids, null clears, list moves,
  switchable authorization); every other layer recipe provides
  `unavailableRemindersClient('test')`.
- `getWindow` joins visible calendars: tests asserting through it must
  seed a calendar row, not just events.
- A test is removed only when a surviving test asserts everything it did;
  regression and race tests stay even where they look alike. Dead code
  that only its own test called goes with it.

### The fake Google server

`packages/sync/src/testing/fakeGoogle.ts` is an in-process Calendar +
Tasks (+ People) API behind effect's `HttpClient`, and `engine.http.test.ts`
runs the real clients, request core and sync engine against it: full then
incremental passes with sync tokens, a 410 forcing a full resync whose
`deleteStale` drops vanished rows, cancelled tombstones, If-Match → 412
parking and both resolutions, client-generated event ids, the `updatedMin`
watermark with deleted task tombstones, server-assigned task ids, PATCH
merge and null-delete of private properties. The fake pages event lists
(`pageSize`, default 2,500; the sync token rides only on the last page)
and reports a removed calendar as a `deleted` calendarList entry on
incremental passes.

It models **repeating events as Events & recurrence above records them**
and as `live/recurring.live.ts` finds them on Google, and nothing past
that. An exception is an event of its own under `<masterId>_<original
start>`, with `recurringEventId` and `originalStartTime`. A PATCH of that
id makes the exception or changes it, and a DELETE cancels the
occurrence, with or without an exception stored: 410 once it is
cancelled, 412 on a stale If-Match, 404 for a slot the series does not
draw; `events.get` shows a cancelled one as `status: cancelled`. Such a
write leaves the master's etag alone. Every PATCH of the master gives
each exception a new etag and `updated`, copies a title, description or
location it changed onto them (one sent with its old value leaves theirs
alone) and, by the series it leaves (its rule, its start), keeps the
exceptions it still draws as they were and cancels the others. A master's DELETE takes its
exceptions, `events.move` takes them along (an instance id is refused),
an incremental list sends each of these and a full one names a live
series' cancelled occurrences. Which slots a rule draws is core's own
expansion (`expandRecurringEvent`), the one the app draws with: the fake
and the app cannot disagree about a rule, so what Google draws for one
still comes from the live suite. `patchEventServerSide` and
`deleteEventServerSide` are another device's writes with these semantics
(`putEvent` and `cancelEvent` stay raw writes, for single events),
`instancesOf` is `events.instances`, `exceptionsOf` a series' stored
exceptions.

Where Google's answer is **not recorded**, the fake makes none up: it
answers as it did before it knew series and names the request in
`unverified`, which a test that judges the app by the fake keeps empty.
Each is a probe for the live suite to settle:

- a PATCH of a cancelled occurrence (the fake: 404, as for a deleted event);
- a rule that draws a slot again which an earlier rule or cut dropped: a
  plain occurrence, as verified, but what a list then reports for the
  exception that was there is not (the fake: nothing);
- a write on the etag an exception had before its series moved (the
  move gives the event a new etag; here its exceptions get one too);
- `events.update` of an occurrence, or of a series with exceptions;
- `events.instances` of a series with no end without `timeMax` (the fake:
  two years from its start), of a deleted event or of an event that is
  no series (the fake: 404);
- `calendarList.patch` without `colorRgbFormat=true` (the fake takes the
  colours as sent);
- what a list reports for the live exceptions of a series that left the
  calendar, deleted or moved away. The fake names the series alone and
  says so in `goneWithExceptions`. The app drops the rows of such
  exceptions itself only where a delete of its own is involved
  (`dropSeriesExceptions`); told by a list alone it keeps them, so if
  Google does not send them as cancelled too, a series another device
  deleted leaves its changed occurrences behind as events of their own.

Its clock starts at its own `now` (2026-08-24): a `TestClock` left before
it makes every pull's `updatedMin` 1970, which returns everything and
hides a watermark bug, so set the clock past it
(`TestClock.setTime(google.now + …)`, `engine.taskOrder.test.ts`).
The `fault` hook decides a request's fate before the routes
see it: `refused` (a 503 that changes nothing) or `lost` (answered — the
write lands — while the client sees the connection drop); `onAnswer`
sees every answer and whether it was lost. `organizerEmail` makes the
account the organizer of an event it inserts, as Google does, so a
created event can be moved. On a secondary calendar Google names the
calendar itself; the fake keeps the account there, since what
`events.move` then makes the organizer is not recorded (a probe for the
live suite). It keeps an event as Google answers it: `confirmed`
unless told otherwise, a UTC time without a zero fraction
(`…T16:00:00Z`). Besides the app's own requests it answers the other
device's in the Google scenarios (below): `events.instances`,
`tasks.get`, `calendarList.get`/`patch` and `calendars.delete`. Its etags name their calendar
(`"cal-1/v4"`): versions count per calendar, and a moved event's old
etag must not match an unrelated one in its destination.

Both apps can run against the same fake (`testing/googleFixture.ts`):
desktop with `CALENDAR_GOOGLE=fixture` + `CALENDAR_GOOGLE_FIXTURE=<json>`
(the e2e harness's `google: { fixture }` launch option), iOS with
`EXPO_PUBLIC_CALENDAR_GOOGLE=fixture` at bundle time (CI does; the
fixture is `apps/ios/e2e/fixtures/google.ts`). A `GoogleFixture` names
accounts, calendars, task lists, tasks and People connections; only the
account rows are seeded locally, everything else arrives through the
first sync, and a pre-filled memory `TokenStore` keeps the real
`TokenManager` and request core on the path. The fake stamps writes with
the wall clock (`live`) so the device-time `updatedMin` watermark clears
them.

An app keeps its database from one launch to the next, and each launch
builds a new fake from the fixture, which the iOS one dates from the day
it is built on. So every launch pulls the fixture's items again: tasks by
their new stamps, calendars and contacts because the fake lists them all
whatever the token, and events because a `live` fake names itself in its
sync tokens (`<calendar>:<version>:<run>`) and answers the token of
another run with every event it holds, like a token from before the
first write. Not with a 410: the full list after it drops what it
does not name, which is every event an earlier launch created. What a
launch changed in a fixture item lasts until the next launch. An event or
a calendar it created stays in the database, unknown to the next fake (a
write to such an event drops it); a task it created is gone after the
next launch, whose listing no longer names it (`removeTasksMovedAway`).

### Live Google suite (real account)

The fake pins what we _believe_ Google does; the live suite checks it
against Google itself, signed in as a dedicated throwaway account, at
three levels: the Node engine suite (`packages/sync/src/live/*.live.ts`
— the real clients, request core, `SyncEngine` and `EventMutations` over
`FetchHttpClient` with a fresh in-memory database per test), the desktop
spec `apps/desktop/e2e/googleLive.e2e.ts` and the iOS flows under
`apps/ios/e2e/live/`. On Google, none of them run in `pnpm test`,
`pnpm test:e2e` or `pnpm test:e2e:ios`: they need the token, they write
to the account, and they take minutes. The Node scenarios run in
`pnpm test` all the same, on the fake Google (`googleScenario`, below),
so a scenario is checked on every change and against Google nightly. `.github/workflows/google-live.yml` runs all three
nightly when `main` moved since the last completed run, on
`workflow_dispatch`, and on PRs labelled `google-live`, one run at a time
(`concurrency: google-live`). A labelled PR runs it again on every push
(`synchronize`): take the label off before the next push unless that
push needs another live run. GitHub's `schedule` is best effort —
dispatch it by hand when a night is missing. What cannot be reached on
demand stays fake-only: 410 sync-token expiry, People
`EXPIRED_SYNC_TOKEN`, 403 insufficient scope, 429/5xx, paging, a
guest-side RSVP (needs a second account).

- **Setup (once).** A fresh Gmail account (sign into Calendar and Tasks
  once; unsubscribe the holiday calendars). The GCP project's OAuth
  consent screen must be **In production** (Testing tokens expire in
  seven days). Then `node scripts/google-live-token.mjs --write` — the
  desktop OAuth client, a loopback PKCE flow, the app's scopes plus the
  full `calendar` scope (calendars.insert/delete need it). It writes the
  gitignored `google-live.local.json` and prints the `gh secret set`
  lines for `GOOGLE_LIVE_EMAIL` and `GOOGLE_LIVE_REFRESH_TOKEN`; the
  workflow reuses `GOOGLE_DESKTOP_CLIENT_ID/SECRET` and fails red when
  any is missing. The refresh token is bound to the desktop client, so
  iOS refreshes it with that client too
  (`EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_CLIENT_ID/SECRET`). A fresh clone has
  neither gitignored file: export `GOOGLE_LIVE_EMAIL`,
  `GOOGLE_LIVE_REFRESH_TOKEN`, `GOOGLE_DESKTOP_CLIENT_ID` and
  `GOOGLE_DESKTOP_CLIENT_SECRET` for the command instead, as the workflow
  does, or let a 1Password service account supply them. Each value is
  taken from the environment first, then 1Password, then the local
  files (`testing/liveCredentials.ts`, shared by the Node suite, the
  desktop spec and the iOS sidecar). 1Password is asked only when
  `OP_SERVICE_ACCOUNT_TOKEN` is set and the `op` CLI is on PATH, or when
  `GOOGLE_LIVE_OP_CLI` names a wrapper that signs `op` in by itself (one
  that reads the token from the Keychain). It reads
  the item `Solunivo Google live` (`GOOGLE_LIVE_OP_ITEM`) in
  `GOOGLE_LIVE_OP_VAULT`, or in the only vault the account sees. The
  item's four fields are labelled with the four variable names above. A
  failed lookup prints `live Google: 1Password item … not read` and falls
  through to the files. To fill the item from a machine that has the
  files, run this from the repo root with `op` signed in as a member who
  can write the vault (the JSON travels over stdin, never argv):
  `jq -n --slurpfile live google-live.local.json --slurpfile oauth
  apps/desktop/google-oauth.local.json '{title: "Solunivo Google live",
  category: "SECURE_NOTE", fields: [{label: "GOOGLE_LIVE_EMAIL", type:
  "STRING", value: $live[0].email}, {label: "GOOGLE_LIVE_REFRESH_TOKEN",
  type: "CONCEALED", value: $live[0].refreshToken}, {label:
  "GOOGLE_DESKTOP_CLIENT_ID", type: "STRING", value: $oauth[0].clientId},
  {label: "GOOGLE_DESKTOP_CLIENT_SECRET", type: "CONCEALED", value:
  ($oauth[0].clientSecret // "")}]}' | op item create --vault "<vault>" -`.
  A failure in `live/globalSetup.ts` prints `live setup failed:
  <reason>` first; vitest then crashes printing it (`Startup Error …
  TypeError: code.charCodeAt is not a function`, "No test files found"),
  so look for that line.
- **Isolation.** Every run gets its own scratch calendars and task lists,
  named `e2e-<unixSeconds>-<runTag>[-suffix]` (`GOOGLE_LIVE_RUN_TAG` —
  `gh-<run>-<attempt>` on CI, `local-<pid>` locally; a run under any
  other tag is refused before it creates anything), **one set per job**
  (Google caps calendar creation per day): the Node job's
  `live/globalSetup.ts` creates two calendars and two lists once and
  hands them to every file (`inject('liveScratch')`), the desktop spec
  and the iOS sidecar create one calendar and one list each; only
  `calendarList.live.ts` creates (and deletes) its own, since that is what
  it tests. Each job deletes its set at the end and first sweeps anything
  older than six hours that a crashed run left behind (`sweep`). Titles
  carry `live-<runTag>-…`; tests assert on their own ids and never touch
  the primary calendar. The sweep deletes by name, so it is guarded
  twice. It first asks Google which account the token signs in as (OpenID
  userinfo, the claim `google-live-token.mjs` took the address from) and
  fails unless that is the account `GOOGLE_LIVE_EMAIL` names; every job
  sweeps before it creates or writes, so a token and an address that
  disagree (one secret replaced, one value overridden) stop the run
  there. What it cannot tell: a pair minted together in the wrong account
  agrees (the script prints the address it minted for), and the iOS app
  signs in with the bundle's own `EXPO_PUBLIC_…` values, which only CI is
  sure to fill from the same secrets. And it knows a name only in a
  run's exact shape: a calendar someone called `e2e-2024-notes` and a
  task called `live-stream prep` stay.
  Guests are `guest-<runTag>@example.com` and every
  write with guests goes out with `sendUpdates=none`: `GuestNotifications`
  (`packages/google`, a `Context.Reference` defaulting to `'all'`) is
  `'none'` in the live layers only.
- **Recipe.** `packages/sync/src/testing/liveScratchRest.ts` is the
  admin side as plain `fetch` (no Effect, no workspace imports, so Node
  runs it unbundled): scratch calendars/lists, the sweep, and "the other
  device" — raw event/task writes without If-Match. `liveWire.ts` is the
  host half (`liveWireLayer`: `FetchHttpClient` + a memory `TokenStore`
  holding the refresh token with `expiresAt: 0`, so the very first
  request goes through the `TokenManager` refresh; `seedLiveAccount`) —
  free of Node imports so the iOS bundle can carry it. `otherDevice.ts`
  is the Effect `OtherDevice` service: those calls sent over the app's
  own `HttpClient` (`fetchOver`), so one scenario reaches whichever Google
  the app talks to. `liveGoogle.ts` holds the config, `liveGoogleLayer`
  and `makeScratchRuntime` for `beforeAll`/`afterAll`. Tests use `it.live`
  (real `Clock`); never `TestClock`. `vite.config.ts` switches on
  `GOOGLE_LIVE=1`: only `live/**/*.live.ts`, one file at a time, 120 s
  hooks, 300 s tests (`calendarList.live.ts` 480 s), no retry (a retry
  repeats real writes). `drain` in `live/support.ts` keeps draining
  until only parked ops are left and fails after two minutes, listing
  each op still queued.
- **On the fake.** Without `GOOGLE_LIVE`, each file's `googleScenario()`
  (`live/support.ts`) builds one fake Google in the account's shape (a
  primary and two other calendars, two lists, `live` stamps), the app
  over it (`scenario.engine`, fresh per test) and the other device over
  its HTTP routes, so the scenario runs among the unit tests in about a
  second. A scenario on the fake fails on any answer the fake reports as
  unrecorded (`unverified`, `goneWithExceptions`): a step that needs one
  runs on Google alone (`scenario.kind === 'live'`, or
  `it.live.skipIf(scenario.kind === 'fake')` for the whole test), with a
  comment naming the answer. Where a scenario finds the fake wrong, fix
  the fake to what Google answered, since the scenario's Google run is
  the verification.
- **Desktop.** `CALENDAR_GOOGLE=live` + `CALENDAR_GOOGLE_LIVE=<json>`
  (`{email, refreshToken, tasksEnabled, contactsEnabled}` — the harness
  writes it into the run's temp profile, mode 600, deleted with it) and
  `CALENDAR_SYNC_INTERVAL_MS` (the spec uses 10 s so a pull lands inside
  a poll). The spec always picks the run's own calendar and list — a new
  event starts in the default calendar of Settings, else the last-used or
  first writable one, which on a real account is the primary. For a 412 it fills the sheet first and
  patches Google just before Save (the app's own poll could otherwise
  refresh the etag and defuse the conflict), and retries the round when
  a poll still won. Run:
  `E2E=1 CALENDAR_E2E_GOOGLE=live pnpm exec vp test run apps/desktop/e2e/googleLive.e2e.ts`.
- **iOS.** Metro must start with `EXPO_PUBLIC_CALENDAR_GOOGLE=live`, the
  four `EXPO_PUBLIC_CALENDAR_GOOGLE_LIVE_*` values and
  `EXPO_PUBLIC_CALENDAR_SYNC_INTERVAL_MS=30000` (inlined at bundle
  time — CI and local only, never an EAS update). The sidecar
  `scripts/google-live-scratch.ts setup --suffix ios` sweeps, creates the
  run's calendar and list, mints a one-hour access token and exports
  them as `MAESTRO_LIVE_*` — the Maestro CLI injects every `MAESTRO_*`
  shell variable into each flow, and the refresh token never reaches
  Maestro. Maestro records every `MAESTRO_*` value, the token included, in
  each flow's `commands.json` and `maestro.log`, so a failed job's
  artifacts pass through `scripts/redact-live-reports.ts` first and the
  Maestro cache holds `~/.maestro/bin` and `lib` only. The flows
  (`e2e/live/flows/01…05`, tag `live`, outside `e2e/flows/` so the
  default suite never picks them up) run as explicit files in that
  order (`e2e/live/run.sh`); behind-the-back edits and Google-side
  checks are `runScript`s (`e2e/live/scripts/*.js`, GraalJS with `http`,
  `json`, `output`) polled through `wait-for-event*.yaml` /
  `wait-for-task.yaml`, paced by `scripts/pause.js` (a spin — GraalJS has
  no timers). Blocks are opened through `open-event.yaml`, calendar and
  list picked by their unique names through `pick-row.yaml`. Event titles
  go through `type-event-title.yaml`: it checks the exact field value and
  clears and retypes garbled XCTest input before Save or the other device's
  patch (run 44451283392 dropped the `i` in `live-…`).
  Task titles use the same exact-value check in 04, erasing from the end
  of the typed input on a retry because that field has no clear button.
  `conflict-round.yaml` retries a round whose banner a poll defused, with
  fresh titles (the same ones again change nothing on either side, so no
  412 can follow). A task chip's check reads "Complete <title>" or
  "Reopen <title>", so 04 waits for the label to prove a pull or a tap:
  a tap the app drops fails as such, not as a pull that never came.
  Maestro has no drag command, so 02 changes the event's shape through
  the all-day switch instead. A PR's own CI never runs these flows, so a
  change to a label or a picker the app shows greps `apps/ios/e2e/live/`
  too and puts the `google-live` label on the PR. Locally: `pnpm --filter @calendar/ios
  test:e2e:live` (dev client installed, Metro up with the live env;
  `SIMULATOR_UDID` picks the device).
- **Probing a semantic.** An exploratory `it.live` that logs JSON through
  `Effect.log`, run alone with `-t <name> --reporter=default` (the agent
  reporter hides a passing test's logs), then pinned as a test of what it
  found. `events.list?iCalUID=…&showDeleted=true` lists a series' master
  with every exception; calling the app's own `GoogleCalendarClient`
  shows what the queue would get (412 → `ConflictError`, 410 →
  `SyncTokenExpiredError`).
- **Leaks.** Effect redacts `authorization` headers in logged causes; the
  desktop token file lives only in the temp profile; the iOS bundle on
  the CI simulator carries the secrets inlined (never shipped).

### Desktop e2e (`pnpm test:e2e`, apps/desktop/e2e/)

The desktop property test runs with `pnpm test:bombadil` after
`pnpm --filter @calendar/desktop build`. It attaches Bombadil 0.8.0 to
the existing isolated Electron app over CDP for 45 seconds. It first
changes an existing event's title and dates, cancels and reopens it to
check the original fields. It then generates new-editor, date-change,
cancel/reopen and repeated-Save actions (2, 5 or 10 immediate clicks).
Each run must complete the existing-event cancellation and at least one
date change and save; empty exploration cannot pass. The final SQLite
check requires exactly one event per saved form, the requested dates and
times, and the unchanged seed event, including records outside the visible
week. Google writes remain queued in a profile without real tokens; native
services and the model use the harness's off/fixture settings.

The same command also runs `bombadilTasks.e2e.ts` for 45 seconds in a
separate profile. It exercises Google Tasks and the isolated Reminders
fixture: Event/Task/Reminder switches must retain title, due date and
notes; cancelling an existing task conversion or reminder edit must keep
the originals; cancelling a new draft must reopen empty. The prefix fills
the event form's title, notes and future date before switching to a to-do,
replaces title and notes on the to-do form, then edits the event date during
a kind round trip. It requires a cancellation and a saved
item in each provider before random exploration. Synchronous Save bursts
must leave exactly one task per ledger entry, with the right provider,
list and fields, and no abandoned intermediate event in SQLite. These
actions never use the Mac's real Reminders database. Task traces and
ledgers use `bombadil-tasks-<timestamp>/`; replay one with
`E2E=1 BOMBADIL=1 BOMBADIL_TASK_REPRODUCE=<directory>/trace.bin pnpm exec vp test run apps/desktop/e2e/bombadilTasks.e2e.ts`.

`bombadilRecurring.e2e.ts` runs a third 45-second exploration on a seeded
daily Google series (UTC, from two weeks before today, never ending):
it opens occurrences in the visible week with each scope a third of the
time, then edits times, moves one occurrence a day or a month, switches
scope, cancels and reopens (the form must read as it opened, on This
event), or saves in a burst. A fixed opening first cancels a full edit,
then saves one of each scope: an occurrence retimed alone, a split, a
rename of the original series (whose edited occurrence must take the new
title, as Google copies it) and a retime of the new one. The page keeps a
ledger of every save, and the spec replays it through its own model of
the documented scopes (docs/architecture.md → Recurring events): "This
event" stores one exception per slot, "All events" takes the title, and
the form's times whenever they are sent, "This and following" ends the
series the day before the cut, drops its exceptions from there and
starts a new one (at a series' first occurrence it is "All events"). It
compares every occurrence the stored rows draw (`assembleWindow`) from
the series' first day to seven weeks past today, one stored master and
one queued create per split, and one exception row per slot edited
alone. Generation stays on documented ground: a series or split never
changes the date, a moved occurrence is edited alone, and a series with
exceptions is not retimed (a new start drops them, as on Google; the
spec's model does not replay that drop yet). Ledgers and the drawn and expected lists
use `bombadil-recurring-<timestamp>/`; replay one with
`E2E=1 BOMBADIL=1 BOMBADIL_RECURRING_REPRODUCE=<directory>/trace.bin pnpm exec vp test run apps/desktop/e2e/bombadilRecurring.e2e.ts`.

For a first local run, prefetch Electron with
`pnpm --filter @calendar/desktop exec electron --version` before starting
the timed tests; a slow binary download otherwise consumes their timeout.
`caffeinate -di pnpm test:bombadil` keeps a local Mac and its display awake
for the run. The fixture-backed task scenario needs no Swift helper.

`apps/desktop/e2e-artifacts/bombadil-<timestamp>/` retains the trace (`trace.bin`, screenshots embedded),
driver log and successful editor ledger. On failure the
ordinary harness dump is retained too. Inspect a trace with
`pnpm exec bombadil browser inspect <directory>/trace.bin`; replay it against a
fresh isolated app with
`E2E=1 BOMBADIL=1 BOMBADIL_REPRODUCE=<directory>/trace.bin pnpm exec vp test run apps/desktop/e2e/bombadil.e2e.ts`.
These per-file replay commands run only the selected scenario.
Driver processes are stopped on the test's timeout or cancellation.
Bombadil's replay and shrinking are best effort; preserve a concrete
regression test for a discovered app bug. Ordinary `pnpm test:e2e` skips
this bounded exploratory run, and the unit gate does not launch Electron.
CI runs it as a separate step after the standard CDP suite in the existing
desktop job, reusing its Electron download and built app. Each exploration
is bounded to 45 seconds; the three run in sequence (about 2.5 minutes on
a local Mac), and the step has a six-minute timeout and no retry.
The job fails on a property violation or persistence mismatch. The
`bombadil-traces-<attempt>` artifact retains traces and ledgers for seven
days on passing and failing runs; failed harness dumps also remain in the
ordinary e2e diagnostics. Docs-only and iOS-only changes keep the existing
desktop-job skip behavior.

Raw CDP over Node's native WebSocket (no Playwright): the harness launches
the built Electron app with `--remote-debugging-port=0` (Chromium binds a
free port and prints it on stderr, `DevTools listening on ws://…`, which
`launchApp` reads; a port picked at random once belonged to another spec's
app, still running, and the spec drove that app) and an isolated
`CALENDAR_USERDATA` profile, seeds SQLite through the app's own
migrations/repos, drives real input events, and asserts against both the
DOM and the database. Specs run with `retry: 1`, share one app instance
per file and run in file order — later tests must tolerate earlier
tests' data (relative assertions, unique titles). The harness always
sets `CALENDAR_REMINDERS=off`, `CALENDAR_CONTACTS=off`,
`CALENDAR_APPLE_CALENDAR=off`, `CALENDAR_GEO=off`,
`CALENDAR_CAPTURE_WATCH=off`, `CALENDAR_NOTIFICATIONS=off`,
`CALENDAR_ONBOARDING=off`, `CALENDAR_ASSISTANT_MODEL=off`, `CALENDAR_PARAKEET=off`
(a spec's `parakeet: 'fixture'` keeps it in memory, its download done at once
and nothing loaded) and `CALENDAR_UPDATER=off` (no run asks GitHub for a
new version; a spec's `updater: { offer }` finds that version downloaded at
launch and Restart leaves a file in the profile, `updater.e2e.ts`) and
`CALENDAR_CAMERA=off`, points `CALENDAR_SETTINGS_FILE`,
`CALENDAR_AGENT_SOCKET` and `CALENDAR_COMMAND_DIR` (where Settings ›
Agents links the `solunivo` command) under the temp profile — HOME is
not isolated, and a run must never touch a developer's `~/.solunivo` or
`/usr/local/bin` (a spec that exports
Assistant sessions names its file in `CALENDAR_SESSIONS_EXPORT`: no save
dialog under CDP), sets
`CALENDAR_E2E_INPUT=cdp`, and passes Chromium's `--use-mock-keychain`, so
`safeStorage` (tokens, a served model's key) never touches the login
keychain: a new Electron binary used to stop the run on macOS's keychain
access dialog; `launchApp(seed, options)` opts a spec into a
fixture or a real bridge (`appleCalendar`, `camera`, `captureWatch`,
`contacts`, `geo`, `google`, `microphone`, `model`, `assistantModel`,
`modelProvider`, `onboarding`, `reminders`, `agents`, `settingsFile`,
`updater`, `window`, and `env` for anything else). Under the `google` fixture "Add
Google Account" signs in the fixture's `signIn` account (else its first)
with the scopes asked for, no browser. The `reminders` and `appleCalendar` fixtures'
writes can be held (`App.holdEventKitWrites`, a marker file under the
profile) so a spec acts while a save or delete waits for EventKit.
`microphone` stands in for the page's
`getUserMedia` with a Web Audio loop of quiet room and phrase-long
tones (`loop`: one tone by default; each open starts it from its
beginning, counted on `<html data-microphone-opens>`; Chromium's fake
audio device never opens under Electron; the stand-in ignores the
constraints, voice processing included; `dead: true` gives every sample
as zero, a microphone that opens and picks nothing up), and under
`CALENDAR_MICROPHONE=fixture` main answers the audio streamed to it:
while a tone plays, the spec's next phrase comes back word by word as
both recognisers' words (everything since the listening began), and a
reading answers the phrases said since the last one that landed,
joined, after `readMs` (a phrase given as segments, as them, each with
the other readings the spec gives it), nothing asked or installed. `camera` likewise: the
page's `getUserMedia` answers a drawn canvas stream, the camera counts as
granted with no TCC prompt (`CALENDAR_CAMERA=fixture`, else `off`: no
camera, the paste field only), and every frame reads as the spec's code
(`CALENDAR_CAMERA_CODE`); the helper's own Vision read is proven apart,
in `qrReader`.

The specs: `flows` (rendering, views, trackpad pan, editor CRUD, drag
move/resize/cancel, slot drag, recurring scopes, RSVP, visibility,
calendar color, month view, task lane and editor, the sync footer,
screen privacy in the settings window, the capture hint, the inspector
and inline editor);
`capture` (paste-to-drafts on the fixture model, a stretch of days as
one draft, the pasted text in each draft's notes; without the
Assistant's model, its notice); `handsFree` (one
click of the microphone: the first phrase's words show while it is
said, two phrases land when their words stop on one microphone open
throughout, the form brought forward does not end the dictation, a
typed title does, the next phrase keeps that title, an older step put
on show ends it too; words after a pause said before the phrase landed
join it as one turn; held, the microphone listens through a pause and
sends when let go of; Settings › Dictation reduces background noise
until it is switched off, a choice both windows read, and picks the
language and the second one, Automatic's second following the first);
`assistantView` (the editor's two views:
a phrase answered with the item as a card, a change marked with the old
value struck through, two questions asked one at a time and numbered,
one skipped, one answered as a step of its own, the
same draft and marks in the form, the grid's outline where a step moved
the draft from; stepping back and forward, the form locked and Save off
on an older step, "Use this"; one phrase is one step, typing in one
field one step; a saved event changed by phrase queues only what
differs — read off the op's `payload` against its `beforePayload` — and
nothing once back at "As saved"; what a saved event cannot hold refused
in the conversation; a save refused with the Assistant on show says why
in the footer; a saved to-do without a due day dated by "today" and by
"tomorrow", a time refused on its Google list; the switch between the
views: the form's first frame on the card's title, the pane leaving
`inert` while `data-switching` holds, no movement under emulated Reduce
Motion — `showEditorView` waits for the switch to end); `draftThread` (a phrase's draft on the grid, a
change, the step before shown and kept, Save; the pager and Remove
waiting while a kind switch asks its question; four phrases as four
steps, the changed time marked in the form, an edit by hand a step too;
a pasted mail's thread, the pager, Remove, Add all; drafts made an event
in another calendar, a task and a reminder, each shown again as it was
left with nothing asked, and Add all writing each where it was put; the
default calendar Settings › Calendar picks, stored the portable way, for
the Assistant's draft and for a new event after one saved elsewhere, and
Last used again);
`slotProposals` (a finder phrase on the fixture model against seeded
busy blocks, TZ pinned: the draft in the best slot, the chip row and
candidate blocks, a chip and a candidate moving it, a change dropping
the proposals and the step before bringing them back, a finder phrase
as a later step); `searchFilters` (the fixture model: a
sentence to a date chip with its words left in the field, Undo; Enter
routed by the words, a place and a person read, plain words opening the
top result; Clear; kind and a calendar added by hand with no turn; the
dates popover); `modelProvider` (a served model: a fake
Ollama in the spec's own process with the fixture model behind it, find
a time's sentence read over HTTP, Settings › AI Model's kind, Test and
Save, no sentence while the server lacks the model); `reminders` (seeded Apple
rows); `contacts` (seeded Google rows and the guests of seeded past
events, the one met most first); `appleCalendar` (the in-memory
EventKit, read-only viewer, moves both ways); `location` (the picker and
map over the geo fixture); `birthdays` (device-contacts fixture, chip,
detail, device-only reminder settings); `eventReminders`; `timeZones`;
`sharedCalendar` (one calendar under two accounts: each block draws,
selects and opens its own account's copy);
`crowdedDay` (a day six abreast: rails and overlapping blocks in the
week's column, a rail's head joined to its line and held at the top of
the view while the grid scrolls, moving up a row when the long event
above it has ended, plain columns in the day view, a rail opening from
its head like a block);
`settingsFile`; `settingsCode` (the Settings File card's code behind
Show Code, decoded in the spec to the seeded state; a code pasted in
"Copy from iPhone…" previewed and imported, its unknown account left to
sign in; a code pasted on the calendar or in ⌘K opening that preview,
never a capture; the setup's copy door reading the fake camera through
to the copied step; the lesson's reveal ticking it); `qrReader` (CI's
`e2e-reminders` job, which builds the helper:
`CALENDAR_E2E_HELPER=real`, the helper's Vision reading a drawn code down
to two pixels a module); `onboarding` (a fresh profile through the setup dialog
with a fixture sign-in, the card's lessons and their ticks, fold and
Hide, Settings › Getting Started; Skip's "Add your accounts" row; no
setup with an account or the switch off; the Create lesson's demo with
the Assistant's model not asked for — a manifest whose host refuses —
its two phrases answered on the real editor and the download offered,
then failed); `mirrors`; `edgeScroll` (task, event and resize drags held at the grid's edges,
the lane chip that enters without scrolling, a wheel scroll mid-drag);
`taskConvert` (Google writes left queued) and
`taskConvertGoogle` (the fake Google API, so pushes land; the rail's
subtasks nested in `position` order, dragged to reorder, nest and
un-nest — a reminder shows no drop line — and ⌘]/⌘[); `convert`;
`conflicts` (seeded parked 412s resolved through the banner, plus the
notice stack at 1024 px and 600 px); `search`; `agentGateway` (seeded
agents, the built relay against the run's socket: CLI + MCP reads, a
write, refusals, the approval dialog, Settings → Agents and its
`solunivo` command in the run's temp folder); `remindersReal`
and `appleCalendarReal` (CI-only real-EventKit siblings, `describe.skipIf`
unless `CALENDAR_E2E_REMINDERS=real` / `CALENDAR_E2E_APPLE_CALENDAR=real`);
`googleLive` (opt-in, above); `websiteShots` (the website's Mac
screenshots, `describe.skipIf` unless `SHOT_OUT` names a folder; see
distribution.md → Website); `assistantNoChange` (words that change
nothing are answered without a version, a dictated phrase's other
readings offered); `editorDiscard` (the question before an edited editor
closes); `quickAddInvitees` and `quickAddPlaces` (a phrase's guests and
places: one match taken, two asked about, a guest question answered by
a later full name, the places on one map);
`unsynced` (a queued change's diff and discard, a parked one's choice);
`seriesEditQuestion` (the question before new times for all events drop
an occurrence changed on its own; set the end time before the start: a
start at the old end is refused as typed).

Page code is a TypeScript function (`page.ts`), sent as its source with
its arguments as JSON: `cdp.evaluate(fn, ...args)` returns what it
returns (JSON, so never a DOM node), `waitUntil(fn, ...args)` and
`waitUntilRendered` poll a predicate typed to return a boolean, and
`waitForValue` polls until it returns something other than null or ''
(never a boolean, so a misread fallback is refused there too); a wait
takes `{ timeoutMs }` first when 15 s is not enough. So tsc and the lint
read it like any other code, and a `??` fallback that takes in what
follows it is a type error in a wait (`no-constant-binary-expression`
also flags `?? null === 'v'` anywhere). Its first parameter is the page
kit `$` (`el`, `all`, `has`, `count`, `text`, `value`, `button`,
`setValue`), made in the page for each call; it sees nothing of the
spec's, so a constant goes in as an argument. A source is parsed before
it is sent (vite's `parseAst`), and one that names anything but its own
bindings, JavaScript's globals and the page globals `page.ts` lists is
refused: that includes a spec constant the page has a global of the same
name for (`name`, `status`, `event`, an element id), which would read the
page's value without a word — the page's own is `window.name`. A spec-local helper
that waits is a Node function around a call (`headingIs` in
`editorDiscard`). vitest prints the source again with the types gone and
nothing lowered (`page.test.ts` holds it to that); coverage
instrumentation would add counters the page lacks, so the specs never
run under it, and a source with them is refused. `noteWhen(condition,
read, ...args)` takes two page functions. `pageFunctions.test.ts`, in
`pnpm test`, runs the same name check over every page function the e2e
code sends, followed by name to the file that declares it, and fails on
page code it cannot trace: so a spec only CI runs (the real Reminders and
Calendar, the live account, the website's shots) learns of a refused
name first. It also fails a spec that sends code of its own through
`cdp.send` (`Runtime.evaluate`, `Page.addScriptToEvaluateOnNewDocument`)
rather than a page function's `pageExpression`.

Flakiness lessons (each caused a real CI failure — keep them enforced):

- **Integer coordinates only** for `Input.dispatchMouseEvent` — the app
  drops fractional positions as the OS cursor's. `Cdp.send` rounds them.
- **`scrollIntoView` before measuring** (harness `locate`): CI runners
  land the week grid at different scroll offsets.
- **No measuring mid-slide.** The sidebar, the panel and Today slide for
  240 ms and the grid moves with them, so a point read then is off by the
  time it is clicked (a fold chip clicked right after Cancel missed).
  `locate` waits while any column carries `data-sliding`; a spec that
  reads a box itself right after a column opens or closes goes through
  `locate` first. CI's runner asks for Reduce Motion, so there the
  columns don't slide: a slide-only failure shows locally first.
- **The windows take CDP input only.** `CALENDAR_E2E_INPUT=cdp` opens
  them at the back without activating the app, ignores the OS mouse and
  drops the tracking-area enter/leave events macOS still sends;
  `Cdp.connect` turns on `Emulation.setFocusEmulationEnabled`, so the
  page acts as the focused window for input. A
  developer's keys and trackpad used to reach the test window (a Space
  opened the editor mid-drag, a moving trackpad dropped the capture).
  Consequence: `browser-window-focus` never fires in e2e, so no spec may
  count on the sync kick or the settings-file check it runs.
- **Covered test windows keep rendering.** CDP-only windows disable
  Electron's background throttling before navigation, so they draw their
  initial document before the harness attaches and emulates focus.
  `cdp.waitUntilRendered` also draws a frame (a screenshot) before each try
  to force fresh layout for rendering-dependent checks. Normal app windows
  retain Electron's default throttling.
- **Motion specs ask for motion first.** CI's macOS runner reports
  `prefers-reduced-motion: reduce`, so a spec that checks a transition
  sees the reduced path there and fails while it passes locally. Emulate
  `no-preference` before the motion and give the machine's setting back
  when the test ends, in `finally` or `onTestFinished`
  (`cdp.reducedMotion('no-preference')`, then `cdp.reducedMotion()`:
  `flows.e2e.ts`, `assistantView.e2e.ts`, `handsFree.e2e.ts`); emulate
  `reduce` to reproduce CI. A background window takes `Emulation.setEmulatedMedia`
  (reduced motion, `prefers-color-scheme`) only once it draws a frame, so
  send one `Page.captureScreenshot` after it before waiting on the media
  query or `data-theme`.
- **CI's window is 1024 px wide**; a local run opens 1280 × 800. A spec
  that clicks by geometry is checked at CI's size with the `window`
  launch option (`CALENDAR_E2E_WINDOW`). A wider `window` is clamped to
  the runner's screen, so a spec that needs more (the Today rail shows
  from 1180 px) also pins the viewport with
  `Emulation.setDeviceMetricsOverride` (`invitations.e2e.ts`); a local
  run at `window: { width: 1000 }` reproduces CI there.
- **`cdp.evaluate` cannot test the CSP.** DevTools evaluation is exempt from
  a page's eval rules, so `new Function(…)` through CDP succeeds under a
  policy that forbids it. Probe with an injected inline `<script>` that
  sets a flag (`flows.e2e.ts` › "runs the built renderer under the content
  security policy").
- **Run e2e on a quiet machine, one run at a time.** The drag tests fail
  in a different place each run while the Mac builds (another app copy
  included), boots a simulator or runs Maestro, and a run started while
  an earlier one's last retry was still going failed every test: wait for
  the previous run's exit. A "(retry x1)" failure lists both attempts and
  the first may be listed second: read every error, and check whether
  attempt 1 changed the state the retry then failed on.
- **Each Assistant view test owns its seeded profile.** A retry after
  Save must open the original event again, not the time the failed
  attempt already stored. Resetting only the panel or today's week does
  not undo a write. Bound diagnostic capture so a stalled renderer cannot
  prevent teardown; put the retry number before the name so the harness's
  filename truncation keeps it.
- **Never read editor state off `body.textContent`**: the sync footer's
  pending-op labels hold strings like "Edit task". Locate by testid.
- **Seed order is not what a spec expects.** Capture drafts come in date
  order with all-day items first, not in paste order; calendars sort by
  name, so a second seeded calendar sorts after "Work" or the first
  test's default calendar moves.
- **Task folds make a spec date-dependent**: one that makes a second task
  overdue or undated folds both, and later `all-day-task-…` or
  `[data-overdue]` lookups fail. On Sundays, drop onto today's lane.
- **Off the grid is three weeks away**: the grid keeps two days past the
  visible week in the DOM (`PAN_BUFFER_DAYS`), drafts included, so a
  spec proving a draft left the grid pans three weeks.
- **CDP cannot press a native menu's accelerator.** Check a menu item by
  hand through the main process's inspector (`--inspect`, then
  `Menu.getApplicationMenu()` … `.click()`).
- **Tab through CDP** is `Input.dispatchKeyEvent` with `rawKeyDown`
  (`cdp.pressTab`). A Chromium date input takes four Tab stops (month,
  day, year, picker) with `activeElement` unchanged, so a focus trap
  built on keydown breaks it; `FocusTrap`'s guard elements do not.
- **Probe with a scratch spec.** A throwaway `apps/desktop/e2e/_probe.e2e.ts`
  (it must match `*.e2e.ts`) can drive `launchApp` with seeds, agents and a
  settings file; move it out before `pnpm check` and never commit it.
- **Weekday-agnostic seeding**: recurring seeds start `today − 3 days` and
  expectations derive from the first _visible_ instance.
- **A test that opens today's seeds after a draft on another day clicks
  `today` first.** The grid shows the focused draft's day and stays there
  once the editor closes, saved or not, so on a Sunday a draft on `+1`
  leaves it on next week, where nothing seeded for today is on show.
  This applies when tests share an app; Assistant view tests instead
  start a fresh seeded app for every attempt.
- **Teardown**: await the Electron process `exit` (with timeout) before
  deleting the temp profile, and `rmSync` with retries.
- **Fire-and-forget UI mutations can silently drop**: poll for the effect
  and re-click after ~3s of no movement; assert relative change
  (`< before`), not exact counts.
- **A view shows the data, not a snapshot of it.** A click right after a
  write can open the inspector before the grid's refresh lands; the
  inspector follows its event, so no test waits for the refresh.
  Reproduce such races with the renderer throttled
  (`Emulation.setCPUThrottlingRate`, 6× or 12×) and never commit the
  throttle.
- **A step that keeps the kind is in the form the moment it shows.** A
  spec reads the form right after `waitUntil` on `step-position`, never
  waits for the form. A turn that switches the kind is the exception:
  the form follows once the switch settles (`applying`), so a spec waits
  for the field it reads. An `evaluate` sees the page only after a task
  boundary, which on a fast host hides a form one task behind;
  `cdp.noteWhen(condition, read)` reads in the microtask after the
  change that made `condition` true and catches it on any host (#329).
- **Measure layout only once the last write is drawn.** SQLite has a
  reminder's move before the all-day lane redraws it, and the lane's
  height moves the grid below it; a test whose successor measures
  geometry waits for its own result on screen.
- **A retry starts where its failed attempt stopped**: same app, no
  `beforeAll`. A test that takes the grid as it finds it gets a known
  offset in `beforeEach`, and a failure lets go of a held drag (Escape,
  then the button) before the retry, or its edge scroll moves the grid on
  (`edgeScroll.e2e.ts`).
- React inputs need the native value setter + `input`/`change` event
  dispatch; `<select>` likewise. The invitee combobox is driven through
  `input[aria-label="Invitees"]`, synthetic `keydown` for ArrowDown /
  Enter, `[role="option"]` rows and `[data-invitee]` chips.
- **Open items through the harness, locate by testid.** A grid click
  opens the inspector, not the editor: `cdp.openInspector(selector)` and
  `cdp.openEditor(selector)` (… → `inspector-edit` → `editor-title` reads
  "Edit event"); tasks and slots open the editor directly. The editor
  has two views, both mounted: a new item from "+ New", ⌘N or ⌘K opens
  on the Assistant where a model answers (the form where none does), so
  a spec that works the form says so first — `cdp.showEditorView('form')`
  — and one that talks to the Assistant uses `cdp.say(phrase)` (typed
  into `quick-add-input`, sent with Return; `model: 'fixture'`). A
  form field can be read wherever the draft is; `locate` and
  `clickTestId` only find what is on show. Stable hooks:
  `toolbar-title`, `view-day/week/month`, `nav-prev/next`, `today`,
  `editor-view-assistant/form` (the root's `data-view`),
  `quick-add-input` / `quick-add-mic` / `quick-add-status`,
  `quick-add-mic-stop` (the stop square, only while a click stops) and
  `quick-add-mic-halo` (the ring nearest the button, only while it
  listens; its `transform` is the level, `data-sound="none"` once no
  sound arrives; `ask-mic-…` in the Ask panel),
  `assistant-said`, `assistant-version` + `assistant-restore`,
  `assistant-card` with `assistant-card-title`,
  `assistant-card-container` (the calendar or list it goes to) and
  `assistant-card-<field>`, `assistant-changed`, `assistant-undo`,
  `assistant-edit`, `step-back` / `step-position` / `step-forward`,
  `step-preview` with `step-name` and `step-use`, `[data-marked]` on a
  form field the step on show changed, `draft-block` / `slot-candidate` /
  `draft-was` on the grid, `find-time` and its
  `find-time-window/bounds/days/duration-*`, `find-time-search`,
  `find-time-slot-<n>` (the event form's finder), `mode-event/task/reminder` (a
  kind with nowhere to go is not rendered), `task-due-none` / `task-due-date` / `task-due-time` (the task forms' Due mode; `task-no-due-date` under None),
  `sidebar`, `sync-footer`, `panel` (`data-panel-kind`: search, inspector,
  editors and lessons, absent while closed), `today-panel`
  (`data-panel-kind="rail"`, `panel-toggle` shows it), `inspector`,
  `editor`, `editor-notes`, `task-done`, `panel-task-<id>`,
  `week-scroller`, `week-grid`, `today-header`, `now-line`,
  `all-day-lane`, `month-grid`, and for search `search-toggle`,
  `search-input`, `search-results` (`aria-busy` "false" once the results
  answer the field's text), `search-group-upcoming|past|tasks`,
  `[data-search-result]` rows with `search-title` / `search-when` /
  `search-repeats`, `search-hint`, `search-empty`, the filters
  `search-chips`, `search-chip-<field>[-<key>]` with `search-chip-remove`,
  `search-add-filter` → `search-add-<field>` → `search-filter-*`,
  `search-clear`, the field's `search-token`s, its `search-suggestion`
  rows and the `search-ask` row, `search-near` (a word read as a near
  spelling), `search-more`; Ask's `ask-panel`, `ask-input` / `ask-send`,
  `ask-turn` with `ask-sentence` / `ask-looked-for` (or `ask-nothing`,
  `ask-failed`, or `ask-acted` with `data-act` for words that plan another
  or change what was found), `ask-pending`, `ask-back`, `ask-close`;
  `inspector-back`. A
  block's calendar color is its `data-color` attribute — never assert a
  computed color, the tint is theme-dependent — and Tailwind classes are
  not selectors. `[title^="…"]` matches grid blocks and chips only;
  completion is `[data-done]`, a block opened from a result
  `[data-selected]`. The settings window is a second CDP target
  (`app.openSettings(pane)` / `app.closeSettings()`).

### CI (.github/workflows/)

`ci.yml` on pushes to main and PRs; a `changes` job classifies the diff
(`desktop` / `ios` flags; docs-only skips every macOS job, `apps/ios/`
alone skips the desktop jobs, `apps/desktop/` or `packages/agent/` alone
skips the iOS shards) and the jobs carry `if:` guards — not
`paths-ignore`, which would leave required checks unreported. The macOS jobs wait for the gate, prefetch the
Electron binary (`electron --version`) and run spec files sequentially.

- `gate` (ubuntu, reusable `gate.yml`, also called by `ios.yml`): check +
  knip + typecheck + unit tests. The check is "Gate / Lint, typecheck, unit tests".
- `e2e` (macos-15): desktop build → `pnpm test:e2e` →
  `pnpm test:bombadil` (six-minute step; traces retained for seven days
  on passing and failing runs).
- `e2e-reminders` (xcode-27, GitHub's macOS 27 image: the helper is built
  for macOS 27 and runs only there): the **real** EventKit path on the
  desktop. Builds the helper, seeds the runner's per-user TCC database
  (`apps/desktop/e2e/ci/grant-reminders-tcc.sh`, Reminders and
  Calendars; named columns, every plausible client identity, each
  `sqlite3` call waiting up to 30 s on a lock tccd holds; the database
  is `~/Library/Application Support/com.apple.TCC/TCC.db` up to macOS 26
  and, from macOS 27, the same relative path inside tccd's protected
  system container under `/private/var/containers/Data/ProtectedSystem`,
  resolved by `tcc-user-db.sh`), then
  `probe-helper-access.sh` requires `reminders.status` = fullAccess
  before `remindersReal` and `appleCalendarReal` run. The seed is not an
  Apple-supported interface: when a new runner image breaks it the job
  is red with tccd's own rows in the output — adjust the seed, never
  make the probe optional. Locally:
  `CALENDAR_E2E_REMINDERS=real E2E=1 pnpm exec vp test run apps/desktop/e2e/remindersReal.e2e.ts`
  (creates and deletes reminders in _your_ database). Before pushing a new
  step in `remindersReal` or `appleCalendarReal`, run its call sequence
  once against the package's fake bridge in a scratch test
  (`makeFakeAppleCalendarClient().bridge`, `makeFakeRemindersClient`), with
  errors formatted as the spec's `callHelper` formats them (`helper
  <method>: <message>`: the client reads `notFound:` off the start of the
  message, and that prefix once hid it), then delete the file and say in
  the PR that this stood in for a local run. It checks the spec's
  plumbing, not EventKit.
- `ios-e2e-shards` (xcode-27 with Xcode 27.2 through `DEVELOPER_DIR`:
  iOS 27.2 on an iPhone 18 Pro, which `prepare-simulator.sh boot` picks by
  name on the selected Xcode's runtime; two shards; the required check
  `ios-e2e` passes when the shards passed or were skipped): Maestro against an
  **EAS** build with the commit's JS embedded — no Metro, no dev
  launcher. `apps/ios/e2e/ci/fetch-eas-build.sh` looks up the
  `e2e-simulator` build for the commit's native fingerprint, requests one
  only if none exists (shard 1 only; shard 2 waits), and caches the
  extracted `.app` under `ios-e2e-app-<hash>`; `repack-app.sh` bundles
  the commit's JS (`@expo/repack-app --js-bundle-only`) into a copy,
  switches expo-updates off in its `Expo.plist` and re-signs it ad hoc;
  `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture`, `…_MODEL=fixture` and
  `…_GEO=off` (no MapKit lookups, so the editor draws no live map — flow
  22's "Room 4" once took a 16 s hierarchy read with the map up) are
  inlined at that step. With `E2E_REPACK=1` the repack reads expo-updates as
  off and skips the `app.manifest` it would bundle a second time for.
  `prepare-simulator.sh boot` runs right after checkout: a runner's
  first boot spends minutes in data migration and slows whatever runs
  beside it. Beside the setup it costs minutes of pnpm setup; started
  after the repack instead (#420), the setup ran in seconds but
  Maestro's restore, the driver's start and the permissions flow took
  the loss, and the job reached its first flow no sooner. Then
  `prepare-simulator.sh install` waits for the boot, installs, pre-grants
  Reminders, Calendars and Contacts with `simctl privacy grant`,
  switches expo-dev-menu's floating button off, turns the keyboard's
  predictions and autocorrect off, and boots `apsd` out (a runner's
  simulator cannot activate push, so apsd reconnects in a loop and logs
  ~200k lines a minute). The whole job runs under
  `APP_VARIANT=development`. `shard-flows.mjs` splits every `ci` flow by
  position in the sorted file list (a new flow needs no registration);
  shard 1 first runs the permissions flow in its own Maestro invocation,
  since Maestro ignores `config.yaml` execution order. Both invocations
  go through `run-flows.ts`. When the XCTest driver dies mid-run (run
  38466668240: the app's main thread stuck in UIKit's keyboard queue),
  Maestro latches the device as unreachable and every later flow fails
  within seconds; the wrapper reads the JUnit report and the run's
  `maestro.log` (`maestroRetry.ts`) and runs the flows lost that way once
  more in a fresh invocation on an erased simulator (`prepare-simulator.sh
  reset $E2E_APP`: the interrupted flow's half-made changes, in the app's
  data or the device's EventKit, would fail its own first check), with a
  warning annotation and a step-summary line naming the command the driver
  died on and whether XCTest found the app's main thread busy. A flow that
  failed on its own (an assertion, an element not found, anything but
  `DeviceUnreachableException`) fails the job without a retry, even beside
  a dead driver, and so does a second death. One narrow exception: Maestro
  2.12 can report a launch's transport loss as `Unknown error` in JUnit
  (run 44530502462). Its own `commands.json` must show the failed launch
  and any failed subflow wrappers all naming `Device became unreachable
  while processing terminateApp`, with only configuration/variable setup
  completed before it. Any other app command, failure, missing evidence
  or colliding debug folder blocks that recovery. The same one retry on
  an erased simulator applies. A driver that never starts
  gets the same single retry for every flow of the invocation: Maestro
  gives up on its runner while opening the session, before any flow, and
  writes no report (runs 39144942743: XCTest timed out waiting for
  accessibility; 39668426261: the runner answered at 132 s). Only
  Maestro's console shows that (`IOSDriverTimeoutException` with a stack
  through `MaestroSessionManager.createMaestro`), so the wrapper copies what
  Maestro prints to `console.log` while streaming it; a missing report
  for any other reason still fails. The job also gives the runner 240 s
  instead of 120 (`MAESTRO_DRIVER_STARTUP_TIMEOUT`). A failed flow whose
  every screenshot (`<flow name>/screenshots/`) is solid black, all pixel
  colors 0, gets the same single retry on an erased simulator: the
  simulator stopped drawing while the app stayed alive (run 40958072782);
  a dark-mode screen never counts (status bar, #19171d background). So
  does a failed flow whose last touch the simulator dropped: in its
  `logs/device-simulator.log`, after the last `Recap event action
  playback initiated` (XCTest starting a tap, swipe or typing), backboardd
  logged `didn't see a previous touch down … skipping event` and no lift
  (`contact N presence: none`). It had handled the down and skipped the
  rest, so the app got a down and a cancel and never a press (run
  40265233306, flow 04, after `*** unknown digitizer`). A flow that tapped,
  swiped or typed again after a drop does not count (a launch or an opened
  link plays no input, so it is not seen). Each attempt's
  report, console output and logs are in `~/.maestro/tests/<label>-<n>`
  (`--debug-output`, flattened: otherwise the run's log lands in a hidden
  folder the artifact upload skips). A failed shard's artifact carries
  those reports, any crash report and the app's `calendar.db` as the shard
  left it (`e2e-app-state/`). To reproduce a CI run locally (the same EAS
  build, the commit's JS, a fresh simulator, `run-flows.ts` per shard),
  follow the `ios-simulator` skill (`.agents/skills/ios-simulator/`);
  `pkill -9 -f maestro-driver-iosUITests-Runner` while a flow types
  exercises the retry (run 38561991886 proved it on a runner; stopping the
  app with SIGSTOP does not latch the driver). A change to the retry
  logic is dry-run first: `run-flows.ts` with a fake `maestro` and
  `xcrun` on PATH and HOME in a scratch folder, its first attempt
  replaying a real diagnostics artifact.
- `package-smoke` (xcode-27, PRs only): unsigned `package:app`,
  packaged-contents assertions, `pnpm brand:check`, `solunivo-cli
  --version`.
- `desktop-build` (xcode-27, main and manual runs): signed + notarized
  arm64 zips incl. the Swift helper, one per variant the `changes` job
  lists (Beta on every desktop push, production on a version bump) — the
  helper needs the macOS 27 SDK, which only the xcode-27 image (macOS 27,
  Xcode 27) has. `desktop-release` (ubuntu, main only) publishes them as
  the GitHub releases the apps update from. See docs/distribution.md.
- `ios.yml` (main + PRs): fingerprint-gated — TestFlight build when the
  native fingerprint changed, otherwise `eas update`; PRs get a `pr-<n>`
  preview channel.
- `google-live.yml` (nightly-if-changed, `workflow_dispatch`, the
  `google-live` PR label): `live-node` (ubuntu, `GOOGLE_LIVE=1`),
  `live-desktop` (macos-15, the one spec) and `live-ios` (xcode-27 and
  Xcode 27.2, as `ios-e2e-shards`: the dev client with Metro — the `development-simulator` profile fetched by
  fingerprint, the bootstrap flow — plus the sidecar's setup/teardown
  around the five flows). Its three Maestro invocations (bootstrap,
  permissions, live flows) go through `run-flows.ts` with the same 240 s
  runner wait as `ios-e2e`, but without `E2E_APP`: a rerun starts on the
  same simulator, dev client and scratch calendar, from each flow's own
  launch. A live flow cut short left items on Google under the run's
  titles, so the second run gives them titles of their own:
  `MAESTRO_LIVE_RUN_TAG` gains `-r2` (`runEnvironment` in
  `maestroRetry.ts`), and the step summary names the tag.
- `pr-complete.yml` (PRs, ubuntu): `PR complete` fails a ready PR whose
  body owes something or is not in the shape Nik reads: a review stage,
  a listed finding without its outcome or left unfixed without its entry
  after the decisions, the steps to try it, a screenshot, its
  `docs/decisions.md` record, a long opening, an open Tests list
  (`scripts/prComplete.ts` has all of it); drafts pass unchecked. It is a
  commit status on the PR's head, which the `Post PR complete` job sets
  and then passes: GitHub counts every check run on a commit, so a job
  that failed before the body was fixed, or one cancelled by the next
  event, kept the PR red after a later run passed (#347, #352). A status
  replaces the one before it under the same name, so nothing cancels a
  run; each reads the PR again after posting and checks and posts again
  if it changed meanwhile, so a stalled run's older verdict can't be the
  last to land. A red `Post PR complete` is the run itself breaking (the API), not
  the body: rerun it. A fork's PR is the exception: its read-only token
  can't set a status, so there the job's own result is the verdict.
- Log lines may stringify effect causes containing HTTP requests; effect
  redacts auth headers, so tokens cannot leak into CI logs this way.

Reading a red macOS job (rerun before touching code when the signature
matches one of these):

- **Rerun only what failed, once the run has ended**: `gh run rerun <run>
  --failed` (GitHub refuses it, and `--job`, while any job of the run is
  still going). A token without Actions write gets "Resource not
  accessible by personal access token": ask Nik to rerun it from the
  run's page, since a push reruns every job. "iOS e2e (Maestro, real
  Reminders)" only reports the
  shards' result and fails within seconds whenever one did: read the
  shard. macOS minutes bill at ten times Linux's and are limited, so
  reproduce first and batch fixes per push.
- **Not a test at all**: jobs that never start, with an annotation about
  the spending limit ("recent account payments have failed or your
  spending limit needs to be increased"), "The job was not acquired by
  Runner …" or a "capacity constraints … macOS arm64" notice — rerun
  later. A shard cancelled at its 60-minute cap ran out of time and
  uploads no diagnostics (the upload runs on `failure()`): compare its
  per-step and per-flow times (`[Passed] … (Xm Ys)` in `gh run view --job
  <id> --log`) with a green main run before calling the runner slow,
  since a change that slows every launch looks the same (the `.ts` app
  config did).
- **Where to look**: `gh run download <run>` fetches a failed shard's
  `ios-e2e-diagnostics-shard<n>-<attempt>`: per attempt
  (`~/.maestro/tests/<label>-<n>/`) each flow's `commands.json`,
  `screen-hierarchy/step-*.json`, `screenshots/` (the failed check's
  `step-*-assertCondition-*.png` first: a garbled typed title shows
  there), `logs/device-simulator.log` and `device-xctest.log`, plus the
  run's `maestro.log` (every flow's commands with times, passing ones
  too, so CI's real condition costs can be read off it instead of
  guessed from a local run) and `console.log`; then crash reports and
  `e2e-app-state/calendar.db`. The job summary's "Maestro retry" line
  names anything rerun and why. Did the display die? Count
  `SolunivoDev[<pid>].*EventDispatch` lines per pid in each flow's
  `logs/device-simulator.log`: none for the flow's pid means the screen
  never drew (the next flow's new pid logs hundreds). To line the app's
  requests up with its polls, the same log's CFNetwork summaries mark a
  write with "body S n", and a 204 is a DELETE.
- **Driver lag (iOS)**: "No visible element found" or "… is visible"
  false while the failure screenshot and the step's hierarchy JSON show
  the element in place. The first XCTest hierarchy snapshot after a tap
  took 10–16 s (`device-xctest.log`: `[Start]` to `[Done] View hierarchy
  snapshot`; a flow's median is ~0.4 s) and used up the wait. Rerun.
- **A lost tap without the dropped-touch signature (iOS)**: a tap right
  after typing or right after a launch does not register — the view menu
  just after launch (`common/switch-view.yaml`, now retried),
  Done leaving the Settings root up (04a), Cancel leaving "New Task" open
  (09). `run-flows.ts` says "no
  retry". Rerun; if one recurs, prove that tap by its effect in a `retry`
  block, as `switch-view.yaml` does.
- **Flow 12's all-day switch stays off (iOS)**: the event saves as a timed
  9–10 block and `all-day-event-chip` is not visible. Of the three whose
  logs were read, run 44030872709 was the stale SwiftUI frame (iOS e2e →
  the `<switchTestID>-host` bullet): its `Tapping on element …
  event-all-day` bounds sat at `[309,301]`, not `[309,277]`. Runs
  43742090851 and 43964581567 aimed at the switch's centre: the touch
  reached the app, and the app's
  `invalid mode 'kCFRunLoopCommonModes'` line that follows a toggle
  ~0.1 s later in `device-simulator.log` never came. Not reproduced on
  iOS 27.2. The flow now aims at the host and taps again while the
  switch reads off; a red flow 12 at `checked: true` after three taps
  is new.
- **`simctl openurl` timed out (iOS)**: an `openLink` fails with
  `NSPOSIXErrorDomain code=60` (the bootstrap's, flow 27's second one).
  Not retried; rerun.
- **System UI is slow or absent (iOS)**: the share sheet's "Save to
  Files" and the document picker's "Browse" get 30 s (a picker that came
  up blank was still loading); `04a`'s system Reminders prompt sometimes
  never shows ("Connecting Reminders…" with no alert) or its "Don’t
  Allow" tap hangs ~80 s. Rerun.
- **An answer just past its wait (iOS)**: the element is in the failure
  hierarchy, so late, not missing — flow 21's "Up to date" and
  `mirror-preview`, flow 19's zone row 5 s after the pick, the onboarding
  flow's `lesson-banner`, flow 09's "Reopen reminder …" after the editor's
  completion box (run 44036785186: 45 hierarchy reads of ~0.2 s in the
  10 s wait, none with it). Raise that step's timeout when one recurs (21's
  "Up to date" went to 60 s).
- **A typed title keeps its first letter and loses the next few (iOS)**:
  flow 09's "Solunivo e2e reminder to delete" saved as "So e2e …" and
  "Svo e2e …", flow 17's "Solunivo e2e convert" as "S2e convert" (runs
  44403894983, 44525665276, 44507168863), and the wait on the title's
  row failed. Maestro types the first letter, then the rest ~0.75 s later.
  In those flows the field's keyboard was still connecting to its
  out-of-process half when the rest came (first key 0.7 s from XCTest to
  the field, 50–400 ms in other flows): the app's keyboard took the first
  few keys (`Keyboard receives keyEvent` in `device-simulator.log`) but
  inserted them only once InputUI made the app its `active input
  destination`, all in one burst, then sent `textAccepted`, and the word
  was back to the one letter the keyboard had known. Every key was
  inserted and none deleted by a key. Not reproduced on a Mac, even
  under full CPU load. A title or address a later step matches goes
  through `common/type-text.yaml`, which retypes until it holds the text.
- **A swipe that neither pages nor reveals (iOS)**: flow 02's day swipe
  back and its task-row swipe right after an outdent; flow 19's swipe on
  Honolulu's row 2.5 s after Kolkata's removal (run 44045469311, shard 1,
  attempt 1), whose Remove tap then pressed the shut row. Both rows are a
  `ReanimatedSwipeable` around Gesture Handler's `Pressable`, a native
  button. XCTest plays a `swipe` as a touch-down, the whole move within
  0.1 s, a hold and a lift at 0.5 s (testmanagerd's "Synthesizing event"
  record lists the path). In the flow's `logs/device-simulator.log` the
  app's `Description: send control actions` / `send gesture actions`
  lines, one per touch event, tell three cases apart:
  - a swipe that opened: three or four control actions (the row's button
    tracking), then gesture actions on every event (the pan took over);
  - flow 19's miss: control actions on all ~31 events and no gesture
    action before the lift. The finger moved and reached the button, and
    no recognizer began, the same as a row whose pan is switched off
    (`enabled={false}`);
  - a touch that never moved: `shouldSend: 0` after the down and no
    control actions.

  So the app's pan missed a real drag: not a lost touch. Nor the
  re-render or a busy JS thread: locally (CI's build repacked) 102
  swipes right after a removal opened, 62 on iOS 27.2 and 40 runs of
  flow 19 on iOS 26.5, CI's runtime. Each took the pan after three or
  four button events, also with the JS thread held 3 s across the swipe
  and with the save landing anywhere from 0.8 s before to 0.8 s after
  the touch-down. Not reproduced; rerun. If it recurs, read its log the
  same way, and ask Nik before a retry in the flow: it would hide the
  app's miss.

- **A fixture event sits on the day of an earlier launch (iOS)**: flow
  24 failed with `No visible element found: "Kolkata series.*"` in a
  shard that ran across 00:00 UTC, the runner's midnight (runs
  46995414077 and 47230224112, shard 2 both times: its first launches
  before midnight, flow 24 eight minutes after it; `run-flows.ts` says
  "no retry"). The series repeats weekly from the day its fixture is
  built on, and the database kept the events of the shard's first launch,
  on the weekday before: the next launch's fake read the stored sync
  token as its own and sent nothing, while tasks and contacts came again
  at every launch and followed the day. Fixed in #399: every launch pulls
  its fixture's events too (The fake Google server), so a rerun is no
  longer the answer. If a dated fixture event is missing again, the shard's
  `calendar.db` says which launch its row is from (`select
  datetime(start_utc / 1000, 'unixepoch') from events where id =
  'fixture-kolkata'`: three weeks before the launch's day, at noon on
  the device).

- **`appleCalendarReal` › "shows an event created outside the app…"**
  times out in `locate('[title^="Solunivo ci event"]')` (or `waitUntil`), and
  the retry then fails `expected 'Solunivo ci event' to be 'Solunivo ci
  event edited'`: the view never repainted after the helper's
  `EKEventStoreChanged`. Open; rerun. Hardening belongs in that repaint.
- **A reopened task shows its old due date** (`flows` › "takes a due day
  away again"; the database and the queued op already say `due: null`):
  the rail keeps its previous list while it refetches, and the editor
  seeds once from that row. An app race, not reproduced locally; rerun.
- **`googleLive` › "drags the block an hour later…"** fails with `Cannot
  read properties of undefined (reading 'startUtc')`: the spec's direct
  SQLite read missed the row the previous test edited, likely during the
  10 s sync pass between them. Rerun the job.

### iOS e2e (Maestro, apps/ios/e2e/)

Text/testID-based flows under `flows/` (no `|` in a flow's name: the
artifact upload refuses the path), one per area rather than one per
check: each flow costs a launch and its setup, and the CI shards are
billed macOS minutes, so a new check joins the flow that already reaches
its screen. Flows carry `tags`: the ones CI shards are `ci`;
`00-devclient-bootstrap` (`ci-bootstrap`, the live job's dev-client
launch) and `04a-device-permissions` (`ci-permissions`) run as their own
steps and `pnpm test:e2e:ios` excludes them; `14-location` and
`30-place-map` have no tag (real MapKit needs the network) and run only
locally. Maestro runs a
directory's flows in a non-deterministic order, so every flow must be
independent of what ran before, the day it ran on included: the flows
share one `calendar.db`, a CI shard that starts before midnight ends on
the next day, and a local database can be weeks old. The fixture dates
its items from the launch's day (the task due today, the series on
today's weekday, the birthday a week out) and every launch pulls them
again (The fake Google server), so a flow finds them on its own today.
Locally the flows run against the dev
client and Metro (`pnpm --filter @calendar/ios start`); the Google halves
are no-ops unless Metro was started with
`EXPO_PUBLIC_CALENDAR_GOOGLE=fixture`, and Metro needs
`EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off` as CI's bundle has it (else the
fixture's task due today is scheduled and iOS asks for notification
permission over whatever flow runs next) and
`EXPO_PUBLIC_CALENDAR_ONBOARDING=off` likewise (else the
Getting started card sits over the calendar the flows tap; flows 26,
27 and 28 turn onboarding on for their own launch through the
`onboarding-fixture` link, under the fixture model — 28 with
`?assistant=absent`, so the Create lesson runs its demo — and since the
simulator has no camera, 27 hands the setup's copy door the Mac's
settings code through the `capture-fixture` link, as a share would),
and the Reminders flows (09, 17)
are no-ops until the simulator has a connected list — on CI, keyed on
the fixture account (`fixture@solunivo.test`, list "Mock Tasks", calendar
"Mock Calendar"), they connect Reminders themselves, write through real
EventKit and remove the account again. The fixture also lists a second,
signed-out account (`imported@example.com`, no token, never synced):
its row makes the Settings root scroll, as it does for anyone with two
accounts — Back to such a root once froze iOS 26 (flow 21; see
decisions.md, "No large title in iOS Settings").

Running the flows locally (`pnpm test:e2e:ios`) needs the installed dev
client (`pnpm --filter @calendar/ios ios`, or the EAS simulator build —
`distribution.md`), Metro (`pnpm --filter @calendar/ios start`) and the
Maestro CLI at the version CI pins (`MAESTRO_VERSION` in
`.github/workflows/ci.yml`), installed from its release zip as CI's
"Install Maestro" step does (Homebrew's tap installs the latest release
instead). Maestro needs a JDK 17 or later on PATH or in `JAVA_HOME`;
Apple's `/usr/bin/java` stub is not one (with Homebrew,
`brew install openjdk`, then `JAVA_HOME=$(brew --prefix openjdk)`). To
match CI's bundle, start Metro with `EXPO_PUBLIC_CALENDAR_GOOGLE=fixture
EXPO_PUBLIC_CALENDAR_MODEL=fixture EXPO_PUBLIC_CALENDAR_ONBOARDING=off
EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off`. The other bundle switches:
`EXPO_PUBLIC_CALENDAR_GEO=off` (on in CI) keeps MapKit's network out,
and only the local `14-location` and `30-place-map` flows use the real
one; a bundle on the
fixture model leaves Parakeet out unless
`EXPO_PUBLIC_CALENDAR_PARAKEET=fixture`; the live bundle sets
`EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off` too, since its flows create
real tasks. Flows and `simctl` grants name the dev variant's id,
`com.solunivo.app.dev`. Step-by-step
simulator work (CI's job run locally, a clean app state, a race hunt, a
recording) is the `ios-simulator` skill; the React Native and Metro
behaviour behind odd failures (a tap eaten after a row removal, stale JS
after an edit) is in `platform-notes.md`.

Those halves and the Assistant's read outcome branch on a script flag: the
branch that ran sets `output.…`, and the other one is keyed on it
(`when: true: ${…}` answers at once). A condition gets up to 7 s to come
true (see the selector gotchas), so a "sheet still open?" check after a
save (`visible:` on a sheet that is gone) paid that on every CI run. A
loop that retypes or dismisses something is a `retry` block instead,
proven by an `extendedWaitUntil` on its effect (20's share sheet and
picker, 22's stacked URL alerts gone) or an `assertTrue` on it. Its
action sits behind a guard that is true at once on the first pass (20:
the sheet is still up) or a flag that skips it there (`type-text.yaml`
retypes and 22 taps Cancel only on a retry). A typed field is proven by
its value, read with `copyTextFrom` and compared as a string
(`type-text.yaml`, `apply-quick-add.yaml`), so text with regex
metacharacters in it (the phrases' `|`) needs no escaping; the search
subflows prove theirs by the result each brings.

Shared subflows (`common/`): `launch.yaml` (every flow starts with it:
launch, recover the dev client if it fell back to the launcher, wait for
the header's `today` to sit below the status bar's clock — SafeAreaView
applies the top inset a beat, seconds after a fresh bundle load, after
the first paint, so an earlier tap lands in the status bar),
`open-new-item.yaml` (the "+" → the editor on a new item, re-tapping
while the sheet is missing), `open-new-event.yaml` (that, then on to the
form: a new event opens on the Assistant where a model answers and on
the form where none does, each view shows the way to the other only
once the availability check is back — `editor-view-form` in the
Assistant's bar, `editor-view-assistant` over the form — so the subflow
waits for either and taps the one to the form, then waits for the
switch's motion to end: a tap taken while the form rises lands where a
field was; flows 06 and 22 wait the same way after their flips),
`open-event-editor.yaml`
(Edit on an event detail sheet), `open-task-editor.yaml`
(Edit on a task or reminder detail sheet, after asserting no form is open), `switch-view.yaml` (the header's menu, `VIEW`;
done once the button reads "View: `VIEW`"),
`switch-to-task.yaml`, `open-settings.yaml` (waits for `settings-root`),
`open-settings-page.yaml` (`PAGE`: `device`, `time-zones`,
`notifications`, `getting-started`, `file`, `advanced`, `mirrors`,
`unsynced`; rows `settings-row-<page>`, pages
`settings-page-<page>`), `close-settings.yaml` (`BackButton` until the
root shows, then Done), `search-time-zone.yaml` (`QUERY` erased and
typed into the time-zone picker's search until the zone `OPTION` shows), `search-for.yaml` (`QUERY` typed into the Search
tab's system field until `RESULT` shows; a suggestion row is
`search-suggestion`, the Ask row `search-ask`, and a token's × is
"Remove <label>"),
`type-text.yaml` (`TEXT` typed into the focused field `FIELD` and typed
again until its value is exactly that: every title or address a
later step matches), `apply-quick-add.yaml` (`PHRASE` to the Assistant: "Type"
(`quick-add-type`) swaps its bar for the field, the phrase is typed
until the field holds exactly that, then sent, `quick-add-apply`; a
phrase taken puts the bar back), `dismiss-keyboard.yaml` (`LABEL`: two
taps on a plain label resign the focused field; on the iOS 27 simulator
the first only brings back a keyboard XCTest's typing hid),
`confirm-open.yaml` and `await-shell.yaml` (the bootstrap flow's URL
alert and shell wait).

The subflows keep conditions off their common path the same way (the
7 s rule is under the selector gotchas): a re-tap is a `retry` block, the
tap behind a guard that is true while it is still needed (~0.5 s, and a
sheet that came up late takes no second tap), then an
`extendedWaitUntil` on its effect. `await-shell.yaml` runs its recovery
guards only when the shell is not what showed (a script flag), and
`search-for.yaml` reads the field with `copyTextFrom` (its text is the
placeholder while it is empty).

Selector gotchas (each caused a real failure):

- `confirm-open.yaml` cancels every "Cancel" on screen to clear stacked
  URL alerts; a flow whose link opens something with its own Cancel (the
  editor, flow 22; the import preview's alert, flow 27) confirms the
  alert inline and cancels only while an "Open" is still up.
- The editor is a page sheet at full height; nothing behind it is in
  reach. Its form scrolls like any other, with the steps and the
  Assistant pill floating over its bottom corners. Maestro counts a
  control under a pill as visible and would tap the pill, which flips
  the editor to the Assistant. The pills leave while the form is
  scrolled down (`pillTuck.ts`), so whatever `scrollUntilVisible` brings
  up is in reach; a control that is on screen as the editor opens, under
  a pill, needs one `scroll` first (flow 09's Monthly chip on the 874-pt
  iPhone). `centerElement: true` is no way around it: on a form that
  grows as chips are picked it scrolled the control past the top, where
  the tap lands on the header. The Assistant's field leaves
  the screen with its focus, not with the keyboard: on the iOS 27
  simulator XCTest's typing hides the keyboard under a field that still
  has the focus. Ids on the Assistant's card sit on the texts themselves
  (`assistant-card-title`, `assistant-card-container`,
  `assistant-card-time`, …), so `text:` reads
  what a line says; a marked value has a space either side and the old
  one after it, so match with `.*` between.
- Text selectors are **whole-string regexes**: prefix text does not
  match, regex metacharacters in titles must be escaped, and a pressable
  row reads as one element (title, subtitle and value together), so match
  with `.*` around the text. Decorative symbols stay out of labels
  (`Glyph`). They also **ignore case**: `'Convert to (Task|Reminder)'`
  matched the detail's own "Convert to task" button, so a wait for the
  editor passed at once. Where a screen and the one it turns into share
  wording, wait on testIDs (`editor-form`, `event-detail-title`).
- The iOS status bar is in Maestro's tree, and its clock follows the
  host's locale: "22:49" locally, "10:26 PM" on CI, so a regex for it
  needs `(.?[AP]M)?` (`await-shell.yaml`). `below:` compares top edges
  only, against any match.
- A picker row (a radio `CheckRow`) reads as its title alone; the check
  mark is a `Glyph`, so a pick is proven by the row's `selected: true`
  (`checked` on a checkbox `CheckRow`), never by a "✓" in its text. Rows are picked by `id: task-list-option` /
  `calendar-option`, or by full name where it is unique (the live suite's
  `pick-row.yaml`); a chip body is tapped by its full text
  (`[0-9]+:[0-9]+ !!! <title>` for a timed reminder), because
  `.*<title>` also matches the checkbox's "Complete <title>" / "Reopen
  <title>" label, which names what a tap does and so proves one.
- Never select by `local-…` task ids (the op push swaps them to server
  ids mid-flow); avoid non-ASCII punctuation in typed text, and retype a
  title or an address (`type-text.yaml`) or a quick-add phrase until the
  field holds all of it (XCTest garbles input, and Return on a partial address takes the top
  contact suggestion once 04a has left device Contacts connected on its
  shard).
- The kind control's segments are `mode-event` / `mode-task` /
  `mode-reminder` (a Reminders list sits behind `mode-reminder`, never in
  a task's list picker); a tap on an event, task or reminder opens its detail sheet first.
  Flows that open a sheet `waitForAnimationToEnd` before tapping inside
  it. Maestro's visibility ignores the keyboard and clipping: dismiss the
  keyboard before tapping a lower input (a tap "on" a covered input lands
  on the keyboard, and the still-focused field gets the text, a
  predictive-bar word included), and a control clipped by a
  ScrollView edge counts as visible and swallows the tap (centre rows
  first, repeat the tap until its effect shows). Prefer layouts where a
  control's frame on screen means it can be tapped: inset only a sheet's
  header with `SafeAreaView`, let its ScrollView run to the screen's edge
  and pad the content past the home indicator; long forms also take
  `automaticallyAdjustKeyboardInsets` so people reach fields under the
  keyboard. The iOS day pager lays out the neighbouring days off screen
  (negative x), and Maestro matches a copy there first, which never
  counts as visible: keep fixture series off the neighbouring days
  (weekly on today's weekday, not daily).
- Maestro's iOS `swipe` moves the whole distance in its first 0.1 s and
  then holds for `duration`, so a recognizer that starts later sees no
  movement. A swipe that starts in the bottom-edge region (from ~800 of
  874 pt) waits on SpringBoard's edge pan, which on CI answered after the
  move: start every swipe at ≤ 88 % of the screen height. A swipe that
  "does nothing" on CI only is checked against `device-simulator.log`
  (SpringBoard's `SBCoverSheetScreenEdgePanGestureRecognizer` lines, the
  app's `systemGestureStateChange: 1`) before the app is blamed.
- `scrollUntilVisible` looks once (500 ms), then swipes up from the centre
  (~460 pt) and looks again, one way only. An element below the fold is
  not in the tree at all, so one blind swipe is normal; but a row a tap
  brings in on screen that reaches the tree late (a loaded runner) gets
  carried past the top edge and is never found. Before scrolling to such
  a row, `extendedWaitUntil: visible` it with `optional: true` (flow 09);
  not where it always lands below the fold, where the wait costs its
  whole timeout every run. A row scrolled out above the viewport counts
  as visible, so `scrollUntilVisible … direction: UP` never scrolls and
  the tap lands on nothing: a flow runs top to bottom, every scroll DOWN,
  and its first tap on a control is a scroll DOWN plus the tap, even
  where the control happens to be on screen on one simulator.
- Maestro's tree lists the testIDs nested inside an accessible
  `Pressable`, and the app's own `SwitchRow` (`GroupedList.tsx`) takes a
  tap by its
  `switchTestID` (flow 09's `reminder-timed`). It follows that a passing
  flow says nothing about what VoiceOver reaches: the XCUITest tree shows
  the children of an `accessible` view, which VoiceOver does not.
- A SwiftUI control's frame in the tree can be stale. The form rises out
  of the Assistant on a Reanimated transform. In about one open in five,
  SwiftUI keeps the all-day switch's accessibility frame where the rise
  caught it, 17–24 pt below where the switch is drawn, and toggling the
  switch does not move it back. A tap aimed by that frame lands under the
  switch, and a retry by the same id misses the same way. React Native
  views report where they are drawn, so `SwitchRow` gives its `Host` the
  id `<switchTestID>-host`: aim the tap there, then prove the switch's
  `checked: true` before going on (flow 12). Measured with an A/B
  probe: 20/25 by the switch's id, 25/25 by the host's (2026-11-17).
- A flow that finishes far faster than usual skipped a `when:` branch:
  read its SKIPPED count (one gated on a fixture caption passed in 37 s,
  doing nothing).
- System sheets: while one is up the app's elements leave the
  accessibility tree. The share sheet titles a file without its extension,
  so key on its own "Save to Files"; it has no Close, and a
  `swipe: DOWN` from the screen's centre starts above a medium-detent
  sheet, so swipe from inside it (`start: 50%, 62%`, `end: 50%, 97%`,
  flow 20). The document picker shows "Browse", "Recents" and "Cancel";
  open-and-cancel is as far as a simulator without seeded Files goes.
- A native menu's items join the tree while it is still animating in,
  and Maestro aims a tap with the hierarchy it fetched before its settle
  wait: `waitForAnimationToEnd` before tapping an item, then check the
  item's effect, not the tap (`switch-view.yaml`, run 38400664064). A
  `while`/`when` condition waits up to 7 s, counted from the last tap or
  script, for its true outcome (`notVisible:` on an element that is
  there, `visible:` on one that is not), so keep that outcome off the
  common path. With a native menu open the app's own elements leave the
  tree; the menu's title row ("View") marks it open and the checked item
  has `selected=true`.
- Maestro engine details: `retry` takes at most 3 retries and catches only
  Maestro's own failures; an `extendedWaitUntil` timeout also counts from
  the last mutating command, and `evalScript` counts as one; quote a JS
  expression that holds `: ` (`'${a ? "x" : y}'`), or the YAML breaks;
  `output` starts empty in every flow of a multi-flow run, so a flag needs
  no reset (test `=== true`); `eraseText: 60` takes ~2.9 s, so keep it on
  a retry path.
- The Search tab's field is found by its placeholder ("Events and
  tasks"); `hideKeyboard` cannot dismiss it — the field's "Close" ends
  the search. On iOS 27 the tab opens with the field active and its
  keyboard over the tab bar, so a flow leaving Search taps the field,
  "Close", then the next tab (flows 25, 26). The detail sheet's own
  "Delete" stays in the tree behind the confirmation alert's, so the
  alert's is tapped `below:` its title.
- The Assistant flow (06) accepts the bar's "couldn't be read" outcome:
  without the fixture model a simulator has no Assistant model to answer,
  so the card is asserted only where one answers.
- The bootstrap flow (live job only) `launchApp`s the dev client and only
  then opens `solunivo-dev://expo-development-client/?url=…`; it
  confirms exactly one "Open in Solunivo?" alert — every further "Open"
  re-delivered the URL mid-load and crashed the client — and its waits
  are `optional` so one slow attempt cannot end the flow early. On
  failure the job prints the simulator's crash report
  (`~/Library/Logs/DiagnosticReports/Solunivo-*.ips`).

Open case — flow 17's Reminders → Google task move vanished once (run
38432230435, attempt 2, 2026-10-13): the editor closed and the
date-only chip never drew, while attempt 1 of the same commit showed it
0.8 s later. The simulator log puts the app's 90 s poll 0.1 s after the
Move tap, so a pass ran alongside the move and its push. That race did
not reproduce. In Node, 2,100 replays of the flow's conversions with a
pass on every step, 700 more through the app-state atoms (300 with
notifications and mirrors running) and 200 three-launch shard replays
(flows 08, 12, 17 on one database, a fresh fake per launch, so ids
restart at `task-1`) all kept the task. On the simulator, 44 runs of
flow 17 with a pass alongside each move (a 1.5 s poll, or one forced
200 ms before to 200 ms after it; dev and production bundles; the last
ten connecting Reminders per run as CI does) drew it every time, and a
trace of every task-row write showed the temp-id swap landing before
the reminder left. If it recurs, read the shard's `calendar.db`: a
Google row "Solunivo e2e convert" whose `updated_at` is the move's time
means the screen was stale; no row, or one stamped during a later flow
(a create left queued pushes again on the next launch), means the write
was lost.

Maestro has no reliable press-hold-drag command, so the flows check
timed/date-only editor transitions and unit tests cover the shared drag
math. Before claiming iOS reminder-drag coverage, check by hand on a
device with a connected Reminders list: in today's Day view create a
reminder due at 9:00, hold its title until it lifts, move it down one
hour and release — it must land at 10:00; reopen the editor, relaunch
the app, and confirm the time in Apple Reminders. Then hold it, move to
the bottom of the grid and keep still until the grid has scrolled past
18:00, and release a little above the edge — it must land at the slot
under the finger. The same with an event block, and its resize handle.
