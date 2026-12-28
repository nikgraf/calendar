import { googleDayAt, googleRequestDayLabel, Temporal } from '@calendar/core';
import type { GoogleFixture } from '@calendar/sync/testing/googleFixture';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { addGoogleRequestCounts, type App, launchApp, readTaskLists } from './harness.ts';

// Settings › Advanced › Google Requests, with Google answered by the
// in-process fake API (CALENDAR_GOOGLE=fixture): the real clients ask it,
// so what the first sync asked shows as the running day's counts. The
// day's name is Google's own (midnight Pacific Time), worked out here as
// the app works it out. An older day is put into the database, as a day
// the app was open on leaves one, and Refresh shows it.
const googleFixture: GoogleFixture = {
  accounts: [{ email: 'e2e@example.com', id: 'acc-e2e', tasksEnabled: true }],
  calendars: [{ accessRole: 'owner', id: 'cal-e2e', primary: true, summary: 'Work' }],
  taskLists: [{ id: 'list-e2e', title: 'My Tasks' }],
};

describe('Google Requests in Settings › Advanced', () => {
  let app: App;
  // An app of its own for each attempt: the test puts a day into the
  // database, and a retry on the same one would find it there already.
  beforeEach(async () => {
    app = await launchApp(undefined, { google: { fixture: googleFixture } });
  }, 60_000);
  afterEach(async () => {
    await app?.stop();
  });

  it('shows what the first sync asked Google, and an older day after Refresh', async () => {
    // The first sync has asked Calendar and Tasks: the task list is stored
    // from Tasks' answer, which comes after the calendars'. The section
    // reads its counts once, as the window opens, so it must not open sooner.
    await expect
      .poll(async () => (await readTaskLists(app.userDataDir)).map((list) => list.id), {
        timeout: 15_000,
      })
      .toEqual(['list-e2e']);
    const today = googleDayAt(Date.now());
    const settings = await app.openSettings('advanced');

    // One day, the running one: Calendar and Tasks were asked, Contacts never.
    await settings.waitUntil(($) => $.has('[data-testid="google-requests-day"]'));
    const first = await settings.evaluate(($) => ({
      calendar: Number($.text('[data-testid="google-requests-calendar"]')),
      contacts: $.text('[data-testid="google-requests-contacts"]'),
      days: $.count('[data-testid="google-requests-day"]'),
      label: $.text('[data-testid="google-requests-day"] th'),
      tasks: Number($.text('[data-testid="google-requests-tasks"]')),
    }));
    expect(first.days).toBe(1);
    expect(first.label).toBe(googleRequestDayLabel(today.day, true));
    expect(first.calendar).toBeGreaterThan(0);
    expect(first.tasks).toBeGreaterThan(0);
    expect(first.contacts).toBe('0');

    // A day the app was open on before: there after Refresh, under the running one.
    const before = Temporal.PlainDate.from(today.day).subtract({ days: 1 }).toString();
    await addGoogleRequestCounts(app.userDataDir, { api: 'tasks', count: 1234, day: before });
    await settings.clickTestId('google-requests-refresh');
    await settings.waitUntil(($) => $.count('[data-testid="google-requests-day"]') === 2);
    const older = await settings.evaluate(($) =>
      [...($.all('[data-testid="google-requests-day"]')[1]?.children ?? [])].map(
        (cell) => cell.textContent ?? '',
      ),
    );
    expect(older).toEqual([googleRequestDayLabel(before, false), '0', '1,234', '0']);
  });
});
