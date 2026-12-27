import { type AgentPolicy, EMPTY_POLICY } from '@calendar/agent';
import { Account, CalendarInfo } from '@calendar/core';
import type { GoogleFixture } from '@calendar/sync/testing/googleFixture';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { agentToken, type App, launchApp, readAgents, readCalendars } from './harness.ts';

// Calendars made, renamed, deleted and left, from Settings › Accounts and
// from the sidebar's right click, against the fake Google API: it refuses
// what Google's reference refuses, and the account holds the app's scopes.
const EMAIL = 'e2e@example.com';
const TEAM = 'team@group.calendar.google.com';
const KIMS = 'kims@group.calendar.google.com';
/** In an account that is signed out, so nothing can be made there. */
const OLD = 'old@group.calendar.google.com';
const POLL = { timeout: 15_000 };

const googleFixture: GoogleFixture = {
  accounts: [
    { email: EMAIL, id: 'acc-e2e', tasksEnabled: false },
    { email: 'out@example.com', id: 'acc-out', signedOut: true, tasksEnabled: false },
  ],
  calendars: [
    { accessRole: 'owner', id: 'cal-work', primary: true, summary: 'Work' },
    { accessRole: 'owner', id: TEAM, summary: 'Team' },
    { accessRole: 'reader', dataOwner: 'kim@example.com', id: KIMS, summary: 'Kim' },
  ],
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
    Account.make({
      contactsEnabled: false,
      createdAt: 2,
      email: 'out@example.com',
      id: 'acc-out',
      provider: 'google',
      status: 'reauth_required',
      tasksEnabled: false,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-out',
      colorHex: '#16a765',
      id: OLD,
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      removal: 'delete',
      summary: 'Old',
      timeZone: 'UTC',
    }),
  ],
  events: [],
};

const granted: AgentPolicy = {
  ...EMPTY_POLICY,
  calendars: [
    { accountId: 'acc-e2e', calendarId: TEAM, level: 'write' },
    { accountId: 'acc-e2e', calendarId: 'cal-work', level: 'read' },
  ],
};

