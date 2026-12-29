import { spawn } from 'node:child_process';
import { existsSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AgentPolicy, EMPTY_POLICY } from '@calendar/agent';
import {
  Account,
  Attendee,
  CalendarInfo,
  EventRecord,
  TaskListInfo,
  TaskRecord,
} from '@calendar/core';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  agentEnv,
  agentRelayPath,
  agentToken,
  type App,
  type CliResult,
  launchApp,
  readAgentRequests,
  readEvents,
  readPendingOps,
  runAgentCli,
} from './harness.ts';
import type { PageKit } from './page.ts';

// Other agents reach the app through the bundled relay — the real one,
// spawned as a child process against the launched app's socket — over the
// CLI and over MCP. Seeded at hours of today's UTC date — the primary
// zone is pinned to UTC below, so the grid's days are UTC days, whatever
// the machine's zone — and asserted on own ids only.
const POLL = { timeout: 15_000 };
const HOUR = 60 * 60 * 1000;
const ACCOUNT = 'acc-e2e';

const todayAt = (hour: number, minute = 0): number => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute);
};
const iso = (epochMs: number): string => new Date(epochMs).toISOString();
const today = { from: iso(todayAt(0)), to: iso(todayAt(24)) };

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'e2e@example.com',
  id: ACCOUNT,
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});

const calendar = (id: string, summary: string, accessRole: CalendarInfo['accessRole'] = 'owner') =>
  CalendarInfo.make({
    accessRole,
    accountId: ACCOUNT,
    colorHex: '#3b82f6',
    id,
    isPrimary: id === 'cal-work',
    isVisible: true,
    provider: 'google',
    summary,
    timeZone: 'UTC',
  });

const event = (
  id: string,
  calendarId: string,
  title: string,
  startUtc: number,
  extra: Partial<ConstructorParameters<typeof EventRecord>[0]> = {},
) =>
  EventRecord.make({
    accountId: ACCOUNT,
    calendarId,
    endUtc: startUtc + HOUR,
    etag: '"1"',
    id,
    isAllDay: false,
    startTimeZone: 'UTC',
    startUtc,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
    ...extra,
  });

const seed = {
  accounts: [account],
  calendars: [
    calendar('cal-work', 'Work'),
    calendar('cal-private', 'Private'),
    calendar('cal-team', 'Team', 'reader'),
  ],
  // A fixed primary zone: the times the gateway prints do not depend on the machine.
  deviceSettings: { timeZones: { primary: 'UTC', zones: ['device', 'UTC'] } },
  events: [
    event('evt-standup', 'cal-work', 'Standup meeting', todayAt(9)),
    event('evt-lunch', 'cal-work', 'Lunch with Ana', todayAt(12), {
      attendees: [
        Attendee.make({
          email: 'e2e@example.com',
          isOrganizer: true,
          isSelf: true,
          responseStatus: 'accepted',
        }),
        Attendee.make({ email: 'ana@example.com', responseStatus: 'accepted' }),
      ],
      organizerEmail: 'e2e@example.com',
    }),
    event('evt-therapy', 'cal-private', 'Therapy session', todayAt(14)),
    event('evt-offsite', 'cal-team', 'Team offsite', todayAt(16)),
  ],
  taskLists: [
    TaskListInfo.make({
      accountId: ACCOUNT,
      id: 'tl-1',
      isVisible: true,
      provider: 'google',
      title: 'My Tasks',
    }),
  ],
  // A task with no due day: list_tasks leaves it out unless asked.
  tasks: [
    TaskRecord.make({
      accountId: ACCOUNT,
      id: 'gtask-passport',
      listId: 'tl-1',
      provider: 'google',
      status: 'needsAction',
      title: 'Renew passport',
      updatedAt: 1,
    }),
  ],
};

const grant = (calendars: Record<string, AgentPolicy['calendarDefault']>): AgentPolicy => ({
  ...EMPTY_POLICY,
  calendars: Object.entries(calendars).map(([calendarId, level]) => ({
    accountId: ACCOUNT,
    calendarId,
    level,
  })),
});

const READER = agentToken('reader');
const WRITER = agentToken('writer');
const ASKER = agentToken('asker');

const agents = [
  {
    name: 'Reader',
    policy: grant({ 'cal-private': 'freeBusy', 'cal-work': 'read' }),
    token: READER,
  },
  {
    name: 'Writer',
    policy: {
      ...grant({ 'cal-team': 'write', 'cal-work': 'write' }),
      taskLists: [{ accountId: ACCOUNT, level: 'write' as const, taskListId: 'tl-1' }],
    },
    token: WRITER,
  },
  { name: 'Asker', policy: grant({ 'cal-work': 'ask' }), token: ASKER },
];

const json = <T>(result: CliResult): T => {
  expect(result.stderr).toBe('');
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as T;
};

const errorOf = (result: CliResult): { code: string; message: string } =>
  (JSON.parse(result.stderr) as { error: { code: string; message: string } }).error;

interface Listed<T> {
  readonly calendars: ReadonlyArray<T>;
}
interface CalendarRow {
  readonly access: string;
  readonly name: string;
  readonly ref: string;
  readonly writable: boolean;
}

const calendarRef = async (app: App, token: string, name: string): Promise<string> => {
  const { calendars } = json<Listed<CalendarRow>>(
    await runAgentCli(app, token, ['list_calendars']),
  );
  const found = calendars.find((entry) => entry.name === name);
  expect(found, `calendar ${name}`).toBeDefined();
  return found!.ref;
};

const click = (cdp: App['cdp'], selector: string) =>
  cdp.evaluate(($, target: string) => $.el(target)?.click(), selector);

/** Waits until the request on show takes an answer: its buttons come on a moment after it appears. */
const requestArmed = (cdp: App['cdp']) =>
  cdp.waitUntil(($) => $.el<HTMLButtonElement>('[data-testid="agent-later"]')?.disabled === false);

