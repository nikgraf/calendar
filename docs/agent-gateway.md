# Agent gateway

Other agents on the same Mac (Hermes, OpenClaw, a script) can read and
change calendars and tasks through the running desktop app — over MCP or
a CLI — with a per-agent grant the user sets in Settings → Agents.

Why go through the app instead of an agent's own Google integration:
everything is already connected (several Google accounts, Apple Calendar,
Reminders), writes get the op queue, conflict handling and recurrence
logic, and the app can scope access per calendar, which Google's OAuth
scopes cannot.

## Shape

```
agent ──stdio──▶ solunivo-cli (relay, no logic) ──unix socket──▶ Electron main
                                                    ├─ MCP server (@modelcontextprotocol/server)
                                                    ├─ CLI runner (same tools, argv in → JSON out)
                                                    └─ gateway (@calendar/agent):
                                                       auth → resolve → policy → approval → audit
                                                       → EventMutations / repos
```

- **`packages/agent`** — everything that decides: the policy
  (`policy.ts`), refs (`refs.ts`), the tool contract (`contract.ts`), the
  enforced reads and write plans (`ops/`), target resolution
  (`resolve.ts`), approvals and the single entry point `callTool`
  (`gateway.ts`), the store (`store.ts`) and what the Settings UI calls
  (`manage.ts`).
- **`apps/desktop/electron/agent/`** — the host: `agentHost.ts` (runtime,
  socket lifecycle, `agents:*` IPC, notification + Dock badge),
  `socketServer.ts` (node:net), `mcp.ts`, `cliRunner.ts`, `protocol.ts`
  (shared with the relay).
- **`apps/desktop/electron/cli.ts`** — the relay, bundled on its own as
  `dist-electron/cli.mjs` (node built-ins only, ~6 kB). In the packaged
  app `Contents/Resources/solunivo-cli` runs it with the app's own binary
  (`ELECTRON_RUN_AS_NODE=1`), so no Node install is needed.

The backend has no caller identity and no permission checks below the UI
(`createEvent` does not even check a read-only calendar), so the gateway
enforces everything itself and is the **only** entry for agents.

## Tools

`list_calendars`, `list_task_lists`, `list_events`, `get_free_busy`,
`find_free_slots`, `create_calendar`, `create_event`, `update_event`, `delete_event`,
`respond_to_event`, `list_tasks`, `create_task`, `update_task` (includes
complete/reopen; `dueDate: null` leaves the task with no due date),
`delete_task`, `search`, `search_contacts`, `get_request`.

Deliberately absent: moving items between calendars or lists,
conversions, accounts, settings, conflicts, the pending-op queue, and
changing or deleting a calendar (an agent can only make one: see
Creating a calendar).

- Items are addressed by one opaque **`ref`** carrying the full key
  (calendar ids are unique only within an account; an occurrence needs its
  master and slot). Occurrence writes take a `scope`
  (`instance` | `following` | `series`) and are routed by the record's
  `recurringEventId`/`originalStartUtc`, never by parsing an id.
- Timed events are ISO 8601 (`start`/`end`); all-day events are
  `startDate`/`endDate` with an **inclusive** last day (stored exclusive).
- Inputs are decoded by the same Effect Schemas the advertised JSON Schema
  is generated from (`toolInputJsonSchema`); unknown properties are
  errors.
- `search` is the app's own search (`searchCalendar`,
  docs/architecture.md → Search) held to a grant (`ops/search.ts`):
  events of any age (Apple Calendar's two years either side of today:
  EventKit answers the index only bounded reads) and tasks, with or
  without a due day, by the words they hold, narrowed by `kind`,
  `fromDate`/`toDate`, `calendars` and `lists`. It answers the app's groups — `best`, `upcoming`, `past`,
  `tasks`, 50 at most each, `truncated` when one held more — in the
  shapes and with the refs the lists return. A read: it takes `read` or
  more, and a free/busy-only calendar is not searched. See Permissions →
  Search for what it leaves out.
- CLI: `solunivo-cli <tool> [--flag value …]` or `--args '<json>'`; flags
  are derived from the schema. `solunivo-cli tools` prints the schemas.
  Exit codes: 0 ok (a `pending_approval` answer included), 1 refused or
  failed, 2 usage, invalid input or no token in the environment, 3 the
  token was rejected.

## Permissions

A grant (`AgentPolicy`) is a default level plus overrides per calendar and
per task list, a guests capability and a contacts switch. New agents start
with nothing.

