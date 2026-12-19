import { Account, CalendarInfo, EventRecord } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// A new event on the calendar while its editor is open: the draft follows
// the pointer to another time and day, and the all-day lane draws and
// stretches one over several days. Nothing is stored until Save.

const HOUR_HEIGHT = 48;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const DRAFT = '[data-testid="draft-block"][data-draft="form"]';
const CHIP = '[data-testid="all-day-lane"] [data-testid="draft-chip"]';
const DRAWN = '[data-testid="lane-selection"]';

/** Today's all-day events, so that its column of the lane has chips. */
const allDay = (id: string, title: string) => {
  const now = new Date();
  const iso = (days: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days));
  return EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endDate: iso(1).toISOString().slice(0, 10),
    endUtc: iso(1).getTime(),
    etag: '"e2e"',
    id,
    isAllDay: true,
    startDate: iso(0).toISOString().slice(0, 10),
    startUtc: iso(0).getTime(),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
  });
};

/** More all-day events than the lane shows at once. */
const crowd = Array.from({ length: 22 }, (_, index) =>
  allDay(`evt-crowd-${String(index + 1)}`, `Crowd ${String(index + 1)}`),
);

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
      timeZone: zone,
    }),
  ],
  events: [allDay('evt-offsite', 'Offsite'), allDay('evt-fair', 'Fair')],
};

const value = ($: PageKit, label: string) => $.value(`input[aria-label="${label}"]`);
const editorOpen = ($: PageKit) => $.has('[data-testid="editor"]');
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The week's seven days on screen, with the middle of each column; none while the panel slides. */
const week = ($: PageKit) => {
  if ($.has('[data-sliding]')) {
    return null;
  }
  const { left, right } = $.el('[data-testid="week-grid"]')!.parentElement!.getBoundingClientRect();
  return $.all('[data-testid="week-grid"] [role="button"][data-day]').flatMap((column) => {
    const box = column.getBoundingClientRect();
    const x = box.left + box.width / 2;
    return x > left && x < right
      ? [{ day: column.dataset.day!, width: box.width, x: Math.round(x) }]
      : [];
  });
};