/** The second click of a double click whose first one brought up what is there now. */
const secondClick = async (cdp: App['cdp'], at: { readonly x: number; readonly y: number }) => {
  await cdp.mouse('mousePressed', at.x, at.y, 2);
  await cdp.mouse('mouseReleased', at.x, at.y, 2);
};

const declineAll = async (cdp: App['cdp']) => {
  for (const request of (
    await cdp.evaluate((): Promise<{ pending: ReadonlyArray<{ id: string }> }> =>
      window.calendarBridge.agentsState(),
    )
  ).pending) {
    await cdp.evaluate(async (_, id: string) => {
      await window.calendarBridge.agentsDecide(id, 'deny');
    }, request.id);
  }
};

const SEARCH_INPUT = '[data-testid="search-input"]';

/** Whether the text of the inspector's `inspector-<part>` element is `text`. */
const inspectorTextIs = ($: PageKit, part: string, text: string) =>
  $.text(`[data-testid="inspector-${part}"]`) === text;

/** Changes a <select> the way a user would, so React sees it. */
const choose = (cdp: App['cdp'], selector: string, value: string) =>
  cdp.evaluate(($, target: string, picked: string) => $.setValue(target, picked), selector, value);

const newEvent = (
  calendar: string,
  title: string,
  hour: number,
  extra: ReadonlyArray<string> = [],
) => [
  'create_event',
  '--calendar',
  calendar,
  '--title',
  title,
  '--start',
  iso(todayAt(hour)),
  '--end',
  iso(todayAt(hour + 1)),
  ...extra,
];

