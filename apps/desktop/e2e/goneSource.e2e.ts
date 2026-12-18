import type { AppleCalendarJson } from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  CalendarInfo,
  EventRecord,
  PendingOp,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readAccounts, readEvents, readPendingOps } from './harness.ts';

// Two Apple events moved to Google, their copies still queued (the account
// has no token, so nothing is pushed), and the Apple calendar they came
// from deleted since: the harness's EventKit has no `ek-gone`, so making
// either again answers `notFound: calendar ek-gone`, as the bridge does.
// Discarding one, and removing the account with the other, asks before
// the event goes for good. Date-independent: two hours from now.
const POLL = { timeout: 15_000 };
const HOUR = 60 * 60 * 1000;
const start = Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR;

const home: AppleCalendarJson = {
  allowsModifications: true,
  colorHex: '#34c759',
  id: 'ek-home',
  isDefault: true,
  sourceTitle: 'iCloud',
  sourceType: 'calDAV',
  title: 'Home',
  type: 'calDAV',
};

const event = (overrides: Partial<EventRecord>) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endUtc: start + HOUR,
    etag: null,
    id: 'evt',
    isAllDay: false,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'pending',
    title: 'Event',
    updatedAt: 1,
    ...overrides,
  });

/** A copy of an Apple event from the deleted calendar, queued toward Google. */
const copy = (id: string, title: string) => {
  const row = event({ id, title });
  return {
    op: PendingOp.make({
      accountId: 'acc-e2e',
      attempts: 0,
      calendarId: 'cal-e2e',
      copySource: {
        event: event({
          accountId: APPLE_CALENDAR_ACCOUNT_ID,
          calendarId: 'ek-gone',
          id: `ek-${id}`,
          syncStatus: 'synced',
          title,
        }),
        kind: 'appleEvent',
      },
      createdAt: 10,
      eventId: id,
      id: `op-${id}`,
      kind: 'create',
      nextAttemptAt: 0,
      payload: row,
    }),
    row,
  };
};

const dentist = copy('evt-dentist', 'Dentist');
const lunch = copy('evt-lunch', 'Team lunch');

const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      displayName: 'Apple Calendar',
      email: '',
      id: APPLE_CALENDAR_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#3b82f6',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'UTC',
    }),
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      colorHex: '#34c759',
      id: 'ek-home',
      isPrimary: true,
      isVisible: true,
      provider: 'apple',
      summary: 'Home',
      timeZone: 'UTC',
    }),
  ],
  events: [dentist.row, lunch.row],
  pendingOps: [dentist.op, lunch.op],
};

describe('A copy whose Apple calendar was deleted', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { appleCalendar: { fixture: { calendars: [home] } } });
    await app.cdp.waitUntil(() => document.body.textContent.includes('unsynced change'));
    await app.cdp.evaluate(($) => {
      $.all('button')
        .find((b) => b.textContent?.includes('unsynced change'))
        ?.click();
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('is discarded only after the user agrees to delete it for good', async () => {
    await app.cdp.clickTestId('pending-op-op-evt-dentist');
    await app.cdp.clickTestId('pending-op-discard');
    await app.cdp.waitUntil(
      ($) =>
        // The question as it is, nothing in front of it.
        $.text('[data-testid="loss-confirm-question"]') ===
        'The original calendar can no longer be found, so this event will be deleted for good.',
    );
    // Asked, nothing changed yet.
    expect((await readPendingOps(app.userDataDir)).map((op) => op.id).sort()).toEqual([
      'op-evt-dentist',
      'op-evt-lunch',
    ]);
    await app.cdp.clickTestId('loss-confirm-yes');
    await expect
      .poll(async () => (await readPendingOps(app.userDataDir)).map((op) => op.id), POLL)
      .toEqual(['op-evt-lunch']);
    expect((await readEvents(app.userDataDir)).map((entry) => entry.id)).toEqual(['evt-lunch']);
  });

  it('keeps its account until the user agrees to delete the copies for good', async () => {
    const settings = await app.openSettings('accounts');
    await settings.clickTestId('remove-account-acc-e2e');
    await settings.clickTestId('remove-account-yes');
    await settings.waitUntil(
      ($) =>
        $.text('[data-testid="loss-confirm-question"]') ===
        'These items’ original calendars or lists can no longer be found, so they will be deleted for good: “Team lunch”.',
    );
    expect((await readAccounts(app.userDataDir)).map((account) => account.id)).toContain('acc-e2e');
    await settings.clickTestId('loss-confirm-yes');
    await expect
      .poll(async () => (await readAccounts(app.userDataDir)).map((account) => account.id), POLL)
      .toEqual([APPLE_CALENDAR_ACCOUNT_ID]);
    expect(await readPendingOps(app.userDataDir)).toEqual([]);
  });
});
