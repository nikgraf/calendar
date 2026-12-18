import { existsSync } from 'node:fs';
import { type AgentPolicy, EMPTY_POLICY } from '@calendar/agent';
import { Account } from '@calendar/core';
import type { GoogleFixture } from '@calendar/sync/testing/googleFixture';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  agentToken,
  type App,
  type CliResult,
  launchApp,
  readAgentRequests,
  readAgents,
  readCalendars,
  readEvents,
  runAgentCli,
} from './harness.ts';

// An agent makes a calendar of its own and fills it: the request waits for
// the approval dialog, Approve makes the calendar in the Google account
// and gives the agent write access to it, and the events that follow go in
// without another question, also after a change in the grant editor that
// was open meanwhile. Against the fake Google API, whose account is
// signed in: the tokenless seed of agentGateway.e2e.ts could make none.
const POLL = { timeout: 15_000 };
const HERMES = agentToken('hermes');
const EMAIL = 'e2e@example.com';

const googleFixture: GoogleFixture = {
  accounts: [{ email: EMAIL, id: 'acc-e2e', tasksEnabled: false }],
  calendars: [{ accessRole: 'owner', id: 'cal-work', primary: true, summary: 'Work' }],
  events: {},
};

const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: EMAIL,
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: [],
  // A fixed primary zone: the times the gateway prints do not depend on the machine.
  deviceSettings: { timeZones: { primary: 'UTC', zones: ['device', 'UTC'] } },
  events: [],
};

/** Every write of this agent asks first. */
const asker: AgentPolicy = { ...EMPTY_POLICY, calendarDefault: 'ask' };

const json = <T>(result: CliResult): T => {
  expect(result.stderr).toBe('');
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as T;
};

const click = (cdp: App['cdp'], selector: string) =>
  cdp.evaluate(($, target: string) => $.el(target)?.click(), selector);

/** Tomorrow's date, YYYY-MM-DD: the session's day, whatever today is. */
const tomorrow = (): string =>
  new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe('agent gateway: an agent creates a calendar of its own (fake Google)', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, {
      agents: [{ name: 'Hermes', policy: asker, token: HERMES }],
      google: { fixture: googleFixture },
    });
    const deadline = Date.now() + POLL.timeout;
    while (!existsSync(app.agentSocketPath)) {
      if (Date.now() > deadline) {
        throw new Error('the agent socket never appeared');
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }, 60_000);

  afterAll(async () => {
    await app?.stop();
  });

  it('asks in the dialog, creates it on Approve, and the agent fills it unasked', async () => {
    const { cdp } = app;
    // The account is there for the agent once the first pull listed a calendar in it.
    await expect
      .poll(
        async () =>
          json<{ calendars: ReadonlyArray<{ name: string }> }>(
            await runAgentCli(app, HERMES, ['list_calendars']),
          ).calendars.map((calendar) => calendar.name),
        POLL,
      )
      .toContain('Work');
    // Settings › Agents is open on Hermes's grant while the request comes in.
    const settings = await app.openSettings('agents');
    await settings.waitUntil(($) => $.has('[data-testid="agent-edit"]'));
    await click(settings, '[data-testid="agent-edit"]');
    await settings.waitUntil(($) => $.has('[data-testid="agent-grant"]'));

    const created = runAgentCli(app, HERMES, [
      'create_calendar',
      '--account',
      EMAIL,
      '--title',
      'Effect Days',
    ]);
    await cdp.waitUntil(($) => $.has('[data-testid="agent-approval"]'));
    const dialog = await cdp.evaluate(($) => $.el('[data-testid="agent-approval"]')!.textContent);
    expect(dialog).toContain('Hermes is asking');
    expect(dialog).toContain('Create calendar “Effect Days”');
    expect(dialog).toContain(`Account: ${EMAIL}`);
    expect(dialog).toContain('Access for Hermes: Read and write');
    // Nothing is made while the question is open.
    expect(
      (await readCalendars(app.userDataDir)).map((calendar) => calendar.summary),
    ).not.toContain('Effect Days');

    // The buttons arm a moment after a request appears.
    await cdp.waitUntil(
      ($) => $.el<HTMLButtonElement>('[data-testid="agent-approve"]')?.disabled === false,
    );
    await click(cdp, '[data-testid="agent-approve"]');
    const result = json<{
      calendar: { access: string; name: string; ref: string };
      status: string;
    }>(await created);
    expect(result).toMatchObject({
      calendar: { access: 'write', account: EMAIL, name: 'Effect Days' },
      status: 'done',
    });
    const calendar = (await readCalendars(app.userDataDir)).find(
      (entry) => entry.summary === 'Effect Days',
    );
    expect(calendar?.id).toMatch(/^created-/u);
    await cdp.waitUntil(($) => !$.has('[data-testid="agent-approval"]'));

    // The open editor shows the new access, and a change made there after
    // the approval keeps it: the editor's own copy of the grant predates it.
    await settings.waitUntil(
      ($, id: string) =>
        $.el<HTMLSelectElement>(`[data-testid="agent-calendar-${id}"]`)?.value === 'write',
      calendar!.id,
    );
    await click(settings, '[data-testid="agent-contacts"]');
    await expect
      .poll(async () => (await readAgents(app.userDataDir))[0]?.policy.contacts, POLL)
      .toBe(true);
    expect((await readAgents(app.userDataDir))[0]?.policy.calendars).toEqual([
      { accountId: 'acc-e2e', calendarId: calendar!.id, level: 'write' },
    ]);

    // The first session goes in at once: a question would hold the call 25 s
    // and answer pending_approval instead.
    const title = 'Your Next Million Users Will Ask Their Agent First';
    const session = json<{ status: string }>(
      await runAgentCli(app, HERMES, [
        'create_event',
        '--calendar',
        result.calendar.ref,
        '--title',
        title,
        '--start',
        `${tomorrow()}T09:30:00`,
        '--end',
        `${tomorrow()}T10:00:00`,
        '--timeZone',
        'Europe/Rome',
      ]),
    );
    expect(session.status).toBe('done');
    await expect
      .poll(
        async () =>
          (await readEvents(app.userDataDir))
            .filter((event) => event.calendarId === calendar!.id)
            .map((event) => [event.title, event.startTimeZone]),
        POLL,
      )
      .toEqual([[title, 'Europe/Rome']]);
    expect(
      (await readAgentRequests(app.userDataDir)).map((row) => `${row.tool}: ${row.status}`).sort(),
    ).toEqual(['create_calendar: done', 'create_event: done']);
  });
});
