import {
  Account,
  APPLE_REMINDERS_ACCOUNT_ID,
  CalendarInfo,
  EventRecord,
  PendingOp,
  TaskListInfo,
  TaskRecord,
} from '@calendar/core';
import type { GoogleFixture } from '@calendar/sync/testing/googleFixture';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, localIsoDaysAgo, readEvents, readPendingOps } from './harness.ts';
import { type PageKit, pageExpression } from './page.ts';

// Two edits a 412 parked (Google's copy moved on while they were queued),
// against the fake Google API: the banner names the event and shows what
// differs, "Take theirs" loads Google's current copy, "Keep mine" re-sends
// the edit without If-Match. Seeded relative to now — date-independent.
const POLL = { timeout: 15_000 };
const HOUR = 60 * 60 * 1000;
const start = Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR;

const serverEvent = (id: string, summary: string) => ({
  end: { dateTime: new Date(start + HOUR).toISOString() },
  id,
  start: { dateTime: new Date(start).toISOString() },
  status: 'confirmed',
  summary,
});

const googleFixture: GoogleFixture = {
  accounts: [{ email: 'e2e@example.com', id: 'acc-e2e', tasksEnabled: false }],
  calendars: [{ accessRole: 'owner', id: 'cal-e2e', primary: true, summary: 'Work' }],
  events: {
    'cal-e2e': [
      serverEvent('evt-theirs', 'Budget review (Google)'),
      serverEvent('evt-mine', 'Offsite (Google)'),
    ],
  },
};

/** The local row as the app left it: the user's version, still pending. */
const localRow = (id: string, title: string) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endUtc: start + HOUR,
    etag: '"stale"',
    id,
    isAllDay: false,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'pending',
    title,
    updatedAt: 2,
  });

const parkedUpdate = (id: string, createdAt: number, mine: EventRecord, theirs: string) =>
  PendingOp.make({
    accountId: 'acc-e2e',
    attempts: 0,
    baseEtag: '"stale"',
    // Parked: the copy is Google's newer version.
    beforePayload: EventRecord.make({ ...mine, etag: '"v1"', syncStatus: 'synced', title: theirs }),
    calendarId: 'cal-e2e',
    conflictAt: createdAt,
    createdAt,
    eventId: mine.id,
    id,
    kind: 'update',
    lastError: 'changed on Google',
    nextAttemptAt: 0,
    payload: mine,
  });

const theirsRow = localRow('evt-theirs', 'Budget review (mine)');
const mineRow = localRow('evt-mine', 'Offsite (mine)');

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
      colorHex: '#3b82f6',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'UTC',
    }),
  ],
  events: [theirsRow, mineRow],
  pendingOps: [
    parkedUpdate('op-theirs', 10, theirsRow, 'Budget review (Google)'),
    parkedUpdate('op-mine', 20, mineRow, 'Offsite (Google)'),
  ],
};

const banner = ($: PageKit) => $.text('[data-testid="conflict-banner"]');
const eventTitle = async (app: App, id: string) =>
  (await readEvents(app.userDataDir)).find((event) => event.id === id);

describe('Sync conflicts', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { google: { fixture: googleFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('names the event, shows what differs, and take theirs loads Google’s copy', async () => {
    await app.cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Budget review (mine)'),
    );
    const text = await app.cdp.evaluate(banner);
    expect(text).toContain('changed on Google while your edit waited');
    expect(text).toContain('Budget review (Google)');
    expect(text).toContain('+1 more');
    // A pull while parked must not have replaced the user's version.
    expect((await eventTitle(app, 'evt-theirs'))?.title).toBe('Budget review (mine)');

    await app.cdp.clickButtonWithText('Take theirs');
    await expect
      .poll(() => eventTitle(app, 'evt-theirs'), POLL)
      .toMatchObject({ syncStatus: 'synced', title: 'Budget review (Google)' });
    await expect
      .poll(async () => (await readPendingOps(app.userDataDir)).map((op) => op.id), POLL)
      .toEqual(['op-mine']);
  });

  it('keep mine re-sends the edit and the queue drains', async () => {
    await app.cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Offsite (mine)'),
    );
    await app.cdp.clickButtonWithText('Keep mine');
    await expect.poll(async () => (await readPendingOps(app.userDataDir)).length, POLL).toBe(0);
    // The patch response acked the row with the user's title.
    await expect
      .poll(() => eventTitle(app, 'evt-mine'), POLL)
      .toMatchObject({ syncStatus: 'synced', title: 'Offsite (mine)' });
    await app.cdp.waitUntil(($) => !$.has('[data-testid="conflict-banner"]'));
  });
});

