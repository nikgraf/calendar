import {
  Account,
  CalendarInfo,
  clockTimeParts,
  EventRecord,
  formatClockTime,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

// The Today rail's "Up next" card: the next appointment, led by its start
// time beside a bar in its calendar's color, with Join for its meeting
// link. Seeded relative to now, so neither the date nor the hour matters.
const ZONE = 'Europe/Vienna';
const WORK_COLOR = '#33b679';
const START = Date.now() + 20 * 60_000;
const END = START + 30 * 60_000;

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
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: WORK_COLOR,
      id: 'work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: ZONE,
    }),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'work',
      endUtc: END,
      etag: '"evt-daily"',
      id: 'evt-daily',
      isAllDay: false,
      location: 'https://zoom.us/j/123456789',
      startTimeZone: ZONE,
      startUtc: START,
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Squad daily',
      updatedAt: 1,
    }),
  ],
};

const CARD = '[data-testid="up-next"]';
/** ICU puts a narrow no-break space before "AM": compared as a plain one. */
const plain = (text: string): string => text.replaceAll(/\s/gu, ' ');

describe('the up next card', () => {
  let app: App;
  beforeAll(async () => {
    // Wide enough for the Today rail beside the week (1180 px). macOS clamps
    // the window to the runner's smaller screen, so the viewport is pinned.
    app = await launchApp(seed, {
      env: { TZ: ZONE },
      window: { height: 900, width: 1400 },
    });
    await app.cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 1,
      height: 900,
      mobile: false,
      width: 1400,
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('leads with the start time, beside a bar in the color of the event’s calendar', async () => {
    const { cdp } = app;
    await cdp.waitUntil(($, selector) => $.text(selector).includes('Squad daily'), CARD);
    const start = clockTimeParts(START, ZONE);
    expect(await cdp.evaluate(($) => $.text('[data-testid="up-next-start"]'))).toBe(
      `${start.time}${start.period}`,
    );
    expect(plain(await cdp.evaluate(($, selector) => $.text(selector), CARD))).toContain(
      plain(`Until ${formatClockTime(END, ZONE)}`),
    );
    expect(await cdp.evaluate(($) => $.el('[data-testid="up-next-color"]')?.dataset['color'])).toBe(
      WORK_COLOR,
    );
    expect(await cdp.evaluate(($, selector) => $.text(`${selector} button + button`), CARD)).toBe(
      'Join meeting',
    );
  });

  it('opens the event in the inspector', async () => {
    const { cdp } = app;
    await cdp.clickTestId('up-next-open');
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Squad daily');
  });
});
