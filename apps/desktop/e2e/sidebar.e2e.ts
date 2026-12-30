import { Account, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

// The sidebar's own state: the month the small calendar was browsed to,
// and why connecting an Apple app did not work. Both Apple clients are
// off here, so each connect fails with its own reason.

const ZONE = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(ZONE);

describe('the sidebar', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(
      {
        accounts: [
          Account.make({
            contactsEnabled: false,
            createdAt: 1,
            email: 'e2e@example.com',
            id: 'acc-e2e',
            provider: 'google',
            status: 'ok',
            tasksEnabled: true,
          }),
        ],
        calendars: [],
        events: [],
      },
      { env: { TZ: ZONE } },
    );
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app?.dump(context.task.name);
    }
  });

  it('brings the small month back to today when it was only browsed away', async () => {
    const { cdp } = app;
    // The middle of a month is in no other month's grid.
    const middleOf = (months: number) =>
      `[data-testid="mini-day-${today.with({ day: 15 }).add({ months }).toString()}"]`;
    const shows = (months: number) =>
      cdp.waitUntil(($, day: string) => $.has(day), middleOf(months));
    const browse = () =>
      cdp.evaluate(($) => $.el('[data-testid="sidebar"] button[aria-label="Next month"]')!.click());
    // Also where a failed first attempt left it browsed away.
    await cdp.clickTestId('today');
    await shows(0);
    await browse();
    await shows(1);
    await browse();
    await shows(2);
    await cdp.clickTestId('today');
    await shows(0);
    // And it can be browsed again.
    await browse();
    await shows(1);
    await cdp.clickTestId('today');
    await shows(0);
  });

  it('brings the small month back for a day opened from the month view', async () => {
    const { cdp } = app;
    await cdp.clickTestId('today');
    await cdp.clickTestId('view-month');
    const middle = today.with({ day: 15 }).toString();
    await cdp.waitUntil(
      ($, iso: string) => $.has(`[data-testid="month-grid"] [data-day="${iso}"]`),
      middle,
    );
    await cdp.evaluate(($) =>
      $.el('[data-testid="sidebar"] button[aria-label="Next month"]')!.click(),
    );
    await cdp.waitUntil(($, day: string) => !$.has(day), `[data-testid="mini-day-${middle}"]`);
    await cdp.evaluate(
      ($, iso: string) => $.el(`[data-testid="month-grid"] [data-day="${iso}"]`)!.click(),
      middle,
    );
    await cdp.waitUntil(($, day: string) => $.has(day), `[data-testid="mini-day-${middle}"]`);
    // In view, as the one day the day view shows.
    expect(
      await cdp.evaluate(($) =>
        $.all('[data-testid^="mini-day-"][data-in-view]').map((day) => day.dataset['testid']),
      ),
    ).toEqual([`mini-day-${middle}`]);
  });

  it('keeps why one Apple app did not connect while the other is tried', async () => {
    const { cdp } = app;
    const says = (reason: string) =>
      cdp.waitUntil(
        ($, words: string) => $.text('[data-testid="sidebar"]')?.includes(words) === true,
        reason,
      );
    await cdp.clickButtonWithText('Connect Apple Calendar');
    await says('CALENDAR_APPLE_CALENDAR=off');
    await cdp.clickButtonWithText('Connect Apple Reminders');
    await says('CALENDAR_REMINDERS=off');
    expect(await cdp.evaluate(($) => $.text('[data-testid="sidebar"]'))).toContain(
      'CALENDAR_APPLE_CALENDAR=off',
    );
  });
});
