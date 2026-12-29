import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
} from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type App,
  type AppleCalendarFixture,
  launchApp,
  localDayAt,
  readEvents,
} from './harness.ts';

// Invitations awaiting a reply, seeded on a signed-in account without a
// token (writes stay queued): the Today rail lists them, a click shows
// one's day with the answer on top of the inspector, and an answer takes
// it off the list. Seeded relative to today, so the dates never matter.
const ME = 'e2e@example.com';

const anna = Attendee.make({
  displayName: 'Anna Lee',
  email: 'anna@example.com',
  isOrganizer: true,
  responseStatus: 'accepted',
});

const event = (
  id: string,
  title: string,
  startUtc: number,
  minutes: number,
  invited: boolean,
): EventRecord =>
  EventRecord.make({
    accountId: 'acc-e2e',
    ...(invited
      ? {
          attendees: [
            anna,
            Attendee.make({ email: ME, isSelf: true, responseStatus: 'needsAction' }),
          ],
          organizerEmail: anna.email,
        }
      : {}),
    calendarId: 'work',
    endUtc: startUtc + minutes * 60_000,
    etag: `"${id}"`,
    id,
    isAllDay: false,
    startTimeZone: 'UTC',
    startUtc,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });

// An Apple calendar's invitation (EventKit's fixture): listed, answered in
// Calendar.app, since EventKit cannot write the reply.
const appleCalendar: AppleCalendarFixture = {
  calendars: [
    {
      allowsModifications: true,
      colorHex: '#1badf8',
      id: 'ek-work',
      isDefault: true,
      sourceTitle: 'iCloud',
      sourceType: 'calDAV',
      title: 'iCloud Work',
      type: 'calDAV',
    },
  ],
  events: [
    {
      event: {
        attendees: [
          {
            email: 'tom@example.com',
            isOrganizer: true,
            isSelf: false,
            name: 'Tom Becker',
            status: 'accepted',
          },
          { email: ME, isOrganizer: false, isSelf: true, status: 'needsAction' },
        ],
        calendarId: 'ek-work',
        endUtc: localDayAt(2, 12),
        hasRecurrence: false,
        id: 'ek-review',
        isAllDay: false,
        isDetached: false,
        organizerEmail: 'tom@example.com',
        startUtc: localDayAt(2, 11),
        status: 'confirmed',
        timeZone: 'UTC',
        title: 'Quarterly review',
        updatedAt: 1,
      },
    },
  ],
};

const seed = {
  accounts: [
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
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: ME,
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      colorHex: '#1badf8',
      id: 'ek-work',
      isPrimary: true,
      isVisible: true,
      provider: 'apple',
      sourceTitle: 'iCloud',
      summary: 'iCloud Work',
      timeZone: 'UTC',
    }),
    CalendarInfo.make({
      accessRole: 'reader',
      accountId: 'acc-e2e',
      colorHex: '#33b679',
      id: 'kim@example.com',
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      summary: 'Kim',
      timeZone: 'UTC',
    }),
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#7986cb',
      id: 'work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'UTC',
    }),
  ],
  events: [
    // Kim's calendar, shared with the user: Google marks Kim `self` on it,
    // so Kim's unanswered invitation is not the user's.
    EventRecord.make({
      ...event('evt-kim', 'Kim and Anna', localDayAt(1, 9), 30, false),
      attendees: [
        anna,
        Attendee.make({ email: 'kim@example.com', isSelf: true, responseStatus: 'needsAction' }),
      ],
      calendarId: 'kim@example.com',
      organizerEmail: anna.email,
    }),
    event('evt-sync', 'Design sync', localDayAt(1, 14), 60, true),
    event('evt-budget', 'Budget review', localDayAt(1, 14), 45, false),
    event('evt-planning', 'Quarterly planning', localDayAt(3, 10), 90, true),
  ],
};

const RAIL = '[data-testid="invitations"]';
const row = (id: string) => `[data-invitation="acc-e2e/work/${id}"]`;

