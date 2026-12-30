import { Account, Attendee, CalendarInfo, EventRecord } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// A day with six things going on at once. In a week's column, six columns
// would be slivers: the long events step aside into rails at the column's
// left edge, each a line with its words in a head at its start, and the
// rest overlap, a later block over the earlier ones. In the day view the
// same day has the room for plain columns.

const HOUR_HEIGHT = 48;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Today at a local wall-clock time. */
const todayAt = (hour: number, minute: number): number => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).getTime();
};

const event = (
  id: string,
  calendarId: string,
  title: string,
  start: readonly [number, number],
  end: readonly [number, number],
) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId,
    endUtc: todayAt(...end),
    etag: '"e2e"',
    id,
    isAllDay: false,
    startTimeZone: zone,
    startUtc: todayAt(...start),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });

const calendar = (id: string, summary: string, colorHex: string, isPrimary = false) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc-e2e',
    colorHex,
    id,
    isPrimary,
    isVisible: true,
    provider: 'google',
    summary,
    timeZone: zone,
  });

const events = [
  event('evt-workshops', 'cal-work', 'Offsite workshops', [9, 0], [15, 15]),
  event('evt-call', 'cal-client', 'Supplier call', [9, 0], [9, 45]),
  event('evt-arrival', 'cal-summit', 'Summit: Arrival and coffee', [9, 0], [9, 30]),
  event('evt-session', 'cal-summit', 'Summit: Prototype session and demos', [9, 30], [13, 0]),
  event('evt-sync', 'cal-summit', 'Weekly web sync', [10, 0], [11, 0]),
  event('evt-defaults', 'cal-summit', 'Repo defaults', [10, 0], [11, 0]),
  event('evt-invoice', 'cal-summit', 'Fix the invoice', [10, 30], [11, 30]),
  event('evt-check-in', 'cal-work', 'Check in with Lena', [11, 0], [11, 30]),
  event('evt-lunch', 'cal-summit', 'Summit: Lunch', [13, 0], [14, 0]),
  event('evt-apply', 'cal-summit', 'Grant application', [13, 15], [15, 15]),
  event('evt-onsite', 'cal-client', 'Client onsite', [14, 0], [18, 0]),
  event('evt-make', 'cal-summit', 'Summit: Make it happen', [14, 0], [18, 0]),
  event('evt-talk', 'cal-summit', 'Dev team talk', [14, 15], [15, 30]),
  event('evt-dinner', 'cal-summit', 'Plan the dinner', [15, 0], [16, 15]),
  event('evt-trip', 'cal-client', 'Trip planning', [15, 20], [17, 30]),
  event('evt-handover', 'cal-client', 'Dev handover', [16, 30], [17, 15]),
];

// A neighbouring day in the same week (yesterday on a Sunday): a long
// event the user declined, which runs while two others do, so it gives
// them the width.
const beside = new Date().getDay() === 0 ? -1 : 1;
const besideAt = (hour: number, minute: number): number => {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + beside,
    hour,
    minute,
  ).getTime();
};
const besideEvent = (
  id: string,
  title: string,
  start: readonly [number, number],
  end: readonly [number, number],
  declined = false,
) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    // The declined one has a call, which draws an icon in a block.
    ...(declined
      ? {
          attendees: [
            Attendee.make({ email: 'e2e@example.com', isSelf: true, responseStatus: 'declined' }),
          ],
          hangoutLink: 'https://meet.example.com/vendor-fair',
        }
      : {}),
    calendarId: 'cal-work',
    endUtc: besideAt(...end),
    etag: '"e2e"',
    id,
    isAllDay: false,
    startTimeZone: zone,
    startUtc: besideAt(...start),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });
