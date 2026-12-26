import { titleFor } from '@calendar/app-state';
import { Account, CalendarInfo, EventRecord, Temporal, weekStart } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

// The month view is one list of weeks: it scrolls up and down, settles on
// a week, and its title follows the month in view. A cell shows every
// chip its height holds and "+N more" only for what does not fit.

const ZONE = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(ZONE);
const tomorrow = today.add({ days: 1 });

const event = (id: string, day: Temporal.PlainDate, hour: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-work',
    endUtc: day.toZonedDateTime({ plainTime: { hour, minute: 30 }, timeZone: ZONE })
      .epochMilliseconds,
    etag: '"e2e"',
    id,
    isAllDay: false,
    startTimeZone: ZONE,
    startUtc: day.toZonedDateTime({ plainTime: { hour }, timeZone: ZONE }).epochMilliseconds,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: id,
    updatedAt: 1,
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
      colorHex: '#3b82f6',
      id: 'cal-work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: ZONE,
    }),
  ],
  events: [
    // Four fit a cell of a 900 px window, which three chips and "+1 more" drew before.
    ...[8, 9, 10, 11].map((hour) => event(`Today ${String(hour)}`, today, hour)),
    // Twelve do not.
    ...Array.from({ length: 12 }, (_, index) =>
      event(`Busy ${String(index)}`, tomorrow, 7 + index),
    ),
  ],
};

/** The month list's state: its title, where it rests and the week at its top. */
const listState = (app: App) =>
  app.cdp.evaluate(($) => {
    const scroller = $.el('[data-testid="month-scroller"]');
    const rows = $.all('[data-testid="month-grid"] [data-week]');
    const height = rows[0]?.getBoundingClientRect().height ?? 0;
    const top = scroller?.scrollTop ?? 0;
    const first = rows.find((row) => Math.abs(row.offsetTop - top) < 1);
    return {
      // How far past a week boundary the list rests (0 once settled).
      offRow: height > 0 ? Math.min(top % height, height - (top % height)) : -1,
      title: $.text('[data-testid="toolbar-title"]'),
      topWeek: first?.dataset['week'] ?? null,
    };
  });

