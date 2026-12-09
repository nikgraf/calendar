import { type AppleCalendarJson, type AppleEventJson } from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
} from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  type AppleCalendarFixture,
  type App,
  launchApp,
  readEvents,
  readPendingOps,
} from './harness.ts';
import type { PageKit } from './page.ts';

// Apple events are never stored, so they come from the harness's
// in-memory EventKit (CALENDAR_APPLE_CALENDAR=fixture): no TCC prompt and
// no developer calendar is ever read. Times are today, local wall clock.
const at = (hour: number): number => {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const appleCalendars: ReadonlyArray<AppleCalendarJson> = [
  {
    allowsModifications: true,
    colorHex: '#34c759',
    id: 'ek-home',
    isDefault: true,
    sourceTitle: 'iCloud',
    sourceType: 'calDAV',
    title: 'Home',
    type: 'calDAV',
  },
  {
    allowsModifications: false,
    colorHex: '#ff9500',
    id: 'ek-holidays',
    isDefault: false,
    sourceTitle: 'Subscribed Calendars',
    sourceType: 'subscribed',
    title: 'Holidays',
    type: 'subscription',
  },
];

const appleEvent = (overrides: Partial<AppleEventJson>): AppleEventJson => ({
  calendarId: 'ek-home',
  endUtc: at(11),
  hasRecurrence: false,
  id: 'ek-dentist',
  isAllDay: false,
  isDetached: false,
  startUtc: at(10),
  status: 'confirmed',
  timeZone: zone,
  title: 'Apple dentist',
  updatedAt: 1,
  ...overrides,
});

const fixture: AppleCalendarFixture = {
  calendars: appleCalendars,
  events: [
    { event: appleEvent({}) },
    {
      event: appleEvent({
        calendarId: 'ek-holidays',
        endUtc: at(13),
        id: 'ek-holiday',
        startUtc: at(12),
        title: 'Holiday party',
      }),
    },
  ],
};

const calendar = (overrides: Partial<CalendarInfo>) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc-e2e',
    colorHex: '#4285f4',
    id: 'cal-work',
    isPrimary: true,
    isVisible: true,
    provider: 'google',
    summary: 'Work',
    timeZone: zone,
    ...overrides,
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
    calendar({}),
    ...appleCalendars.map((entry) =>
      calendar({
        accessRole: entry.allowsModifications ? 'owner' : 'reader',
        accountId: APPLE_CALENDAR_ACCOUNT_ID,
        colorHex: entry.colorHex ?? '#1badf8',
        id: entry.id,
        isPrimary: entry.isDefault,
        provider: 'apple',
        sourceTitle: entry.sourceTitle,
        summary: entry.title,
      }),
    ),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      attendees: [
        Attendee.make({
          email: 'e2e@example.com',
          isOrganizer: true,
          isSelf: true,
          responseStatus: 'accepted',
        }),
        Attendee.make({ email: 'guest@example.com', responseStatus: 'needsAction' }),
      ],
      calendarId: 'cal-work',
      endUtc: at(16),
      etag: '"e1"',
      id: 'gmove1',
      isAllDay: false,
      organizerEmail: 'e2e@example.com',
      startTimeZone: zone,
      startUtc: at(15),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Google sync',
      updatedAt: 1,
    }),
  ],
};