describe('A double click on a conflict', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { google: { fixture: googleFixture } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('answers that one, not the next one it brings', { retry: 0 }, async () => {
    const { cdp } = app;
    await cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Budget review (mine)'),
    );
    const at = await cdp.locate('[data-testid="conflict-banner"] button + button');
    await cdp.click(at.x, at.y);
    // The next conflict's buttons stand where the first one's stood.
    await cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Offsite (mine)'),
    );
    await cdp.mouse('mousePressed', at.x, at.y, 2);
    await cdp.mouse('mouseReleased', at.x, at.y, 2);
    await expect
      .poll(async () => (await readPendingOps(app.userDataDir)).map((op) => op.id), POLL)
      .toEqual(['op-mine']);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await cdp.evaluate(banner)).toContain('Offsite (mine)');
    // A click of its own answers it.
    await cdp.clickButtonWithText('Keep mine');
    await expect.poll(async () => (await readPendingOps(app.userDataDir)).length, POLL).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The notice stack: the conflict banner, a change Google refused and a
// failed write shown together, in a window as wide as CI's screen. A parked
// edit (the banner), a move Google answers with a 403 (the queue drops it:
// the dropped-change toast) and a reminder that cannot be completed without
// the Reminders bridge (the failed-write toast). The events sit at fixed
// hours of this machine's today, so the week view always shows them.
// ---------------------------------------------------------------------------

/** `hour`:00 on this machine's today. */
const todayAt = (hour: number): number => {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
};
const parkedStart = todayAt(10);

const noticesFixture: GoogleFixture = {
  accounts: [{ email: 'e2e@example.com', id: 'acc-e2e', tasksEnabled: false }],
  calendars: [
    { accessRole: 'owner', id: 'cal-e2e', primary: true, summary: 'Work' },
    { accessRole: 'owner', id: 'cal-other', summary: 'Other' },
  ],
  events: {
    'cal-e2e': [
      {
        end: { dateTime: new Date(parkedStart + HOUR).toISOString() },
        id: 'evt-park',
        start: { dateTime: new Date(parkedStart).toISOString() },
        status: 'confirmed',
        summary: 'Budget review (Google)',
      },
      // No organizer: Google refuses to move it, a 4xx the queue drops.
      {
        end: { dateTime: new Date(todayAt(13) + HOUR).toISOString() },
        id: 'evt-move',
        start: { dateTime: new Date(todayAt(13)).toISOString() },
        status: 'confirmed',
        summary: 'Move me',
      },
    ],
  },
};

const parkedRow = EventRecord.make({
  ...localRow('evt-park', 'Budget review (mine)'),
  endUtc: parkedStart + HOUR,
  startUtc: parkedStart,
});

const noticesSeed = {
  accounts: [
    ...seed.accounts,
    Account.make({
      contactsEnabled: false,
      createdAt: 2,
      displayName: 'Apple Reminders',
      email: '',
      id: APPLE_REMINDERS_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: true,
    }),
  ],
  calendars: [
    ...seed.calendars,
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#16a34a',
      id: 'cal-other',
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      summary: 'Other',
      timeZone: 'UTC',
    }),
  ],
  events: [parkedRow],
  pendingOps: [parkedUpdate('op-park', 10, parkedRow, 'Budget review (Google)')],
  taskLists: [
    TaskListInfo.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      colorHex: '#ff0000',
      id: 'ek-list',
      isVisible: true,
      provider: 'apple',
      title: 'Reminders',
    }),
  ],
  tasks: [
    TaskRecord.make({
      accountId: APPLE_REMINDERS_ACCOUNT_ID,
      dueDate: localIsoDaysAgo(0),
      id: 'ek-water',
      listId: 'ek-list',
      provider: 'apple',
      status: 'needsAction',
      title: 'Water plants',
      updatedAt: 1,
    }),
  ],
};