const besideEvents = [
  // Two long events before the day begins, the one that starts first over
  // first: the second one's head moves up into its place.
  besideEvent('next-night', 'Night build', [3, 0], [5, 15]),
  besideEvent('next-watch', 'Release watch', [3, 30], [7, 30]),
  besideEvent('next-ping', 'Status ping', [4, 0], [4, 30]),
  // Three long events in the evening, the third on the first one's line:
  // its head lies over the end of the second one's line.
  besideEvent('next-dinner', 'Team dinner', [19, 15], [21, 30]),
  besideEvent('next-toast', 'Toast', [19, 30], [20, 0]),
  besideEvent('next-show', 'Evening show', [19, 45], [22, 15]),
  besideEvent('next-late', 'Late deploy', [21, 45], [23, 59]),
  besideEvent('next-check', 'Smoke check', [22, 45], [23, 15]),
  besideEvent('next-early', 'Breakfast briefing', [8, 30], [10, 0]),
  besideEvent('next-declined', 'Vendor fair', [9, 15], [13, 0], true),
  besideEvent('next-inside', 'Booth check', [10, 30], [11, 0]),
  // Two long events a quarter of an hour apart: the second one's line
  // starts under the first one's head.
  besideEvent('next-offsite', 'Afternoon offsite', [14, 0], [18, 0]),
  besideEvent('next-workshop', 'Hands-on workshop', [14, 15], [17, 0]),
  besideEvent('next-meeting', 'Wrap-up', [15, 0], [16, 0]),
  // A declined event with half an hour to itself before the one the user
  // attends starts: it keeps the width, and that one lies over it.
  besideEvent('next-skipped', 'Skipped retro', [18, 0], [19, 0], true),
  besideEvent('next-notes', 'Notes', [18, 30], [19, 0]),
];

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
    calendar('cal-work', 'Work', '#7898C8', true),
    calendar('cal-summit', 'Summit', '#6C9C88'),
    calendar('cal-client', 'Client', '#BB7770'),
  ],
  events: [...events, ...besideEvents],
};

const block = (id: string): string => `[data-testid="timed-event-${id}"]`;
/** A rail's head: its words, and the part of it wide enough to aim at. */
const head = (id: string): string => `[data-testid="event-head-${id}"]`;
const BLOCKS = '[data-testid^="timed-event-evt-"]';

// A type alias, not an interface: only that has the index signature a page value needs.
type Box = {
  readonly bottom: number;
  readonly kind: string;
  readonly left: number;
  readonly right: number;
  readonly top: number;
};

/** Where a block is drawn, and as what. */
const boxOf = ($: PageKit, selector: string): Box => {
  const el = $.el(selector)!;
  const rect = el.getBoundingClientRect();
  return {
    bottom: rect.bottom,
    kind: el.dataset.kind ?? '',
    left: rect.left,
    right: rect.right,
    top: rect.top,
  };
};

/** The test id of the block drawn at a point a little inside `selector`'s top left corner. */
const blockAtHeadOf = ($: PageKit, selector: string): string => {
  const rect = $.el(selector)!.getBoundingClientRect();
  return (
    document
      .elementFromPoint(rect.left + 6, rect.top + 6)
      ?.closest<HTMLElement>('[data-testid^="timed-event-"]')?.dataset.testid ?? ''
  );
};

/** The test id of the block drawn a little inside `selector`'s top right corner. */
const blockAtRightOf = ($: PageKit, selector: string): string => {
  const rect = $.el(selector)!.getBoundingClientRect();
  return (
    document
      .elementFromPoint(rect.right - 8, rect.top + 6)
      ?.closest<HTMLElement>('[data-testid^="timed-event-"]')?.dataset.testid ?? ''
  );
};

/** The test id of the block drawn a little inside `selector`'s bottom left corner. */
const blockAtFootOf = ($: PageKit, selector: string): string => {
  const rect = $.el(selector)!.getBoundingClientRect();
  return (
    document
      .elementFromPoint(rect.left + 6, rect.bottom - 3)
      ?.closest<HTMLElement>('[data-testid^="timed-event-"]')?.dataset.testid ?? ''
  );
};

/** Polls `check` until it holds, for at most ten seconds. */
const waitFor = async (check: () => Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error('waitFor timed out');
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
};