describe('Apple Calendar', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { appleCalendar: { fixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const open = async (title: string) => {
    await app.cdp.openEditor(`[title^=${JSON.stringify(title)}]`);
  };

  it('shows Apple events and groups the calendars by source', async () => {
    const { cdp } = app;
    expect(await cdp.locate('[title^="Apple dentist"]')).toBeTruthy();
    const sidebar = await cdp.waitForValue(($) => $.text('aside'));
    expect(sidebar).toContain('Apple Calendar');
    expect(sidebar).toContain('iCloud');
    expect(sidebar).toContain('Subscribed Calendars');
  });

  it('edits an Apple event with the invitee field disabled and no RSVP', async () => {
    const { cdp } = app;
    await open('Apple dentist');
    try {
      const facts = await cdp.evaluate(($) =>
        JSON.stringify({
          calendarEnabled: !$.el<HTMLSelectElement>('select[aria-label="Calendar"]')?.disabled,
          inviteesDisabled: $.el<HTMLInputElement>('input[aria-label="Invitees"]')?.disabled,
          note: $.el('[data-testid="event-invitees-apple"]')?.textContent.includes(
            'add them in Calendar',
          ),
          openCalendar: $.all('[data-testid="event-invitees-apple"] button').some(
            (b) => b.textContent?.trim() === 'Open Calendar',
          ),
          rsvp: $.has('[aria-label="RSVP"]'),
        }),
      );
      expect(JSON.parse(facts)).toEqual({
        calendarEnabled: true,
        inviteesDisabled: true,
        note: true,
        openCalendar: true,
        rsvp: false,
      });
      // The button's channel reaches main, which opens nothing under the fixture.
      expect(await cdp.evaluate(() => window.calendarBridge.appleCalendarOpen())).toBe(false);
      await cdp.evaluate(($) => $.setValue('input[placeholder="Title"]', 'Apple dentist (edited)'));
    } finally {
      await cdp.clickButtonWithText('Save');
    }
    await cdp.waitUntil(($) => $.has('[title^="Apple dentist (edited)"]'));
  });

  it('opens events of a read-only calendar as a viewer', async () => {
    const { cdp } = app;
    await open('Holiday party');
    try {
      expect(await cdp.evaluate(($) => $.has('[data-testid="event-read-only"]'))).toBe(true);
      expect(await cdp.evaluate(($) => $.button('Save') !== null)).toBe(false);
    } finally {
      await cdp.clickButtonWithText('Cancel');
    }
  });

  it('moves a Google event with a guest to Apple after confirming what is dropped', async () => {
    const { cdp } = app;
    await open('Google sync');
    await cdp.evaluate(
      ($, calendarValue: string) => $.setValue('select[aria-label="Calendar"]', calendarValue),
      `${APPLE_CALENDAR_ACCOUNT_ID}:ek-home`,
    );
    await cdp.clickButtonWithText('Save');
    const summary = await cdp.waitForValue(($) => $.text('[data-testid="move-confirm"]'));
    expect(summary).toContain('1 guest');
    await cdp.clickButtonWithText('Move anyway');
    await expect
      .poll(async () => (await readEvents(app.userDataDir)).some((event) => event.id === 'gmove1'))
      .toBe(false);
    const ops = await readPendingOps(app.userDataDir);
    expect(ops.some((op) => op.kind === 'delete' && op.eventId === 'gmove1')).toBe(true);
    // Still on the grid — now read live from the Apple calendar.
    expect(await cdp.locate('[title^="Google sync"]')).toBeTruthy();
  });

  it('moves an Apple event to Google through the queue', async () => {
    const { cdp } = app;
    await open('Apple dentist (edited)');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-work'));
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () =>
        (await readPendingOps(app.userDataDir)).some(
          (op) => op.kind === 'create' && op.payload?.title === 'Apple dentist (edited)',
        ),
      )
      .toBe(true);
    expect(await cdp.evaluate(($) => $.has('[data-testid="move-confirm"]'))).toBe(false);
  });

  it('hides an Apple calendar from the sidebar', async () => {
    const { cdp } = app;
    await cdp.locate('[title^="Google sync"]');
    await cdp.evaluate(($) => {
      $.all('aside button')
        .find((b) => b.textContent?.trim() === 'Home')
        ?.click();
    });
    await cdp.waitUntil(($) => !$.has('[title^="Google sync"]'));
  });
});

/** A daily Apple series whose delete takes all of it, one per attempt of the spec below. */
const shift = (attempt: number, hour: number) => {
  const first = new Date();
  first.setDate(first.getDate() - 14);
  first.setHours(hour, 0, 0, 0);
  return {
    event: appleEvent({
      endUtc: first.getTime() + 3_600_000,
      id: `ek-shift-${String(attempt)}`,
      startUtc: first.getTime(),
      title: `Apple shift ${String(attempt)}`,
    }),
    recurrence: ['RRULE:FREQ=DAILY'],
  };
};

/** A plain Apple event to delete, one per attempt of the spec below. */
const errand = (attempt: number, hour: number) => ({
  event: appleEvent({
    endUtc: at(hour + 1),
    id: `ek-errand-${String(attempt)}`,
    startUtc: at(hour),
    title: `Apple errand ${String(attempt)}`,
  }),
});

