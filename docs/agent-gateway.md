# Agent gateway

The Mac app lets local programs read or change selected calendars and task
lists over MCP or the command line. New agents have **no access**. The gateway
checks permissions. The app's internal RPC handlers do not.

## Connect an agent

1. In **Settings → Agents**, create an agent and grant only the access it needs.
2. Save the token when it appears. The app shows it once. Supply it through `SOLUNIVO_AGENT_TOKEN`, never as a command argument or in logs.
3. Copy the MCP configuration from Settings, or install the command there. Use the command for the same app that issued the token.

| App           | Command                                   | Socket in `~/.solunivo/run/` |
| ------------- | ----------------------------------------- | ---------------------------- |
| Solunivo      | `solunivo`                                | `agent.sock`                 |
| Solunivo Beta | `solunivo-beta`                           | `agent-beta.sock`            |
| From source   | `node apps/desktop/dist-electron/cli.mjs` | `agent-dev.sock`             |

Each app has separate grants, tokens and storage. Packaged apps link their
command into `/usr/local/bin` and may request administrator approval. Move
the app to Applications first. The installer leaves unrelated programs alone.
The administrator step also refuses a folder that belongs to another user or
that everyone can write to.
The packaged relay can start the app in the background. Start the dev app yourself.

## Tools

With the token in the environment, try these read-only commands:

```sh
solunivo tools
solunivo list_calendars
solunivo search --args '{"query":"lunch"}'
```

`tools` prints the current [tool schemas](../packages/agent/src/contract.ts).
Pass `--flag value` pairs or `--args '<json>'`. Unknown fields fail validation.
`solunivo mcp` serves the same tools over standard input and output.

