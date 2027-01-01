import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// A delete asks first, in a popover that points at what was acted on: the
// event's block for the Delete key, the Delete button for a click on it.
// The device zone is pinned so the seeded hours are the ones the grid
// shows on every host.
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
const at = (daysFromToday: number, hour: number): number =>
  today
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ })
    .toInstant().epochMilliseconds;

const single = (id: string, title: string, hour: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endUtc: at(0, hour + 1),
    etag: '"1"',
    id,
    isAllDay: false,
    startTimeZone: TZ,
    startUtc: at(0, hour),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });
const DAILY = ['RRULE:FREQ=DAILY;COUNT=21'];
const daily = (id: string, title: string, hour: number) =>
  EventRecord.make({
    ...single(id, title, hour),
    endUtc: at(-7, hour + 1),
    recurrence: DAILY,
    startUtc: at(-7, hour),
  });

const dentist = single('evt-dentist', 'Dentist', 9);
const review = single('evt-review', 'Budget review', 11);
const haircut = single('evt-haircut', 'Haircut', 7);
const sync = daily('evt-sync', 'Daily sync', 13);
const standup = daily('evt-standup', 'Standup', 15);
// On this week's Friday, whatever today is: once the panel opens, that
// column is far from where it was.
const errands = EventRecord.make({
  ...single('evt-errands', 'Errands', 0),
  endUtc: at(5 - today.dayOfWeek, 6),
  startUtc: at(5 - today.dayOfWeek, 4),
});
// All day today. Such a row keeps UTC midnight of its date as the instant.
const offsite = EventRecord.make({
  ...single('evt-offsite', 'Offsite', 0),
  endDate: today.add({ days: 1 }).toString(),
  endUtc: Date.parse(`${today.add({ days: 1 }).toString()}T00:00:00Z`),
  isAllDay: true,
  startDate: today.toString(),
  startTimeZone: undefined,
  startUtc: Date.parse(`${today.toString()}T00:00:00Z`),
});
// A crowded evening: the long one steps aside into a line at the column's
// edge, its words in a head beside the line (`crowdedDay.e2e.ts`).
const evening = (id: string, title: string, start: number, end: number) =>
  EventRecord.make({
    ...single(id, title, 0),
    endUtc: at(0, 17) + end,
    startUtc: at(0, 17) + start,
  });
const MINUTE = 60_000;
const workshops = evening('evt-workshops', 'Workshops', 0, 360 * MINUTE);
const crowd = [
  workshops,
  evening('evt-call', 'Supplier call', 0, 45 * MINUTE),
  evening('evt-arrival', 'Arrival', 0, 30 * MINUTE),
  evening('evt-session', 'Prototype session', 30 * MINUTE, 240 * MINUTE),
  evening('evt-web', 'Web sync', 60 * MINUTE, 120 * MINUTE),
  evening('evt-defaults', 'Repo defaults', 60 * MINUTE, 120 * MINUTE),
  evening('evt-invoice', 'Fix the invoice', 90 * MINUTE, 150 * MINUTE),
];
/** Today's occurrence of a series, as the grid draws it (`<series>__<start>`). */
const todayOf = (series: EventRecord, hour: number) =>
  `[data-testid="timed-event-${series.id}__${String(at(0, hour))}"]`;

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
  events: [dentist, review, haircut, sync, standup, errands, offsite, ...crowd],
};

const QUESTION = '[data-testid="delete-confirm"]';
const INSPECTOR = '[data-testid="inspector"]';
const edges = ($: PageKit, selector: string) => {
  const { bottom, left, right, top } = $.el(selector)!.getBoundingClientRect();
  return { bottom, left, right, top };
};
/** The popover's panel: the dialog the question's form sits in. */
const PANEL = '[role="dialog"][aria-label="Delete"]';
const picked = ($: PageKit) =>
  $.all<HTMLInputElement>('[data-testid^="delete-scope-"]')
    .filter((radio) => radio.checked)
    .map((radio) => radio.dataset['testid']);
const focused = () => document.activeElement?.getAttribute('data-testid') ?? null;
/**
 * In the page: whether the popover sits right beside the selected event,
 * the arrow's gap (10 px) from one of its sides and level with it. The one
 * over the Delete button is neither, wherever the block is. `part` is a
 * piece of the event drawn outside its box, to the right (a line's words).
 * Read in one go and waited for: the popover follows its block a frame
 * behind while the grid still moves.
 */