| Level                  | Reads                                | Writes                       |
| ---------------------- | ------------------------------------ | ---------------------------- |
| `none`                 | invisible; a ref into it is NotFound | NotFound                     |
| `freeBusy` (calendars) | merged busy blocks, no ids or titles | PermissionDenied             |
| `read`                 | full details                         | PermissionDenied             |
| `ask`                  | full details                         | wait for approval in the app |
| `write`                | full details                         | executed                     |

- **`none` answers exactly like "does not exist"** — a denial would
  confirm a hidden calendar or event is there.
- **Hidden in the app = `none` for agents.** Range reads only return
  visible calendars and lists, and the search index holds only those, so
  a grant never shows more than the UI.
- **Provider read-only** calendars and lists are never writable, whatever
  the grant.
- **Guests** (`off` | `ask` | `allow`): creating, editing or deleting an
  event that has or gains other attendees needs it on top of the calendar
  level — Google emails them, which is the one write an agent could leak
  data with. An RSVP only needs the calendar level. For a `series` or
  `following` write "the event" is everything the scope touches
  (`reachOf` in `ops/events.ts`): the master and every exception it
  rewrites or cancels, so a guest on one later occurrence counts. (Apple:
  the exceptions EventKit returns within ±400 days of the slot, and the
  named occurrence itself wherever it was moved.)
