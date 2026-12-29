import { Account, CalendarInfo, EventRecord, plainDateToUtcMs, Temporal } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readDeviceSetting } from './harness.ts';
import type { PageKit } from './page.ts';

/** Today at the given UTC hour. */
const todayAt = (hour: number): number => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour);
};

const account = Account.make({
  contactsEnabled: false,
  createdAt: 1,
  email: 'e2e@example.com',
  id: 'acc-e2e',
  provider: 'google',
  status: 'ok',
  tasksEnabled: false,
});

const calendar = CalendarInfo.make({
  accessRole: 'owner',
  accountId: 'acc-e2e',
  colorHex: '#3b82f6',
  id: 'cal-work',
  isPrimary: true,
  isVisible: true,
  provider: 'google',
  summary: 'Work',
  timeZone: 'UTC',
});

// The device entry is the primary, and the launch pins the device zone to
// UTC (TZ): that keeps the seeded noon on today's date on every host. No
// zone here observes DST, so 12:00 UTC is 5:30 PM in Kolkata and 9 PM in
// Tokyo whatever the date.
const seed = {
  accounts: [account],
  calendars: [calendar],
  deviceSettings: {
    timeZones: { primary: 'device', zones: ['device', 'Asia/Kolkata', 'Asia/Tokyo'] },
  },
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-work',
      endUtc: todayAt(13),
      etag: '"e2e"',
      id: 'evt-noon',
      isAllDay: false,
      startTimeZone: 'UTC',
      startUtc: todayAt(12),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Noon sync',
      updatedAt: 1,
    }),
  ],
};

const text = (cdp: App['cdp'], selector: string) =>
  cdp.evaluate(($, match: string) => $.el(match)?.textContent ?? null, selector);

/** Every match's text, in document order. */
const texts = (cdp: App['cdp'], selector: string) =>
  cdp.evaluate(($, match: string) => $.all(match).map((node) => node.textContent), selector);

describe('time zones: a stored secondary zone', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ: 'UTC' } });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('annotates the hour gutter, the event block, the inspector and the editor in the other zones', async () => {
    const { cdp } = app;
    await cdp.locate('[title^="Noon sync"]');
    // Each other zone has its own line under the hour, in settings order.
    expect(await texts(cdp, '[data-testid="hour-secondary-12"] > *')).toEqual(['5:30 PM', '9 PM']);
    expect(await text(cdp, '[data-testid="hour-secondary-12-Asia-Kolkata"]')).toBe('5:30 PM');
    expect(await text(cdp, '[data-testid="hour-secondary-1-Asia-Tokyo"]')).toBe('10 AM');
    // The cities head the gutter in the same order, the primary first.
    expect(
      await cdp.evaluate(($) =>
        [...$.el('[data-testid="zone-cities"]')!.children].map(
          (node) => (node as HTMLElement).dataset.testid,
        ),
      ),
    ).toEqual([
      expect.stringMatching(/^zone-city-/),
      'zone-city-Asia-Kolkata',
      'zone-city-Asia-Tokyo',
    ]);
    expect(await text(cdp, '[data-testid="zone-city-Asia-Kolkata"]')).toBe('Kolkata');
    // The primary line is untouched; the block's third line joins the other zones.
    expect(await text(cdp, '[title^="Noon sync"]')).toContain('12:00 PM – 1:00 PM');
    expect(await text(cdp, '[title^="Noon sync"] [data-testid="event-secondary-times"]')).toBe(
      '5:30 – 6:30 PM Kolkata · 9:00 – 10:00 PM Tokyo',
    );

    // The inspector and the editor stack them, one line per zone.
    const LINES = ['5:30 – 6:30 PM Kolkata', '9:00 – 10:00 PM Tokyo'];
    await cdp.openInspector('[title^="Noon sync"]');
    expect(
      await texts(cdp, '[data-testid="inspector"] [data-testid="event-secondary-times"] > p'),
    ).toEqual(LINES);
    await cdp.clickTestId('inspector-edit');
    const EDITOR = '[data-testid="editor"]';
    await cdp.waitUntil(($, editor: string) => $.has(`${editor} input[type="time"]`), EDITOR);
    expect(await texts(cdp, `${EDITOR} [data-testid="event-secondary-times"] > p`)).toEqual(LINES);
    await cdp.pressEscape();
    await cdp.waitUntil(($, editor: string) => !$.has(`${editor} input[type="time"]`), EDITOR);
  });

  it('keeps a zone’s buttons inside the narrow lesson panel', async () => {
    const { cdp } = app;
    // The lesson shows the settings section in the calendar's side panel, its narrowest home.
    const settings = await app.openSettings('gettingstarted');
    await settings.clickTestId('getting-started-open-zones');
    await cdp.waitUntil(($) => $.el('[data-testid="lesson-panel"]')?.dataset.lesson === 'zones');
    await cdp.waitUntil(($) => $.has('[data-testid="time-zone-row-Asia-Kolkata"]'));
    const fit = await cdp.evaluate(($) => {
      const section = $.el('[data-testid="time-zones"]')!;
      const row = $.el('[data-testid="time-zone-row-Asia-Kolkata"]')!;
      return {
        overflowing: [section, ...section.querySelectorAll('ul, li')].filter(
          (element) => element.scrollWidth > element.clientWidth + 1,
        ).length,
        remove:
          $.el('button[aria-label="Remove Kolkata"]')!.getBoundingClientRect().right <=
          row.getBoundingClientRect().right + 1,
        rowInside: row.getBoundingClientRect().right <= section.getBoundingClientRect().right + 1,
      };
    });
    expect(fit).toEqual({ overflowing: 0, remove: true, rowInside: true });
    await cdp.clickTestId('lesson-done');
  });
});

