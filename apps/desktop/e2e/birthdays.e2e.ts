import { Account, CalendarInfo, GoogleBirthday, GoogleContact } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, controlsFit, launchApp, readDeviceSetting } from './harness.ts';
import type { PageKit } from './page.ts';

const at = (leadDays: number, time = '09:00') => ({ leadDays, time });

/** Leaves a field, which is when a time field saves (React's onBlur listens for focusout). */
const leave = ($: PageKit, selector: string) =>
  $.el(selector)!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

// Birthdays come from two sources: a Google People row seeded into SQLite
// and the same person in a device-contacts fixture (the harness swaps the
// helper for the in-memory fake, so no TCC prompt and no real address
// book). Seeded on today's *local* date so the chip is always in view and
// the detail reads "Today": the app labels the occurrence in the machine's
// zone, and between local midnight and UTC midnight the UTC date is still
// yesterday.
const today = new Date();
const YEARS_AGO = 32;
const person = {
  day: today.getDate(),
  displayName: 'Alice Example',
  month: today.getMonth() + 1,
  year: today.getFullYear() - YEARS_AGO,
};

const seed = {
  accounts: [
    Account.make({
      contactsEnabled: true,
      createdAt: 1,
      email: 'e2e@example.com',
      id: 'acc-e2e',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  birthdays: [
    GoogleBirthday.make({
      accountId: 'acc-e2e',
      day: person.day,
      displayName: person.displayName,
      month: person.month,
      resourceName: 'people/c1',
      year: person.year,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#4285f4',
      id: 'cal-work',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: 'UTC',
    }),
  ],
  // A saved contact no address book gives a birthday.
  contacts: [
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Tom Brandt',
      email: 'tom@example.com',
      isOther: false,
      resourceName: 'people/c7',
    }),
  ],
  events: [],
};

/**
 * The people's own reminders as stored. A setting never written has no
 * row and one emptied again holds `[]`: the same to every test here,
 * whichever ran before it.
 */
const storedOverrides = async (userDataDir: string): Promise<unknown> =>
  (await readDeviceSetting(userDataDir, 'birthdayReminderOverrides')) ?? [];

describe('contact birthdays', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, {
      contacts: {
        fixture: {
          birthdays: [
            {
              contactId: 'ABC',
              day: person.day,
              displayName: 'alice example',
              month: person.month,
            },
          ],
        },
      },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.stop();
  });

  it('shows one chip for a person known to Google and the device, with the age', async () => {
    const { cdp } = app;
    await cdp.waitUntil(($) => $.count('[data-birthday]') > 0);
    const chips = await cdp.evaluate(($) => $.all('[data-birthday]').map((el) => el.textContent));
    expect(chips).toEqual([`🎂 Alice Example (${YEARS_AGO})`]);
  });

  it('shows the birthday in the month view too', async () => {
    const { cdp } = app;
    await cdp.clickTestId('view-month');
    try {
      await cdp.waitUntil(($) => $.count('[data-testid="month-grid"] [data-birthday]') === 1);
    } finally {
      // Back to the week lane whatever happened, so the next test's
      // `[data-birthday]` is the lane chip and not a month cell.
      await cdp.clickTestId('view-week');
      await cdp.waitUntil(
        ($) => $.count('[data-birthday]') === 1 && !$.has('[data-testid="month-grid"]'),
      );
    }
  });

  it('opens a detail that names both sources, and closes with Escape', async () => {
    const { cdp } = app;
    const point = await cdp.locate('[data-birthday]');
    await cdp.click(point.x, point.y);
    await cdp.waitUntil(($) => $.has('[role="dialog"][aria-label="Birthday"]'));
    const sources = await cdp.evaluate(($) =>
      $.all('[data-testid="birthday-source"]').map((el) => el.textContent),
    );
    expect(sources).toEqual(['Google contact · e2e@example.com', 'Device contact (this Mac)']);
    expect(
      await cdp.evaluate(
        (_: PageKit, text: string) => document.body.textContent.includes(text),
        `Today — turns ${YEARS_AGO}`,
      ),
    ).toBe(true);
    // The birthday itself is read-only and its reminders save as they
    // change: no Save button in this dialog.
    expect(
      await cdp.evaluate(($) =>
        $.all('[role="dialog"] button').some((b) => b.textContent?.trim() === 'Save'),
      ),
    ).toBe(false);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[role="dialog"][aria-label="Birthday"]'));
  });

  it('stores birthday reminders, each at its own time, on this device only', async () => {
    const cdp = await app.openSettings('notifications');
    await cdp.waitUntil(() => document.body.textContent.includes('Birthday reminders'));
    expect(
      await cdp.evaluate(($) =>
        $.text('[data-testid="birthday-device-only"]').includes('Stored only on this device'),
      ),
    ).toBe(true);
    expect(await readDeviceSetting(app.userDataDir, 'birthdayReminders')).toBeNull();

    // The reminders unlock once they are on (desktop has no permission
    // prompt; notifications are off in the harness anyway).
    const clickInput = (label: string) =>
      cdp.evaluate(($, aria: string) => {
        $.el(`input[aria-label=${JSON.stringify(aria)}]`)?.click();
      }, label);
    const stored = () => readDeviceSetting(app.userDataDir, 'birthdayReminders');
    await clickInput('Remind me about birthdays');
    await expect.poll(stored, { timeout: 10_000 }).toEqual({ enabled: true, reminders: [at(0)] });
    await cdp.waitUntil(
      ($) =>
        $.el<HTMLFieldSetElement>('[data-testid="birthday-reminder-list"]')?.disabled === false,
    );
    // Only a lead with a reminder has a row. A new one starts at the first
    // named lead not taken, and its pop-up moves it to another.
    expect(await cdp.evaluate(($) => !$.has('input[aria-label="Time 1 week before"]'))).toBe(true);
    await cdp.clickTestId('birthday-reminder-add');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: true, reminders: [at(0), at(1)] });
    await cdp.waitUntil(($) => $.has('select[aria-label="Reminder 1 day before"]'));
    // A row's pop-up leaves out the leads the other rows hold.
    expect(
      await cdp.evaluate(($) =>
        $.all<HTMLOptionElement>('select[aria-label="Reminder 1 day before"] option').map(
          (option) => option.textContent,
        ),
      ),
    ).toEqual(['1 day before', '3 days before', '1 week before', '2 weeks before', 'Custom…']);
    await cdp.evaluate(($) => $.setValue('select[aria-label="Reminder 1 day before"]', '7'));
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: true, reminders: [at(0), at(7)] });
    await cdp.waitUntil(($) => $.value('input[aria-label="Time 1 week before"]') === '09:00');

    // A custom lead: a number and days or weeks, saved by Set and not
    // before. One another row already holds is refused in words.
    await cdp.clickTestId('birthday-reminder-add');
    await cdp.waitUntil(($) => $.has('select[aria-label="Reminder 1 day before"]'));
    await cdp.evaluate(($) => $.setValue('select[aria-label="Reminder 1 day before"]', 'custom'));
    const customLead = 'input[aria-label="Custom lead, 1 day before"]';
    await cdp.waitUntil(($, field: string) => $.has(field), customLead);
    await cdp.evaluate(($, field: string) => $.setValue(field, '7'), customLead);
    await cdp.waitUntil(() =>
      document.body.textContent.includes('There is already a reminder 1 week before.'),
    );
    expect(await cdp.evaluate(($) => $.button('Set')?.disabled)).toBe(true);
    await cdp.evaluate(($, field: string) => $.setValue(field, '4'), customLead);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await stored()).toEqual({ enabled: true, reminders: [at(0), at(1), at(7)] });
    await cdp.evaluate(($) => $.button('Set')?.click());
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: true, reminders: [at(0), at(4), at(7)] });
    // Once set it reads like the named ones, and its row removes it.
    await cdp.waitUntil(
      ($) => $.el<HTMLSelectElement>('select[aria-label="Reminder 4 days before"]') !== null,
    );
    expect(
      await cdp.evaluate(
        ($) =>
          $.el<HTMLSelectElement>('select[aria-label="Reminder 4 days before"]')?.selectedOptions[0]
            ?.textContent,
      ),
    ).toBe('4 days before');
    await cdp.evaluate(($) => {
      $.el('button[aria-label="Remove the reminder 4 days before"]')?.click();
    });
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: true, reminders: [at(0), at(7)] });

    // Each lead keeps its own time, saved once the field is left: a time
    // half typed is not saved (it would re-plan at a passed time).
    await cdp.evaluate(($) => $.setValue('input[aria-label="Time 1 week before"]', '18:30'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await stored()).toEqual({ enabled: true, reminders: [at(0), at(7)] });
    await cdp.evaluate(leave, 'input[aria-label="Time 1 week before"]');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: true, reminders: [at(0), at(7, '18:30')] });
    expect(await cdp.evaluate(($) => $.value('input[aria-label="Time on the day"]'))).toBe('09:00');
    // Off again: the reminders survive, the switch does not.
    await clickInput('Remind me about birthdays');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: false, reminders: [at(0), at(7, '18:30')] });
    // A time typed and the window closed at once: the close waits for the save.
    await cdp.evaluate(($) => $.setValue('input[aria-label="Time on the day"]', '07:45'));
    await app.closeSettings();
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: false, reminders: [at(0, '07:45'), at(7, '18:30')] });
    const back = await app.openSettings('notifications');
    await back.waitUntil(($) => $.value('input[aria-label="Time on the day"]') === '07:45');
    await back.evaluate(($) => $.setValue('input[aria-label="Time on the day"]', '09:00'));
    await back.evaluate(leave, 'input[aria-label="Time on the day"]');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual({ enabled: false, reminders: [at(0), at(7, '18:30')] });
    await app.closeSettings();
  });

  it('finds anyone from Settings: their reminders, or where a missing birthday goes', async () => {
    const page = await app.openSettings('notifications');
    const stored = () => storedOverrides(app.userDataDir);
    await page.waitUntil(($) => $.has('[data-testid="birthday-people-search"]'));
    const names = () =>
      page.evaluate(($) => $.all('[data-testid="birthday-person"]').map((row) => row.textContent));
    const search = (query: string) =>
      page.evaluate(
        ($, text: string) => $.setValue('[data-testid="birthday-people-search"]', text),
        query,
      );
    // A retry starts where the failed try stopped, in the same app: take
    // back the exception it may have stored, and its search.
    await search('');
    if (await page.evaluate(($) => $.has('[data-testid="birthday-override"]'))) {
      await page.clickTestId('birthday-override');
      await page.waitUntil(($) => $.has('[data-testid="birthday-person-reset"]'));
      await page.clickTestId('birthday-person-reset');
      await expect.poll(stored, { timeout: 10_000 }).toEqual([]);
    }
    // Nobody has reminders of their own: the list is Everyone, and says how to add one.
    await page.waitUntil(($) => !$.has('[data-testid="birthday-override"]'));

    // A contact no address book gives a birthday: why, and the way to Google Contacts.
    await search('tom');
    await expect.poll(names, { timeout: 10_000 }).toEqual(['Tom BrandtNo date']);
    await page.evaluate(($) => $.el('[data-testid="birthday-person"]')?.click());
    await page.waitUntil(($) => $.has('[data-testid="birthday-without"]'));
    expect(await page.evaluate(($) => $.text('[data-testid="birthday-detail-title"]'))).toBe(
      'Tom Brandt',
    );
    expect(
      await page.evaluate(($) =>
        $.el<HTMLAnchorElement>('[data-testid="birthday-open-google"]')?.getAttribute('href'),
      ),
    ).toBe('https://contacts.google.com/person/c7?authuser=e2e%40example.com');

    // A person with a birthday: the general reminders, their own once one changes.
    await search('ALICE');
    const monthDay = new Date(2000, person.month - 1, person.day).toLocaleString('en-US', {
      day: 'numeric',
      month: 'short',
    });
    await expect.poll(names, { timeout: 10_000 }).toEqual([`Alice Example${monthDay}`]);
    await page.evaluate(($) => $.el('[data-testid="birthday-person"]')?.click());
    await page.waitUntil(
      ($) =>
        $.text('[data-testid="birthday-detail-title"]') === 'Alice Example' &&
        $.has('input[aria-label="Time 1 week before"]'),
    );
    expect(await page.evaluate(($) => $.has('[data-testid="birthday-person-reset"]'))).toBe(false);
    // The rows fit beside the people, in the Settings window as wide as
    // it is: the pane once cut the Remove buttons off.
    expect(
      await controlsFit(
        page,
        '[data-testid="birthday-reminders-pane"]',
        '[data-testid="birthday-reminder-list"]',
      ),
    ).toBe(true);
    // Custom… and Set with the lead as it was changes nothing: saving the
    // general list as hers would make her an exception without a difference.
    await page.evaluate(($) => $.setValue('select[aria-label="Reminder 1 week before"]', 'custom'));
    await page.waitUntil(($) => $.has('input[aria-label="Custom lead, 1 week before"]'));
    await page.evaluate(($) => $.button('Set')?.click());
    await page.waitUntil(($) => $.has('select[aria-label="Reminder 1 week before"]'));
    // Nothing was stored for anyone.
    expect(await stored()).toEqual([]);
    expect(await page.evaluate(($) => $.has('[data-testid="birthday-person-reset"]'))).toBe(false);
    await page.evaluate(($) => {
      $.el('button[aria-label="Remove the reminder on the day"]')?.click();
    });
    await expect.poll(stored, { timeout: 10_000 }).toEqual([
      {
        day: person.day,
        displayName: 'Alice Example',
        month: person.month,
        reminders: [at(7, '18:30')],
      },
    ]);
    // With the search cleared she is listed as an exception, still selected.
    await search('');
    await page.waitUntil(
      ($) =>
        $.el('[data-testid="birthday-override"]')?.getAttribute('aria-current') === 'true' &&
        $.has('[data-testid="birthday-person-reset"]'),
    );
    // Everyone's reminders are untouched by hers.
    await page.clickTestId('birthday-everyone');
    await page.waitUntil(
      ($) =>
        $.text('[data-testid="birthday-detail-title"]') === 'Everyone' &&
        $.has('input[aria-label="Time on the day"]'),
    );
    // Back to her, and back to the defaults: she leaves the exceptions.
    await page.clickTestId('birthday-override');
    await page.waitUntil(($) => $.has('[data-testid="birthday-person-reset"]'));
    await page.clickTestId('birthday-person-reset');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([]);
    await page.waitUntil(
      ($) =>
        !$.has('[data-testid="birthday-override"]') &&
        !$.has('[data-testid="birthday-person-reset"]') &&
        $.has('input[aria-label="Time on the day"]'),
    );
    await app.closeSettings();
  });

  it('gives one person their own reminders from the detail, and resets them', async () => {
    const { cdp } = app;
    const stored = () => storedOverrides(app.userDataDir);
    const has = (label: string) =>
      cdp.evaluate(
        ($, aria: string) =>
          $.has(`[data-testid="birthday-reminders"] select[aria-label=${JSON.stringify(aria)}]`),
        label,
      );
    const openDetail = async () => {
      const point = await cdp.locate('[data-birthday]');
      await cdp.click(point.x, point.y);
      await cdp.waitUntil(($) => $.has('[data-testid="birthday-reminders"]'));
    };
    const clickInDetail = (selector: string) =>
      cdp.evaluate(($, inner: string) => {
        $.el(`[data-testid="birthday-reminders"] ${inner}`)?.click();
      }, selector);

    // A time put back to what it was saves nothing, even as the dialog
    // closes: saving would give the person a list of their own.
    await openDetail();
    expect(
      await controlsFit(
        cdp,
        '[role="dialog"][aria-label="Birthday"]',
        '[data-testid="birthday-reminder-list"]',
      ),
    ).toBe(true);
    // In a window too low for it the dialog scrolls and stays inside:
    // centered and unbounded, a long list of reminders pushed its top
    // and its Close button past the window's edges.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      deviceScaleFactor: 0,
      height: 400,
      mobile: false,
      width: 1024,
    });
    try {
      expect(
        await cdp.evaluate(() => {
          const rect = document
            .querySelector('[role="dialog"][aria-label="Birthday"]')
            ?.getBoundingClientRect();
          return rect !== undefined && rect.top >= 0 && rect.bottom <= window.innerHeight;
        }),
      ).toBe(true);
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
    const weekTime = '[data-testid="birthday-reminders"] input[aria-label="Time 1 week before"]';
    await cdp.evaluate(($, field: string) => $.setValue(field, '06:00'), weekTime);
    await cdp.evaluate(($, field: string) => $.setValue(field, '18:30'), weekTime);
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[role="dialog"][aria-label="Birthday"]'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await stored()).toEqual([]);

    await openDetail();
    // The settings test left the general reminders at on the day 09:00 and
    // a week before 18:30, switched off: the rows show them, and the
    // detail says reminders are off.
    expect(await has('Reminder on the day')).toBe(true);
    expect(await has('Reminder 1 week before')).toBe(true);
    expect(await has('Reminder 2 weeks before')).toBe(false);
    expect(
      await cdp.evaluate(($) =>
        $.value('[data-testid="birthday-reminders"] input[aria-label="Time 1 week before"]'),
      ),
    ).toBe('18:30');
    expect(await cdp.evaluate(($) => $.has('[data-testid="birthday-reminders-off"]'))).toBe(true);
    expect(await stored()).toEqual([]);

    // A new reminder starts at the time of the nearest lead (on the day),
    // and keeps that time when its pop-up moves it to two weeks.
    await clickInDetail('[data-testid="birthday-reminder-add"]');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([
      {
        day: person.day,
        displayName: 'Alice Example',
        month: person.month,
        reminders: [at(0), at(1), at(7, '18:30')],
      },
    ]);
    await cdp.waitUntil(($) =>
      $.has('[data-testid="birthday-reminders"] select[aria-label="Reminder 1 day before"]'),
    );
    await cdp.evaluate(($) =>
      $.setValue(
        '[data-testid="birthday-reminders"] select[aria-label="Reminder 1 day before"]',
        '14',
      ),
    );
    await expect.poll(stored, { timeout: 10_000 }).toEqual([
      {
        day: person.day,
        displayName: 'Alice Example',
        month: person.month,
        reminders: [at(0), at(7, '18:30'), at(14)],
      },
    ]);
    // A time of this person's own, typed and closed with Escape at once:
    // the field saves as it goes away.
    await cdp.waitUntil(($) =>
      $.has('[data-testid="birthday-reminders"] input[aria-label="Time 2 weeks before"]'),
    );
    await cdp.evaluate(($) =>
      $.setValue(
        '[data-testid="birthday-reminders"] input[aria-label="Time 2 weeks before"]',
        '08:15',
      ),
    );
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[role="dialog"][aria-label="Birthday"]'));
    await expect.poll(stored, { timeout: 10_000 }).toEqual([
      {
        day: person.day,
        displayName: 'Alice Example',
        month: person.month,
        reminders: [at(0), at(7, '18:30'), at(14, '08:15')],
      },
    ]);

    // Reopened: read back from SQLite, with the way back to the defaults.
    await openDetail();
    await cdp.waitUntil(
      ($) =>
        $.value('[data-testid="birthday-reminders"] input[aria-label="Time 2 weeks before"]') ===
        '08:15',
    );
    await clickInDetail('[data-testid="birthday-reminders-custom"]');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([]);
    await cdp.waitUntil(
      ($) =>
        !$.has('[data-testid="birthday-reminders-custom"]') &&
        !$.has('[data-testid="birthday-reminders"] select[aria-label="Reminder 2 weeks before"]'),
    );

    // Muted for this person; Settings lists them and resets them too —
    // with the detail still open, which follows the reset instead of
    // holding on to the last value it sent.
    await clickInDetail('button[aria-label="Remove the reminder on the day"]');
    await cdp.waitUntil(
      ($) => !$.has('[data-testid="birthday-reminders"] select[aria-label="Reminder on the day"]'),
    );
    await clickInDetail('button[aria-label="Remove the reminder 1 week before"]');
    await expect
      .poll(stored, { timeout: 10_000 })
      .toEqual([
        { day: person.day, displayName: 'Alice Example', month: person.month, reminders: [] },
      ]);
    await cdp.waitUntil(($) => $.has('[data-testid="birthday-reminders-none"]'));

    const resetInSettings = async () => {
      const settings = await app.openSettings('notifications');
      await settings.waitUntil(($) => $.has('[data-testid="birthday-override"]'));
      await settings.clickTestId('birthday-override');
      await settings.waitUntil(($) => $.has('[data-testid="birthday-person-reset"]'));
      return settings;
    };
    const settings = await resetInSettings();
    expect(await settings.evaluate(($) => $.has('[data-testid="birthday-reminders-none"]'))).toBe(
      true,
    );
    await settings.clickTestId('birthday-person-reset');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([]);
    await settings.waitUntil(($) => !$.has('[data-testid="birthday-override"]'));
    await app.closeSettings();

    await cdp.waitUntil(
      ($) =>
        !$.has('[data-testid="birthday-reminders-custom"]') &&
        $.has('[data-testid="birthday-reminders"] select[aria-label="Reminder on the day"]'),
    );
    expect(await has('Reminder 1 week before')).toBe(true);
    // A change now starts from the general reminders, not the muted list.
    await clickInDetail('[data-testid="birthday-reminder-add"]');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([
      {
        day: person.day,
        displayName: 'Alice Example',
        month: person.month,
        reminders: [at(0), at(1), at(7, '18:30')],
      },
    ]);
    // A time typed but not saved yet, then the person reset elsewhere:
    // their new field goes away with the override and drops the time
    // rather than saving the list it was typed into back.
    const oneDay = '[data-testid="birthday-reminders"] input[aria-label="Time 1 day before"]';
    await cdp.waitUntil(($, field: string) => $.has(field), oneDay);
    await cdp.evaluate(($, field: string) => $.setValue(field, '06:00'), oneDay);
    const again = await resetInSettings();
    await again.clickTestId('birthday-person-reset');
    await expect.poll(stored, { timeout: 10_000 }).toEqual([]);
    await app.closeSettings();
    await cdp.waitUntil(($, field: string) => !$.has(field), oneDay);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await stored()).toEqual([]);
    expect(await cdp.evaluate(($) => !$.has('[data-testid="birthday-reminders-custom"]'))).toBe(
      true,
    );
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[role="dialog"][aria-label="Birthday"]'));
    expect(await stored()).toEqual([]);
  });

  // Last: the app is gone after it.
  it('quits with a time still being typed, and saves it first', async () => {
    const page = await app.openSettings('notifications');
    await page.waitUntil(($) => $.has('input[aria-label="Time on the day"]'));
    await page.evaluate(($) => $.setValue('input[aria-label="Time on the day"]', '06:20'));
    expect(await app.quit()).toBe(true);
    expect(await readDeviceSetting(app.userDataDir, 'birthdayReminders')).toEqual({
      enabled: false,
      reminders: [at(0, '06:20'), at(7, '18:30')],
    });
  });
});