/**
 * Logs every text each live region holds, in order, and marks the first
 * time a region is seen. Installed before the page's own scripts, so a
 * region's first entry is the commit that inserted it: empty when it was
 * mounted ahead of its content, as a screen reader needs it to be.
 */
const recordLiveRegions = () => {
  const log: Array<RegionEntry> = ((window as LiveRegionWindow).__liveRegions = []);
  const seen = new WeakMap<Element, string>();
  const scan = () => {
    for (const region of document.querySelectorAll('[role="alert"], [role="status"]')) {
      const text = region.textContent ?? '';
      if (!seen.has(region) || seen.get(region) !== text) {
        log.push({ first: !seen.has(region), id: region.getAttribute('data-testid'), text });
        seen.set(region, text);
      }
    }
  };
  new MutationObserver(scan).observe(document, {
    characterData: true,
    childList: true,
    subtree: true,
  });
};

interface RegionEntry {
  readonly first: boolean;
  readonly id: string | null;
  readonly text: string;
}
/** Where `recordLiveRegions` keeps its log in the page. */
type LiveRegionWindow = Window & { __liveRegions?: Array<RegionEntry> };
const regionLog = async (cdp: App['cdp']): Promise<ReadonlyArray<RegionEntry>> =>
  JSON.parse(
    await cdp.evaluate(() => JSON.stringify((window as LiveRegionWindow).__liveRegions ?? [])),
  ) as Array<RegionEntry>;

interface Box {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}
/** The boxes of the given test ids, plus `column`: the box the stack is anchored in. */
const boxes = async (
  cdp: App['cdp'],
  ids: ReadonlyArray<string>,
): Promise<Record<string, Box | null>> =>
  JSON.parse(
    await cdp.evaluate(($, wanted: ReadonlyArray<string>) => {
      const box = (element: Element | null | undefined) => {
        if (!element) {
          return null;
        }
        const { bottom, left, right, top } = element.getBoundingClientRect();
        return { bottom, left, right, top };
      };
      const byId = (id: string) => $.el(`[data-testid="${id}"]`);
      return JSON.stringify({
        ...Object.fromEntries(wanted.map((id) => [id, box(byId(id))])),
        column: box(byId('notice-stack')?.parentElement),
      });
    }, ids),
  ) as Record<string, Box | null>;

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const within = (inner: Box, outer: Box): boolean =>
  inner.left >= outer.left &&
  inner.right <= outer.right &&
  inner.top >= outer.top &&
  inner.bottom <= outer.bottom;

/** Every box present, none overlapping another, each inside the stack's column. */
const expectStacked = (found: Record<string, Box | null>, ids: ReadonlyArray<string>) => {
  const column = found['column'];
  expect(column).toBeTruthy();
  const shown = ids.map((id) => {
    const box = found[id];
    expect(box, id).toBeTruthy();
    expect(within(box!, column!), `${id} inside the grid column`).toBe(true);
    return [id, box!] as const;
  });
  for (const [index, [id, box]] of shown.entries()) {
    for (const [otherId, other] of shown.slice(index + 1)) {
      expect(overlaps(box, other), `${id} overlaps ${otherId}`).toBe(false);
      // Listed top to bottom.
      expect(box.bottom <= other.top, `${id} above ${otherId}`).toBe(true);
    }
  }
};

const COMPLETE_WATER = 'button[aria-label="Complete task Water plants"]';
const FAILED = 'Couldn’t update the task — the change was not applied.';
const ANNOUNCED = 'Sync conflict: “Budget review (mine)” changed on Google while your edit waited.';