// The inspector's Delete closes it once the write's reply is back, and
// EventKit can take a while to answer: an event opened meanwhile used to
// close in its place.
describe('A late delete reply meets the next inspector', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, {
      appleCalendar: {
        fixture: {
          ...fixture,
          events: [
            errand(1, 7),
            errand(2, 8),
            errand(3, 18),
            errand(4, 19),
            shift(1, 20),
            shift(2, 21),
          ],
        },
      },
    });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    app.holdEventKitWrites(false);
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });

  // An event of its own per attempt (four: two tests, a retry each): a
  // retry finds the first one deleted.
  let attempt = 0;

  it("keeps the next event's inspector open when the last one's delete answers after it opened", async () => {
    const { cdp } = app;
    attempt += 1;
    const doomed = `Apple errand ${String(attempt)}`;
    await cdp.openInspector(`[title^=${JSON.stringify(doomed)}]`);
    await cdp.waitUntil(
      ($, title: string) => $.el('[data-testid="inspector-title"]')?.textContent === title,
      doomed,
    );
    app.holdEventKitWrites(true);
    await cdp.clickButtonWithText('Delete');
    await cdp.confirmDelete();
    await cdp.openInspector('[title^="Google sync"]');
    await cdp.waitUntil(
      ($) => $.el('[data-testid="inspector-title"]')?.textContent === 'Google sync',
    );
    // Still held: the next inspector opened before the delete could answer.
    expect(await cdp.evaluate(($, title: string) => $.has(`[title^="${title}"]`), doomed)).toBe(
      true,
    );

    app.holdEventKitWrites(false);
    // The block leaves the grid only once the refresh the write's
    // invalidation asked for is back, and the main process answers that
    // after the delete's own reply: the delete has closed what it closes.
    await cdp.waitUntil(($, title: string) => !$.has(`[title^="${title}"]`), doomed);
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="inspector-title"]')?.textContent ?? null),
    ).toBe('Google sync');
  });

  it('closes an editor opened on the event while its delete ran, once the delete answers', async () => {
    const { cdp } = app;
    attempt += 1;
    const doomed = `Apple errand ${String(attempt)}`;
    await cdp.openInspector(`[title^=${JSON.stringify(doomed)}]`);
    await cdp.waitUntil(
      ($, title: string) => $.el('[data-testid="inspector-title"]')?.textContent === title,
      doomed,
    );
    app.holdEventKitWrites(true);
    await cdp.clickButtonWithText('Delete');
    await cdp.confirmDelete();
    // Edit stays live while the delete waits: it opens the event's editor.
    await cdp.clickTestId('inspector-edit');
    await cdp.waitUntil(($) => $.el('[data-testid="editor-title"]')?.textContent === 'Edit event');
    app.holdEventKitWrites(false);
    // The event is gone, so the delete's reply closes its editor too.
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($, title: string) => !$.has(`[title^="${title}"]`), doomed);
  });

  let shifts = 0;
  it("closes an editor opened on another occurrence while the series' delete ran, once it answers", async () => {
    const { cdp } = app;
    shifts += 1;
    const title = `Apple shift ${String(shifts)}`;
    const blocks = `[title^=${JSON.stringify(`${title} ·`)}]`;
    const first = await cdp.locate(blocks);
    await cdp.click(first.x, first.y);
    await cdp.waitUntil(
      ($, want: string) => $.el('[data-testid="inspector-title"]')?.textContent === want,
      title,
    );
    await cdp.evaluate(($) => {
      $.all('[aria-label="Apply to"] [role="radio"]')
        .find((b) => b.textContent?.trim() === 'All events')
        ?.click();
    });
    await cdp.waitUntil(
      ($) =>
        $.el('[aria-label="Apply to"] [aria-checked="true"]')?.textContent?.trim() === 'All events',
    );
    app.holdEventKitWrites(true);
    await cdp.clickButtonWithText('Delete');
    await cdp.confirmDelete();
    // Another day's occurrence, which the series' delete takes too: its own
    // inspector (its block carries the outline), then Edit.
    const second = await cdp.locate(blocks, { index: 1 });
    await cdp.evaluate(
      (_: PageKit, x: number, y: number) => {
        document
          .elementFromPoint(x, y)
          ?.closest('[role="button"]')
          ?.setAttribute('data-e2e-next', '');
      },
      second.x,
      second.y,
    );
    await cdp.click(second.x, second.y);
    await cdp.waitUntil(($) => $.has('[data-e2e-next][data-selected]'));
    await cdp.clickTestId('inspector-edit');
    await cdp.waitUntil(($) => $.el('[data-testid="editor-title"]')?.textContent === 'Edit event');
    app.holdEventKitWrites(false);
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($, selector: string) => !$.has(selector), blocks);
  });
});
