import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

// The harness's own click on the grid (`Cdp.clickOn`). After Save the
// editor closes a moment after the grid shows the write, and in a 1024 px
// window (CI's runner) the days are then twice as wide: a point measured
// just before lies in another day just after. appleCalendarReal.e2e.ts
// lost its click that way in nine CI runs in December 2026.
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
/** This week's Thursday: far enough from the grid's left edge to move by more than its own width. */
const thursday = today.add({ days: 4 - today.dayOfWeek });
const at = (hour: number): number =>
  thursday.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ }).toInstant()
    .epochMilliseconds;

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
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: at(15),
      etag: '"1"',
      id: 'evt-plan',
      isAllDay: false,
      startTimeZone: TZ,
      startUtc: at(14),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Plan the week',
      updatedAt: 1,
    }),
  ],
};
const PLAN = '[title^="Plan the week"]';
/** What a press met: the day under it, and whether an editor was open as it came. */
type Press = { readonly day: string; readonly editor: boolean };
type Pressed = Window & { __presses?: Array<Press> };

describe('A click on the grid', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ }, window: { height: 768, width: 1024 } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
    if (await app.cdp.evaluate(($) => $.has('[data-testid="panel"]'))) {
      await app.cdp.pressEscape();
    }
  });

  it('opens the event though the editor closes between finding it and the press', async () => {
    const { cdp } = app;
    // The columns jump to their new width; sliding, they have hardly moved by the press.
    await cdp.reducedMotion('reduce');
    // A new event's editor, as it opened: Cancel closes it without a question.
    await cdp.clickButtonWithText('New');
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
    await cdp.evaluate(($, selector: string) => {
      const presses: Array<Press> = [];
      (window as Pressed).__presses = presses;
      // Every press, also one the harness then keeps from the app.
      window.addEventListener(
        'pointerdown',
        (press) => {
          const hit = document.elementFromPoint(press.clientX, press.clientY);
          presses.push({
            day: hit?.closest('[data-day]')?.getAttribute('data-day') ?? 'none',
            editor: $.has('[data-testid="editor"]'),
          });
        },
        true,
      );
      // `locate` scrolls to the block, then measures it. The editor closes
      // once that is done, before the harness is told the point.
      const block = $.el(selector)!;
      block.scrollIntoView = (options) => {
        Reflect.deleteProperty(block, 'scrollIntoView');
        block.scrollIntoView(options);
        void Promise.resolve().then(() => $.button('Cancel')?.click());
      };
    }, PLAN);

    await cdp.openInspector(PLAN);
    expect(await cdp.evaluate(($) => $.text('[data-testid="inspector-title"]'))).toBe(
      'Plan the week',
    );
    const [missed, landed, ...more] = await cdp.evaluate(() => (window as Pressed).__presses ?? []);
    expect(more).toEqual([]);
    expect(missed?.day).not.toBe(thursday.toString());
    // The app never heard the first press: it would have opened a new event there.
    expect(landed).toEqual({ day: thursday.toString(), editor: false });
    await cdp.reducedMotion();
  });
});