describe('The notice stack', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(noticesSeed, {
      google: { fixture: noticesFixture },
      window: { height: 681, width: 1024 },
    });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });
  afterAll(async () => {
    await app.stop();
  });

  it('mounts its live regions empty and tells a parked change once, politely', async () => {
    const { cdp } = app;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: pageExpression(recordLiveRegions, []),
    });
    await cdp.send('Page.reload', {});
    await cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Budget review (mine)'),
    );
    await expect
      .poll(async () => (await regionLog(cdp)).some((entry) => entry.text === ANNOUNCED), POLL)
      .toBe(true);

    const facts = JSON.parse(
      await cdp.evaluate(($) => {
        const role = (id: string) => $.el(`[data-testid="${id}"]`)?.getAttribute('role');
        const banner = $.el('[data-testid="conflict-banner"]');
        return JSON.stringify({
          alerts: role('notice-alerts'),
          bannerLabel: document.getElementById(banner?.getAttribute('aria-labelledby') ?? '')
            ?.textContent,
          bannerTag: banner?.tagName,
          conflict: role('conflict-status'),
          dialogs: $.count('[role="alertdialog"]'),
          status: role('notice-status'),
        });
      }),
    ) as Record<string, unknown>;
    expect(facts).toEqual({
      alerts: 'alert',
      bannerLabel: '“Budget review (mine)” changed on Google while your edit waited.',
      bannerTag: 'SECTION',
      conflict: 'status',
      dialogs: 0,
      status: 'status',
    });

    const log = await regionLog(cdp);
    for (const id of ['notice-alerts', 'notice-status', 'conflict-status']) {
      // Seen once as a new node, and empty then: its text came later.
      expect(log.filter((entry) => entry.id === id && entry.first)).toEqual([
        { first: true, id, text: '' },
      ]);
    }
    // Told once, however often the queue re-rendered since.
    expect(log.filter((entry) => entry.text === ANNOUNCED)).toHaveLength(1);
  });

  it('stacks a failed write above the banner, clear of the open editor and the sidebar', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Budget review (mine)"]');
    const complete = await cdp.locate(COMPLETE_WATER);
    await cdp.click(complete.x, complete.y);
    await cdp.waitUntil(
      ($, failed: string) =>
        $.text('[data-testid="notice-alerts"] [data-testid="mutation-toast"]').includes(failed),
      FAILED,
    );
    // The failure reached the alert region that was mounted, empty, at load.
    const log = await regionLog(cdp);
    expect(
      log.some(
        (entry) => entry.id === 'notice-alerts' && !entry.first && entry.text.includes(FAILED),
      ),
    ).toBe(true);
    expect(log.filter((entry) => entry.id === 'notice-alerts' && entry.first)).toHaveLength(1);

    const found = await boxes(cdp, ['mutation-toast', 'conflict-banner', 'panel', 'sidebar']);
    expectStacked(found, ['mutation-toast', 'conflict-banner']);
    expect(
      await cdp.evaluate(
        ($) => $.el('[data-testid="panel"]')?.getAttribute('data-panel-kind') ?? null,
      ),
    ).toBe('editEvent');
    for (const id of ['mutation-toast', 'conflict-banner']) {
      expect(overlaps(found[id]!, found['panel']!), `${id} overlaps the panel`).toBe(false);
      expect(overlaps(found[id]!, found['sidebar']!), `${id} overlaps the sidebar`).toBe(false);
    }
    await cdp.clickButtonWithText('Cancel');
  });

  it('tells a change Google refused politely, in the same stack as the rest', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Move me"]');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-other'));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil({ timeoutMs: 20_000 }, ($) =>
      $.has('[data-testid="notice-status"] [data-testid="rejected-toast"]'),
    );
    const complete = await cdp.locate(COMPLETE_WATER);
    await cdp.click(complete.x, complete.y);
    await cdp.waitUntil(($) => $.has('[data-testid="mutation-toast"]'));

    expectStacked(await boxes(cdp, ['mutation-toast', 'rejected-toast', 'conflict-banner']), [
      'mutation-toast',
      'rejected-toast',
      'conflict-banner',
    ]);
    const log = await regionLog(cdp);
    // Which change, where it is now, and the button to the rest.
    expect(
      log
        .filter((entry) => entry.id === 'notice-status' && !entry.first)
        .map((entry) => entry.text),
    ).toEqual(['Google did not move “Move me”.It is back where it was.Details']);
    expect(log.filter((entry) => entry.id === 'notice-status' && entry.first)).toHaveLength(1);
  });
});