// No retry: the steps share one account, and each stands on the one before.
describe('managing calendars (fake Google)', { retry: 0 }, () => {
  let app: App;
  let settings: App['cdp'];
  beforeAll(async () => {
    app = await launchApp(seed, {
      agents: [{ name: 'Hermes', policy: granted, token: agentToken('hermes') }],
      google: { fixture: googleFixture },
    });
    settings = await app.openSettings('accounts');
    await settings.waitUntil(
      ($, id: string) => $.has(`[data-testid="calendar-options-${id}"]`),
      TEAM,
    );
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });

  const press = async (cdp: App['cdp'], testId: string) => {
    const at = await cdp.locate(`[data-testid="${testId}"]`);
    await cdp.click(at.x, at.y);
  };
  const names = async () =>
    (await readCalendars(app.userDataDir))
      .filter((calendar) => calendar.accountId === 'acc-e2e')
      .map((calendar) => calendar.summary)
      .sort();
  /** The window follows the database: its dialog closes and its rows move a moment later. */
  const settled = (shown: ReadonlyArray<string>) =>
    settings.waitUntil(
      ($, wanted: ReadonlyArray<string>) =>
        !$.has('[role="dialog"]') &&
        $.all('[data-testid^="calendar-options-"]')
          .map((button) => button.getAttribute('aria-label'))
          .sort()
          .join() === wanted.map((name) => `${name}: options`).join(),
      shown,
    );
  // The harness's pointer has the left button only.
  const rightClick = (id: string) =>
    app.cdp.evaluate(($, calendarId: string) => {
      const row = $.el(`[data-testid="sidebar-calendar-${calendarId}"]`)!;
      const box = row.getBoundingClientRect();
      row.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          button: 2,
          cancelable: true,
          clientX: box.left + 20,
          clientY: box.top + 5,
        }),
      );
    }, id);

  it('offers each calendar what its account may do with it', async () => {
    expect(await settings.evaluate(($) => $.has('[data-testid="calendar-options-cal-work"]'))).toBe(
      false,
    );
    await press(settings, `calendar-options-${KIMS}`);
    await settings.waitUntil(($) => $.has('[data-testid="calendar-menu-remove"]'));
    expect(
      await settings.evaluate(($) => ({
        remove: $.el('[data-testid="calendar-menu-remove"]')?.textContent,
        rename: $.has('[data-testid="calendar-menu-rename"]'),
      })),
    ).toEqual({ remove: 'Unsubscribe…', rename: false });
    await press(settings, 'calendar-menu-remove');
    await settings.waitUntil(($) => $.has('[data-testid="remove-calendar-question"]'));
    expect(
      await settings.evaluate(($) => $.text('[data-testid="remove-calendar-question"]')),
    ).toContain('They stay for everyone else.');
    await press(settings, 'calendar-dialog-confirm');
    await expect.poll(names, POLL).toEqual(['Team', 'Work']);
    await settled(['Old', 'Team']);
  });

  it('makes a calendar in the account it was asked for in, and renames it', async () => {
    await press(settings, 'new-calendar-acc-e2e');
    await settings.waitUntil(($) => $.has('[data-testid="new-calendar-title"]'));
    await settings.evaluate(($) => $.setValue('[data-testid="new-calendar-title"]', 'Trips'));
    await press(settings, 'calendar-dialog-confirm');
    await expect.poll(names, POLL).toEqual(['Team', 'Trips', 'Work']);
    await settled(['Old', 'Team', 'Trips']);

    await press(settings, `calendar-options-${TEAM}`);
    await press(settings, 'calendar-menu-rename');
    await settings.waitUntil(($) => $.has('[data-testid="rename-calendar-title"]'));
    await settings.evaluate(($) => $.setValue('[data-testid="rename-calendar-title"]', 'Crew'));
    await press(settings, 'calendar-dialog-confirm');
    await expect.poll(names, POLL).toEqual(['Crew', 'Trips', 'Work']);
    await settled(['Crew', 'Old', 'Trips']);
  });

  it('offers no new calendar in an account that is signed out', async () => {
    const { cdp } = app;
    await rightClick(OLD);
    await cdp.waitUntil(($) => $.has('[data-testid="calendar-menu-rename"]'));
    expect(await cdp.evaluate(($) => $.has('[data-testid="calendar-menu-new"]'))).toBe(false);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[data-testid="calendar-menu-rename"]'));
  });

  it('deletes one from the sidebar after asking, and no agent keeps access to it', async () => {
    const { cdp } = app;
    await cdp.waitUntil(
      ($, id: string) => $.text(`[data-testid="sidebar-calendar-${id}"]`) === 'Crew',
      TEAM,
    );
    await rightClick(TEAM);
    await cdp.waitUntil(($) => $.has('[data-testid="calendar-menu-new"]'));
    await press(cdp, 'calendar-menu-remove');
    await cdp.waitUntil(($) => $.has('[data-testid="remove-calendar-question"]'));
    const asked = await cdp.evaluate(
      ($) =>
        $.el('[data-testid="remove-calendar-question"]')!.closest('[role="dialog"]')!.textContent,
    );
    expect(asked).toContain('Delete “Crew”?');
    expect(asked).toContain('everyone it is shared with');
    // Cancel has the keyboard: Return keeps the calendar.
    expect(await cdp.evaluate(() => document.activeElement?.textContent)).toBe('Cancel');
    await press(cdp, 'calendar-dialog-confirm');
    await expect.poll(names, POLL).toEqual(['Trips', 'Work']);
    await expect
      .poll(async () => (await readAgents(app.userDataDir))[0]?.policy.calendars, POLL)
      .toEqual([{ accountId: 'acc-e2e', calendarId: 'cal-work', level: 'read' }]);
  });
});