describe('the month view', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ: ZONE }, window: { height: 900, width: 1440 } });
    // macOS keeps a window inside the screen: pin the viewport, so a cell
    // holds the same number of chips on every machine.
    await app.cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 1,
      height: 900,
      mobile: false,
      width: 1440,
    });
    await app.cdp.clickTestId('view-month');
    await app.cdp.waitUntil(($) => $.has('[data-testid="month-grid"] [data-week]'));
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app?.dump(context.task.name);
    }
  });

  it('shows every chip a cell holds, and "+N more" only for the rest', async () => {
    const cell = (day: Temporal.PlainDate) =>
      app.cdp.evaluate(($, iso: string) => {
        const element = $.el(`[data-testid="month-grid"] [data-day="${iso}"]`);
        return {
          chips: element?.querySelectorAll('[data-color]').length ?? 0,
          more: /\+(\d+) more/u.exec(element?.textContent ?? '')?.[1] ?? null,
        };
      }, day.toString());
    await app.cdp.waitUntil(
      ($, iso: string) =>
        ($.el(`[data-testid="month-grid"] [data-day="${iso}"]`)?.querySelectorAll('[data-color]')
          .length ?? 0) === 4,
      today.toString(),
    );
    expect(await cell(today)).toEqual({ chips: 4, more: null });
    const busy = await cell(tomorrow);
    // One slot fewer than today's four, at least: the last is "+N more".
    expect(busy.chips).toBeGreaterThanOrEqual(3);
    expect(busy.chips + Number(busy.more)).toBe(12);
  });

  /** The first week of a month, as the list's top row once it is there. */
  const firstWeek = (day: Temporal.PlainDate) => weekStart(day.with({ day: 1 })).toString();
  const monthTitle = (day: Temporal.PlainDate) => titleFor('month', day, day, 'long');
  /** Waits for the list to rest on a week with `week` on top and `title` above it. */
  const resting = async (week: string, title: string) => {
    await expect
      .poll(async () => {
        const state = await listState(app);
        return { offRow: state.offRow < 1, title: state.title, topWeek: state.topWeek };
      })
      .toEqual({ offRow: true, title, topWeek: week });
  };
  /** Back to this month's first week: Today, as each test starts. */
  const showThisMonth = async () => {
    await app.cdp.clickButtonWithText('Today');
    await resting(firstWeek(today), monthTitle(today));
  };

  it('scrolls through the weeks, settles on one and titles the month in view', async () => {
    await showThisMonth();
    const box = await app.cdp.locate('[data-testid="month-scroller"]');
    // About five weeks down: past whatever is left of this month.
    for (let step = 0; step < 6; step += 1) {
      await app.cdp.wheel(box.x, box.y, 0, 120);
    }
    await expect
      .poll(async () => {
        const state = await listState(app);
        return state.offRow < 1 && state.title !== monthTitle(today);
      })
      .toBe(true);
    const after = await listState(app);
    // The title is the month of the third week in view, by its Thursday.
    const third = Temporal.PlainDate.from(after.topWeek ?? '').add({ days: 14 + 3 });
    expect(after.title).toBe(monthTitle(third));
  });

  it('glides to the month the arrows pick, its first week on top', async ({ onTestFinished }) => {
    // The machine's own setting may ask for reduced motion (CI's macOS
    // runner does), which lands each jump at once: ask for the glide.
    await app.cdp.reducedMotion('no-preference');
    onTestFinished(() => app.cdp.reducedMotion());
    await showThisMonth();
    const next = today.with({ day: 1 }).add({ months: 1 });
    await app.cdp.clickTestId('nav-next');
    await resting(firstWeek(next), monthTitle(next));
    // Two quick steps back: the glide the second redirects reports nothing
    // on its way, so they land a month before this one.
    const previous = today.with({ day: 1 }).subtract({ months: 1 });
    await app.cdp.clickTestId('nav-prev');
    // The second click once the first glide has left the week it started
    // from: under way, as a rule (the glide takes 300 ms), so a report of a
    // month it passes would make the second step start from there.
    await app.cdp.waitUntil(($, left: string) => {
      const top = $.el('[data-testid="month-scroller"]')?.scrollTop ?? 0;
      const row = $.el(`[data-testid="month-grid"] [data-week="${left}"]`);
      return row === null || Math.abs(row.offsetTop - top) >= 1;
    }, firstWeek(next));
    await app.cdp.clickTestId('nav-prev');
    await resting(firstWeek(previous), monthTitle(previous));
  });

  it('leaves the list in place for a picked day on screen, and creates on that day', async () => {
    await showThisMonth();
    // Next month's first day is always among the six weeks on screen.
    const next = today.with({ day: 1 }).add({ months: 1 });
    await app.cdp.evaluate(($) =>
      $.el('[data-testid="sidebar"] button[aria-label="Next month"]')?.click(),
    );
    await app.cdp.clickTestId(`mini-day-${next.toString()}`);
    // The day takes the title; the list stays on this month's first week.
    await resting(firstWeek(today), monthTitle(next));
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
    expect(await app.cdp.evaluate(($) => $.value('input[aria-label="Date"]'))).toBe(
      next.toString(),
    );
    await app.cdp.discardEditor();
  });

  /** The day "+ New" starts on: the focused one, which the title only names the month of. */
  const newEventDay = async () => {
    await app.cdp.clickTestId('new-event');
    await app.cdp.showEditorView('form');
    const day = await app.cdp.evaluate(($) => $.value('input[aria-label="Date"]'));
    await app.cdp.discardEditor();
    return day;
  };

  it('keeps a picked 31st when the glide to it gets no frames', async ({ onTestFinished }) => {
    await app.cdp.reducedMotion('no-preference');
    onTestFinished(() => app.cdp.reducedMotion());
    await showThisMonth();
    // From a month without a 31st to the next one, which has it.
    let from = today.with({ day: 1 });
    while (from.daysInMonth === 31 || from.add({ months: 1 }).daysInMonth !== 31) {
      from = from.add({ months: 1 });
      await app.cdp.clickTestId('nav-next');
    }
    await resting(firstWeek(from), monthTitle(from));
    const picked = from.add({ months: 1 }).with({ day: 31 });
    await app.cdp.evaluate(($) =>
      $.el('[data-testid="sidebar"] button[aria-label="Next month"]')?.click(),
    );
    await app.cdp.waitUntil(
      ($, id: string) => $.has(`[data-testid="${id}"]`),
      `mini-day-${picked.toString()}`,
    );
    // No frame until the glide's time is up, as when the app is hidden
    // right after the pick: its one step then ends it, before the scroll
    // event of where it lands.
    await app.cdp.evaluate(($, id: string) => {
      const real = window.requestAnimationFrame;
      const held: Array<FrameRequestCallback> = [];
      window.requestAnimationFrame = (callback) => held.push(callback);
      $.el(`[data-testid="${id}"]`)?.click();
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          window.requestAnimationFrame = real;
          for (const callback of held) {
            real(callback);
          }
          resolve();
        }, 500);
      });
    }, `mini-day-${picked.toString()}`);
    await resting(firstWeek(picked), monthTitle(picked));
    expect(await newEventDay()).toBe(picked.toString());
  });

  it('stops a coasting trackpad for a picked day on screen', async () => {
    await showThisMonth();
    const picked = Temporal.PlainDate.from(firstWeek(today)).add({ days: 8 });
    // In one task, so the stream has no gap that would end it. Events a
    // script sends scroll nothing: what counts is whether the list stops
    // scrolling by hand after the pick, and refuses the next event (which
    // alone does not stop a trackpad's momentum).
    const stopped = await app.cdp.evaluate(($, id: string) => {
      const scroller = $.el('[data-testid="month-scroller"]');
      const wheel = () => {
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 });
        scroller?.dispatchEvent(event);
        return [event.defaultPrevented, scroller?.style.overflowY];
      };
      const before = wheel();
      $.el(`[data-testid="${id}"]`)?.click();
      return new Promise<ReadonlyArray<ReturnType<typeof wheel>>>((resolve) => {
        // Once React has drawn the pick.
        setTimeout(() => {
          const after = wheel();
          // What the flick still scrolls before the browser stops it.
          const row = $.el('[data-testid="month-grid"] [data-week]');
          if (scroller && row) {
            scroller.scrollTop += 0.6 * row.getBoundingClientRect().height;
          }
          resolve([before, after]);
        }, 0);
      });
    }, `mini-day-${picked.toString()}`);
    expect(stopped).toEqual([
      [false, ''],
      [true, 'hidden'],
    ]);
    await resting(firstWeek(today), monthTitle(picked));
    expect(await newEventDay()).toBe(picked.toString());
  });

  it('scrolls again as soon as the flick before a jump is over', async ({ onTestFinished }) => {
    // The jump lands at once: nothing but the hold keeps it in place.
    await app.cdp.reducedMotion('reduce');
    onTestFinished(() => app.cdp.reducedMotion());
    await showThisMonth();
    const next = today.with({ day: 1 }).add({ months: 1 });
    // The stream's last event came 60 ms ago, so 90 of the 150 quiet ones
    // that end it are left. Both timers run in the page: the list's is due
    // before this one, however slow the machine.
    const overflow = await app.cdp.evaluate(($) => {
      const scroller = $.el('[data-testid="month-scroller"]');
      const last = new WheelEvent('wheel', { bubbles: true, deltaY: 1 });
      Object.defineProperty(last, 'timeStamp', { value: performance.now() - 60 });
      scroller?.dispatchEvent(last);
      $.el('[data-testid="nav-next"]')?.click();
      return new Promise<string | undefined>((resolve) => {
        setTimeout(() => resolve(scroller?.style.overflowY), 110);
        // What the flick still scrolls before the browser stops it, once
        // React has drawn the jump.
        setTimeout(() => {
          const row = $.el('[data-testid="month-grid"] [data-week]');
          if (scroller && row) {
            scroller.scrollTop += 0.6 * row.getBoundingClientRect().height;
          }
        }, 0);
      });
    });
    expect(overflow).toBe('');
    await resting(firstWeek(next), monthTitle(next));
  });

  it('stays on the month an arrow picked while a flick coasts on', async ({ onTestFinished }) => {
    await showThisMonth();
    const next = today.with({ day: 1 }).add({ months: 1 });
    // A trackpad's momentum, as Chromium sends it: only a stream's first
    // event can be refused, so a refusal here changes nothing. Scripted
    // events keep the stream going, real ones below scroll the list.
    await app.cdp.evaluate(($) => {
      const scroller = $.el('[data-testid="month-scroller"]');
      const ignoreRefusal = (event: Event) => {
        event.preventDefault = () => {};
      };
      window.addEventListener('wheel', ignoreRefusal, true);
      // One event every 16 ms by its own time, as the system stamps them:
      // a busy page gets them late, but the stream has no gap.
      let at = performance.now();
      const send = () => {
        for (; at <= performance.now(); at += 16) {
          const event = new WheelEvent('wheel', { bubbles: true, deltaY: 1 });
          Object.defineProperty(event, 'timeStamp', { value: at });
          scroller?.dispatchEvent(event);
        }
      };
      send();
      const stream = setInterval(send, 16);
      window.addEventListener(
        'e2e-flick-over',
        () => {
          clearInterval(stream);
          window.removeEventListener('wheel', ignoreRefusal, true);
        },
        { once: true },
      );
    });
    const flickOver = () =>
      app.cdp.evaluate(() => {
        window.dispatchEvent(new Event('e2e-flick-over'));
        // Past the quiet that ends a stream, and the settle after it.
        return new Promise<void>((resolve) => {
          setTimeout(resolve, 500);
        });
      });
    onTestFinished(flickOver);
    await app.cdp.clickTestId('nav-next');
    await resting(firstWeek(next), monthTitle(next));
    const box = await app.cdp.locate('[data-testid="month-scroller"]');
    for (let step = 0; step < 4; step += 1) {
      await app.cdp.wheel(box.x, box.y, 0, 120);
    }
    await flickOver();
    await resting(firstWeek(next), monthTitle(next));
    // The next flick scrolls the list again.
    await app.cdp.wheel(box.x, box.y, 0, 120);
    await expect
      .poll(async () => {
        const state = await listState(app);
        return state.offRow < 1 && state.topWeek !== firstWeek(next);
      })
      .toBe(true);
  });

  it('keeps a day picked before the list has said how far it scrolled', async ({
    onTestFinished,
  }) => {
    // Today lands at once: a glide still running would undo the scroll below.
    await app.cdp.reducedMotion('reduce');
    onTestFinished(() => app.cdp.reducedMotion());
    await showThisMonth();
    // Three weeks down, next month is in view while that top week is
    // still this month's.
    const picked = Temporal.PlainDate.from(firstWeek(today)).add({ weeks: 3 });
    // In one task, so the pick comes before the scroll event.
    await app.cdp.evaluate(($, id: string) => {
      const scroller = $.el('[data-testid="month-scroller"]');
      const row = $.el('[data-testid="month-grid"] [data-week]');
      if (scroller && row) {
        scroller.scrollTop += 3 * row.getBoundingClientRect().height;
      }
      $.el(`[data-testid="${id}"]`)?.click();
    }, `mini-day-${picked.toString()}`);
    await resting(picked.toString(), monthTitle(today));
    expect(await newEventDay()).toBe(picked.toString());
  });

  it('brings this month back to the top on Today after a scroll within it', async () => {
    await showThisMonth();
    const box = await app.cdp.locate('[data-testid="month-scroller"]');
    // Less than a week: the list settles one week down, the title stays.
    await app.cdp.wheel(box.x, box.y, 0, 100);
    const secondWeek = Temporal.PlainDate.from(firstWeek(today)).add({ days: 7 }).toString();
    await resting(secondWeek, monthTitle(today));
    await showThisMonth();
  });
});