// Details marks the notice as pressed for the whole window, and the test
// takes the change off the list: an app per attempt, so a retry starts
// with a rejection of its own and not with a button that never comes back.
describe('A rejected change’s Details', () => {
  let app: App;
  beforeEach(async () => {
    app = await launchApp(noticesSeed, {
      google: { fixture: noticesFixture },
      window: { height: 681, width: 1024 },
    });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
    await app.stop();
  });

  it('opens what was rejected from the toast’s button, in a sidebar that was hidden, where it stays until removed', async () => {
    const { cdp } = app;
    // Counted beside the rejected change below.
    await cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Budget review (mine)'),
    );
    // The sidebar is hidden first: Details brings it back, its list open.
    const toggle = await cdp.locate('[data-testid="sidebar-toggle"]');
    await cdp.click(toggle.x, toggle.y);
    await cdp.waitUntil(($) => !$.has('[data-testid="sidebar"]'));
    // The rejection is made here, so its toast is new when Details is pressed.
    await cdp.openEditor('[title^="Move me"]');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-other'));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil({ timeoutMs: 20_000 }, ($) => $.has('[data-testid="rejected-toast"]'));
    await cdp.clickButtonWithText('Details');
    await cdp.waitUntil(($) => $.has('[data-testid="rejected-change-detail"]'));
    const read = () =>
      cdp.evaluate(($) =>
        JSON.stringify({
          detail: $.text('[data-testid="rejected-change-detail"]'),
          list: $.text('[data-testid="unsynced-list"]'),
          toast: $.has('[data-testid="rejected-toast"]'),
          toggle: $.text('[data-testid="unsynced-toggle"]'),
        }),
      );
    const opened = JSON.parse(await read()) as Record<string, string | boolean>;
    // The list is short and the change is its last row: it is scrolled up
    // to the list's top, or as far as its lines and its button need.
    const place = JSON.parse(
      await cdp.evaluate(($) => {
        const box = (selector: string) => $.el(selector)?.getBoundingClientRect();
        const list = box('[data-testid="unsynced-list"]');
        const row = box('[data-testid^="rejected-change-"][aria-expanded="true"]');
        const remove = box('[data-testid="rejected-change-remove"]');
        return JSON.stringify(
          list && row && remove
            ? { below: remove.bottom - list.bottom, fromTop: row.top - list.top }
            : null,
        );
      }),
    ) as { below: number; fromTop: number } | null;
    expect(place).not.toBeNull();
    expect(
      place!.fromTop >= -1 && (place!.fromTop <= 1 || place!.below <= 1),
      JSON.stringify(place),
    ).toBe(true);
    // Its button was pressed: the toast has said what it had to.
    expect(opened['toast']).toBe(false);
    // Counted beside the parked change, and listed under its own heading.
    expect(opened['toggle']).toBe('1 unsynced, 1 rejected');
    expect(opened['list']).toContain('Rejected changes');
    expect(opened['list']).toContain('Move · Move me');
    // What it would have done, where the event is now, and why.
    for (const part of [
      'Calendar',
      'Work',
      'Other',
      'It is back where it was.',
      'Google says this account may not make this change.',
      // Google's own words, read out of its error body.
      '403: Forbidden (forbiddenForNonOrganizer)',
    ]) {
      expect(opened['detail']).toContain(part);
    }
    // Closed again and double-clicked where that button comes up, the row only opens.
    const remove = await cdp.locate('[data-testid="rejected-change-remove"]');
    const row = await cdp.locate('[data-testid^="rejected-change-"][aria-expanded="true"]');
    await cdp.click(row.x, row.y);
    await cdp.waitUntil(($) => !$.has('[data-testid="rejected-change-detail"]'));
    await cdp.click(remove.x, remove.y);
    await cdp.waitUntil(($) => $.has('[data-testid="rejected-change-detail"]'));
    await cdp.mouse('mousePressed', remove.x, remove.y, 2);
    await cdp.mouse('mouseReleased', remove.x, remove.y, 2);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect((JSON.parse(await read()) as Record<string, unknown>)['toggle']).toBe(
      '1 unsynced, 1 rejected',
    );
    await cdp.clickButtonWithText('Remove from list');
    await cdp.waitUntil(($) => !$.has('[data-testid^="rejected-change-"]'));
    expect((JSON.parse(await read()) as Record<string, unknown>)['toggle']).toBe(
      '1 unsynced change',
    );
  });
});