const besideSelected = ($: PageKit, panelSelector: string, part: string | null) => {
  const panel = $.el(panelSelector)?.getBoundingClientRect();
  const block = $.el('[data-selected]')?.getBoundingClientRect();
  if (!panel || !block) {
    return false;
  }
  const right = Math.max(
    block.right,
    (part ? $.el(part) : null)?.getBoundingClientRect().right ?? 0,
  );
  return (
    (Math.abs(panel.left - right - 10) < 1 || Math.abs(block.left - panel.right - 10) < 1) &&
    panel.top <= block.bottom &&
    panel.bottom >= block.top
  );
};
/** No side column is sliding: the grid beside one moves with it. */
const still = ($: PageKit) => !$.has('[data-sliding]');
const master = async (app: App, id: string) =>
  (await readEvents(app.userDataDir)).find((event) => event.id === id);

describe('The question before a delete', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  // A test that failed with the question open leaves the next one a calendar it can press.
  afterEach(async () => {
    if (await app.cdp.evaluate(($, question: string) => $.has(question), QUESTION)) {
      await app.cdp.pressEscape();
      await app.cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    }
  });

  it('opens beside the selected event on the Delete key, and a click where the pointer is keeps the event', async () => {
    const { cdp } = app;
    const block = await cdp.locate('[title^="Dentist"]');
    await cdp.click(block.x, block.y);
    await cdp.waitUntil(($, inspector: string) => $.has(inspector), INSPECTOR);
    await cdp.pressDelete();
    expect(await cdp.waitForValue(($, question: string) => $.text(question), QUESTION)).toContain(
      'Delete “Dentist”?',
    );
    // Beside the block, never over it: the pointer that selected it is still there.
    await cdp.waitUntil(still);
    await cdp.waitUntil(besideSelected, PANEL, null);
    // With nothing to pick, Return is Delete's.
    expect(await cdp.evaluate(focused)).toBe('delete-confirm-yes');
    await cdp.click(block.x, block.y);
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    expect(await master(app, dentist.id)).toBeDefined();
    // Only the question went: the event is still the one selected.
    expect(await cdp.evaluate(($, inspector: string) => $.has(inspector), INSPECTOR)).toBe(true);
  });

  it('is left by Escape with the inspector still open, and Return deletes', async () => {
    const { cdp } = app;
    await cdp.openInspector('[title^="Dentist"]');
    await cdp.pressDelete();
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await cdp.pressEscape();
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    expect(await cdp.evaluate(($, inspector: string) => $.has(inspector), INSPECTOR)).toBe(true);
    expect(await master(app, dentist.id)).toBeDefined();

    await cdp.pressDelete();
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await cdp.pressReturn();
    await cdp.waitUntil(($) => !$.has('[title^="Dentist"]'));
    await cdp.waitUntil(($, inspector: string) => !$.has(inspector), INSPECTOR);
    expect(await master(app, dentist.id)).toBeUndefined();
  });

  it('leaves the grid where it was scrolled to when the question is closed', async () => {
    const { cdp } = app;
    await cdp.openInspector('[title^="Haircut"]');
    // Scrolled on with the event still selected, which holds the focus.
    const scrolled = await cdp.evaluate(($) => {
      const scroller = $.el('[data-testid="week-scroller"]')!;
      scroller.scrollTop = scroller.scrollHeight;
      return scroller.scrollTop;
    });
    await cdp.pressDelete();
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await cdp.pressEscape();
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    expect(
      await cdp.evaluate(($) => ({
        onEvent: document.activeElement === $.el('[title^="Haircut"]'),
        top: $.el('[data-testid="week-scroller"]')!.scrollTop,
      })),
    ).toEqual({ onEvent: true, top: scrolled });
  });

  it('opens over the Delete button in the inspector and in the editor', async () => {
    const { cdp } = app;
    await cdp.openInspector('[title^="Budget review"]');
    await cdp.clickTestId('inspector-delete');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    // Above the button, clear of the pointer on it.
    const overInspector = await cdp.evaluate(edges, PANEL);
    const inspectorButton = await cdp.evaluate(edges, '[data-testid="inspector-delete"]');
    expect(overInspector.bottom).toBeLessThanOrEqual(inspectorButton.top);
    expect(overInspector.left).toBe(inspectorButton.left);
    await cdp.clickTestId('delete-confirm-no');
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    expect(await master(app, review.id)).toBeDefined();

    await cdp.clickTestId('inspector-edit');
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'Edit event');
    await cdp.clickTestId('editor-delete');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    const overEditor = await cdp.evaluate(edges, PANEL);
    const editorButton = await cdp.evaluate(edges, '[data-testid="editor-delete"]');
    expect(overEditor.bottom).toBeLessThanOrEqual(editorButton.top);
    await cdp.confirmDelete();
    await cdp.waitUntil(($) => !$.has('[title^="Budget review"]'));
    expect(await master(app, review.id)).toBeUndefined();
  });

  it('asks which events of a series go, and the arrow keys pick', async () => {
    const { cdp } = app;
    await cdp.openInspector(todayOf(sync, 13));
    await cdp.pressDelete();
    expect(await cdp.waitForValue(($, question: string) => $.text(question), QUESTION)).toContain(
      'Delete “Daily sync”?',
    );
    // It opens on this event alone, with the keyboard on that choice.
    expect(await cdp.evaluate(picked)).toEqual(['delete-scope-instance']);
    expect(await cdp.evaluate(focused)).toBe('delete-scope-instance');
    await cdp.pressArrowDown();
    await cdp.waitUntil(
      ($) => $.el<HTMLInputElement>('[data-testid="delete-scope-following"]')?.checked === true,
    );
    await cdp.pressReturn();
    await cdp.waitUntil(($, block: string) => !$.has(block), todayOf(sync, 13));
    // This and following: the series stays, cut short before today.
    const cut = await master(app, sync.id);
    expect(cut).toBeDefined();
    expect(cut?.recurrence).not.toEqual(DAILY);
  });

  it('opens on the scope the inspector holds, and deletes with the one picked in the question', async () => {
    const { cdp } = app;
    await cdp.openInspector(todayOf(standup, 15));
    await cdp.clickButtonWithText('All events');
    await cdp.clickTestId('inspector-delete');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    expect(await cdp.evaluate(picked)).toEqual(['delete-scope-series']);
    // Picked here, not in the inspector: this event alone goes.
    await cdp.evaluate(($) => $.el('[data-testid="delete-scope-instance"]')!.click());
    await cdp.confirmDelete();
    await cdp.waitUntil(($, block: string) => !$.has(block), todayOf(standup, 15));
    await cdp.waitUntil(($, inspector: string) => !$.has(inspector), INSPECTOR);
    // The series is whole but for today.
    expect((await master(app, standup.id))?.recurrence).toEqual(DAILY);
  });

  it('points at the all-day bar and at the month’s chip too', async () => {
    const { cdp } = app;
    const beside = async () => {
      await cdp.pressDelete();
      await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
      await cdp.waitUntil(still);
      await cdp.waitUntil(besideSelected, PANEL, null);
      // An all-day event's line is its day alone.
      expect(await cdp.evaluate(($, question: string) => $.text(question), QUESTION)).not.toContain(
        ' · ',
      );
      await cdp.pressEscape();
      await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    };
    await cdp.openInspector('[data-testid="all-day-lane"] [title="Offsite"]');
    await beside();
    await cdp.pressEscape();
    await cdp.waitUntil(($, inspector: string) => !$.has(inspector), INSPECTOR);

    await cdp.clickTestId('view-month');
    await cdp.waitUntil(($) => $.has('[data-testid="month-grid"]'));
    await cdp.openInspector('[data-testid="month-grid"] [title="Offsite"]');
    await beside();
    expect(await master(app, offsite.id)).toBeDefined();
  });

  it('follows the block while the side panel slides open under it', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-week');
    // The month list scrolled to today's chip. With today in the month's first
    // week that left the month before titled, and the week view on its days.
    await cdp.clickTestId('today');
    await cdp.pressEscape();
    await cdp.waitUntil(($, inspector: string) => !$.has(inspector), INSPECTOR);
    // The machine may ask for less motion (CI's runner does): the slide is what this is about.
    await cdp.reducedMotion('no-preference');
    try {
      // With Today shut, the panel has a column to open, and the grid gives way to it.
      if (await cdp.evaluate(($) => $.has('[data-panel-kind="rail"]'))) {
        await cdp.clickTestId('panel-toggle');
        await cdp.waitUntil(($) => !$.has('[data-panel-kind="rail"]'));
      }
      const block = await cdp.locate('[title^="Haircut"]');
      const closed = await cdp.evaluate(edges, '[title^="Haircut"]');
      await cdp.click(block.x, block.y);
      await cdp.waitUntil(($, inspector: string) => $.has(inspector), INSPECTOR);
      // At once: the grid is still giving way to the panel, and the block with it.
      await cdp.pressDelete();
      await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
      await cdp.waitUntil(still);
      // The block is not where it was pressed: its day got narrower.
      const selected = await cdp.evaluate(edges, '[data-selected]');
      expect(selected.right).toBeLessThan(closed.right);
      await cdp.waitUntil(besideSelected, PANEL, null);
      // Moved along, the question kept the keyboard where it put it.
      expect(await cdp.evaluate(focused)).toBe('delete-confirm-yes');
      await cdp.pressEscape();
      await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
      expect(await master(app, haircut.id)).toBeDefined();
    } finally {
      await cdp.reducedMotion();
    }
  });

  it('opens clear of the pointer when the panel moved the event from under it', async () => {
    const { cdp } = app;
    // CI's window: the panel takes half the grid, and the days half their width.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 0,
      height: 768,
      mobile: false,
      width: 1024,
    });
    try {
      await cdp.pressEscape();
      if (await cdp.evaluate(($) => $.has('[data-panel-kind="rail"]'))) {
        await cdp.clickTestId('panel-toggle');
      }
      await cdp.waitUntil(($) => !$.has('[data-testid="panel"]'));
      const middle = await cdp.locate('[title^="Errands"]');
      const pressed = await cdp.evaluate(edges, '[title^="Errands"]');
      // Low on the event and to its right: where Delete would be, were the
      // question to open to the right of the event's new place.
      const pointer = {
        x: Math.round(pressed.left + (pressed.right - pressed.left) * 0.75),
        y: middle.y + 56,
      };
      await cdp.click(pointer.x, pointer.y);
      await cdp.waitUntil(($, inspector: string) => $.has(inspector), INSPECTOR);
      await cdp.waitUntil(still);
      expect((await cdp.evaluate(edges, '[data-selected]')).right).toBeLessThan(pointer.x);
      await cdp.pressDelete();
      await cdp.waitUntil(besideSelected, PANEL, null);
      const underPointer = await cdp.evaluate(
        (_: PageKit, panel: string, x: number, y: number) =>
          document.elementFromPoint(x, y)?.closest(panel) !== null,
        PANEL,
        pointer.x,
        pointer.y,
      );
      expect(underPointer).toBe(false);
      // A second click in place keeps the event.
      await cdp.click(pointer.x, pointer.y);
      await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
      expect(await master(app, errands.id)).toBeDefined();
      expect(await cdp.evaluate(($, inspector: string) => $.has(inspector), INSPECTOR)).toBe(true);
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
  });

  it('opens clear of the words of a long event drawn as a line', async () => {
    const { cdp } = app;
    const HEAD = `[data-testid="event-head-${workshops.id}"]`;
    // A pinned viewport, as in `crowdedDay.e2e.ts`: how a crowded day is
    // drawn depends on its column's width, and macOS keeps a window inside
    // the screen. At 1280 a week's column has room for a line's words; at
    // CI's 1024 the line stands alone, with nothing to aim at.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 0,
      height: 900,
      mobile: false,
      width: 1280,
    });
    try {
      await cdp.openInspector(HEAD);
      await cdp.waitUntil(still);
      await cdp.pressDelete();
      await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
      // The words are what was clicked, and they reach past their line: the
      // question is past them, not on them.
      const head = await cdp.evaluate(edges, HEAD);
      const line = await cdp.evaluate(edges, '[data-selected]');
      expect(head.right).toBeGreaterThan(line.right + 10);
      await cdp.waitUntil(besideSelected, PANEL, HEAD);
      await cdp.pressEscape();
      await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
      expect(await master(app, workshops.id)).toBeDefined();
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
  });

  it('stays inside a window made shorter under it', async () => {
    const { cdp } = app;
    await cdp.openInspector('[title^="Haircut"]');
    await cdp.waitUntil(still);
    await cdp.pressDelete();
    await cdp.waitUntil(besideSelected, PANEL, null);
    const panel = await cdp.evaluate(edges, PANEL);
    const block = await cdp.evaluate(edges, '[data-selected]');
    const width = await cdp.evaluate(() => window.innerWidth);
    // Short enough to cut the answers off, with the block itself still whole:
    // nothing it points at moved, and the question has to move all the same.
    const height = Math.round(panel.bottom) - 24;
    expect(height).toBeGreaterThan(block.bottom + 8);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 0,
      height,
      mobile: false,
      width,
    });
    try {
      await cdp.waitUntil((_, wanted: number) => window.innerHeight === wanted, height);
      await cdp.waitUntil(($, selector: string) => {
        const now = $.el(selector)?.getBoundingClientRect();
        return now !== undefined && now.top >= 8 && now.bottom <= window.innerHeight - 8;
      }, PANEL);
      expect(await cdp.evaluate(edges, '[data-selected]')).toEqual(block);
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
    await cdp.pressEscape();
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
  });
});