describe('Dragging a new event', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed);
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!(await app.cdp.evaluate(editorOpen))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await pause(250);
    }
  });

  const days = () => app.cdp.waitForValue(week);
  const day = async (index: number) => (await days())[index]!;
  const times = async () => [
    await app.cdp.evaluate(value, 'Start time'),
    await app.cdp.evaluate(value, 'End time'),
  ];
  const dates = async () => [
    await app.cdp.evaluate(value, 'Date'),
    await app.cdp.evaluate(value, 'End date'),
  ];
  /** The viewport y of an hour of the grid, scrolled to the middle first. */
  const hourY = (hour: number) =>
    app.cdp.evaluate(
      ($, hour: number, height: number) => {
        const scroller = $.el('[data-testid="week-scroller"]')!;
        scroller.scrollTop = hour * height - scroller.clientHeight / 2;
        return Math.round(
          $.el('[data-testid="week-grid"]')!.getBoundingClientRect().top + hour * height,
        );
      },
      hour,
      HOUR_HEIGHT,
    );
  /** Clicks an hour of a day, and waits for the panel beside the grid to stand still. */
  const newAt = async (index: number, hour: number) => {
    await app.cdp.click((await day(index)).x, (await hourY(hour)) + 5);
    await app.cdp.waitUntil(($, draft: string) => $.has(draft), DRAFT);
    return app.cdp.locate(DRAFT);
  };
  const newAtTen = (index: number) => newAt(index, 10);
  const laneY = () =>
    app.cdp.evaluate(($) =>
      Math.round($.el('[data-testid="all-day-scroller"]')!.getBoundingClientRect().bottom - 5),
    );
  const move = async (from: { x: number; y: number }, to: { x: number; y: number }, steps = 6) => {
    for (let step = 1; step <= steps; step += 1) {
      await app.cdp.mouse(
        'mouseMoved',
        Math.round(from.x + ((to.x - from.x) * step) / steps),
        Math.round(from.y + ((to.y - from.y) * step) / steps),
      );
      await pause(20);
    }
  };

  it('moves the draft with the pointer, and the form when it is let go', async () => {
    const { cdp } = app;
    const at = await newAtTen(2);
    const [from, to] = [await day(2), await day(4)];
    const top = ($: PageKit, draft: string) => $.el(draft)!.getBoundingClientRect().top;
    const before = await cdp.evaluate(top, DRAFT);
    await cdp.mouse('mousePressed', at.x, at.y);
    await move(at, { x: at.x, y: at.y + HOUR_HEIGHT / 2 });
    // Half an hour down, still held: the block is there and says so.
    const held = {
      form: await times(),
      level: await cdp.evaluate(($, draft: string) => getComputedStyle($.el(draft)!).zIndex, DRAFT),
      moved: (await cdp.evaluate(top, DRAFT)) - before,
      text: await cdp.evaluate(($, draft: string) => $.text(draft), DRAFT),
    };
    // On to another day, sampled per frame from while it is held there: it
    // must not move on the release, nor jump back to where it was before
    // the form has its new times.
    const target = { x: at.x + (to.x - from.x), y: at.y + HOUR_HEIGHT / 2 };
    await move({ x: at.x, y: target.y }, target);
    await cdp.waitUntil(
      ($, draft: string, x: number) => {
        const block = $.el(draft)?.getBoundingClientRect();
        return block !== undefined && block.left < x && x < block.right;
      },
      DRAFT,
      to.x,
    );
    await cdp.evaluate(($, draft: string) => {
      const lefts: Array<number> = [];
      Object.assign(window, { draftLefts: lefts });
      const sample = () => {
        const block = $.el(draft);
        if (block) {
          lefts.push(Math.round(block.getBoundingClientRect().left));
        }
        if (lefts.length < 60) {
          requestAnimationFrame(sample);
        }
      };
      sample();
    }, DRAFT);
    await cdp.mouse('mouseReleased', target.x, target.y);
    // Over a selected event and the held heads, as a dragged event is.
    expect(held).toMatchObject({ form: ['10:00', '11:00'], level: '20', moved: HOUR_HEIGHT / 2 });
    expect(held.text).toContain('10:30 AM – 11:30 AM');
    await cdp.waitUntil(($) => $.value('input[aria-label="Start time"]') === '10:30');
    expect(await times()).toEqual(['10:30', '11:30']);
    expect(await dates()).toEqual([to.day, to.day]);
    const lefts = await cdp.waitForValue(() => {
      const { draftLefts } = window as unknown as { draftLefts: Array<number> };
      return draftLefts.length >= 60 ? draftLefts : null;
    });
    expect(new Set(lefts).size).toBe(1);
    expect(await cdp.evaluate(($) => $.text('[data-testid="editor-title"]'))).toBe('New event');
  });

  it('stays on the days on screen, and resizes at its bottom edge', async () => {
    const { cdp } = app;
    const at = await newAtTen(1);
    // Let go over the editor beside the grid.
    const beside = await cdp.locate('[data-testid="editor-title"]');
    await cdp.drag(at, { x: beside.x, y: at.y });
    const last = await day(6);
    await cdp.waitUntil(($, day: string) => $.value('input[aria-label="Date"]') === day, last.day);
    const edge = await cdp.locate('[data-testid="draft-resize"]');
    await cdp.drag(edge, { x: edge.x, y: edge.y + 1.5 * HOUR_HEIGHT });
    await cdp.waitUntil(($) => $.value('input[aria-label="End time"]') === '12:30');
    expect(await times()).toEqual(['10:00', '12:30']);
  });

  it('stops at midnight, and keeps a repeating draft on its day', async () => {
    const { cdp } = app;
    const at = await newAt(0, 1);
    const [first, next] = [await day(0), await day(1)];
    const header = await cdp.evaluate(($) =>
      Math.round($.el('[data-testid="week-scroller"]')!.getBoundingClientRect().top + 2),
    );
    await cdp.evaluate(($) => $.setValue('select[aria-label="Repeat"]', 'weekly'));
    // Pressed in its middle, so the grid's top is more than an hour up.
    await cdp.drag(at, { x: next.x, y: header });
    await cdp.waitUntil(($) => $.value('input[aria-label="Start time"]') === '00:00');
    expect(await times()).toEqual(['00:00', '01:00']);
    expect(await dates()).toEqual([first.day, first.day]);
  });

  it('resizes an overnight draft where it ends', async () => {
    const { cdp } = app;
    await newAt(1, 22);
    const next = await day(2);
    await cdp.evaluate(($, day: string) => {
      $.setValue('input[aria-label="End date"]', day);
      $.setValue('input[aria-label="End time"]', '01:00');
    }, next.day);
    await cdp.waitUntil(($, draft: string) => $.count(draft) === 2, DRAFT);
    await hourY(1);
    // One edge, on the second day.
    expect(await cdp.evaluate(($) => $.count('[data-testid="draft-resize"]'))).toBe(1);
    const edge = await cdp.locate('[data-testid="draft-resize"]');
    expect(Math.abs(edge.x - next.x)).toBeLessThan(next.width / 2);
    await cdp.drag(edge, { x: edge.x, y: edge.y + HOUR_HEIGHT });
    await cdp.waitUntil(($) => $.value('input[aria-label="End time"]') === '02:00');
    expect(await times()).toEqual(['22:00', '02:00']);
  });

  it('goes back on Escape, with its editor still open, and is not the next draft’s', async () => {
    const { cdp } = app;
    const at = await newAtTen(3);
    await cdp.mouse('mousePressed', at.x, at.y);
    await move(at, { x: at.x, y: at.y + 2 * HOUR_HEIGHT });
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', at.x, at.y + 2 * HOUR_HEIGHT);
    await pause(200);
    expect(await times()).toEqual(['10:00', '11:00']);
    await cdp.evaluate(($) => $.el('input[placeholder="Title"]')?.focus());
    await cdp.drag(at, { x: at.x, y: at.y + HOUR_HEIGHT });
    await cdp.waitUntil(($) => $.value('input[aria-label="Start time"]') === '11:00');
    // The form keeps the focus: the title can be typed on.
    expect(await cdp.evaluate(() => document.activeElement?.getAttribute('placeholder'))).toBe(
      'Title',
    );
    for (let attempt = 0; attempt < 4 && (await cdp.evaluate(editorOpen)); attempt += 1) {
      await cdp.escapeOrDiscard();
      await pause(250);
    }
    await newAtTen(3);
    expect(await times()).toEqual(['10:00', '11:00']);
  });

  it('draws an all-day event over the days dragged across, and saves it', async () => {
    const { cdp } = app;
    const [from, to] = [await day(1), await day(3)];
    const y = await laneY();
    await cdp.mouse('mousePressed', to.x, y);
    await move({ x: to.x, y }, { x: from.x, y });
    // Drawn from right to left, and shown over its days before the release.
    const width = await cdp.evaluate(
      ($, drawn: string) => $.el(drawn)!.getBoundingClientRect().width,
      DRAWN,
    );
    await cdp.mouse('mouseReleased', from.x, y);
    expect(Math.round(width / from.width)).toBe(3);
    await cdp.waitUntil(($, chip: string) => $.has(chip), CHIP);
    expect(await cdp.evaluate(($, drawn: string) => $.has(drawn), DRAWN)).toBe(false);
    expect(await dates()).toEqual([from.day, to.day]);

    // Its body moves it a day on, its right edge stretches it by another.
    const body = await cdp.locate(CHIP);
    await cdp.drag(body, { x: body.x + (await day(1)).width, y: body.y });
    await cdp.waitUntil(
      ($, day: string) => $.value('input[aria-label="End date"]') === day,
      (await day(4)).day,
    );
    const edge = await cdp.evaluate(($) => {
      const box = $.el('[data-testid="draft-stretch"]')!.getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    });
    await cdp.drag(edge, { x: (await day(5)).x, y: edge.y });
    await cdp.waitUntil(
      ($, day: string) => $.value('input[aria-label="End date"]') === day,
      (await day(5)).day,
    );
    expect(await dates()).toEqual([(await day(2)).day, (await day(5)).day]);

    await cdp.type('input[placeholder="Title"]', 'Conference');
    await cdp.clickButtonWithText('Save');
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((event) => event.title === 'Conference'),
      )
      .toMatchObject({ isAllDay: true, startDate: (await day(2)).day });
  });

  it('gives up an all-day event being drawn when the week changes', async () => {
    const { cdp } = app;
    const [from, to] = [await day(1), await day(3)];
    const y = await laneY();
    await cdp.mouse('mousePressed', from.x, y);
    await move({ x: from.x, y }, { x: to.x, y });
    const drawn = await cdp.evaluate(($, drawn: string) => $.has(drawn), DRAWN);
    const title = await cdp.evaluate(($) => $.text('h1'));
    await cdp.send('Input.dispatchKeyEvent', {
      code: 'ArrowRight',
      key: 'ArrowRight',
      type: 'keyDown',
      windowsVirtualKeyCode: 39,
    });
    await cdp.waitUntil(($, title: string) => $.text('h1') !== title, title);
    await cdp.mouse('mouseReleased', to.x, y);
    await pause(300);
    expect(drawn).toBe(true);
    expect(await cdp.evaluate(editorOpen)).toBe(false);
    await cdp.clickTestId('nav-prev');
    await cdp.waitUntil(($, title: string) => $.text('h1') === title, title);
  });

  it('opens a one-day event for a click, under a full column too', async () => {
    const { cdp } = app;
    const today = await cdp.locate('[data-testid="all-day-lane"] [title="Offsite"]');
    const now = new Date();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await cdp.click(today.x, await laneY());
    await cdp.waitUntil(($, chip: string) => $.has(chip), CHIP);
    expect(await dates()).toEqual([iso, iso]);
  });
});