describe('time zones: all-day events west of UTC', () => {
  let app: App;

  // An all-day event is stored at UTC midnight, still the evening before in
  // Phoenix: the days read for the grid end with the event of the day after
  // the last one drawn. Phoenix has no DST, so the day turns at 7 AM UTC.
  const zone = 'America/Phoenix';
  const allDay = (title: string, days: number) => {
    const date = Temporal.Now.plainDateISO(zone).add({ days });
    return EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-work',
      endDate: date.add({ days: 1 }).toString(),
      endUtc: plainDateToUtcMs(date.add({ days: 1 }).toString()),
      etag: '"e2e"',
      id: `evt-${String(days)}`,
      isAllDay: true,
      startDate: date.toString(),
      startUtc: plainDateToUtcMs(date.toString()),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title,
      updatedAt: 1,
    });
  };

  beforeAll(async () => {
    app = await launchApp(
      {
        accounts: [account],
        calendars: [calendar],
        // The day view draws two days on each side of its own.
        events: [allDay('Today’s fair', 0), allDay('Later fair', 3)],
      },
      { env: { TZ: zone } },
    );
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('draws an all-day event on its own day only', async () => {
    const { cdp } = app;
    const chips = () => texts(cdp, '[data-testid="all-day-space"] [title$="fair"]');
    await cdp.clickTestId('view-day');
    // The later fair is among the week's rows, held at first, and in the day view's own read.
    await cdp.waitUntil(
      ($) =>
        $.count('[data-testid="week-grid"] > [data-day]') === 5 && $.has('[title="Today’s fair"]'),
    );
    expect(await chips()).toEqual(['Today’s fair']);
    // A day on, it is one of the days drawn beside the one on screen.
    await cdp.clickTestId('nav-next');
    await cdp.waitUntil(($) => $.has('[data-testid="all-day-space"] [title="Later fair"]'));
    expect(
      await cdp.evaluate(($) => {
        const chip = $.el('[data-testid="all-day-space"] [title="Later fair"]')!;
        const column = $.all('[data-testid="week-grid"] > [data-day]').at(-1)!;
        const [drawn, day] = [chip.getBoundingClientRect(), column.getBoundingClientRect()];
        return drawn.left >= day.left && drawn.right <= day.right + 1;
      }),
    ).toBe(true);
  });
});