/** The relay with nothing but a PATH: no token, no socket. */
const runBare = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  new Promise<CliResult>((resolve) => {
    const child = spawn(process.execPath, [agentRelayPath, ...args], {
      env: { PATH: process.env['PATH'] ?? '', ...env },
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.once('close', (code) => resolve({ code: code ?? -1, stderr: '', stdout }));
  });

describe('agent gateway: other agents reach the app over the CLI and MCP', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, { agents });
    // The socket appears once the backend is up and found the seeded agents.
    const deadline = Date.now() + POLL.timeout;
    while (!existsSync(app.agentSocketPath)) {
      if (Date.now() > deadline) {
        throw new Error('the agent socket never appeared');
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });

  // A spec that failed halfway leaves its requests waiting: its retry and
  // the specs after it count the ones they made.
  afterEach(async () => {
    await declineAll(app.cdp);
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('listens on a socket only the user can open, and refuses an unknown token', async () => {
    expect(statSync(app.agentSocketPath).mode & 0o777).toBe(0o600);
    const refused = await runAgentCli(app, agentToken('nobody'), ['list_calendars']);
    expect(refused.code).toBe(3);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toMatch(/Unknown agent token/u);
  });

  it('reads follow the grant: full details, free/busy only, or nothing', async () => {
    const { calendars } = json<Listed<CalendarRow>>(
      await runAgentCli(app, READER, ['list_calendars']),
    );
    expect(calendars.map((entry) => [entry.name, entry.access, entry.writable])).toEqual([
      ['Private', 'freeBusy', false],
      ['Work', 'read', false],
    ]);

    const listed = await runAgentCli(app, READER, [
      'list_events',
      '--from',
      today.from,
      '--to',
      today.to,
    ]);
    const titles = json<{ events: ReadonlyArray<{ title: string }> }>(listed).events.map(
      (entry) => entry.title,
    );
    expect(titles).toEqual(['Standup meeting', 'Lunch with Ana']);
    // Neither the free/busy-only calendar nor the ungranted one leaks a title.
    expect(listed.stdout).not.toMatch(/Therapy|offsite/u);

    // The app's search index, held to the same grant.
    type Found = Record<'past' | 'tasks' | 'upcoming', ReadonlyArray<{ title: string }>>;
    const found = json<Found>(await runAgentCli(app, READER, ['search', '--query', 'ana lunch']));
    expect([...found.upcoming, ...found.past].map((entry) => entry.title)).toEqual([
      'Lunch with Ana',
    ]);
    for (const hiddenWord of ['therapy', 'offsite']) {
      const none = await runAgentCli(app, READER, ['search', '--query', hiddenWord]);
      expect(json<Found>(none)).toMatchObject({ past: [], tasks: [], upcoming: [] });
      expect(none.stdout).not.toMatch(/Therapy|offsite/u);
    }

    const busy = json<{ busy: ReadonlyArray<{ end: string; start: string }> }>(
      await runAgentCli(app, READER, ['get_free_busy', '--from', today.from, '--to', today.to]),
    ).busy.map((block) => Date.parse(block.start));
    // The private 14:00 block counts as busy time; the ungranted 16:00 one does not exist.
    expect(busy).toEqual([todayAt(9), todayAt(12), todayAt(14)]);
  });

  it.each([
    ['the 2026-07-28 revision', { versionNegotiation: { mode: 'auto' } }, 'modern'],
    ['a 2025-era client', undefined, 'legacy'],
  ] as const)('serves MCP to %s through the relay', async (_label, options, era) => {
    const client = new Client({ name: 'e2e-agent', version: '0.0.1' }, options);
    await client.connect(
      new StdioClientTransport({
        args: [agentRelayPath, 'mcp'],
        command: process.execPath,
        env: agentEnv(app, READER),
        stderr: 'pipe',
      }),
    );
    try {
      expect(client.getProtocolEra()).toBe(era);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(17);
      expect(tools.find((tool) => tool.name === 'create_event')?.inputSchema).toMatchObject({
        required: ['calendar', 'title'],
      });

      const result = await client.callTool({ arguments: today, name: 'list_events' });
      const text = (result.content as ReadonlyArray<{ text: string }>)[0]!.text;
      expect(JSON.parse(text)).toMatchObject({
        events: [{ title: 'Standup meeting' }, { title: 'Lunch with Ana' }],
      });

      // A refusal is a tool error the agent can read, not a broken connection.
      const refused = await client.callTool({
        arguments: { ...today, calendars: ['cal_bogus'] },
        name: 'list_events',
      });
      expect(refused.isError).toBe(true);
      expect((refused.content as ReadonlyArray<{ text: string }>)[0]!.text).toContain(
        'InvalidInput',
      );
    } finally {
      await client.close();
    }
  });

  it('a permitted write lands in the app, queues for Google and is logged', async () => {
    const work = await calendarRef(app, WRITER, 'Work');
    const created = json<{ event: { pendingSync?: boolean; title: string }; status: string }>(
      await runAgentCli(app, WRITER, newEvent(work, 'Agent dinner', 18, ['--location', 'Mochi'])),
    );
    expect(created).toMatchObject({
      event: { pendingSync: true, title: 'Agent dinner' },
      status: 'done',
    });

    await expect
      .poll(async () => (await readEvents(app.userDataDir)).map((row) => row.title), POLL)
      .toContain('Agent dinner');
    const ops = await readPendingOps(app.userDataDir);
    expect(ops.filter((op) => op.kind === 'create')).toHaveLength(1);
    // The open window repaints without a reload.
    await app.cdp.waitUntil(() => document.body.textContent.includes('Agent dinner'));

    const log = await readAgentRequests(app.userDataDir);
    expect(log[0]).toMatchObject({
      agentName: 'Writer',
      status: 'done',
      summary: { title: 'Create event “Agent dinner”' },
      tool: 'create_event',
    });
  });

  it('tasks without a due day: listed when asked for, and made without one', async () => {
    const { taskLists } = json<{ taskLists: ReadonlyArray<{ name: string; ref: string }> }>(
      await runAgentCli(app, WRITER, ['list_task_lists']),
    );
    const list = taskLists.find((entry) => entry.name === 'My Tasks')?.ref ?? '';
    const titles = async (args: ReadonlyArray<string>) =>
      json<{ tasks: ReadonlyArray<{ title: string }> }>(
        await runAgentCli(app, WRITER, ['list_tasks', ...args]),
      ).tasks.map((task) => task.title);
    expect(await titles([])).not.toContain('Renew passport');

    // Unique per attempt: a retry reuses the app, and the last attempt's task is still there.
    const title = `Sort photos ${String(Date.now())}`;
    const created = json<{ status: string; task: { dueDate?: string; title: string } }>(
      await runAgentCli(app, WRITER, ['create_task', '--list', list, '--title', title]),
    );
    expect(created).toMatchObject({ status: 'done', task: { title } });
    expect(created.task).not.toHaveProperty('dueDate');
    const undated = await titles(['--includeUndated']);
    expect(undated).toContain('Renew passport');
    expect(undated).toContain(title);
    expect((await readAgentRequests(app.userDataDir))[0]).toMatchObject({
      summary: {
        lines: ['List: My Tasks (e2e@example.com)', 'Due: (none)'],
        title: `Create task “${title}”`,
      },
      tool: 'create_task',
    });
  });

  it('an agent’s edit shows in the open inspector, and its delete closes it', async () => {
    const { cdp } = app;
    // Unique per attempt, so a retry never opens the previous attempt's event.
    const title = `Desk review ${String(Date.now())}`;
    const work = await calendarRef(app, WRITER, 'Work');
    json(await runAgentCli(app, WRITER, newEvent(work, title, 10)));
    await cdp.openInspector(`[title^=${JSON.stringify(title)}]`);
    await cdp.waitUntil(inspectorTextIs, 'title', title);
    const { events } = json<{ events: ReadonlyArray<{ ref: string; title: string }> }>(
      await runAgentCli(app, WRITER, ['list_events', '--from', today.from, '--to', today.to]),
    );
    const { ref } = events.find((entry) => entry.title === title)!;

    // Changed while it is open, by something other than the panel: it shows
    // the event as it is now, without being opened again.
    json(
      await runAgentCli(app, WRITER, [
        'update_event',
        '--ref',
        ref,
        '--title',
        `${title} (moved)`,
        '--description',
        'Bring the slides',
        '--start',
        iso(todayAt(11)),
      ]),
    );
    await cdp.waitUntil(inspectorTextIs, 'title', `${title} (moved)`);
    await cdp.waitUntil(inspectorTextIs, 'notes', 'Bring the slides');
    // Moved an hour later, the length kept: 11:00 to 12:00, no longer 10 to 11.
    expect(await cdp.evaluate(($) => $.el('[data-testid="inspector"]')!.textContent)).toMatch(
      /11:00\D+12:00/u,
    );

    // Deleted elsewhere: the panel lets go of an event that is gone.
    json(await runAgentCli(app, WRITER, ['delete_event', '--ref', ref]));
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
  });

  it('Save in an open editor keeps the notes and place an agent changed meanwhile', async () => {
    const { cdp } = app;
    const title = `Budget sync ${String(Date.now())}`;
    const work = await calendarRef(app, WRITER, 'Work');
    json(
      await runAgentCli(
        app,
        WRITER,
        newEvent(work, title, 17, ['--description', 'Old agenda', '--location', 'Room 1']),
      ),
    );
    await cdp.openEditor(`[title^=${JSON.stringify(title)}]`);
    await cdp.waitUntil(($) => $.value('[data-testid="editor-notes"]') === 'Old agenda');
    const { events } = json<{ events: ReadonlyArray<{ ref: string; title: string }> }>(
      await runAgentCli(app, WRITER, ['list_events', '--from', today.from, '--to', today.to]),
    );
    const { ref } = events.find((entry) => entry.title === title)!;

    // Edited elsewhere while the form is open, which still shows what it opened with.
    json(
      await runAgentCli(app, WRITER, [
        'update_event',
        '--ref',
        ref,
        '--description',
        'New agenda',
        '--location',
        'Room 2',
      ]),
    );
    const row = async (match: string) =>
      (await readEvents(app.userDataDir)).find((entry) => entry.title === match);
    await expect.poll(async () => (await row(title))?.description, POLL).toBe('New agenda');

    // A title-only edit: the untouched notes and location are not sent back.
    await cdp.evaluate(
      ($, renamed: string) => $.setValue('input[placeholder="Title"]', renamed),
      `${title} (renamed)`,
    );
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor-notes"]'));
    await expect.poll(async () => (await row(`${title} (renamed)`))?.title, POLL).toBeDefined();
    expect(await row(`${title} (renamed)`)).toMatchObject({
      description: 'New agenda',
      location: 'Room 2',
    });

    json(await runAgentCli(app, WRITER, ['delete_event', '--ref', ref]));
  });

  it('a search result an agent deletes goes back to the results', async () => {
    const { cdp } = app;
    const title = `Pier walk ${String(Date.now())}`;
    const work = await calendarRef(app, WRITER, 'Work');
    json(await runAgentCli(app, WRITER, newEvent(work, title, 15)));
    await cdp.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })),
    );
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), SEARCH_INPUT);
    await cdp.type(SEARCH_INPUT, title);
    // The one result the unique title matches, once the results answer it.
    await cdp.waitUntil(
      ($, want: string) =>
        $.el('[data-testid="search-results"]')?.getAttribute('aria-busy') === 'false' &&
        $.all('[data-search-result] [data-testid="search-title"]').some(
          (cell) => cell.textContent === want,
        ),
      title,
    );
    const row = await cdp.locate('[data-search-result]');
    await cdp.click(row.x, row.y);
    await cdp.waitUntil(inspectorTextIs, 'title', title);
    const { events } = json<{ events: ReadonlyArray<{ ref: string; title: string }> }>(
      await runAgentCli(app, WRITER, ['list_events', '--from', today.from, '--to', today.to]),
    );
    const { ref } = events.find((entry) => entry.title === title)!;

    json(await runAgentCli(app, WRITER, ['delete_event', '--ref', ref]));
    await cdp.waitUntil(($) => $.el('[data-testid="panel"]')?.dataset.panelKind === 'search');
    await cdp.waitUntil(($) => !$.has('[data-search-result]'));
    await cdp.pressEscape();
    await cdp.waitUntil(($) => $.el('[data-testid="panel"]')?.dataset.panelKind !== 'search');
  });

  it('refuses what the grant, the provider or the guests switch does not allow', async () => {
    const before = (await readEvents(app.userDataDir)).length;

    // Read-only grant.
    const readerWork = await calendarRef(app, READER, 'Work');
    const denied = await runAgentCli(app, READER, newEvent(readerWork, 'Nope', 19));
    expect(denied.code).toBe(1);
    expect(errorOf(denied).code).toBe('PermissionDenied');

    // No grant at all: the calendar does not exist for this agent, even with its real ref.
    const privateRef = await calendarRef(app, READER, 'Private');
    const missing = await runAgentCli(app, WRITER, newEvent(privateRef, 'Nope', 19));
    expect(errorOf(missing)).toMatchObject({ code: 'NotFound' });

    // A write grant on a calendar Google keeps read-only.
    const team = await calendarRef(app, WRITER, 'Team');
    const readOnly = await runAgentCli(app, WRITER, newEvent(team, 'Nope', 19));
    expect(errorOf(readOnly)).toMatchObject({ code: 'PermissionDenied' });
    expect(errorOf(readOnly).message).toMatch(/read-only at its provider/u);

    // Guests are off for this agent: no invitation, and no edit of an event that has guests.
    const work = await calendarRef(app, WRITER, 'Work');
    const invite = await runAgentCli(
      app,
      WRITER,
      newEvent(work, 'Nope', 19, ['--attendees', '[{"email":"ben@example.com"}]']),
    );
    expect(errorOf(invite).message).toMatch(/reaches other people/u);
    const events = json<{ events: ReadonlyArray<{ ref: string; title: string }> }>(
      await runAgentCli(app, WRITER, ['list_events', '--from', today.from, '--to', today.to]),
    ).events;
    const lunch = events.find((entry) => entry.title === 'Lunch with Ana')!;
    const retitle = await runAgentCli(app, WRITER, [
      'update_event',
      '--ref',
      lunch.ref,
      '--title',
      'Hijacked',
    ]);
    expect(errorOf(retitle).code).toBe('PermissionDenied');

    // Bad input is a usage error, not a crash.
    const invalid = await runAgentCli(app, WRITER, [
      'list_events',
      '--from',
      'whenever',
      '--to',
      'x',
    ]);
    expect(invalid.code).toBe(2);

    const rows = await readEvents(app.userDataDir);
    expect(rows).toHaveLength(before);
    expect(rows.map((row) => row.title)).not.toContain('Hijacked');
    // Refusals show up in the activity log; "not found" names nothing.
    const blocked = (await readAgentRequests(app.userDataDir)).filter(
      (row) => row.status === 'blocked',
    );
    expect(blocked.map((row) => row.agentName).sort()).toEqual([
      'Reader',
      'Writer',
      'Writer',
      'Writer',
    ]);
  });

  it('ask first: the write waits for the dialog, runs on Approve and not on Decline', async () => {
    const { cdp } = app;
    const work = await calendarRef(app, ASKER, 'Work');

    const approved = runAgentCli(app, ASKER, newEvent(work, 'Asked breakfast', 7));
    await cdp.waitUntil(($) => $.has('[data-testid="agent-approval"]'));
    const dialog = await cdp.evaluate(($) => $.el('[data-testid="agent-approval"]')!.textContent);
    expect(dialog).toContain('Asker is asking');
    expect(dialog).toContain('Create event “Asked breakfast”');
    expect(dialog).toContain('Calendar: Work (e2e@example.com)');
    // Nothing is written while the question is open.
    expect((await readEvents(app.userDataDir)).map((row) => row.title)).not.toContain(
      'Asked breakfast',
    );

    // The buttons arm a moment after a request appears.
    await cdp.waitUntil(
      ($) => $.el<HTMLButtonElement>('[data-testid="agent-approve"]')?.disabled === false,
    );
    await click(cdp, '[data-testid="agent-approve"]');
    expect(json<{ status: string }>(await approved).status).toBe('done');
    await expect
      .poll(async () => (await readEvents(app.userDataDir)).map((row) => row.title), POLL)
      .toContain('Asked breakfast');
    await cdp.waitUntil(($) => !$.has('[data-testid="agent-approval"]'));

    const declined = runAgentCli(app, ASKER, newEvent(work, 'Asked brunch', 8));
    await cdp.waitUntil(($) =>
      $.text('[data-testid="agent-approval-title"]').includes('Asked brunch'),
    );
    await cdp.waitUntil(
      ($) => $.el<HTMLButtonElement>('[data-testid="agent-deny"]')?.disabled === false,
    );
    await click(cdp, '[data-testid="agent-deny"]');
    const result = await declined;
    expect(result.code).toBe(1);
    expect(errorOf(result).message).toMatch(/declined/u);
    expect((await readEvents(app.userDataDir)).map((row) => row.title)).not.toContain(
      'Asked brunch',
    );

    const asked = (await readAgentRequests(app.userDataDir)).filter(
      (row) => row.agentName === 'Asker',
    );
    expect(asked.map((row) => row.status)).toEqual(['denied', 'done']);
  });

  it('Escape closes only the request on top, and the calendar ignores keys behind it', async () => {
    const { cdp } = app;
    const work = await calendarRef(app, ASKER, 'Work');
    const key = (init: { key: string; metaKey?: boolean }) =>
      cdp.evaluate((_, options: { key: string; metaKey?: boolean }) => {
        window.dispatchEvent(new KeyboardEvent('keydown', options));
      }, init);

    // A half-written event (⌘N), then a request on top of it.
    await key({ key: 'n', metaKey: true });
    await cdp.waitUntil(() => document.body.textContent.includes('New event'));
    await cdp.showEditorView('form');
    await cdp.evaluate(($) => $.setValue('input[placeholder="Title"]', 'Half written'));
    const first = runAgentCli(app, ASKER, newEvent(work, 'Asked lunch', 12));
    await cdp.waitUntil(($) => $.has('[data-testid="agent-approval"]'));

    // One Escape: the request goes, the draft stays.
    await requestArmed(cdp);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="agent-approval"]'));
    expect(await cdp.evaluate(($) => $.value('input[placeholder="Title"]'))).toBe('Half written');
    // The second leaves the editor, asking first: it holds the title.
    await cdp.discardEditor();

    // Behind a request, the calendar's own keys do nothing.
    const second = runAgentCli(app, ASKER, newEvent(work, 'Asked dinner', 19));
    await cdp.waitUntil(($) =>
      $.text('[data-testid="agent-approval-title"]').includes('Asked dinner'),
    );
    const title = await cdp.evaluate(($) => $.text('h1'));
    await key({ key: 'ArrowRight' });
    await key({ key: 'k', metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await cdp.evaluate(($) => $.text('h1'))).toBe(title);
    expect(await cdp.evaluate(($) => $.count('[role="dialog"]'))).toBe(1);

    await declineAll(cdp);
    expect((await first).code).toBe(1);
    expect((await second).code).toBe(1);
    await cdp.waitUntil(($) => !$.has('[data-testid="agent-approval"]'));
  });

  it('focus is back in the field it left once the queued requests are answered', async () => {
    const { cdp } = app;
    const work = await calendarRef(app, ASKER, 'Work');
    const TITLE = 'input[placeholder="Title"]';
    const DIALOG = '[data-testid="agent-approval"]';
    // Typing a new event's title when four requests come in.
    await cdp.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
    });
    await cdp.waitUntil(($, title: string) => $.has(title), TITLE);
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.el(title)!.focus(), TITLE);
    await cdp.waitUntil(($, title: string) => document.activeElement === $.el(title), TITLE);
    const asks = [12, 14, 16, 18].map((hour) =>
      runAgentCli(app, ASKER, newEvent(work, `Asked at ${String(hour)}`, hour)),
    );
    // The dialog itself counts them, so all are queued behind it, not still
    // on their way to the renderer.
    await cdp.waitUntil(($, dialog: string) => $.text(dialog).includes('1 of 4'), DIALOG);
    expect(
      await cdp.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'the dialog itself has the focus, not a button that Space or Return would press',
    ).toBe('Agent request');

    // Each answer opens the next request in a dialog of its own, whichever
    // way it was given: Escape, Decline (whose click disables the button
    // and drops focus on the page) or a click on the scrim.
    await requestArmed(cdp);
    await cdp.pressEscape();
    await cdp.waitUntil(($, dialog: string) => $.text(dialog).includes('1 of 3'), DIALOG);
    await cdp.waitUntil(
      ($) => $.el<HTMLButtonElement>('[data-testid="agent-deny"]')?.disabled === false,
    );
    await cdp.clickTestId('agent-deny');
    await cdp.waitUntil(($, dialog: string) => $.text(dialog).includes('1 of 2'), DIALOG);
    await requestArmed(cdp);
    await cdp.click(8, 8);
    await cdp.waitUntil(
      ($, dialog: string) => $.has(dialog) && !$.text(dialog).includes(' of '),
      DIALOG,
    );
    await requestArmed(cdp);
    await cdp.pressEscape();
    await cdp.waitUntil(($, dialog: string) => !$.has(dialog), DIALOG);
    expect(
      await cdp.evaluate(($, title: string) => document.activeElement === $.el(title), TITLE),
    ).toBe(true);

    await declineAll(cdp);
    for (const ask of asks) {
      expect((await ask).code).toBe(1);
    }
    await cdp.pressEscape();
    await cdp.waitUntil(() => !document.body.textContent.includes('New event'));
  });

  it('keys meant for the title and the second click of a double click put no request aside', async () => {
    const { cdp } = app;
    const work = await calendarRef(app, ASKER, 'Work');
    const TITLE = 'input[placeholder="Title"]';
    const DIALOG = '[data-testid="agent-approval"]';
    await cdp.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
    });
    await cdp.waitUntil(($, title: string) => $.has(title), TITLE);
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.el(title)!.focus(), TITLE);
    await cdp.waitUntil(($, title: string) => document.activeElement === $.el(title), TITLE);
    const asks = [12, 14].map((hour) =>
      runAgentCli(app, ASKER, newEvent(work, `Asked at ${String(hour)}`, hour)),
    );
    await cdp.waitUntil(($, dialog: string) => $.text(dialog).includes('1 of 2'), DIALOG);

    // Still typing as the dialog takes the focus: Return presses nothing,
    // neither at once nor when the buttons have come on.
    await cdp.pressReturn();
    await requestArmed(cdp);
    await cdp.pressReturn();
    expect(await cdp.evaluate(($, dialog: string) => $.text(dialog), DIALOG)).toContain('1 of 2');

    // Later brings up the next request. Escape and a click beside it do
    // nothing yet: sent from the page, so they come before its buttons do.
    const later = await cdp.locate('[data-testid="agent-later"]');
    const next = await cdp.evaluate(async ($, dialog: string) => {
      const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
      $.el('[data-testid="agent-later"]')!.click();
      await settled();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settled();
      const scrim = $.el(dialog)!
        .closest('[role="dialog"]')!
        .parentElement!.querySelector<HTMLButtonElement>(':scope > button')!;
      scrim.click();
      await settled();
      return $.text(dialog);
    }, DIALOG);
    expect(next).toContain('Asked at');
    expect(next).not.toContain(' of ');

    // The second click of a slow double click, on Later or beside the
    // dialog, and Escape still held down: not meant for this request either.
    await requestArmed(cdp);
    await secondClick(cdp, later);
    await secondClick(cdp, { x: 8, y: 8 });
    await cdp.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true }));
    });
    expect(await cdp.evaluate(($, dialog: string) => $.has(dialog), DIALOG)).toBe(true);

    await declineAll(cdp);
    for (const ask of asks) {
      expect((await ask).code).toBe(1);
    }
    await cdp.waitUntil(($, dialog: string) => !$.has(dialog), DIALOG);
    await cdp.pressEscape();
    await cdp.waitUntil(() => !document.body.textContent.includes('New event'));
  });

  it('Settings → Agents: answering one request disarms the next one sliding up', async () => {
    const work = await calendarRef(app, ASKER, 'Work');
    const first = runAgentCli(app, ASKER, newEvent(work, 'Asked lunch', 12));
    const second = runAgentCli(app, ASKER, newEvent(work, 'Asked dinner', 19));
    const settings = await app.openSettings('agents');
    try {
      const rows = '[data-testid="agent-pending-row"]';
      await settings.waitUntil(($, pending: string) => $.count(pending) === 2, rows);
      await settings.waitUntil(($) =>
        $.all<HTMLButtonElement>('[data-testid="agent-pending-approve"]').every(
          (button) => !button.disabled,
        ),
      );
      await click(settings, '[data-testid="agent-pending-approve"]');
      // The other request now sits where the click landed: not armed yet,
      // so a double click cannot approve it unread.
      await settings.waitUntil(($, pending: string) => $.count(pending) === 1, rows);
      expect(
        await settings.evaluate(
          ($) => $.el<HTMLButtonElement>('[data-testid="agent-pending-approve"]')!.disabled,
        ),
      ).toBe(true);
      await settings.waitUntil(
        ($) => $.el<HTMLButtonElement>('[data-testid="agent-pending-decline"]')?.disabled === false,
      );
      // Nor can one slower than that.
      await secondClick(settings, await settings.locate('[data-testid="agent-pending-approve"]'));
      await click(settings, '[data-testid="agent-pending-decline"]');
      // One approved, one declined — whichever the pane listed first.
      expect((await Promise.all([first, second])).map((result) => result.code).sort()).toEqual([
        0, 1,
      ]);
    } finally {
      await app.closeSettings();
    }
  });

  it('Settings → Agents: create an agent, grant it, and remove it', async () => {
    const cdp = await app.openSettings('agents');
    await cdp.waitUntil(($) => $.has('[data-testid="agents-section"]'));
    // The seeded agents are listed (a retried run may also still show its own).
    const listed = await cdp.evaluate(($) =>
      $.all('[data-testid="agent-row"]').map((row) => row.dataset.agentName),
    );
    expect(listed).toEqual(expect.arrayContaining(agents.map((agent) => agent.name)));
    // The activity of the earlier tests is listed, newest first.
    await cdp.waitUntil(($) =>
      $.text('[data-testid="agent-activity"]').includes('Asked breakfast'),
    );

    // Unique per attempt, so a retry never trips over the previous one's agent.
    const name = `Hermes ${Date.now()}`;
    await cdp.type('[data-testid="agent-name"]', name);
    await click(cdp, '[data-testid="agent-create"]');
    const token = await cdp.waitForValue(($) => $.text('[data-testid="agent-token"]'));
    expect(token).toMatch(/^may_[\w-]{43}$/u);
    const config = JSON.parse(
      await cdp.evaluate(($) => $.el('[data-testid="agent-mcp-config"]')!.textContent),
    ) as { mcpServers: Record<string, { args: Array<string>; env: Record<string, string> }> };
    // The harness runs the app unpackaged, which names itself as a dev build.
    const entry = config.mcpServers['maytide-dev'];
    expect(entry?.args.at(-1)).toBe('mcp');
    expect(entry?.env).toEqual({ MAYTIDE_AGENT_TOKEN: token });

    // A new agent can connect and sees nothing.
    expect(json<Listed<CalendarRow>>(await runAgentCli(app, token, ['list_calendars']))).toEqual({
      calendars: [],
    });

    // Granting takes effect on the next call — no reconnect, no restart.
    await cdp.waitUntil(($) => $.has('[data-testid="agent-calendar-default"]'));
    await choose(cdp, '[data-testid="agent-calendar-default"]', 'read');
    await choose(cdp, '[data-testid="agent-calendar-cal-private"]', 'none');
    await expect
      .poll(
        async () =>
          json<Listed<CalendarRow>>(
            await runAgentCli(app, token, ['list_calendars']),
          ).calendars.map((entry) => [entry.name, entry.access]),
        // Each probe is a real call: stay far below the per-agent rate limit.
        { ...POLL, interval: 500 },
      )
      .toEqual([
        ['Team', 'read'],
        ['Work', 'read'],
      ]);

    const row = `[data-agent-name="${name}"]`;
    const confirm = `${row} [data-testid="agent-confirm"]`;
    // A new token asks first; cancelling keeps the current one working.
    await click(cdp, `${row} [data-testid="agent-rotate"]`);
    await cdp.waitUntil(
      ($, dialog: string) => $.text(dialog).includes('Replace the token for'),
      confirm,
    );
    // The question and its consequence are the dialog's accessible name and
    // description: focus lands on Cancel, so that is what is announced.
    expect(
      await cdp.evaluate(($, target: string) => {
        const dialog = $.el(target)!;
        return ['aria-labelledby', 'aria-describedby'].map(
          (attr) => document.getElementById(dialog.getAttribute(attr) ?? '')?.textContent,
        );
      }, confirm),
    ).toEqual([
      `Replace the token for “${name}”?`,
      `The current token stops working now: ${name} cannot connect until you give it the new one.`,
    ]);
    await click(cdp, `${row} [data-testid="agent-confirm-no"]`);
    await cdp.waitUntil(($, dialog: string) => !$.has(dialog), confirm);
    expect((await runAgentCli(app, token, ['list_calendars'])).code).toBe(0);

    // So does a removal.
    await click(cdp, `${row} [data-testid="agent-remove"]`);
    await cdp.waitUntil(
      ($, dialog: string, agent: string) => $.text(dialog).includes(`Remove “${agent}”?`),
      confirm,
      name,
    );
    await click(cdp, `${row} [data-testid="agent-confirm-yes"]`);
    await cdp.waitUntil(($, agent: string) => !$.has(agent), row);
    const gone = await runAgentCli(app, token, ['list_calendars']);
    expect(gone.code).toBe(3);
    await app.closeSettings();
  });

  it('Settings → Agents: each new token stays until it is put away or its agent removed', async () => {
    const cdp = await app.openSettings('agents');
    const shown = () =>
      cdp.evaluate(($) => $.all('[data-testid="agent-token"]').map((token) => token.textContent));
    const add = async (name: string): Promise<string> => {
      // The form comes with the loaded list, and Add is off while a request runs.
      await cdp.waitUntil(($) => $.has('[data-testid="agent-name"]'));
      const before = await shown();
      await cdp.type('[data-testid="agent-name"]', name);
      await cdp.waitUntil(
        ($) => $.el<HTMLButtonElement>('[data-testid="agent-create"]')?.disabled === false,
      );
      await click(cdp, '[data-testid="agent-create"]');
      return cdp.waitForValue(
        ($, known: ReadonlyArray<string>) =>
          $.all('[data-testid="agent-token"]')
            .map((token) => token.textContent)
            .find((token) => !known.includes(token)),
        before,
      );
    };
    const press = async (agent: string, action: 'remove' | 'rotate') => {
      const row = `[data-agent-name="${agent}"]`;
      await cdp.waitUntil(
        ($, target: string) => $.el<HTMLButtonElement>(target)?.disabled === false,
        `${row} [data-testid="agent-${action}"]`,
      );
      await click(cdp, `${row} [data-testid="agent-${action}"]`);
      await cdp.waitUntil(
        ($, target: string) => $.has(target),
        `${row} [data-testid="agent-confirm-yes"]`,
      );
      await click(cdp, `${row} [data-testid="agent-confirm-yes"]`);
    };
    const kept = `Kept ${Date.now()}`;
    const typo = `Typo ${Date.now()}`;
    try {
      // The first token is not copied yet when the second agent is added.
      const first = await add(kept);
      const second = await add(typo);
      expect(await shown()).toEqual([first, second]);

      // Removing one agent takes its dead token along, and nothing of the other.
      await click(cdp, `[data-agent-name="${kept}"] [data-testid="agent-edit"]`);
      const editor = `[data-agent-name="${kept}"] [data-testid="agent-grant"]`;
      await cdp.waitUntil(($, target: string) => $.has(target), editor);
      await press(typo, 'remove');
      await cdp.waitUntil(($) => $.count('[data-testid="agent-token"]') === 1);
      expect(await shown()).toEqual([first]);
      expect(await cdp.evaluate(($, target: string) => $.has(target), editor)).toBe(true);

      // A replaced token takes the place of the one that stopped working.
      await press(kept, 'rotate');
      await cdp.waitUntil(
        ($, old: string) => ![old, ''].includes($.text('[data-testid="agent-token"]')),
        first,
      );
      expect(await shown()).toHaveLength(1);

      // Putting one away slides the next one's Done under the pointer: a
      // double click must not put that one away too.
      const third = await add(typo);
      // Every one of them: the panel that stays has to disarm again.
      const doneIsOn = () =>
        cdp.waitUntil(($) =>
          $.all<HTMLButtonElement>('[data-testid="agent-token-done"]').every(
            (button) => !button.disabled,
          ),
        );
      await doneIsOn();
      await click(cdp, '[data-testid="agent-token-done"]');
      await click(cdp, '[data-testid="agent-token-done"]');
      expect(await shown()).toEqual([third]);
      await doneIsOn();
      await secondClick(cdp, await cdp.locate('[data-testid="agent-token-done"]'));
      expect(await shown()).toEqual([third]);
      await click(cdp, '[data-testid="agent-token-done"]');
      await cdp.waitUntil(($) => !$.has('[data-testid="agent-token-panel"]'));
      for (const name of [kept, typo]) {
        await press(name, 'remove');
        await cdp.waitUntil(($, row: string) => !$.has(row), `[data-agent-name="${name}"]`);
      }
    } finally {
      await app.closeSettings();
    }
  });

  it('Settings → Agents: putting a token away disarms the requests that slide up', async () => {
    const work = await calendarRef(app, ASKER, 'Work');
    const ask = runAgentCli(app, ASKER, newEvent(work, 'Asked supper', 20));
    const cdp = await app.openSettings('agents');
    const enabled = (testId: string) =>
      cdp.waitUntil(
        ($, target: string) => $.el<HTMLButtonElement>(target)?.disabled === false,
        `[data-testid="${testId}"]`,
      );
    const name = `Passing ${Date.now()}`;
    const row = `[data-agent-name="${name}"]`;
    try {
      await cdp.waitUntil(($) => $.has('[data-testid="agent-pending-row"]'));
      await cdp.type('[data-testid="agent-name"]', name);
      await enabled('agent-create');
      await click(cdp, '[data-testid="agent-create"]');
      await enabled('agent-token-done');
      await enabled('agent-pending-approve');
      await click(cdp, '[data-testid="agent-token-done"]');
      expect(
        await cdp.evaluate(($) => [
          $.has('[data-testid="agent-token-panel"]'),
          $.el<HTMLButtonElement>('[data-testid="agent-pending-approve"]')?.disabled,
        ]),
      ).toEqual([false, true]);

      await enabled('agent-pending-decline');
      await click(cdp, '[data-testid="agent-pending-decline"]');
      expect((await ask).code).toBe(1);
      await cdp.waitUntil(
        ($, target: string) => $.el<HTMLButtonElement>(target)?.disabled === false,
        `${row} [data-testid="agent-remove"]`,
      );
      await click(cdp, `${row} [data-testid="agent-remove"]`);
      await cdp.waitUntil(
        ($, target: string) => $.has(target),
        `${row} [data-testid="agent-confirm-yes"]`,
      );
      await click(cdp, `${row} [data-testid="agent-confirm-yes"]`);
      await cdp.waitUntil(($, target: string) => !$.has(target), row);
    } finally {
      await app.closeSettings();
    }
  });

  it('Settings → Agents: a calendar that became read-only still shows the access given to it', async () => {
    const cdp = await app.openSettings('agents');
    const row = '[data-agent-name="Writer"]';
    try {
      await cdp.waitUntil(($, target: string) => $.has(target), row);
      await click(cdp, `${row} [data-testid="agent-edit"]`);
      const team = `${row} [data-testid="agent-calendar-cal-team"]`;
      await cdp.waitUntil(($, target: string) => $.has(target), team);
      // Team is read-only, and Writer was given "Read and write": it still reads it.
      expect(await cdp.evaluate(($, target: string) => $.value(target), team)).toBe('write');
    } finally {
      await app.closeSettings();
    }
  });

  it('Settings → Agents: installs the maytide-dev command, removes it, and leaves another program alone', async () => {
    // The harness points the folder under the temp profile; a retried run starts without a link.
    const link = join(app.commandDir, 'maytide-dev');
    rmSync(link, { force: true });
    const cdp = await app.openSettings('agents');
    const line = '[data-testid="agents-command"]';
    const kind = (expected: string) =>
      cdp.waitUntil(
        ($, target: string, value: string) => $.el(target)?.dataset.kind === value,
        line,
        expected,
      );
    await kind('absent');

    // The folder is writable, so no password dialog: the link points at the wrapper.
    await click(cdp, '[data-testid="agents-command-install"]');
    await kind('installed');
    expect(readlinkSync(link)).toMatch(/\/resources\/maytide-cli$/u);
    expect(await cdp.evaluate(($) => $.text('[data-testid="agents-command-text"]'))).toBe(
      `The maytide-dev command is installed at ${link}.`,
    );

    await click(cdp, '[data-testid="agents-command-remove"]');
    await kind('absent');
    expect(existsSync(link)).toBe(false);

    // Something that is not Maytide's at that name: nothing is offered.
    await app.closeSettings();
    writeFileSync(link, '#!/bin/sh\n');
    try {
      const reopened = await app.openSettings('agents');
      await reopened.waitUntil(($, target: string) => $.el(target)?.dataset.kind === 'taken', line);
      expect(
        await reopened.evaluate(($) => [
          $.has('[data-testid="agents-command-install"]'),
          $.has('[data-testid="agents-command-remove"]'),
        ]),
      ).toEqual([false, false]);
      await app.closeSettings();
    } finally {
      rmSync(link, { force: true });
    }
  });

  it('the relay answers --version and --help without a token or a running app', async () => {
    expect((await runBare(['--version'])).stdout).toMatch(/^\d+\.\d+\.\d+/u);
    expect((await runBare(['--help'])).stdout).toContain('maytide-cli mcp');
    // Through the PATH link the wrapper names it `maytide`, and so does the usage.
    const linked = (await runBare(['--help'], { MAYTIDE_CLI_NAME: 'maytide' })).stdout;
    expect(linked).toContain('  maytide mcp');
    expect(linked).not.toContain('maytide-cli');
    // A command without a token is refused before anything is contacted.
    expect((await runBare(['list_calendars'])).code).toBe(2);
  });
});