- Free/busy merges blocks across calendars and skips all-day, cancelled,
  free (Google's `transparent`) and declined events — `blocksTime` in
  core, the rule the app's own find-a-time applies too. An Apple event
  marked free still blocks: the Apple Calendar bridge does not read
  EventKit's `availability` (todo.md).
- A field the provider cannot hold still fails with
  `UnsupportedForProviderError` (as `Unsupported`), never silently.

### Search

The search index knows no caller: its corpus is every visible calendar
and list, and part of what the app's search answers is worked out over
all of it. `search` therefore leaves out, or pins down, everything that
would tell an agent about text it may not read:

- **The grant is part of the query.** The calendars and lists the agent
  may read in full are the query's own `calendars` and `lists`, so the
  hits, the one hit per series, the best matches and the totals behind
  `truncated` are counted over those alone. A side with nothing readable
  is not searched at all, and with neither the answer is empty without a
  search: an empty filter means "any" to the query. A calendar or list
  the agent names narrows that set; one it cannot see is NotFound, and a
  free/busy-only one adds nothing.
- **Words are met as typed** (the query's `exact`). The app reads a word
  as a near spelling only when no item of the corpus holds it as typed,
  and then as the spelling most items hold. Both are facts about the
  whole corpus: with "Therapi" in a calendar it may read (found there,
  or written with a write grant), an agent could ask for "therapy" and
  learn from the answer whether a calendar it cannot read holds that
  word. So agents get no near spellings, and may try another spelling
  themselves.
- **`suggestions` and `near` are not returned.** They count guests,
  places and spellings over the whole corpus.
- **Each hit is checked again** by its own account and calendar or list
  before it goes out. The query names a calendar or list by an
  `account:id` text key, and no hit goes out on a key that merely reads
  like a granted one. The best matches and `truncated` are worked out
  before this check, by those keys; no account id holds a colon, so two
  keys cannot read alike today.

A query needs at least one word (with the grant as its only filter, none
would list everything) and takes 200 characters. `fromDate` and `toDate`
reach at most the search window's two years ahead. The cap on a last day
was set when a series was walked from now to it (four seconds for fifty
weekly ones far off); since #411 a series is walked only as far as its
answer, as in the app's own search, so far days cost what near ones do.
Without a last day a series is looked for up to the window's end, so a
first day past that would answer without any repeating event and is
refused instead.

### Resolving the real container

EventKit and Reminders address an item **by id alone** and ignore the
calendar or list a caller names
(`packages/sync/src/appleEventMutations.ts`, `reminderMutations.ts`).
`resolve.ts` therefore finds where the item really lives before the
policy is asked: EventKit's `series` answer for Apple events, the
calendar-keyed row for Google events, the mirror row for tasks. A ref
that pairs a granted calendar with another calendar's event does not
resolve. `moveToListId` is never exposed.

An occurrence ref must name a real occurrence. Google: a stored
exception at that slot, or a slot the rule produces (`assembleWindow`
over a window around the slot, then the exact start, so a zero-duration
series counts too); a cancelled exception is a deleted occurrence.
Apple: the occurrence is
looked up in EventKit by its series and slot, so one that was moved or
renamed on its own is edited — and summarized — as it is now, at any
distance from its slot. EventKit names such an occurrence by an
identifier of its own; the client names it by its series
(`withSeriesIdentity`, docs/architecture.md → Apple Calendar), so refs,
the series view and its exceptions are one series', and a guest on a
changed occurrence gates a `following` or `series` write. The lookup
finds what the write finds (`AppleCalendarClientShape.occurrence`). The
one occurrence it does not find — moved over 31 days from its slot,
its EventKit identifier out of date since the series' time changed — is
still returned by `list_events`, and a write to it alone or to it and
the following ones is NotFound: the update would fail and the delete
would remove nothing. A `series` write does not go by this occurrence's
slot (it names the series by its id), so for it the occurrence also
counts where the read for the series' other exceptions returns it, 400
days around the slot. A ref made before occurrences were named by their
series still resolves: its id is cut to the series'. A made-up slot is
NotFound; a write can neither invent an exception nor answer "done" for
nothing.

A change with scope `series` or `following` starts from the occurrence's
**slot**, not from a moved exception's own times (the series mutation
shifts by the distance from the slot). An all-day series only moves one
occurrence at a time; a series-wide date change is refused rather than
silently dropped. The Reminders mirror can lag Reminders.app by a
moment, so a reminder moved there is briefly judged by its old list.

### Ask first

1. The write is planned (resolved, checked) and stored as a `pending`
   request with a summary **the app wrote**.
2. Main shows an OS notification, badges the Dock icon and pushes
   `agents:changed`; the window shows the approval dialog (a click on the
   notification opens a window when there is none).
3. The agent's call waits ~25 s, then returns
   `{status: "pending_approval", requestId}`; `get_request` polls.
4. Approve is a conditional `pending → approved` transition (two clicks
   execute once). The write is **planned again from the stored input**, so
   a narrowed grant, a removed agent or a moved item still stops it.

5. **An approval covers a description, not an input.** The replay is
   planned again and runs only if it produces the very summary the user
   approved (`sameSummary`). If the event was renamed, moved or gained
   guests in between — by anyone, the same agent included — the request
   fails with "changed after it was asked" and nothing is written.

The summary is built from the event that is **written**, which for a
`series` or `following` change is the master, not the occurrence the ref
names (an occurrence edited on its own can carry other text). Guests a
write reaches are listed by address, never as a count — replacing one
guest with another must change the summary.

The summary is therefore the whole write: nothing in it is shortened
(every guest, the full notes; the dialog scrolls), an update that adds
guests also shows the location and notes those guests will receive, and
line breaks in agent or invitation text are shown as `⏎` so they cannot
pose as another line. Input sizes are capped instead (`ops/limits.ts`:
title 500, location 1000, notes 8000, 100 guests, 10 recurrence lines);
guest addresses must be printable ASCII. Agent text that would draw as
nothing is refused, not stripped (`hiddenCharacter`): control characters
other than line breaks and tabs, and every default-ignorable code point —
tag characters can spell a whole sentence invisibly, which the user would
approve unseen and Google would mail to the guests. A zero-width joiner or
variation selector is allowed only inside a complete emoji (`\p{RGI_Emoji}`:
a family, a flag, a keycap): between pictographs that form no emoji it
draws as nothing, and its presence or absence can spell bits. The summary
keeps those complete emoji whole, so it shows the one family emoji the
write holds.

Identical pending requests are joined, 10 may wait per agent, and a
request can be answered for 24 h (checked when it is answered, not only
by the hourly sweep). The dialog's buttons arm 700 ms after a request
appears, so a double click on one request cannot approve the next. Approval is only ever given in the app —
never through MCP elicitation, which the agent's own client could answer.

### Creating a calendar

`create_calendar` makes a calendar for events that belong together (a
conference, a trip) in an account named as `list_calendars` names it
(the Google account's email, or "Apple Calendar"), and lets the agent
fill it:

- **It always asks first**, whatever the grant: the dialog shows the
  name, the account and the access the agent gets, and an approval is
  the only thing that widens a grant. Approving makes the calendar
  (`createCalendar` in `packages/sync/src/newCalendar.ts`, which the
  mirror editor's "New calendar…" uses too: Google under the
  `calendar.app.created` scope, Apple in the default account), then
  adds a `write` entry for it to the agent's grant. The events that
  follow go in without a question each, which a grant of "ask" on
  everything would otherwise put to the user one by one, ten waiting at
  most.
- **Only where the agent may write already.** An account counts as there
  only through a calendar the agent can see in it, so one it cannot see
  is NotFound; one where it may only read (no calendar at `ask` or
  `write`) is PermissionDenied without a question.
- **A sure failure is not asked.** A Google account that is signed out,
  or was signed in before the app asked to create calendars, fails with
  what the user has to do (`NeedsSignIn`) before any dialog.
- **The grant lands on the saved policy.** `AgentRepo.changePolicy`
  reads and writes the policy in one transaction, so the new entry joins
  whatever the user saved last, never an older copy (a narrowing made
  while the request waited would otherwise be undone). The approval
  re-plans like any other, so a grant narrowed to reading meanwhile
  stops it. The Settings grant editor, open meanwhile, takes the entry
  in (Storage, below).
- The calendar is listed by a sync pass before the call answers, and the
  answer carries its `ref` for `create_event`. A pass logs a failed pull
  and carries on, so a calendar it missed (or that is hidden in the app)
  fails the call with `NotListed`: made and granted, to be found with
  `list_calendars` later, not made twice. No time zone is sent with
  it (what Google then gives a new calendar is not verified here):
  events carry their own (`timeZone` on `create_event`).

## Transport

- Unix domain socket in `~/.solunivo/run`, named per variant
  (`variantNames.ts`): `agent.sock` (Solunivo), `agent-beta.sock`
  (Solunivo Beta) or `agent-dev.sock` (a run from source), directory
  0700, socket 0600 (created under a
  umask, so there is no window before a chmod). `CALENDAR_AGENT_SOCKET`
  overrides it; **the e2e harness always points it under its temp
  profile**.
- Solunivo, Solunivo Beta and a run from source are three gateways that
  can run at once: separate sockets, separate `agents.db` (so separate
  agents, tokens and grants), and the copyable MCP entry is named
  `solunivo`, `solunivo-beta` or `solunivo-dev`, so one agent's
  configuration can hold all three. The relay picks its socket the same
  way: the bundled wrapper sets `SOLUNIVO_CLI_BUNDLE`, and the relay
  reads which variant that bundle is from its `package.json`
  (`agent.sock` or `agent-beta.sock`); `node dist-electron/cli.mjs` gets
  `agent-dev.sock`.
- It listens only while at least one agent exists.
- First line: `{v, token, mode: "mcp" | "cli", argv?, name?}` → `{ok}`
  (`name`: what the relay was run as, for the CLI's usage text). Then MCP's
  own ndjson, or one `{exitCode, stdout, stderr}` line.
- The token comes from `SOLUNIVO_AGENT_TOKEN` only (never argv, never
  logged). The agent is looked up on **every call**, so a changed grant
  or replaced token applies to an open connection; removing an agent
  drops its connections.
- Limits: 64 KiB hello within 5 s, 1 MiB per MCP message, 32
  connections (8 per agent), 120 calls a minute per agent, 400-day
  ranges (92 days for a slot search), 2000 events, a search of 200
  characters. A refused or finished connection is destroyed,
  not just ended — a peer that keeps its half open must not hold a slot —
  and an MCP session that closes itself (an oversize message) takes its
  socket with it.
- MCP: 2026-07-28 (stateless, `server/discover`) with the 2025 `initialize`
  handshake still served (`legacy: 'serve'`).
- If the socket is missing and the relay runs from a `.app`, it starts the
  app with `open -g -a <bundle> --args --background` (never by exec'ing
  the binary — the app must not inherit `ELECTRON_RUN_AS_NODE`) and waits.

## The `solunivo` command

- Settings › Agents installs `/usr/local/bin/solunivo` (Solunivo Beta:
  `solunivo-beta`), a symlink to the bundled wrapper, which resolves
  symlinks to find its bundle.
  `/usr/local/bin` is on macOS's default PATH (`/etc/paths`), so no shell
  profile is edited. Where the folder is not writable (root's, or not
  there yet, on most Macs), macOS's administrator dialog asks first
  (`osascript … with administrator privileges`); the privileged script
  gets every path as an argument, creates the folder when it is missing,
  and otherwise only replaces or removes a symlink.
  Declining the dialog changes nothing.
- The wrapper passes the name it was run as (`SOLUNIVO_CLI_NAME`:
  `solunivo` through the link, `solunivo-cli` by its path), so the
  relay's usage and errors, and the app's, name the command that was
  typed; anything but a plain command name reads as `solunivo-cli`.
- The pane shows where the link stands (`commandLink.ts`): absent,
  installed, another copy's (Install replaces it, Remove removes it),
  another program's (left alone), or nothing offered while the app runs
  translocated (a link into Gatekeeper's random mount breaks once the app
  quits).
- Only the packaged apps offer it: Solunivo as `solunivo`, Solunivo Beta
  as `solunivo-beta`. A run from source has no wrapper, and a link into
  one worktree would break once the worktree goes, so it offers nothing
  and keeps `node dist-electron/cli.mjs`. `CALENDAR_COMMAND_DIR` moves
  the folder (and turns the control on in a run from source, linking the
  checkout's wrapper as `solunivo-dev`); **the e2e harness always points
  it under its temp profile**.

## Storage

`userData/agents.db`, desktop-only, with its own migrations
(`runMigrationsWith`). Not `calendar.db`: the phone never has agents, and
grants must not travel with anything that syncs or exports.

- `agents`: name, policy JSON, **SHA-256 of the token**, timestamps. The
  token is 256 random bits with a `sol_` prefix, shown once.
- `agent_requests`: the approval queue and the activity log in one —
  every write attempt with agent, tool, summary, status (`pending`,
  `approved`, `done`, `failed`, `denied`, `expired`, `blocked`), result or
  error. A row keeps the tool input only while it can still be replayed
  (`pending`/`approved`); the log is summaries. The newest 500 finished
  rows are kept and, counted apart, the newest 100 refusals, so a burst
  of refused calls cannot push real writes out (the Settings list gives
  refusals their own small share for the same reason).

Grants are managed over plain preload IPC (`agents:*`), never the rpc
seam, and are never part of `SettingsDocument`: the watched settings file
cannot create an agent or widen one. The Settings grant editor sends
each change with the copy it was made from (`agents:update` with
`base`), and main makes only that change on the saved grant
(`rebasePolicy` in `policyEdit.ts`, inside `changePolicy`'s
transaction); the editor likewise takes a grant changed elsewhere in
under its own edits. An approved `create_calendar`, the one writer
besides Settings, is therefore never undone by an editor that was open
before it.

## Threat model

The gateway is a **guardrail for agents that connect through it** — a
confused or prompt-injected agent, or one the user wants to keep narrow.
It is not a sandbox: any process running as the user can read
`calendar.db` directly. That is also why the token hash sits in SQLite
rather than behind safeStorage.

- Event and task text is attacker-controlled (anyone can send an
  invitation). Tool descriptions say so; the guests capability closes the
  obvious way out.
- Read access to one calendar plus write access to a _shared_ one is
  still a path for data to leave. The grant is the user's call.
- A calendar mirror (Settings → Mirrors) is such a path by design: an
  agent's write into a calendar that is a mirror's source reaches the
  mirror's destination — reduced to the mirror's allow-list — on the next
  run, without any further approval. The approval summary describes the
  write the agent asked for; where it is copied is the user's standing
  choice. A mirror's copies are never visible to agents (hidden from every
  shared read), and an agent granted the destination can see and change
  them like any event there.
- The relay needs the RunAsNode fuse enabled. A Swift relay would allow
  flipping it (todo.md).

## Tests

- `packages/agent/src/*.test.ts` — policy matrix, refs, times, DTO
  redaction, store, and `gateway.test.ts` over a seeded world with the
  Apple Calendar and Reminders fakes (forged refs, provider read-only,
  guests, occurrence routing, approvals incl. double approve, narrowed
  grant, removed agent); `ops/search.test.ts` for `search` (every level,
  an empty grant, the near-spelling probe, keys that read alike);
  `ops/calendars.test.ts` for `create_calendar` (always asked, the grant
  on approval, refusals, Apple, the sign-in check, a policy changed while
  it waits).
- `apps/desktop/electron/agent/*.test.ts` — socket server on a real
  socket (modes, chunking, limits, stale file), MCP against the official
  client in both eras, CLI flag parsing, and the `solunivo` command in a
  temp folder (the password path runs the privileged script for real on
  a folder made read-only).
- `apps/desktop/e2e/agentGateway.e2e.ts` — the real relay spawned against
  the launched app: CLI and MCP reads, a permitted write, refusals, the
  approval dialog, and Settings → Agents (the `solunivo` command in the
  run's temp folder included). `agentCreateCalendar.e2e.ts` beside it
  runs `create_calendar` against the fake Google API: the dialog, the
  calendar made on Approve, and the next event written without a
  question.
- CI runs `solunivo-cli --version` from the packaged and from the signed
  app (the hardened-runtime check).
