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

// An occurrence switched on its own shows the other kind than its series:
// a save for all events still reads and writes the series' kind.
const LA = 'America/Los_Angeles';
const laToday = Temporal.Now.plainDateISO(LA);
const laAt = (daysFromToday: number, hour: number): number =>
  laToday
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: LA })
    .toInstant().epochMilliseconds;
/** The bound the repeat picker writes for a timed series' last day: its end there. */
const timedUntil = (daysFromToday: number): string =>
  laToday
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(23, 59, 59), timeZone: LA })
    .toInstant()
    .toString()
    .replaceAll(/[-:]/g, '');
const dateOf = (daysFromToday: number): string => laToday.add({ days: daysFromToday }).toString();

const timedSeries = EventRecord.make({
  ...series,
  endUtc: laAt(-7, 11),
  id: 'evt-timed',
  recurrence: [`RRULE:FREQ=DAILY;UNTIL=${timedUntil(10)}`],
  startTimeZone: LA,
  startUtc: laAt(-7, 10),
  title: 'Timed walk',
});
// Today's occurrence of it, all-day on its own.
const allDayOne = EventRecord.make({
  ...timedSeries,
  endDate: dateOf(1),
  endUtc: Date.parse(`${dateOf(1)}T00:00:00Z`),
  etag: '"3"',
  id: googleInstanceId(timedSeries.id, laAt(0, 10), false),
  isAllDay: true,
  originalStartUtc: laAt(0, 10),
  recurrence: undefined,
  recurringEventId: timedSeries.id,
  startDate: dateOf(0),
  startTimeZone: undefined,
  startUtc: Date.parse(`${dateOf(0)}T00:00:00Z`),
  title: 'Walk off',
});
const allDaySeries = EventRecord.make({
  ...series,
  endDate: dateOf(-6),
  endUtc: Date.parse(`${dateOf(-6)}T00:00:00Z`),
  id: 'evt-allday',
  isAllDay: true,
  recurrence: [`RRULE:FREQ=DAILY;UNTIL=${dateOf(10).replaceAll('-', '')}`],
  startDate: dateOf(-7),
  startTimeZone: undefined,
  startUtc: Date.parse(`${dateOf(-7)}T00:00:00Z`),
  title: 'Day off',
});
// Today's occurrence of it, timed on its own.
const timedOne = EventRecord.make({
  ...allDaySeries,
  endDate: undefined,
  endUtc: laAt(0, 15),
  etag: '"4"',
  id: googleInstanceId(allDaySeries.id, Date.parse(`${dateOf(0)}T00:00:00Z`), true),
  isAllDay: false,
  originalStartUtc: Date.parse(`${dateOf(0)}T00:00:00Z`),
  recurrence: undefined,
  recurringEventId: allDaySeries.id,
  startDate: undefined,
  startTimeZone: LA,
  startUtc: laAt(0, 14),
  title: 'Day off call',
});

describe('A save for all events from an occurrence of the other kind', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(
      { ...seed, events: [timedSeries, allDayOne, allDaySeries, timedOne] },
      { env: { TZ: LA } },
    );
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('writes a new repeat end for the series’ kind', async () => {
    // Review (Opus): the rule was built for the occurrence's kind, a date
    // bound on a timed series, which Google ends a day early.
    const { cdp } = app;
    await cdp.openEditor('[title^="Walk off"]');
    await cdp.clickButtonWithText('All events');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Repeat ends"]', 'on'));
    await cdp.evaluate(
      ($, until: string) => $.setValue('input[aria-label="Repeat until"]', until),
      dateOf(12),
    );
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === timedSeries.id)).toMatchObject({
      isAllDay: false,
      recurrence: [`RRULE:FREQ=DAILY;UNTIL=${timedUntil(12)}`],
    });
  });

  it('refuses a new date for all events from a timed occurrence of an all-day series', async () => {
    // Review (Opus): the editor saw timed staying timed, and the save
    // switched the series on its days, dropping the new date.
    const { cdp } = app;
    await cdp.openEditor('[title^="Day off call"]');
    await cdp.clickButtonWithText('All events');
    await cdp.evaluate(
      ($, date: string) => $.setValue('[data-testid="editor"] input[aria-label="Date"]', date),
      dateOf(1),
    );
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => $.text('[data-testid="editor"]').includes('on the days it has'));
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === allDaySeries.id)).toMatchObject({
      isAllDay: true,
      startDate: dateOf(-7),
    });
    await app.cdp.discardEditor();
  });
});