/** How many pairs of blocks are drawn over one another. */
const overlappingPairs = ($: PageKit, selector: string): number => {
  const rects = $.all(selector).map((el) => el.getBoundingClientRect());
  let pairs = 0;
  rects.forEach((a, index) => {
    for (const b of rects.slice(index + 1)) {
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
        pairs += 1;
      }
    }
  });
  return pairs;
};

/** Whether a rail's head is held at the top of the view. */
const held = ($: PageKit, selector: string): boolean => $.el(selector)?.dataset.held === '';

/** Scrolls the week's grid to `top`; where it was before. */
const scrollGridTo = ($: PageKit, top: number): number => {
  const scroller = $.el('[data-testid="week-scroller"]');
  const before = scroller?.scrollTop ?? 0;
  scroller?.scrollTo({ top });
  return before;
};

const kinds = ($: PageKit, selector: string) => $.all(selector).map((el) => el.dataset.kind ?? '');

/** ⌘N: a new item, open on the Assistant. */
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The window at the spec's width and this height. */
const resize = (app: App, height: number): Promise<unknown> =>
  app.cdp.send('Emulation.setDeviceMetricsOverride', {
    deviceScaleFactor: 1,
    height,
    mobile: false,
    width: 1280,
  });

describe('a crowded day', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { model: 'fixture' });
    // A pinned viewport: macOS keeps a window inside the screen, so a
    // requested size depends on the machine. At 1280 the Today panel is
    // open and a week's column is about 89 points: rails with heads (the
    // harness cannot aim at a line a few points wide, so it aims at the
    // head), and a day too narrow for columns, so it overlaps.
    await resize(app, 900);
    await app.cdp.waitUntil(($, selector, count) => $.count(selector) === count, BLOCKS, 16);
    await app.cdp.waitUntil(($, selector) => {
      const width = $.el(selector)?.getBoundingClientRect().width ?? 0;
      return width >= 80 && width < 112;
    }, '[data-testid="week-grid"] > [data-day]');
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('reaches the last column up to its edge just after a scroll', async () => {
    // Today is that column on Sundays, where the points the tests below
    // look at lay under the scrollbar. The harness launches without one.
    const day = await app.cdp.evaluate(($, hour: number) => {
      const scroller = $.el('[data-testid="week-scroller"]')!;
      const before = scroller.scrollTop;
      scroller.scrollTo({ top: before + (before < hour ? hour : -hour) });
      const rect = scroller.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.right - 8, rect.top + rect.height / 2);
      scroller.scrollTo({ top: before });
      return hit?.closest<HTMLElement>('[data-day]')?.dataset.day ?? '';
    }, HOUR_HEIGHT);
    expect(day).not.toBe('');
  });

  it('gives the long event others start inside a rail in the week view', async () => {
    const { cdp } = app;
    await cdp.locate(head('evt-workshops'));
    const rail = await cdp.evaluate(boxOf, block('evt-workshops'));
    expect(rail.kind).toBe('rail');
    // As tall as its hours, and a line: no room for words.
    expect(rail.bottom - rail.top).toBeCloseTo(6.25 * HOUR_HEIGHT, 0);
    expect(rail.right - rail.left).toBeLessThanOrEqual(15);
    // What starts inside it sits beside it, not under it.
    const beside = await cdp.evaluate(boxOf, block('evt-sync'));
    expect(beside.kind).toBe('block');
    expect(beside.left).toBeGreaterThanOrEqual(rail.right);
  });

  it('starts a rail with its words in a head joined to the line', async () => {
    const { cdp } = app;
    await cdp.locate(head('evt-session'));
    const rail = await cdp.evaluate(boxOf, block('evt-session'));
    const words = await cdp.evaluate(boxOf, head('evt-session'));
    // One shape: the head starts where the line does, at its top left corner.
    expect(words.top).toBeCloseTo(rail.top, 0);
    expect(words.left).toBeCloseTo(rail.left, 0);
    expect(words.right).toBeGreaterThan(rail.right + 30);
    expect(await cdp.evaluate(($, selector) => $.text(selector), head('evt-session'))).toContain(
      'Summit: Prototype session',
    );
    expect(await cdp.evaluate(held, head('evt-session'))).toBe(false);
  });

  it('keeps a head at the top of the view while its event runs past', async () => {
    const { cdp } = app;
    // A window short enough for the grid to scroll the morning out of view;
    // the next tests get the spec's window back whatever happens here.
    await resize(app, 560);
    try {
      await cdp.locate(head('evt-session'));
      // 10:15: the 10:00 blocks, two layers up, pass under the heads.
      const start = await cdp.evaluate(scrollGridTo, 10.25 * HOUR_HEIGHT);
      await cdp.waitUntil(held, head('evt-session'));
      const scroller = await cdp.evaluate(boxOf, '[data-testid="week-scroller"]');
      const first = await cdp.evaluate(boxOf, head('evt-workshops'));
      const second = await cdp.evaluate(boxOf, head('evt-session'));
      // The head of the one that started first at the view's top edge, the other's under it.
      expect(first.top).toBeCloseTo(scroller.top, 0);
      expect(second.top).toBeCloseTo(first.bottom, 0);
      // On top of what passes under it, out to its right end.
      expect(await cdp.evaluate(blockAtRightOf, head('evt-session'))).toBe(
        'timed-event-evt-session',
      );
      // Back at the start it sits at its rail's top again.
      await cdp.evaluate(scrollGridTo, start);
      await cdp.waitUntil(
        ($, selector) => $.el(selector)?.dataset.held === undefined,
        head('evt-session'),
      );
      const rail = await cdp.evaluate(boxOf, block('evt-session'));
      expect((await cdp.evaluate(boxOf, head('evt-session'))).top).toBeCloseTo(rail.top, 0);
    } finally {
      await resize(app, 900);
    }
  });

  it('moves a held head up to the top when the long event above it has ended', async () => {
    const { cdp } = app;
    await resize(app, 560);
    try {
      await cdp.locate(head('next-watch'));
      const top = (await cdp.evaluate(boxOf, '[data-testid="week-scroller"]')).top;
      // 4:30: both run. The one that started first is on top, the other under it.
      // A drawn frame after every scroll: the head hears of a row it
      // has reached from the scroll's event, which the next frame sends.
      const start = await cdp.evaluate(scrollGridTo, 4.5 * HOUR_HEIGHT);
      await cdp.waitUntilRendered(held, head('next-watch'));
      const both = {
        first: await cdp.evaluate(boxOf, head('next-night')),
        second: await cdp.evaluate(boxOf, head('next-watch')),
      };
      expect(both.first.top).toBeCloseTo(top, 0);
      expect(both.second.top).toBeCloseTo(both.first.bottom, 0);
      // 18 px before the first one's end: half its head is left, and the
      // second follows right under it, not a row lower.
      await cdp.evaluate(scrollGridTo, 5.25 * HOUR_HEIGHT - 18);
      await cdp.waitUntilRendered(() => true);
      const leaving = {
        first: await cdp.evaluate(boxOf, head('next-night')),
        second: await cdp.evaluate(boxOf, head('next-watch')),
      };
      expect(leaving.first.bottom).toBeCloseTo(top + 18, 0);
      expect(leaving.second.top).toBeCloseTo(leaving.first.bottom, 0);
      // A pixel on, still inside the move: the browser scrolls the head
      // with the grid by itself.
      await cdp.evaluate(scrollGridTo, 5.25 * HOUR_HEIGHT - 17);
      await cdp.waitUntilRendered(() => true);
      expect((await cdp.evaluate(boxOf, head('next-watch'))).top).toBeCloseTo(top + 17, 0);
      // 6:00: the first is over. The second is at the top, and stays
      // there until its own end.
      await cdp.evaluate(scrollGridTo, 6 * HOUR_HEIGHT);
      await cdp.waitUntilRendered(() => true);
      expect((await cdp.evaluate(boxOf, head('next-watch'))).top).toBeCloseTo(top, 0);
      expect(await cdp.evaluate(held, head('next-watch'))).toBe(true);
      // And back down a row when the grid scrolls back.
      await cdp.evaluate(scrollGridTo, 4.5 * HOUR_HEIGHT);
      await cdp.waitUntilRendered(() => true);
      expect((await cdp.evaluate(boxOf, head('next-watch'))).top).toBeCloseTo(both.second.top, 0);
      await cdp.evaluate(scrollGridTo, start);
    } finally {
      await resize(app, 900);
    }
  });

  it('draws a declined event as a sliver at the right edge beside an event that would cover its title', async () => {
    const { cdp } = app;
    await cdp.locate(block('next-early'));
    const declined = await cdp.evaluate(boxOf, block('next-declined'));
    const early = await cdp.evaluate(boxOf, block('next-early'));
    const inside = await cdp.evaluate(boxOf, block('next-inside'));
    const day = await cdp.evaluate(boxOf, `[data-day]:has(${block('next-declined')})`);
    // A week's column has no room for a second title, and the briefing
    // runs where the fair starts: a thin block without words, no head.
    expect(declined.kind).toBe('sliver');
    expect(await cdp.evaluate(($, selector) => $.has(selector), head('next-declined'))).toBe(false);
    expect(await cdp.evaluate(($, selector) => $.text(selector), block('next-declined'))).toBe('');
    expect(declined.right - declined.left).toBeGreaterThanOrEqual(8);
    expect(declined.right - declined.left).toBeLessThanOrEqual(12);
    expect(day.right - declined.right).toBeLessThanOrEqual(4);
    // The two it runs beside are blocks with the rest of the width.
    for (const attended of [early, inside]) {
      expect(attended.kind).toBe('block');
      expect(attended.left - day.left).toBeLessThanOrEqual(2);
      expect(attended.right).toBeLessThanOrEqual(declined.left);
      expect(declined.left - attended.right).toBeLessThanOrEqual(4);
    }
  });

  it('lays a declined event that starts first under the event the user attends', async () => {
    const { cdp } = app;
    await cdp.locate(block('next-skipped'));
    const declined = await cdp.evaluate(boxOf, block('next-skipped'));
    const attended = await cdp.evaluate(boxOf, block('next-notes'));
    const day = await cdp.evaluate(boxOf, `[data-day]:has(${block('next-skipped')})`);
    // It keeps the day's width and writes its title in its first half hour.
    expect(declined.kind).toBe('block');
    expect(declined.left - day.left).toBeLessThanOrEqual(2);
    expect(day.right - declined.right).toBeLessThanOrEqual(4);
    expect(await cdp.evaluate(($, selector) => $.text(selector), block('next-skipped'))).toContain(
      'Skipped retro',
    );
    // The other starts below the title and stops short of the right edge.
    expect(attended.kind).toBe('block');
    expect(attended.top).toBeGreaterThan(declined.top + 20);
    expect(declined.right - attended.right).toBeGreaterThanOrEqual(8);
    expect(declined.right - attended.right).toBeLessThanOrEqual(14);
    const eventAt = ($: PageKit, x: number, y: number) =>
      document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-testid^="timed-event-"]')
        ?.dataset.testid ?? '';
    const middle = (attended.top + attended.bottom) / 2;
    // Where they meet the attended one is on top; the declined one shows beside it.
    expect(await cdp.evaluate(eventAt, (attended.left + attended.right) / 2, middle)).toBe(
      'timed-event-next-notes',
    );
    expect(await cdp.evaluate(eventAt, declined.right - 4, middle)).toBe(
      'timed-event-next-skipped',
    );
  });

  it('keeps a head over the line of a long event that starts while it runs', async () => {
    const { cdp } = app;
    await cdp.locate(head('next-offsite'));
    const words = await cdp.evaluate(boxOf, head('next-offsite'));
    const line = await cdp.evaluate(boxOf, '[data-testid="timed-event-next-workshop"]');
    // The later one's line starts inside the head, a line of title down.
    expect(line.kind).toBe('rail');
    expect(line.left).toBeGreaterThan(words.left);
    expect(line.right).toBeLessThan(words.right);
    expect(line.top).toBeGreaterThan(words.top);
    expect(line.top).toBeLessThan(words.bottom);
    // Where they meet, the head's words are on top.
    expect(
      await cdp.evaluate(
        ($, x: number, y: number) =>
          document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-testid^="event-head-"]')
            ?.dataset.testid ?? '',
        (line.left + line.right) / 2,
        (line.top + words.bottom) / 2,
      ),
    ).toBe('event-head-next-offsite');
  });

  it('lays a later block over the earlier ones and leaves their heads clear', async () => {
    const { cdp } = app;
    await cdp.locate(block('evt-invoice'));
    const earlier = await cdp.evaluate(boxOf, block('evt-sync'));
    const later = await cdp.evaluate(boxOf, block('evt-invoice'));
    expect(overlap(earlier, later)).toBe(true);
    expect(later.left).toBeGreaterThan(earlier.left);
    // The later one is on top where they meet; the earlier one's title is not under it.
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-invoice'))).toBe('timed-event-evt-invoice');
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-sync'))).toBe('timed-event-evt-sync');
  });

  it('opens a rail from its head like any block', async () => {
    const { cdp } = app;
    await cdp.openInspector(head('evt-workshops'));
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Offsite workshops');
    await cdp.clickTestId('inspector-close');
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
  });

  it("slides a leaving head under a selected long event's held head, not over it", async () => {
    const { cdp } = app;
    await resize(app, 560);
    try {
      await cdp.openInspector(head('evt-workshops'));
      await cdp.waitUntil(
        ($, selector) => $.el(selector)?.dataset.selected === '',
        block('evt-workshops'),
      );
      // 18 px before the session's end at 13:00: its head, held a row under
      // the workshops', is pushed up into that row by its line's end.
      const start = await cdp.evaluate(scrollGridTo, 13 * HOUR_HEIGHT - 18);
      await cdp.waitUntilRendered(held, head('evt-workshops'));
      const first = await cdp.evaluate(boxOf, head('evt-workshops'));
      const leaving = await cdp.evaluate(boxOf, head('evt-session'));
      expect(leaving.bottom).toBeGreaterThan(first.top + 10);
      expect(leaving.top).toBeLessThan(first.top);
      // Where both are, the words on top are those of the event that started first.
      const onTop = await cdp.evaluate(
        (_, x: number, y: number) =>
          document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-testid^="event-head-"]')
            ?.dataset.testid ?? '',
        leaving.left + 10,
        first.top + 8,
      );
      await cdp.evaluate(scrollGridTo, start);
      await cdp.clickTestId('inspector-close');
      await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
      expect(onTop).toBe('event-head-evt-workshops');
    } finally {
      await resize(app, 900);
    }
  });

  it("brings a selected long event's resize edge over a head that lies on its end", async () => {
    const { cdp } = app;
    await cdp.locate(head('next-late'));
    // The show's line ends a quarter of an hour into the head of the late
    // deploy, which reaches across it to its own line.
    const line = await cdp.evaluate(boxOf, block('next-show'));
    const over = await cdp.evaluate(boxOf, head('next-late'));
    expect(over.left).toBeLessThan(line.left);
    expect(over.top).toBeLessThan(line.bottom - 4);
    expect(await cdp.evaluate(blockAtFootOf, block('next-show'))).toBe('timed-event-next-late');
    await cdp.openInspector(head('next-show'));
    await cdp.waitUntil(
      ($, selector) => $.el(selector)?.dataset.selected === '',
      block('next-show'),
    );
    await cdp.locate(head('next-late'));
    const foot = await cdp.evaluate(blockAtFootOf, block('next-show'));
    await cdp.clickTestId('inspector-close');
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
    expect(foot).toBe('timed-event-next-show');
  });

  it('keeps an event that starts inside a draft in sight over it', async () => {
    const { cdp } = app;
    // A draft from 8:00 to 9:45 (the fixture model's grammar): the 9:00
    // events start an hour into it and lie over it.
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('Prepare the day | +0 | 08:00-09:45');
    await cdp.waitUntil(($) => $.has('[data-testid="draft-block"][data-draft-start="08:00"]'));
    await cdp.locate(block('evt-call'));
    const draft = await cdp.evaluate(boxOf, '[data-testid="draft-block"]');
    const call = await cdp.evaluate(boxOf, block('evt-call'));
    expect(overlap(draft, call)).toBe(true);
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-call'))).toBe('timed-event-evt-call');
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-arrival'))).toBe('timed-event-evt-arrival');
    await cdp.discardEditor();
    await cdp.waitUntil(($) => !$.has('[data-testid="draft-block"]'));
  });

  it('draws the same day in plain columns where the day view has the room', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    await cdp.waitUntil(
      ($, selector) => $.all(selector).every((el) => el.dataset.kind === 'block'),
      BLOCKS,
    );
    expect(await cdp.evaluate(kinds, BLOCKS)).toHaveLength(16);
    expect(await cdp.evaluate(overlappingPairs, BLOCKS)).toBe(0);

    await cdp.clickTestId('view-week');
    await cdp.waitUntil(
      ($, selector) => $.el(selector)?.dataset.kind === 'rail',
      block('evt-workshops'),
    );
    expect(await cdp.evaluate(overlappingPairs, BLOCKS)).toBeGreaterThan(0);
  });

  it('gives a declined event a slim column at the right edge where the day view has the room', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-day');
    await cdp.clickTestId(beside > 0 ? 'nav-next' : 'nav-prev');
    try {
      await cdp.locate(block('next-declined'));
      const declined = await cdp.evaluate(boxOf, block('next-declined'));
      const early = await cdp.evaluate(boxOf, block('next-early'));
      const day = await cdp.evaluate(boxOf, `[data-day]:has(${block('next-declined')})`);
      const width = day.right - day.left;
      expect(declined.kind).toBe('block');
      // Three tenths of the day, less the gap a block keeps to its right.
      expect((declined.left - day.left) / width).toBeCloseTo(0.7, 2);
      expect(day.right - declined.right).toBeLessThanOrEqual(4);
      expect(early.left - day.left).toBeLessThanOrEqual(2);
      expect(early.right).toBeLessThanOrEqual(declined.left);
      // Its title alone, without the icon of an event with a call; the
      // event beside it says its time too.
      const words = ($: PageKit, selector: string) => $.el(selector)?.textContent ?? '';
      const icons = ($: PageKit, selector: string) =>
        $.el(selector)?.querySelectorAll('svg').length ?? -1;
      expect(await cdp.evaluate(words, block('next-declined'))).toBe('Vendor fair');
      expect(await cdp.evaluate(icons, block('next-declined'))).toBe(0);
      expect(await cdp.evaluate(words, block('next-early'))).toMatch(/^Breakfast briefing.+–/);
    } finally {
      await cdp.clickTestId('today');
      await cdp.clickTestId('view-week');
      await cdp.waitUntil(
        ($, selector) => $.el(selector)?.dataset.kind === 'rail',
        block('evt-workshops'),
      );
    }
  });

  // The last three change an event each.
  it('keeps a held head in place while its long event is resized', async () => {
    const { cdp } = app;
    await resize(app, 560);
    try {
      await cdp.locate(head('next-workshop'));
      // 15:30 at the top: the start is out of view, the end at 17:00 in it.
      const start = await cdp.evaluate(scrollGridTo, 15.5 * HOUR_HEIGHT);
      await cdp.waitUntil(held, head('next-workshop'));
      const before = await cdp.evaluate(boxOf, head('next-workshop'));
      const line = await cdp.evaluate(boxOf, '[data-testid="timed-event-next-workshop"]');
      const edge = { x: Math.round((line.left + line.right) / 2), y: Math.round(line.bottom - 3) };
      await cdp.mouse('mousePressed', edge.x, edge.y);
      await cdp.mouse('mouseMoved', edge.x, edge.y + 6);
      await cdp.mouse('mouseMoved', edge.x, edge.y + HOUR_HEIGHT / 2);
      await cdp.waitUntilRendered(() => true);
      // Half an hour longer, and the head still where it was held: it says the new end.
      const during = await cdp.evaluate(boxOf, head('next-workshop'));
      await cdp.mouse('mouseReleased', edge.x, edge.y + HOUR_HEIGHT / 2);
      // Looked at after the release: a failed look must not leave the
      // drag open for the retry to start inside.
      expect(during.top).toBeCloseTo(before.top, 0);
      await waitFor(async () => {
        const row = (await readEvents(app.userDataDir)).find(
          (event) => event.id === 'next-workshop',
        );
        return row?.endUtc === besideAt(17, 30);
      });
      await cdp.evaluate(scrollGridTo, start);
    } finally {
      await resize(app, 900);
    }
  });

  it('moves a long event by its held head, the head under the pointer', async () => {
    const { cdp } = app;
    await resize(app, 560);
    try {
      await cdp.locate(head('next-offsite'));
      // 15:00 at the top: the event started an hour ago, its head is held.
      const start = await cdp.evaluate(scrollGridTo, 15 * HOUR_HEIGHT);
      await cdp.waitUntil(held, head('next-offsite'));
      const before = await cdp.evaluate(boxOf, head('next-offsite'));
      const grab = { x: Math.round(before.left + 20), y: Math.round(before.top + 8) };
      await cdp.mouse('mousePressed', grab.x, grab.y);
      await cdp.mouse('mouseMoved', grab.x, grab.y + 6);
      await cdp.mouse('mouseMoved', grab.x, grab.y + HOUR_HEIGHT);
      // An hour down, the head with it: it does not stay behind at the top.
      await cdp.waitUntilRendered(() => true);
      const during = await cdp.evaluate(boxOf, head('next-offsite'));
      await cdp.mouse('mouseReleased', grab.x, grab.y + HOUR_HEIGHT);
      // Looked at after the release, as above.
      expect(during.top - before.top).toBeCloseTo(HOUR_HEIGHT, -1);
      await waitFor(async () => {
        const moved = (await readEvents(app.userDataDir)).find((row) => row.id === 'next-offsite');
        return moved?.startUtc === besideAt(15, 0);
      });
      await cdp.evaluate(scrollGridTo, start);
    } finally {
      await resize(app, 900);
    }
  });

  it('raises a selected block over the one covering its end, so it can be resized', async () => {
    const { cdp } = app;
    await cdp.locate(block('evt-defaults'));
    // A later block lies over the end of `defaults`: its bottom edge is out of reach.
    expect(await cdp.evaluate(blockAtFootOf, block('evt-defaults'))).toBe(
      'timed-event-evt-invoice',
    );
    await cdp.openInspector(block('evt-defaults'));
    await cdp.waitUntil(
      ($, selector) => $.el(selector)?.dataset.selected === '',
      block('evt-defaults'),
    );
    expect(await cdp.evaluate(blockAtFootOf, block('evt-defaults'))).toBe(
      'timed-event-evt-defaults',
    );

    // Its resize edge takes the drag: an hour longer, 10:00 to 12:00.
    const foot = await cdp.evaluate(($, selector) => {
      const rect = $.el(selector)!.getBoundingClientRect();
      return { x: Math.round(rect.left + 6), y: Math.round(rect.bottom - 3) };
    }, block('evt-defaults'));
    await cdp.drag(foot, { x: foot.x, y: foot.y + HOUR_HEIGHT });
    await waitFor(async () => {
      const defaults = (await readEvents(app.userDataDir)).find((row) => row.id === 'evt-defaults');
      return defaults?.endUtc === todayAt(12, 0);
    });
  });
});
