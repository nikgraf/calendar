import { Account, CalendarInfo, EventRecord, googleInstanceId, Temporal } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';

// A repeating event switches between timed and all-day: one occurrence on
// its own, or the whole series on the days it has. The device zone is
// pinned so the seeded hours are the ones the grid shows on every host.
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
const at = (daysFromToday: number, hour: number): number =>
  today
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ })
    .toInstant().epochMilliseconds;

const series = EventRecord.make({
  accountId: 'acc-e2e',
  calendarId: 'cal-e2e',
  endUtc: at(-7, 11),
  etag: '"1"',
  id: 'evt-daily',
  isAllDay: false,
  recurrence: ['RRULE:FREQ=DAILY;COUNT=21'],
  startTimeZone: TZ,
  startUtc: at(-7, 10),
  status: 'confirmed',
  syncedAt: 1,
  syncStatus: 'synced',
  title: 'Daily sync',
  updatedAt: 1,
});
// Today's occurrence, renamed on its own.
const renamed = EventRecord.make({
  ...series,
  endUtc: at(0, 11),
  etag: '"2"',
  id: googleInstanceId(series.id, at(0, 10), false),
  originalStartUtc: at(0, 10),
  recurrence: undefined,
  recurringEventId: series.id,
  startUtc: at(0, 10),
  title: 'Daily sync with Ada',
});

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
      colorHex: '#4285f4',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: TZ,
    }),
  ],
  events: [series, renamed],
};

const RENAMED = '[title^="Daily sync with Ada"]';
const QUESTION = '[data-testid="move-confirm"]';

describe('A repeating event switches between timed and all-day', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const toggleAllDay = () =>
    app.cdp.evaluate(($) => {
      $.all<HTMLLabelElement>('[data-testid="editor"] label')
        .find((label) => label.textContent?.trim() === 'All-day')!
        .click();
    });

  it('turns one occurrence all-day on its own', async () => {
    const { cdp } = app;
    await cdp.openEditor(RENAMED);
    await cdp.clickButtonWithText('This event');
    await toggleAllDay();
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($) =>
      $.text('[data-testid="all-day-lane"]').includes('Daily sync with Ada'),
    );
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === renamed.id)).toMatchObject({
      isAllDay: true,
      startDate: today.toString(),
    });
    expect(events.find((event) => event.id === series.id)?.isAllDay).toBe(false);
  });

  it('turns all events all-day on their days, after asking about the changed one', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Daily sync"]:not([title^="Daily sync with Ada"])');
    await cdp.clickButtonWithText('All events');
    await toggleAllDay();
    await cdp.clickButtonWithText('Save');
    expect(await cdp.waitForValue(($, question: string) => $.text(question), QUESTION)).toContain(
      'Saving this for all events undoes the changes you made to 1 single occurrence.',
    );
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($, gone: string) => !$.has(gone), RENAMED);
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === series.id)).toMatchObject({
      isAllDay: true,
      startDate: today.subtract({ days: 7 }).toString(),
    });
    expect(events.filter((event) => event.recurringEventId === series.id)).toEqual([]);
    await cdp.waitUntil(($) => $.text('[data-testid="all-day-lane"]').includes('Daily sync'));
  });
});