// The window's minimum width (600 px) with the sidebar and the editor open
// leaves the grid's column a few pixels: the notices must still be
// readable, and keep clear of the editor's Cancel and Save.
describe('The notice stack in a narrow window', () => {
  // An app per attempt, so a retry starts where the test does: the grid
  // without a panel, the reminder's chip in reach and the stack measured
  // against that column. A failed attempt leaves its editor open.
  let app: App;
  beforeEach(async () => {
    app = await launchApp(noticesSeed, {
      google: { fixture: noticesFixture },
      window: { height: 700, width: 600 },
    });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
    await app.stop();
  });

  it('stays readable beside the sidebar and the open editor, clear of Cancel and Save', async () => {
    const { cdp } = app;
    await cdp.waitUntil(($) =>
      $.text('[data-testid="conflict-banner"]').includes('Budget review (mine)'),
    );
    // The reminder's chip is out of reach once the editor squeezes the grid.
    const complete = await cdp.locate(COMPLETE_WATER);
    await cdp.click(complete.x, complete.y);
    await cdp.waitUntil(($) => $.has('[data-testid="mutation-toast"]'));
    await cdp.openEditor('[title^="Budget review (mine)"]');
    // The stack leaves the narrowed column once its ResizeObserver reports
    // and React renders the new span (its inline width). Force a fresh
    // frame for that layout read. Before background throttling was disabled,
    // a covered window left the banner at 29 px and polling alone timed out.
    await cdp.waitUntilRendered(($) => !!$.el('[data-testid="notice-stack"]')?.style.width);
    // The editor's buttons at the panel's foot, where the notices are.
    await cdp.evaluate(($) => {
      $.all('[data-testid="panel"] button')
        .find((b) => b.textContent?.trim() === 'Save')
        ?.scrollIntoView({ block: 'end' });
    });
    const facts = JSON.parse(
      await cdp.evaluate(($) => {
        const box = (element: Element | null | undefined) => {
          if (!element) {
            return null;
          }
          const { bottom, left, right, top } = element.getBoundingClientRect();
          return { bottom, left, right, top };
        };
        const byId = (id: string) => $.el(`[data-testid="${id}"]`);
        const button = (text: string) =>
          $.all('[data-testid="panel"] button').find((b) => b.textContent?.trim() === text);
        const bannerElement = byId('conflict-banner')!;
        const overflowing = [bannerElement, ...bannerElement.querySelectorAll('*')].filter(
          (element) => element.scrollWidth > element.clientWidth + 1,
        ).length;
        return JSON.stringify({
          banner: box(bannerElement),
          cancel: box(button('Cancel')),
          overflowing,
          save: box(button('Save')),
          toast: box(byId('mutation-toast')),
          width: window.innerWidth,
        });
      }),
    ) as {
      banner: Box;
      cancel: Box | null;
      overflowing: number;
      save: Box | null;
      toast: Box;
      width: number;
    };
    expect(facts.width).toBe(600);
    // Readable: as wide as a phone's banner, inside the window, nothing in it cut off.
    expect(facts.banner.right - facts.banner.left).toBeGreaterThanOrEqual(300);
    expect(facts.banner.left).toBeGreaterThanOrEqual(0);
    expect(facts.banner.right).toBeLessThanOrEqual(facts.width);
    expect(facts.overflowing).toBe(0);
    // Still one stack, top to bottom.
    expect(overlaps(facts.toast, facts.banner)).toBe(false);
    expect(facts.toast.bottom).toBeLessThanOrEqual(facts.banner.top);
    // The editor's own way out stays reachable.
    for (const [name, control] of [
      ['Cancel', facts.cancel],
      ['Save', facts.save],
    ] as const) {
      expect(control, name).toBeTruthy();
      expect(overlaps(facts.banner, control!), `banner covers ${name}`).toBe(false);
      expect(overlaps(facts.toast, control!), `toast covers ${name}`).toBe(false);
    }
  });
});