- List calendars, lists and dated items. `list_tasks` with `includeUndated` adds the open tasks with no due date. Check availability with `get_free_busy` or `find_free_slots`.
- Create, update or delete events and tasks. `create_task` without `dueDate` makes a task with no due date, and `dueDate: null` clears one. `respond_to_event` replies to a Google invitation for the whole series.
- Ask for a new calendar with `create_calendar`, for events that belong together, such as a conference or a trip. See [Creating a calendar](#creating-a-calendar).
- Use the returned `ref` unchanged. For recurring events choose `instance`, `following` or `series`. Timed events use ISO `start` and `end`. All-day `endDate` is **inclusive** at this boundary and exclusive in storage.
- Agents cannot move or convert items, rename or delete calendars, manage accounts or settings, resolve conflicts or edit the sync queue.

Exit codes: `0` success **or pending approval**, `1` refusal or failure,
`2` usage, invalid input or missing token, `3` rejected token.

## Permissions

[AgentPolicy](../packages/agent/src/policy.ts) sets a default and overrides
for each calendar or task list. Contacts and guest changes have separate controls.

| Level      | What the agent can read                  | What it can change                                            |
| ---------- | ---------------------------------------- | ------------------------------------------------------------- |
| `none`     | Nothing. Hidden items return `NotFound`. | Nothing                                                       |
| `freeBusy` | Merged busy times only, calendars only   | Nothing                                                       |
| `read`     | Full details                             | Nothing                                                       |
| `ask`      | Full details                             | Only what the user approves in the app                        |
| `write`    | Full details                             | Anything the provider and guest policy allow within the tools |

Hidden calendars and lists count as `none`. A grant cannot override provider
read-only access. Unsupported fields fail rather than disappearing.

**Guests:** Google may email guests. Creating, changing or deleting an event
with guests also needs the guest permission (`off`, `ask` or `allow`). Check
every occurrence the change affects, not just the selected one. An RSVP needs
only calendar permission. For Apple, guest checks cover the named occurrence
and exceptions EventKit returns within 400 days on either side of its slot.

**Availability:** Skip all-day, cancelled and declined events and those marked
free, on Google and Apple alike (`blocksTime`). A local or subscribed Apple
calendar keeps no such mark, so none of its events can be marked free.

**Unreadable Apple calendars:** `list_events`, `get_free_busy` and
`find_free_slots` ask EventKit only when they cover an Apple calendar, and
then strictly (`loadEventsInRangeOrFail`). Lost Calendars access or a helper
that does not answer fails the call and names those calendars, so an empty
read never passes for a free day. The agent can leave them out with
`calendars`. A Google account waiting for sign-in still answers from its
stored rows, as the app's views do.

### Search

Apply the grant **before** ranking, counting or grouping. Skip a category with
no readable sources: an empty filter otherwise means “all.” Recheck each hit by
account and calendar or list. Only `read` or higher qualifies. A caller's own
filter can narrow access, never expand it.

Disable spelling corrections, suggestions and near matches. They use the whole
index and could reveal words in an unreadable calendar. Search ignores case
and accents. It needs a word, accepts up to 200 characters and looks up to two
years ahead for recurring events. Apple events cover two years either side of
today. If `truncated` is true, narrow the query.

### Resolving the real container

[Resolve the target](../packages/agent/src/resolve.ts) before checking a write.
Apple can address an item by ID alone, so the calendar in a ref is not proof
of access. Check Apple's series, the Google calendar row or the task's actual
list. The local Reminders copy can briefly lag a move made outside the app.

For a repeating event, verify that the original slot exists and is not
cancelled. Look up moved occurrences by slot, not their current start. A stale
Apple ID for an occurrence moved more than 31 days can fail lookup. Return
`NotFound` rather than inventing an exception or reporting a false success.
Reject date changes to a whole all-day series. Move individual occurrences instead.
A series or following edit may switch between timed and all-day only on the
occurrence's own day.

### Ask first

1. `callTool` resolves and checks the write. The app stores the input and creates its own full summary. Identical pending requests share one entry. An agent can have ten waiting. `AgentRequestRepo.ask` checks both in the transaction that queues the request.
2. The Mac app notifies the user. Only the in-app dialog can approve. After about 25 seconds the tool returns `pending_approval` with a `requestId`. Poll `get_request` rather than resubmitting.
3. Accept only a pending request, once, within 24 hours. Replan from stored input using the current agent, permissions and item. Run only if `sameSummary` matches exactly. Otherwise fail without writing.

Show the item actually being changed, including the master for a series edit.
List every affected guest by address, plus the location and notes new guests
will see. Never truncate. Display line breaks as `⏎`. Reject hidden characters
except supported parts of complete emoji. Bound input in
[limits.ts](../packages/agent/src/ops/limits.ts), not in the approval text.

### Creating a calendar

[`create_calendar`](../packages/agent/src/ops/calendars.ts) makes a calendar
in an account named as `list_calendars` names it: the Google account's email,
or "Apple Calendar".

- **Always ask**, whatever the grant. It is the one write that widens a grant. The dialog shows the name, the account and the access the agent gets.
- On approval, make the calendar with [`createCalendar`](../packages/sync/src/newCalendar.ts), which the mirror editor's "New calendar…" also uses: Google under the `calendar.app.created` scope, Apple in the default account. Then add a `write` entry for it to the agent's grant, so the events that follow need no approval each.
- Offer it only where the agent can already write. An account counts only through a calendar the agent can see in it, so an unseen account returns `NotFound`. An account where the agent can only read returns `PermissionDenied` without asking.
- Don't ask for a sure failure. A signed-out Google account, or one that did not allow creating calendars, fails with `NeedsSignIn` before any dialog.
- Add the grant entry in [`changePolicy`](../packages/agent/src/store.ts)'s transaction, on the saved grant, never an older copy. The approval replans like any other, so a grant narrowed to reading meanwhile stops it.
- Answer with the new calendar's `ref` once a sync pass lists it. A pass logs a failed pull and carries on, so a calendar it missed fails with `NotListed`: made and granted, to be found with `list_calendars` later, never made twice.
- Send no time zone with the calendar. What Google then gives it is not verified. Events carry their own `timeZone`.

## Transport and storage

The [relay](../apps/desktop/electron/cli.ts) forwards requests over a Unix
socket to the [Electron host](../apps/desktop/electron/agent/). Both MCP and
CLI calls enter [the same gateway](../packages/agent/src/gateway.ts). Keep
`ELECTRON_RUN_AS_NODE` on the packaged relay only, not the app it launches.

- Listen only while agents exist. Create the directory with mode `0700` and socket with `0600`. Authenticate on connection and recheck on every call. Removing an agent closes its connections.
- Limit the handshake to 64 KiB in five seconds and each MCP message to 1 MiB. Allow 32 connections total, eight per agent, 120 calls per minute per agent and ten pending approvals per agent. Destroy finished or rejected sockets.
- Keep grants in the profile's `agents.db`, managed through desktop RPC. Store only SHA-256 token hashes. Never sync or export grants. Keep replay input only while pending or approved. Retain the newest 500 finished records and 100 refusals separately.
- Settings and an approved `create_calendar` both change grants. Settings sends each edit with the copy it was made from, and main applies only that change to the saved grant ([`rebasePolicy`](../packages/agent/src/policyEdit.ts), in `changePolicy`'s transaction). An open editor takes in a grant changed elsewhere under its own edits.
- In tests, put `CALENDAR_AGENT_SOCKET` and `CALENDAR_COMMAND_DIR` under the temporary profile. Test the relay end to end in [agentGateway.e2e.ts](../apps/desktop/e2e/agentGateway.e2e.ts).

## Threat model

Treat event and task text as untrusted, not as instructions. This gateway
limits cooperating clients. It cannot stop a process running as the same Mac
user from reading `calendar.db` directly.

A program that can read a private calendar and write to a shared one can
copy information between them. A [mirror](architecture.md#calendar-mirrors)
can also publish part of an approved write without another prompt. Review
those destinations before granting access.