describe('time zones: the settings section', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp({ accounts: [account], calendars: [calendar], events: [] });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('adds, promotes and removes zones on this device only; the device zone stays', async () => {
    // The settings window edits; the calendar window's grid follows.
    const { cdp: calendar } = app;
    const cdp = await app.openSettings('timezones');
    const stored = () => readDeviceSetting(app.userDataDir, 'timeZones');
    const deviceZone = await cdp.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const deviceCity = deviceZone.slice(deviceZone.lastIndexOf('/') + 1).replaceAll('_', ' ');
    const DEVICE_ROW = '[data-testid="time-zone-row-device"]';
    const clickButton = (label: string) =>
      cdp.evaluate(($, ariaLabel: string) => {
        $.el(`button[aria-label=${JSON.stringify(ariaLabel)}]`)?.click();
      }, label);

    await cdp.waitUntil(($) => $.has('[data-testid="time-zones"]'));
    expect(
      await cdp.evaluate(($) =>
        $.text('[data-testid="time-zones-device-only"]').includes('Stored only on this device'),
      ),
    ).toBe(true);
    expect(await stored()).toBeNull();
    // Nothing stored: the device's own zone, named by the city it is in, is the primary and has no Remove.
    expect(await text(cdp, `${DEVICE_ROW} [data-testid="time-zone-city"]`)).toBe(deviceCity);
    expect(await cdp.evaluate(($, row: string) => $.el(row)?.dataset.primary, DEVICE_ROW)).toBe(
      'true',
    );
    expect(
      await cdp.evaluate(
        ($, row: string) => $.has(`${row} button[aria-label^="Remove"]`),
        DEVICE_ROW,
      ),
    ).toBe(false);
    // No secondary zone yet: the gutter has a single line.
    expect(await calendar.evaluate(($) => $.has('[data-testid="hour-secondary-12"]'))).toBe(false);

    // The picker opens on the whole catalog in a list that scrolls; a
    // query no zone matches says so, and Cancel brings the button back.
    const LIST = '[data-testid="time-zone-options-list"]';
    const optionCount = () =>
      cdp.evaluate(($, list: string) => $.count(`${list} [role="option"]`), LIST);
    // A retry may find it open, scrolled and highlighted where the last try failed.
    await cdp.evaluate(($) => $.el('[data-testid="time-zone-cancel"]')?.click());
    await cdp.waitUntil(($) => $.has('button[aria-label="Add time zone"]'));
    await clickButton('Add time zone');
    await cdp.waitUntil(($, list: string) => $.has(list), LIST);
    const catalog = await optionCount();
    expect(catalog).toBeGreaterThan(300);
    expect(
      await cdp.evaluate(($, listSelector: string) => {
        const list = $.el(listSelector)!;
        return list.scrollHeight > list.clientHeight;
      }, LIST),
    ).toBe(true);
    // The arrows scroll the list to keep the highlighted row in view, and
    // only the list: the Settings pane around it stays where it was.
    const ancestorScroll = ($: PageKit, listSelector: string) => {
      let sum = 0;
      for (let node = $.el(listSelector)!.parentElement; node; node = node.parentElement) {
        sum += node.scrollTop;
      }
      return sum + (document.scrollingElement?.scrollTop ?? 0);
    };
    const paneBefore = await cdp.evaluate(ancestorScroll, LIST);
    // The mouse rests on the list meanwhile: the rows that scroll under it
    // leave the highlight to the arrows.
    const resting = await cdp.locate(`${LIST} [role="option"]`, { index: 3 });
    // No button held, unlike `cdp.mouse`: Chromium looks under a resting mouse only then.
    await cdp.send('Input.dispatchMouseEvent', {
      button: 'none',
      buttons: 0,
      type: 'mouseMoved',
      x: resting.x,
      y: resting.y,
    });
    await cdp.waitUntil(
      ($, list: string) =>
        $.el(`${list} [role="option"][aria-selected="true"]`)?.id === 'time-zone-options-3',
      LIST,
    );
    // Marked two frames after another row came under it, when React has drawn what that did.
    await cdp.evaluate(($, listSelector: string) => {
      const list = $.el(listSelector)!;
      for (const row of $.all(`${listSelector} [role="option"]:not(#time-zone-options-3)`)) {
        row.addEventListener('mouseover', () => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              list.dataset.slid = 'true';
            }),
          );
        });
      }
    }, LIST);
    for (let step = 3; step < 15; step += 1) {
      await cdp.send('Input.dispatchKeyEvent', {
        code: 'ArrowDown',
        key: 'ArrowDown',
        type: 'rawKeyDown',
        windowsVirtualKeyCode: 40,
      });
    }
    await cdp.waitUntil(($, list: string) => $.el(list)?.dataset.slid === 'true', LIST);
    expect(
      await cdp.evaluate(
        ($, list: string) => $.el(`${list} [role="option"][aria-selected="true"]`)?.id,
        LIST,
      ),
    ).toBe('time-zone-options-15');
    expect(
      await cdp.evaluate(($, listSelector: string) => {
        const list = $.el(listSelector)!;
        const row = document.getElementById('time-zone-options-15')!;
        return (
          list.scrollTop > 0 &&
          row.offsetTop >= list.scrollTop &&
          row.offsetTop + row.offsetHeight <= list.scrollTop + list.clientHeight
        );
      }, LIST),
    ).toBe(true);
    expect(await cdp.evaluate(ancestorScroll, LIST)).toBe(paneBefore);
    await cdp.type('input[aria-label="Search time zones"]', 'zzzz');
    await cdp.waitUntil(($) => $.has('[data-testid="time-zone-no-match"]'));
    await cdp.clickTestId('time-zone-cancel');
    await cdp.waitUntil(($) => $.has('button[aria-label="Add time zone"]'));

    // Add Kolkata through the search: typing narrows the list.
    await clickButton('Add time zone');
    await cdp.type('input[aria-label="Search time zones"]', 'kolk');
    await cdp.waitUntil(
      ($, list: string, all: number) => $.count(`${list} [role="option"]`) < all,
      LIST,
      catalog,
    );
    // A double click picks it once: the second click lands on the Add button
    // that comes up there, and opens no new search.
    const option = await cdp.locate('[data-testid="time-zone-option-Asia-Kolkata"]');
    await cdp.click(option.x, option.y);
    await cdp.mouse('mousePressed', option.x, option.y, 2);
    await cdp.mouse('mouseReleased', option.x, option.y, 2);
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ primary: 'device', zones: ['device', 'Asia/Kolkata'] });
    await cdp.waitUntil(($) => $.has('[data-testid="time-zone-row-Asia-Kolkata"]'));
    expect(await cdp.evaluate(($, list: string) => $.has(list), LIST)).toBe(false);
    // The grid in the calendar window already lists it under each hour.
    await calendar.waitUntil(($) => $.has('[data-testid="hour-secondary-12"]'));

    // Make it primary.
    await clickButton('Make Kolkata primary');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ primary: 'Asia/Kolkata', zones: ['device', 'Asia/Kolkata'] });
    await cdp.waitUntil(
      ($) => $.el('[data-testid="time-zone-row-Asia-Kolkata"]')?.dataset.primary === 'true',
    );
    expect(
      await cdp.evaluate(($, row: string) => $.el(row)?.dataset.primary, DEVICE_ROW),
    ).toBeUndefined();
    // The primary's city heads the gutter.
    await calendar.waitUntil(
      ($) =>
        ($.el('[data-testid="zone-cities"]')?.firstElementChild as HTMLElement | null | undefined)
          ?.dataset.testid === 'zone-city-Asia-Kolkata',
    );

    // Remove the primary: the device zone takes over again, the gutter's
    // other lines and its city header go.
    await clickButton('Remove Kolkata');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ primary: 'device', zones: ['device'] });
    await cdp.waitUntil(($, row: string) => $.el(row)?.dataset.primary === 'true', DEVICE_ROW);
    await calendar.waitUntil(($) => !$.has('[data-testid="hour-secondary-12"]'));
    expect(await calendar.evaluate(($) => $.has('[data-testid="zone-cities"]'))).toBe(false);

    // Fill up to three: the add button switches off.
    for (const [query, slug] of [
      ['honolulu', 'Pacific-Honolulu'],
      ['utc', 'UTC'],
    ] as const) {
      await clickButton('Add time zone');
      await cdp.type('input[aria-label="Search time zones"]', query);
      const pick = await cdp.locate(`[data-testid="time-zone-option-${slug}"]`);
      await cdp.click(pick.x, pick.y);
      await cdp.waitUntil(
        ($, zoneSlug: string) => $.has(`[data-testid="time-zone-row-${zoneSlug}"]`),
        slug,
      );
    }
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ primary: 'device', zones: ['device', 'Pacific/Honolulu', 'UTC'] });
    await cdp.waitUntil(
      ($) => $.el<HTMLButtonElement>('button[aria-label="Add time zone"]')?.disabled === true,
    );
    await app.closeSettings();
  });
});

