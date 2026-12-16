import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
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
const sync = daily('evt-sync', 'Daily sync', 13);
const standup = daily('evt-standup', 'Standup', 15);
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
  events: [dentist, review, sync, standup, offsite],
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
type Edges = ReturnType<typeof edges>;
/**
 * Whether the popover sits right beside the block: the arrow's gap (10 px)
 * from one of its sides, and level with it. The one over the Delete
 * button is neither, wherever the block is.
 */
const isBeside = (panel: Edges, block: Edges): boolean =>
  (Math.abs(panel.left - block.right - 10) < 1 || Math.abs(block.left - panel.right - 10) < 1) &&
  panel.top <= block.bottom &&
  panel.bottom >= block.top;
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
    const panel = await cdp.evaluate(edges, PANEL);
    const selected = await cdp.evaluate(edges, '[data-selected]');
    expect(isBeside(panel, selected)).toBe(true);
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
      const panel = await cdp.evaluate(edges, PANEL);
      const selected = await cdp.evaluate(edges, '[data-selected]');
      expect(isBeside(panel, selected)).toBe(true);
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
});
