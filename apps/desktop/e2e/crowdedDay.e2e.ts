import { Account, CalendarInfo, EventRecord } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// A day with six things going on at once. In a week's column, six columns
// would be slivers: the long events step aside into rails at the column's
// left edge and the rest overlap, a later block over the earlier ones. In
// the day view the same day has the room for plain columns.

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
  events,
};

const block = (id: string): string => `[data-testid="timed-event-${id}"]`;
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

const kinds = ($: PageKit, selector: string) => $.all(selector).map((el) => el.dataset.kind ?? '');

/** ⌘N: a new item, open on the Assistant. */
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('a crowded day', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { model: 'fixture' });
    // A pinned viewport: macOS keeps a window inside the screen, so a
    // requested size depends on the machine. At 1280 the Today panel is
    // open and a week's column is about 89 points: rails with titles (the
    // harness cannot aim at a 6-point stripe), and an afternoon too narrow
    // for columns, so it overlaps.
    await app.cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 1,
      height: 900,
      mobile: false,
      width: 1280,
    });
    await app.cdp.waitUntil(($, selector, count) => $.count(selector) === count, BLOCKS, 16);
    await app.cdp.waitUntil(($, selector) => {
      const width = $.el(selector)?.getBoundingClientRect().width ?? 0;
      return width >= 80 && width < 112;
    }, '[data-testid="week-grid"] > [data-day]');
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('gives the long event others start inside a rail in the week view', async () => {
    const { cdp } = app;
    await cdp.locate(block('evt-workshops'));
    const rail = await cdp.evaluate(boxOf, block('evt-workshops'));
    expect(rail.kind).toBe('rail');
    // As tall as its hours, and no wider than a line of its title.
    expect(rail.bottom - rail.top).toBeCloseTo(6.25 * HOUR_HEIGHT, 0);
    expect(rail.right - rail.left).toBeLessThanOrEqual(20);
    // What starts inside it sits beside it, not under it.
    const beside = await cdp.evaluate(boxOf, block('evt-sync'));
    expect(beside.kind).toBe('block');
    expect(beside.left).toBeGreaterThanOrEqual(rail.right);
  });

  it('lays a later block over the earlier ones and leaves their heads clear', async () => {
    const { cdp } = app;
    await cdp.locate(block('evt-talk'));
    const earlier = await cdp.evaluate(boxOf, block('evt-apply'));
    const later = await cdp.evaluate(boxOf, block('evt-talk'));
    expect(overlap(earlier, later)).toBe(true);
    expect(later.left).toBeGreaterThan(earlier.left);
    // The later one is on top where they meet; the earlier one's title is not under it.
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-talk'))).toBe('timed-event-evt-talk');
    expect(await cdp.evaluate(blockAtHeadOf, block('evt-apply'))).toBe('timed-event-evt-apply');
  });

  it('opens a rail like any block', async () => {
    const { cdp } = app;
    await cdp.openInspector(block('evt-workshops'));
    await cdp.waitUntil(($) => $.text('[data-testid="inspector-title"]') === 'Offsite workshops');
    await cdp.clickTestId('inspector-close');
    await cdp.waitUntil(($) => !$.has('[data-testid="inspector"]'));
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

  // Last: it moves an event.
  it('raises a selected block over the one covering its end, so it can be resized', async () => {
    const { cdp } = app;
    await cdp.locate(block('evt-apply'));
    // Later blocks lie over the end of `apply`: its bottom edge is out of reach.
    expect(await cdp.evaluate(blockAtFootOf, block('evt-apply'))).not.toBe('timed-event-evt-apply');
    await cdp.openInspector(block('evt-apply'));
    await cdp.waitUntil(
      ($, selector) => $.el(selector)?.dataset.selected === '',
      block('evt-apply'),
    );
    expect(await cdp.evaluate(blockAtFootOf, block('evt-apply'))).toBe('timed-event-evt-apply');

    // Its resize edge takes the drag: an hour longer, 13:15 to 16:15.
    const foot = await cdp.evaluate(($, selector) => {
      const rect = $.el(selector)!.getBoundingClientRect();
      return { x: Math.round(rect.left + 6), y: Math.round(rect.bottom - 3) };
    }, block('evt-apply'));
    await cdp.drag(foot, { x: foot.x, y: foot.y + HOUR_HEIGHT });
    await waitFor(async () => {
      const apply = (await readEvents(app.userDataDir)).find((row) => row.id === 'evt-apply');
      return apply?.endUtc === todayAt(16, 15);
    });
  });
});