describe('invitations awaiting a reply', () => {
  let app: App;
  beforeAll(async () => {
    // Wide enough for the Today rail beside the week (1180 px). macOS clamps
    // the window to the runner's smaller screen, so the viewport is pinned.
    app = await launchApp(seed, {
      appleCalendar: { fixture: appleCalendar },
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

  it('lists them in the rail, soonest first, with who sent each and what it collides with', async () => {
    const { cdp } = app;
    await cdp.waitUntil(($, selector) => $.count(`${selector} li`) === 3, RAIL);
    const rows = await cdp.evaluate(
      ($, selector) => $.all(`${selector} li`).map((item) => item.dataset.invitation ?? ''),
      RAIL,
    );
    expect(rows).toEqual([
      'acc-e2e/work/evt-sync',
      `${APPLE_CALENDAR_ACCOUNT_ID}/ek-work/ek-review`,
      'acc-e2e/work/evt-planning',
    ]);
    const sync = await cdp.evaluate(($, selector) => $.text(selector), row('evt-sync'));
    expect(sync).toContain('Design sync');
    expect(sync).toContain('Anna Lee');
    expect(sync).toContain('Overlaps Budget review');
    expect(
      await cdp.evaluate(($, selector) => $.text(selector), row('evt-planning')),
    ).not.toContain('Overlaps');
  });

  it('shows an invitation’s day, marked on the grid, with the answer on top of the inspector', async () => {
    const { cdp } = app;
    const show = await cdp.locate(`${row('evt-sync')} [data-testid="invitation-show"]`);
    await cdp.click(show.x, show.y);
    await cdp.waitUntil(($) => $.has('[data-testid="inspector-invitation"]'));
    expect(await cdp.evaluate(($) => $.text('[data-testid="inspector-invitation"]'))).toContain(
      'Anna Lee invited you',
    );
    // The block is on the grid now, paler and with its envelope.
    await cdp.waitUntil(($) =>
      $.has('[data-testid="timed-event-evt-sync"] [aria-label="Awaiting your reply"]'),
    );
    expect(
      await cdp.evaluate(($) =>
        $.has('[data-testid="timed-event-evt-budget"] [aria-label="Awaiting your reply"]'),
      ),
    ).toBe(false);
    // A coworker's invitation on the same day: neither marked nor answerable on top.
    expect(
      await cdp.evaluate(($) =>
        $.has('[data-testid="timed-event-evt-kim"] [aria-label="Awaiting your reply"]'),
      ),
    ).toBe(false);
    await cdp.openInspector('[data-testid="timed-event-evt-kim"]');
    await cdp.waitUntil(() => document.body.textContent.includes('Kim and Anna'));
    expect(await cdp.evaluate(($) => $.has('[data-testid="inspector-invitation"]'))).toBe(false);
    await cdp.openInspector('[data-testid="timed-event-evt-sync"]');
    await cdp.waitUntil(($) => $.has('[data-testid="inspector-invitation"]'));
  });

  it('takes an answered invitation off the list and stores the answer', async () => {
    const { cdp } = app;
    await cdp.clickTestId('inspector-rsvp-accepted');
    await cdp.waitUntil(($, selector) => !$.has(selector), row('evt-sync'));
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector-invitation"]'));
    const stored = (await readEvents(app.userDataDir)).find(
      (candidate) => candidate.id === 'evt-sync',
    );
    expect(stored?.attendees?.find((attendee) => attendee.isSelf)?.responseStatus).toBe('accepted');
    expect(stored?.syncStatus).toBe('pending');

    // The rail comes back beside the week once the inspector is closed.
    await cdp.clickTestId('inspector-close');
    const decline = await cdp.locate(`${row('evt-planning')} [data-testid="invitation-declined"]`);
    await cdp.click(decline.x, decline.y);
    // The Apple calendar's stays: it is answered in Calendar.app.
    await cdp.waitUntil(($, selector) => $.count(`${selector} li`) === 1, RAIL);
    const planning = (await readEvents(app.userDataDir)).find(
      (candidate) => candidate.id === 'evt-planning',
    );
    expect(planning?.attendees?.find((attendee) => attendee.isSelf)?.responseStatus).toBe(
      'declined',
    );
    // The grid no longer marks the answered one.
    expect(
      await cdp.evaluate(($) =>
        $.has('[data-testid="timed-event-evt-sync"] [aria-label="Awaiting your reply"]'),
      ),
    ).toBe(false);
  });

  it('offers an Apple calendar’s invitation to Calendar.app instead of answering it', async () => {
    const { cdp } = app;
    const apple = row(`ek-review`).replace('acc-e2e/work', `${APPLE_CALENDAR_ACCOUNT_ID}/ek-work`);
    await cdp.waitUntil(($, selector) => $.has(selector), apple);
    const buttons = await cdp.evaluate(
      ($, selector) => $.all(`${selector} button`).map((button) => button.textContent.trim()),
      apple,
    );
    expect(buttons).toContain('Answer in Calendar');
    expect(buttons).not.toContain('Accept');
    // The fixture never raises the developer's Calendar: the bridge says so.
    expect(await cdp.evaluate(() => window.calendarBridge.appleCalendarOpen('A-B:C-D'))).toBe(
      false,
    );
    const show = await cdp.locate(`${apple} [data-testid="invitation-show"]`);
    await cdp.click(show.x, show.y);
    await cdp.waitUntil(($) => $.has('[data-testid="inspector-open-calendar"]'));
    expect(await cdp.evaluate(($) => $.text('[data-testid="inspector-invitation"]'))).toContain(
      'Tom Becker invited you',
    );
    // On the grid it is drawn as an invitation awaiting a reply too.
    await cdp.waitUntil(($) => $.has('[aria-label="Awaiting your reply"]'));
  });
});

describe('A double click on an invitation’s answer', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(
      {
        accounts: seed.accounts.filter((account) => account.provider === 'google'),
        calendars: seed.calendars.filter((calendar) => calendar.provider === 'google'),
        // Nothing overlaps, so both rows are as tall.
        events: [
          event('evt-first', 'Design sync', localDayAt(1, 14), 60, true),
          event('evt-second', 'Quarterly planning', localDayAt(3, 10), 90, true),
          EventRecord.make({
            ...event('evt-weekly', 'Weekly sync', localDayAt(5, 11), 60, true),
            recurrence: ['RRULE:FREQ=WEEKLY'],
          }),
        ],
      },
      { window: { height: 900, width: 1400 } },
    );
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

  const answerTo = async (id: string) =>
    (await readEvents(app.userDataDir))
      .find((candidate) => candidate.id === id)
      ?.attendees?.find((attendee) => attendee.isSelf)?.responseStatus;

  it('answers that one, not the next one that takes its place', { retry: 0 }, async () => {
    const { cdp } = app;
    await cdp.waitUntil(($, selector) => $.count(`${selector} li`) === 3, RAIL);
    const at = await cdp.locate(`${row('evt-first')} [data-testid="invitation-accepted"]`);
    await cdp.click(at.x, at.y);
    await cdp.waitUntil(($, selector) => !$.has(selector), row('evt-first'));
    await cdp.mouse('mousePressed', at.x, at.y, 2);
    await cdp.mouse('mouseReleased', at.x, at.y, 2);
    // The next one's Accept is where the first one's was.
    const next = await cdp.locate(`${row('evt-second')} [data-testid="invitation-accepted"]`);
    expect(Math.abs(next.y - at.y)).toBeLessThan(5);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await answerTo('evt-first')).toBe('accepted');
    expect(await answerTo('evt-second')).toBe('needsAction');
    // A click of its own answers it.
    await cdp.click(at.x, at.y);
    await expect.poll(() => answerTo('evt-second')).toBe('accepted');
    // Off the list too, so the next test's row has stopped moving.
    await cdp.waitUntil(($, selector) => !$.has(selector), row('evt-second'));
  });

  it('leaves what comes up under it in the open event alone', { retry: 0 }, async () => {
    const { cdp } = app;
    const show = await cdp.locate(`${row('evt-weekly')} [data-testid="invitation-show"]`);
    await cdp.click(show.x, show.y);
    const at = await cdp.locate('[data-testid="inspector-rsvp-declined"]');
    await cdp.click(at.x, at.y);
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector-invitation"]'));
    const picked = () =>
      cdp.evaluate(($) => $.text('[aria-label="Apply to"] [aria-checked="true"]').trim());
    expect(await picked()).toBe('This event');
    await cdp.mouse('mousePressed', at.x, at.y, 2);
    await cdp.mouse('mouseReleased', at.x, at.y, 2);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await picked()).toBe('This event');
    await expect.poll(() => answerTo('evt-weekly')).toBe('declined');
    // The scope's last choice is where Decline was: a click of its own picks it.
    await cdp.click(at.x, at.y);
    await expect.poll(picked).toBe('All events');
  });
});