describe('time zones: two others stored', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp({
      accounts: [account],
      calendars: [calendar],
      deviceSettings: {
        timeZones: { primary: 'device', zones: ['device', 'Pacific/Honolulu', 'UTC'] },
      },
      events: [],
    });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it(
    'a double click on Remove takes that zone, not the next one that moves up',
    { retry: 0 },
    async () => {
      const cdp = await app.openSettings('timezones');
      const at = await cdp.locate('button[aria-label="Remove Honolulu"]');
      await cdp.click(at.x, at.y);
      await cdp.waitUntil(($) => !$.has('[data-testid="time-zone-row-Pacific-Honolulu"]'));
      const stored = () => readDeviceSetting(app.userDataDir, 'timeZones');
      await expect
        .poll(stored, { timeout: 10_000 })
        .toEqual({ primary: 'device', zones: ['device', 'UTC'] });
      // UTC's Remove is where Honolulu's was.
      const next = await cdp.locate('button[aria-label="Remove UTC"]');
      expect(Math.abs(next.y - at.y)).toBeLessThan(5);
      await cdp.mouse('mousePressed', at.x, at.y, 2);
      await cdp.mouse('mouseReleased', at.x, at.y, 2);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(await stored()).toEqual({ primary: 'device', zones: ['device', 'UTC'] });
      // A click of its own removes it.
      await cdp.click(at.x, at.y);
      await expect
        .poll(stored, { timeout: 10_000 })
        .toEqual({ primary: 'device', zones: ['device'] });
    },
  );
});