describe('Drawing over a day with more than the lane shows', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp({ ...seed, events: crowd });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('keeps the new event in sight', async () => {
    const { cdp } = app;
    await cdp.locate('[title="Crowd 1"]');
    const days = await cdp.waitForValue(week);
    const now = new Date();
    const iso = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const today = days.findIndex((day) => day.day === iso);
    // From the empty day beside today, onto today.
    const from = days[today === 0 ? 1 : today - 1]!;
    const to = days[today]!;
    const y = await cdp.evaluate(($) => {
      const box = $.el('[data-testid="all-day-scroller"]')!.getBoundingClientRect();
      return Math.round(box.top + box.height / 2);
    });
    const shown = ($: PageKit, drawn: string) => {
      const box = $.el(drawn)?.getBoundingClientRect();
      const lane = $.el('[data-testid="all-day-scroller"]')!.getBoundingClientRect();
      return box !== undefined && box.top >= lane.top && box.bottom <= lane.bottom;
    };
    await cdp.mouse('mousePressed', from.x, y);
    await cdp.mouse('mouseMoved', from.x + 8, y);
    await cdp.waitUntil(shown, DRAWN);
    await cdp.mouse('mouseMoved', to.x, y);
    await cdp.waitUntil(
      ($, drawn: string, width: number) => $.el(drawn)!.getBoundingClientRect().width > 1.5 * width,
      DRAWN,
      from.width,
    );
    await pause(100);
    const visible = await cdp.evaluate(shown, DRAWN);
    await cdp.pressEscape();
    await cdp.mouse('mouseReleased', to.x, y);
    expect(visible).toBe(true);
    expect(await cdp.evaluate(editorOpen)).toBe(false);
  });
});
