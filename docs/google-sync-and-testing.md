# Google, EventKit and testing

Use this guide for provider behavior. For how Maytide handles it, see
[architecture](architecture.md). For test commands, jump to [unit tests](#unit-tests),
[desktop](#desktop-e2e), [iOS](#ios-e2e), [live Google](#live-google-suite) or [CI](#ci).

## Verified Google Calendar API semantics

These are the behaviors the app relies on, based on API documentation and
[provider scenarios](../packages/sync/src/live/). A passing fake test is not
proof of what Google does. Verify new assumptions on the dedicated account.

### Events & recurrence

A **master** is the repeating event. A **slot** is an occurrence's original
start, even after a move. An **exception** changes or cancels one slot.

| Action                 | What Google does                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Insert an event        | Accepts a client-generated base32hex ID. A repeated ID returns `409`, even after deletion. Restore a deleted event with `PUT` and `status: confirmed`.                                         |
| `PATCH` an event       | Keeps omitted fields. `PUT` clears omitted fields. `start` and `end` merge field by field. When switching between dates and times, explicitly null the unused fields, including the time zone. |
| `PATCH` a slot         | Creates an exception from the **current server master** if none exists. Send just the changed fields. The master's etag stays unchanged.                                                       |
| Delete a slot          | Cancels the occurrence even if it had no exception. Deleting an already cancelled one can return `410`.                                                                                        |
| Edit master text       | A changed title, description or location overwrites that field on **every** exception. Sending the old value leaves overrides intact.                                                          |
| Change a rule or start | Keeps exceptions whose original slots still exist. Cancels the rest. Restoring a slot later gives a normal occurrence, not the old exception. An old slot ID can return `400`.                 |
| Change only the end    | Keeps all original slots and exceptions, including their own times.                                                                                                                            |
| Switch a slot's kind   | Works both ways. The exception keeps its ID and an `originalStartTime` of the series' kind.                                                                                                    |
| Switch a series' kind  | Cancels **every** exception, deleted slots too, so those days come back. Instances take the new kind's IDs. Tombstones then lack `originalStartTime`. Switching back restores none.            |
| Patch the master       | Refreshes etags and `updated` for all exceptions. A queued occurrence edit can now get `412` even when its content did not change.                                                             |
| `events.move`          | Only the organizer can move the whole event within the account. The ID, guests, conference and exceptions move together. A deletion record stays at the source.                                |

A new event blocks time unless the insert sends `transparency: transparent`.

An insert keeps the `visibility` it sends. Without one, the calendar's sharing
decides who reads the new event, so an insert that re-creates an event sends the
old one's. A series has one visibility for all its occurrences, and nobody else
sees a task without a time, according to
[Google's help](https://support.google.com/calendar/answer/34580).

Timed instance IDs end in `_YYYYMMDDTHHMMSSZ` (original UTC start). All-day
IDs end in `_YYYYMMDD`. Use `googleInstanceId` to build one. Read the series
and slot from the event fields, not by splitting the ID.

The event start supplies `DTSTART`. Google includes it even for an `RDATE`-only
series or when the rule skips that day. In the latter case it does not use up
`COUNT`. For `UNTIL`, use UTC basic time for timed events and a basic date for
all-day events. Remove `COUNT` when adding `UNTIL`. A kind switch does not
rewrite `UNTIL`: Google accepts the old type, but a date `UNTIL` on a timed
series drops its last day, so `kindSwitchedRecurrence` rewrites it. See the
[recurrence scenarios](../packages/sync/src/live/recurring.live.ts).

### Guests and reminders

- For organizer edits, `attendees` replaces the list. Omit it unless the list changed. `[]` clears it. Preserve rooms, responses and organizer/self flags for retained addresses. The API does not automatically add the organizer as an attendee.
- For an RSVP, send only attendees. Google matches by email and ignores changes to other people's responses. For the organizer the same request replaces the list, so an organizer's answer goes only over the guests Google has now, with `If-Match`. The one exception: with no copy of Google's version kept, or one that is cancelled, there is no version to match, and the answer goes unchecked.
- Use `sendUpdates=all` if there are guests or the list changed, including removal of the last guest. Rooms alone do not count. Only live tests suppress mail.
- `useDefault: true` means use calendar defaults. `false` with no overrides means none. A reminder patch replaces the whole object. Preserve email reminders even though only `popup` fires locally. Google accepts up to five overrides, 0–40,320 minutes before the start. For all-day events count from midnight in the calendar's zone.

### Calendar list and sync

- Encode IDs in URLs. An unescaped `#` cuts off the rest. For custom colors use `colorRgbFormat=true` and both six-digit hex colors. Prefer `backgroundColor` over `colorId`. Color is per-user metadata, even on read-only calendars.
- A sync token is tied to the original query. Do not use `timeMin` for full history. Set `singleEvents=false` and `showDeleted=true`. Read every page before saving the final token. A list `410` means start a full sync. On an item read or write, `404` or `410` means missing, not an expired token.
- A deleted calendar can appear and disappear for minutes. A delta can miss the deletion. On `events.list` `404`, keep local rows, skip that calendar and force a full calendar list next time. A single miss is not proof of deletion.
- Use `If-Match` when an etag is known. Stale edits and deletes can return `412` even if the item was deleted. See [conflict handling](architecture.md#412-conflict). Back off on `403 rateLimitExceeded`. Calendar creation also has a daily quota.
- `location` is text. Store coordinates in private extended properties on one copy of the event. A patch merges keys. Send `null` to remove a key. Google drops keys longer than 44 characters and cuts values at 1,024 characters. Never use a shortened location as the source. Each event allows 300 properties and 32 KB total.

### Google Tasks

Tasks have no sync tokens. Request completed, hidden and deleted items with
`updatedMin`. Timestamps can lag. A watermark alone **misses reordering**.
See [task scenarios](../packages/sync/src/live/tasks.live.ts).

- Google assigns IDs. An insert is not safe to repeat blindly. `due` is a day, not an instant. Set `due: null` to clear it. The API exposes no repeat rule. Completing a repeating task can create the next one.
- Completion sets `status: completed` and can hide the task. Reopen with `needsAction` and clear `completed`. A patch to a deleted task can return `200` with `deleted: true`. A task moved out of a list returns `404` there.
- A same-list move puts the task under `parent` after `previous`. Omit them for top level and first position respectively. `previous` must be a sibling. Positions are ordered strings within each sibling group, not stable IDs.
- Inserts and moves renumber siblings. A same-list move changes etags but **not** task `updated` times. The list's `updated` changes on inserts, deletes, completions and moves, not title or notes edits. Read order when it changes and after a local reorder.
- Moving a parent to another list keeps IDs, nesting and children. It updates their timestamps but leaves **no source tombstones**. Moving a child alone promotes it. Deleting a parent deletes its children with tombstones. The app allows one level of nesting even though the API allows more.

### Calendars

- Per Google's reference, each secondary calendar has one `dataOwner`. Only it can delete the calendar; the `owner` role is not enough, and a primary calendar names no data owner and cannot be deleted (none of these three verified live). It cannot unsubscribe from it: `403 cannotUnsubscribeFromOwnedCalendar`.
- Right after `calendars.delete` the calendar's list entry answers `404`, but for some seconds its events and `calendars.patch` still answer `200` and a second delete `400 badRequest`. Within 15 seconds in a probe, all answer `404`.
- `calendar.app.created` reaches only calendars the app made: a color change on any other needs `calendar` or `calendar.calendarlist`. Not verified live. With `calendar` it works on a public calendar the app did not make ([live scenario](../packages/sync/src/live/manageCalendars.live.ts)).
- `calendars.patch` renames for everyone. A `summaryOverride` set in Google Calendar still wins in that account's list.

### Contacts and OAuth

[Scopes](../packages/google/src/oauth/scopes.ts) apply at sign-in. The setup's
Google Tasks and Google Contacts boxes, both ticked at first, leave their
scopes off the sign-in when unticked. Signing an account in again asks for
what it has ([`signInAsks`](../packages/sync/src/addAccount.ts)), and its
"Allow" button adds one of the two. **Add Google Account** asks for all of
them, as does the first sign-in of an account an import listed. A missing
Tasks or People scope disables that feature for the account. A People scope
lost later (a token without it, or a sign-in that unticks it) also drops
the account's cached contacts, birthdays and People sync tokens. Access
revoked as a whole makes the account `reauth_required`, which skips sync:
its cache stays, like its events, until it signs in again or is removed.
Calendars take one scope, the full `auth/calendar`. An account from before it
still syncs and edits events; creating, renaming, recoloring, deleting or
unsubscribing from a calendar asks for a new sign-in. The fake Google refuses
calls outside the granted scopes ([`scopesFor`](../packages/sync/src/testing/fakeGoogle.ts)).
A `403 SERVICE_DISABLED` means enable the People API in the project, not that the user denied access.

- `people/me/connections` uses `contacts.readonly` for names, email and birthdays. Prefer the primary structured date. A missing or zero year means unknown.
- `otherContacts` needs `contacts.other.readonly` and has no birthday field. Keep one cache row per person and email. Compare lowercase addresses but preserve display case.
- Request sync tokens and save the last page's token. `metadata.deleted` marks removals. A field change or expiry can return `400 EXPIRED_SYNC_TOKEN`. Fetch a full snapshot. Do not confuse this with an expired OAuth refresh token.

## Verified Apple Reminders and Calendar access

EventKit requires separate full access for events and reminders. Write-only
access is insufficient. Check on every pass. Immediately after a successful
prompt, `notDetermined` can lag. Trust that grant only until the first definite
status. A later `notDetermined` means access was reset.

Reset `EKEventStore` after a grant and fetch calendars again. Objects from
before the reset are invalid. `EKEventStoreChanged` covers both stores,
including our own changes. Debounce bursts and keep polling: a suspended app
or restarted helper can miss notifications.

Use Gregorian wire dates. Refresh Foundation's cached system zone on iOS
foreground and each helper request. Expo wraps thrown Swift errors. Strip the
throw site and read the final `Caused by:` before matching error prefixes.

### Apple Reminders

- `calendarItemIdentifier` can change after iCloud sync. Reconcile snapshots by list and ID. Use `calendarItemExternalIdentifier` for portable mirror identity. An already missing reminder counts as deleted.
- Fetch all IDs, including completed and undated reminders. Send full rows for changes since the watermark minus 60 seconds. Apply only newer versions.
- No hour means all-day. Timed reminders use the device zone. Keep start and due components equal. Clearing the date clears both and the time. A repeating reminder needs a due date.
- Write high, medium, low and no priority as `1`, `5`, `9` and `0`. Preserve absolute alarms and alarms at a place when changing relative alarms.
- An alarm at a place (arriving or leaving) has no absolute date and a relative offset of 0, with `proximity` `.enter` or `.leave` and a `structuredLocation` (title, coordinates, radius). Read it apart from the offsets, or it shows as an alert at the due time. A write that rebuilt every alarm without an absolute date from the offsets deleted it. A place saved without coordinates reads back at 0,0 with radius 0, so the bridge reads 0,0 as none. Alarm order can change on save. Probed on the iOS 27.2 simulator with a local list; the [real-helper spec](../apps/desktop/e2e/remindersReal.e2e.ts) covers the Mac on CI. Once, the first read of a just-saved reminder after a simulator boot threw `-[EKFrozenReminderReminder alarms]` "object cannot be nil"; eight later runs did not repeat it.
- Support frequency, interval, count or end date, weekly weekdays and a single ordinal weekday per month. Show unsupported rules read-only. Never replace them with a simpler rule.

### Apple Calendar

The [Mac integration test](../apps/desktop/e2e/appleCalendarReal.e2e.ts) covers
real EventKit. The slot and split observations below came from a local store on
the iOS 27.2 simulator, not an iCloud or Exchange account. See the
[probe procedure](../.agents/skills/ios-simulator/PROBES.md) before extending them.

- EventKit expands series. Query at most four years at a time. Deduplicate boundary overlaps by `eventIdentifier` and `occurrenceDate`. Use exclusive end dates. Floating events use the device zone.
- Ordinary occurrences share the series ID. A detached occurrence gets its own `/RID=` suffix and can lack recurrence rules. Its `occurrenceDate` identifies the original slot. The suffix can stay unchanged when the series time shifts. Never derive the current slot from it.
- A moved event can sit months from its slot. Range reads find it at its actual time. A valid detached ID can find it directly. A lookup around the slot alone searches only 31 days either way.
- `.thisEvent` detaches one occurrence. `.futureEvents` on a later slot splits the series there. Later edits can follow the new series. A split can also leave a standalone event with an `/RID=` ID but no slot. Do not shorten that ID.
- `.futureEvents` on the first occurrence edits the series in place. A time change can restore a deleted slot. Changing calendars can move the whole series even with `.thisEvent`. Do not offer a single-occurrence calendar move.
- Switching an ordinary occurrence between timed and all-day with `.thisEvent` lands wrong: an all-day one spans two days, a timed one is off by the zone offset. Writing the same change again to the now-detached occurrence lands it. A series switch from the first occurrence is clean without detached occurrences and duplicates them otherwise, so the app refuses it then. Rewrite the rule end in the same save, or a timed series loses its last evening.
- `EKEvent.availability` means something only where the calendar's `supportedEventAvailabilities` is not empty. Local and subscribed calendars, and CalDAV ones without scheduling, answer `.notSupported` for every event and ignore a value written there without an error (a subscribed feed's `TRANSP:TRANSPARENT` included). CalDAV with scheduling supports busy and free, Exchange also tentative and unavailable. There an event nobody marked reads `.busy`, all-day ones too, and a written value reads back as set, even tentative on CalDAV.
- Renames, new times, switches between timed and all-day and moves between supporting calendars keep the availability. Moved into a calendar without support an event reads `.notSupported`, and has its old value again once moved out. An occurrence changed on its own has its own value, whatever the series says; renaming the series or splitting it keeps both. Setting the whole series also changes detached occurrences that still had its value.
- These two were probed on the iOS 27.2 simulator: local and subscribed calendars as they are, CalDAV and Exchange as store types added to its database without an account ([how](../.agents/skills/ios-simulator/PROBES.md#calendar-types-the-simulator-has-no-account-for)). A real iCloud, other CalDAV or Exchange account that syncs with a server was not covered. The Mac integration test checks only the calendar its runner has.
- EventKit has no field for an event's privacy, and none that says whether a calendar or Reminders list is shared (public headers, iOS and macOS 27.3 SDKs). Google's private mark cannot be stored there. The "Private" option Apple's Calendar offers for CalDAV and Exchange events cannot be read either, so a move to Google drops it without the app knowing.
- Attendees are read-only. Write structured coordinates before location text because EventKit can rewrite the label. Exchange drops the URL field, so it cannot host a mirror.
- On iOS, present `EKEventViewController` to let the system send a reply. The simulator verified opening and closing the view, not the reply buttons. Test those on a device with an iCloud invitation.
- On Mac, use the full `eventIdentifier` in `ical://ekevent/<eventIdentifier>?method=show&options=more`. The external ID only brings Calendar forward. For a series, the link opens the first occurrence.
- Preserve absolute alarms and alarms after the start. Edit only relative alarms at or before the start. Resolve Google defaults to explicit popups on copy. Apple events cannot store email reminders or Google calendar defaults.
- A deleted calendar or Reminders list is gone for good: `calendar(withIdentifier:)` returns nil for its identifier on the same store, a fresh store and after `reset()`, and `calendars(for:)` no longer lists it (probed on the iOS 27.2 simulator, a local calendar and a Default-source list). The bridges' create then answers `notFound: calendar <id>` or `notFound: list <id>`; a save into the removed object itself fails with `EKCADErrorDomain 1010` ("Object not found"). iCloud and Exchange stay unverified. Apple's `calendarIdentifier` documentation says a full sync can give a calendar a new identifier, so a missing identifier is worded "can no longer be found", not "deleted".

## Testing conventions

Use `@example.com` addresses, `fixture@maytide.test` or provider-specific
resource formats. Never use personal addresses. Inject a clock or seed relative
to today in the **display zone**. Use Temporal for wall-clock moves, not 24-hour
increments. Try Sundays, midnight and DST boundaries. `TZ=Pacific/Kiritimati`
helps reproduce date mistakes.

### Unit tests

`pnpm test` uses in-memory SQLite and the fake Google server. Use `it.effect`
with TestClock for Effect code and `it.prop` or `it.effect.prop` for properties.
Give each generated case and shrink a fresh mutable layer. Check an independent
invariant, not the function under test. For queue tests, inject a failure, prove
it fired, let the drain settle and read the snapshot under the mutation lock.
A test that acts on a mutation's queued op before the drain runs pins the yield
cadence with `noYield` (`Scheduler.MaxOpsBeforeYield`): the test layer runs the
migrations in the test's fiber, so a new migration moves where Effect yields
and lets the detached drain run first.

### The fake Google server

[FakeGoogle](../packages/sync/src/testing/fakeGoogle.ts) serves the real API
clients in memory. Write shared scenarios with [googleScenario](../packages/sync/src/live/support.ts).
Each file shares a provider. Each test gets a fresh app. Use `OtherDevice`
for changes outside the app.

The fake records unsupported answers in `unverified` and `goneWithExceptions`.
Both must stay empty in shared scenarios. Gate unverified steps on
`scenario.kind === 'live'` and explain why. If a live result differs, update
this guide and the fake to match Google, not the reverse.

## Desktop e2e

```sh
pnpm --filter @calendar/desktop build
pnpm test:e2e
pnpm test:bombadil
```

The last command explores editor actions. For a single built-app spec run
`E2E=1 pnpm exec vp test run apps/desktop/e2e/flows.e2e.ts`.

- Use the [harness](../apps/desktop/e2e/harness.ts). It isolates the profile, disables native services, updates, downloads and onboarding, and takes input over CDP. **Google and model fixtures are opt-in** via `google` and `model`. Do not assume `HOME` is isolated. Keep `CALENDAR_SETTINGS_FILE`, `CALENDAR_AGENT_SOCKET` and `CALENDAR_COMMAND_DIR` in the temporary profile.
- Rebuild the Swift helper after bridge changes. Only use real EventKit tests on an isolated Mac or runner: they can read and change the signed-in user's data.
- Seed with `localDayAt`, `localIsoDaysAgo` or `localIsoOf`. Locate by `data-testid`, not styling: `maytide/no-class-selector` fails a class selector. Use `openInspector` and `openEditor`. Keep page functions typed in `e2e/page.ts`. CDP evaluation bypasses CSP.
- The harness hides scrollbars, so the last column reads the same on every Mac. Launch with `scrollbars: 'classic'` to test the layout beside one.
- Run a spec that looks at today on a Saturday, a Sunday and a weekday. For one in the Mac's own zone, `TZ=Etc/GMT+12` and `TZ=Pacific/Kiritimati` reach the day before and the day after for part of each day. A spec that pins its zone with `env: { TZ }` ignores that: change its zone.
- Click an event or a chip through `openInspector`, `openEditor` or `clickTaskChip`, not `locate` and `click`. The editor closes a moment after the grid shows its write. In a narrow window (CI's is 1024 px) the days then widen, and a point measured before that opens a new event on another day. These methods hold back a press that misses and measure again.
- Do not count on a frame landing in a short stretch of a gesture: a slow runner draws none for 60 ms and more. Measure after each step too.
- A green CI run can hide a test that failed first: Vitest does not print the error of an attempt whose retry passed. Search the job's log for `retry x`, and compare weekdays over several runs. To see the first failure, run the spec with `--retry=0`, `window: { height: 768, width: 1024 }` and `reducedMotion('reduce')`, as CI's runner has them.
- Give each attempt of a spec that writes its own event, by title and hour, and dump failures per attempt. A retry that meets the failed attempt's event edits that one.
- Run one suite at a time. Scroll with `locate`, measure after layout settles and wait for the saved value, not just a closed sheet. CI can be narrower than your screen. Wait for Electron to exit before removing the profile.

## iOS e2e

Install the [simulator dev client](distribution.md#simulator-dev-client), the
Maestro release pinned in [ci.yml](../.github/workflows/ci.yml) and a JDK 17+
on `PATH` or in `JAVA_HOME`. Boot the simulator. From the repo root, start Metro:

```sh
EXPO_PUBLIC_CALENDAR_GOOGLE=fixture \
EXPO_PUBLIC_CALENDAR_MODEL=fixture \
EXPO_PUBLIC_CALENDAR_ONBOARDING=off \
EXPO_PUBLIC_CALENDAR_NOTIFICATIONS=off \
pnpm --filter @calendar/ios start
```

In another terminal run `pnpm test:e2e:ios`. Missing Google fixtures can leave
parts of a flow untested. The CI shards set `MAESTRO_REQUIRE_FIXTURES=true`
so a skipped fixture scenario fails the flow. Set it locally to check the
same paths. CI also sets `EXPO_PUBLIC_CALENDAR_GEO=off`. Leave it
unset for local MapKit flows. Use `EXPO_PUBLIC_CALENDAR_PARAKEET=fixture` to
exercise that speech path. Restart Metro after changing bundle flags.

- Use `app.maytide.dev`. The fixture has **Mock Calendar** and **Mock Tasks**. Reminders flows need a connected simulator list and can write real EventKit data.
- Extend the flow that already visits the screen. Tag CI flows `ci`. Keep flows independent: order varies, the database persists and fixture dates reset on launch. Do not put `|` in a flow name.
- Prefer stable IDs. Text selectors match whole strings as regexes. Task IDs can change after upload. A sheet hides the controls behind it. Wait for a menu or sheet to settle before tapping.
- Branch on a script flag when you know which path ran. A negative visibility check can wait several seconds. Verify typed text before saving. A fast passing flow may have skipped its branch.
- For build checks, clean state, single flows and CI reproduction, use the [simulator guide](../.agents/skills/ios-simulator/SKILL.md).

- To hold and drag, use a slow `swipe`: under about 25 pt a second the finger stays close enough for the long press to count (`duration: 8000` across a third of the screen). Coordinates are points or whole percentages. Faster, the hold fails and the swipe pages or does nothing.

**Device check:** Maestro's drag starts moving at once and releases without a
pause, so check edge scrolling by hand. On a test list, drag a 9:00 reminder
to 10:00. Reopen it, restart the app and check Apple Reminders.
Then hold it near the bottom until the grid scrolls past 18:00. Release just
above the edge and check the slot under your finger. Repeat with an event and
its resize handle before claiming drag coverage.

## Live Google suite

**These tests write to Google. Ask Nik before the first live run.** Use only a
dedicated disposable account, never a personal or primary calendar. Confirm the
actual email even if the token and configured address agree.

1. Open Calendar and Tasks once on the test account. Use the desktop OAuth client from [setup](../README.md#set-up-google-sign-in). Testing grants expire after seven days. Use a production consent screen for recurring runs.
2. Run `node scripts/google-live-token.mjs --write` to grant exactly the app's own scopes, so the suite fails where the app would. Check the printed account. Keep `google-live.local.json` out of Git.
3. CI needs `GOOGLE_LIVE_EMAIL`, `GOOGLE_LIVE_REFRESH_TOKEN`, `GOOGLE_DESKTOP_CLIENT_ID` and `GOOGLE_DESKTOP_CLIENT_SECRET`. Locally, [credential lookup](../packages/sync/src/testing/liveCredentials.ts) checks each environment variable, then configured 1Password fields on `Maytide Google live`, then the ignored files.

The iOS live suite also uses this desktop client and refresh token. Changing
the iOS sign-in client leaves the live credentials alone. If you move the
live suite to another desktop client, issue a new refresh token with that
client and keep the ID, secret and token together. GitHub also uses
`GOOGLE_DESKTOP_CLIENT_ID` and `GOOGLE_DESKTOP_CLIENT_SECRET` to package
Mac releases. Give the live workflow separate secrets before switching it.

Run only the level you need:

```sh
GOOGLE_LIVE=1 pnpm exec vp test run
E2E=1 CALENDAR_E2E_GOOGLE=live pnpm exec vp test run apps/desktop/e2e/googleLive.e2e.ts
pnpm --filter @calendar/ios test:e2e:live
```

For iOS, start a separate Metro session with the **same test credentials** and
`EXPO_PUBLIC_CALENDAR_GOOGLE=live`. Copy the variable mapping and interval from
[google-live.yml](../.github/workflows/google-live.yml). These secrets become
part of the bundle. **Never publish it.** Maestro logs can contain access tokens.
Run [report redaction](../scripts/redact-live-reports.ts) before sharing artifacts.

Each job checks the token's account before sweeping scratch resources older
than six hours. Keep the run-tag checks, use only that run's calendars and lists,
and suppress guest email in live layers. For setup failures, find `live setup failed:`
before the test runner's final error.

The live workflow runs nightly when main changed, manually, and on PRs with
`google-live`. Remove the label before the next push unless another run is needed.
Runs wait in line, one at a time. A waiting PR run skips itself if the PR was
closed, or if the PR is still labelled and has a newer push.

## CI

[ci.yml](../.github/workflows/ci.yml) runs the shared gate and selects Mac and
iOS jobs by path. Markdown-only changes skip macOS jobs. CI repacks a matching
EAS simulator build with fixture JavaScript, without Metro.

**CI result** is the one check that covers the whole run. It fails when a job
failed, or was skipped although the change needed it. Its log names the job:
open that one for the actual error. GitHub counts a skipped job as passed, so
the other checks alone can look green when nothing ran. When you add a job to
`ci.yml`, add it to the `result` job's `needs` and give it a rule in
[ciResult.ts](../scripts/ciResult.ts).

The "Protect main" rule requires this check, with no exceptions: no PR can be
merged, and nothing pushed to `main`, before it passes. The rule goes by the
check's name, so renaming the job means changing the rule too. If GitHub Actions
is down, Nik can switch the rule off under Settings › Rules › Rulesets. A PR may
be behind `main` when it is merged, so trial-merge related PRs first.

### Reading a red macOS job

1. Download artifacts with `gh run download <run>`. Compare the failure screenshot, command log and simulator log. In `e2e-app-state/calendar.db`, a row updated at the action points to stale UI. A missing or much later row suggests a lost or delayed write.
2. Reproduce with the same build, display size, time zone and fixtures. Check for a permission prompt, stale installation, lost keystrokes or a driver that never connected. See [platform notes](platform-notes.md) and [retry rules](../apps/ios/e2e/ci/maestroRetry.ts).
3. If the runner failed, wait until the whole run ends, then use `gh run rerun <run> --failed`. Do not push a dummy change or add a retry that hides an app bug.

**The real Apple Calendar spec never finds the event it created outside the app:**
seen in five runs on 8 to 14 December 2026 (runner image `20261111`), not in the
103 after them on `20261207`, and not explained. In three of them the retry saw
the event. The dump of attempt 0 tells whether the block is missing from the page
(the change never reached the app) or covered.

**A swipe that neither pages nor reveals:** Inspect `device-simulator.log`.
Control actions followed by gesture actions mean the pan took over. Only control
actions mean the button got the drag but the pan missed it. `shouldSend: 0`
without control actions suggests a dropped touch. Use the [race probes](../.agents/skills/ios-simulator/PROBES.md)
to distinguish these cases before changing a flow.
