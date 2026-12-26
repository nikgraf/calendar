import type { AppleCalendarJson } from '@calendar/apple-calendar';
import { Account, APPLE_CALENDAR_ACCOUNT_ID, CalendarInfo } from '@calendar/core';
import type { GoogleFixture } from '@calendar/sync/testing/googleFixture';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, localDayAt, readEvents, readMirrorCopies } from './harness.ts';

// A calendar mirror against the fake Google API: the account is signed
// in, so the mirror's writes land and its copies come back through the
// pull — which the tokenless suite could never show.
/** Today at the given local hour: inside every mirror window, whatever the day. */
const todayAt = (hour: number): number => localDayAt(0, hour);
const SHARED = 'cal-shared';
const WORK = 'cal-work';
const iso = (ms: number) => new Date(ms).toISOString();

const googleFixture: GoogleFixture = {
  accounts: [{ email: 'e2e@example.com', id: 'acc-e2e', tasksEnabled: false }],
  calendars: [
    { accessRole: 'owner', id: WORK, primary: true, summary: 'Work' },
    { accessRole: 'owner', id: SHARED, summary: 'Shared' },
  ],
  events: {
    [WORK]: [
      {
        attendees: [{ email: 'boss@example.com', responseStatus: 'accepted' }],
        description: 'Agenda: the acquisition',
        end: { dateTime: iso(todayAt(11)) },
        id: 'evt-planning',
        location: 'Room 4',
        start: { dateTime: iso(todayAt(10)) },
        status: 'confirmed',
        summary: 'Planning',
      },
      {
        attendees: [{ email: 'e2e@example.com', responseStatus: 'declined', self: true }],
        end: { dateTime: iso(todayAt(15)) },
        id: 'evt-declined',
        start: { dateTime: iso(todayAt(14)) },
        status: 'confirmed',
        summary: 'Declined one',
      },
    ],
  },
};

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
  calendars: [],
  events: [],
};

describe('Calendar mirrors (fake Google)', () => {
  let app: App;
  let settings: App['cdp'];
  beforeAll(async () => {
    app = await launchApp(seed, { google: { fixture: googleFixture } });
    settings = await app.openSettings('mirrors');
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });

  const copies = () => readMirrorCopies(app.userDataDir, 'acc-e2e', SHARED);

  it('creates a mirror from the editor and writes allow-listed copies', async () => {
    const cdp = settings;
    await cdp.waitUntil(() => document.body.textContent.includes('A mirror copies events'));
    const add = await cdp.locate('[data-testid="mirror-add"]');
    await cdp.click(add.x, add.y);
    await cdp.evaluate(($) => $.setValue('[data-testid="mirror-name"]', 'Family'));
    const source = await cdp.locate(
      '[data-testid="mirror-source-google-e2e-example-com-cal-work"]',
    );
    await cdp.click(source.x, source.y);
    await cdp.evaluate(($) =>
      $.setValue('[data-testid="mirror-destination"]', 'google|e2e@example.com|cal-shared'),
    );
    // The preview says what others would see: the title and the place, nothing else.
    await cdp.waitUntil(($) =>
      $.text('[data-testid="mirror-preview"]').includes('1 event would be copied'),
    );
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="mirror-preview"]')!.textContent),
    ).toContain('Planning · Room 4');
    const save = await cdp.locate('[data-testid="mirror-save"]');
    await cdp.click(save.x, save.y);
    await cdp.waitUntil(($) => $.has('[data-testid^="mirror-row-"]'));

    await expect.poll(async () => (await copies()).length, { timeout: 20_000 }).toBe(1);
    const [copy] = await copies();
    expect(copy).toMatchObject({ location: 'Room 4', title: 'Planning' });
    expect(copy?.id.startsWith('slnvmr')).toBe(true);
    expect(copy?.description).toBeUndefined();
    expect(copy?.attendees).toBeUndefined();
    expect(copy?.reminders).toEqual({ overrides: [], useDefault: false });
    // Hidden from the calendar: the original is already drawn.
    expect((await readEvents(app.userDataDir)).some((event) => event.id === copy?.id)).toBe(false);
    await cdp.waitUntil(($) => $.text('[data-testid^="mirror-status-"]').includes('Up to date'));
  });

  it('a preset change rewrites the copies, and deleting the mirror removes them', async () => {
    const cdp = settings;
    const row = await cdp.locate('[data-testid^="mirror-row-"]');
    const id = await cdp.evaluate(($) =>
      $.el('[data-testid^="mirror-row-"]')!.dataset['testid']!.slice('mirror-row-'.length),
    );
    expect(row).toBeTruthy();
    await cdp.evaluate(($, rowId: string) => {
      $.all(`[data-testid="mirror-row-${rowId}"] button`)
        .find((b) => b.textContent === 'Edit')!
        .click();
    }, id);
    const availability = await cdp.locate('[data-testid="mirror-preset-availability"]');
    await cdp.click(availability.x, availability.y);
    const save = await cdp.locate('[data-testid="mirror-save"]');
    await cdp.click(save.x, save.y);
    await expect
      .poll(async () => (await copies()).map((copy) => [copy.title, copy.location ?? null]), {
        timeout: 20_000,
      })
      .toEqual([['Busy', null]]);

    const remove = await cdp.locate(`[data-testid="mirror-delete-${id}"]`);
    await cdp.click(remove.x, remove.y);
    const confirm = await cdp.locate('[data-testid="mirror-delete-confirm"]');
    await cdp.click(confirm.x, confirm.y);
    await cdp.waitUntil(($) => !$.has('[data-testid^="mirror-row-"]'));
    await expect.poll(async () => (await copies()).length, { timeout: 20_000 }).toBe(0);
  });
});

// The editor and its dialogs while something takes its time: a calendar
// being made, a mirror moving to another calendar, a mirror's copies being
// removed. The in-memory EventKit answers when the spec lets it.
const appleCalendars: ReadonlyArray<AppleCalendarJson> = ['Home', 'Family', 'Club', 'Team'].map(
  (title) => ({
    allowsModifications: true,
    id: `ek-${title.toLowerCase()}`,
    isDefault: title === 'Home',
    sourceTitle: 'iCloud',
    sourceType: 'calDAV',
    title,
    type: 'calDAV',
  }),
);
const appleRef = (title: string) => ({ kind: 'apple', source: 'iCloud', title });
const storedMirror = (name: string, destination: string) => ({
  busyLabel: 'Busy',
  destination: appleRef(destination),
  fields: { description: false, location: true, title: true },
  filters: { allDay: 'copy', declined: 'skip', free: 'copy', private: 'busy' },
  id: name.toLowerCase(),
  monthsAhead: 3,
  name,
  sources: [appleRef('Home')],
  timeZone: 'UTC',
  updatedAt: 1,
});

const appleSeed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      displayName: 'Apple Calendar',
      email: '',
      id: APPLE_CALENDAR_ACCOUNT_ID,
      provider: 'apple',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: appleCalendars.map((calendar) =>
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: APPLE_CALENDAR_ACCOUNT_ID,
      colorHex: '#1badf8',
      id: calendar.id,
      isPrimary: calendar.isDefault,
      isVisible: true,
      provider: 'apple',
      sourceTitle: calendar.sourceTitle,
      summary: calendar.title,
      timeZone: 'UTC',
    }),
  ),
  deviceSettings: {
    mirrors: [storedMirror('Relatives', 'Family'), storedMirror('Trainers', 'Team')],
    'mirrors.local': { relatives: { enabled: true }, trainers: { enabled: true } },
  },
  events: [],
};

describe('Calendar mirrors while an answer is slow (fixture EventKit)', () => {
  let app: App;
  let cdp: App['cdp'];
  beforeAll(async () => {
    app = await launchApp(appleSeed, {
      appleCalendar: {
        fixture: {
          calendars: appleCalendars,
          events: [
            {
              event: {
                calendarId: 'ek-home',
                endUtc: todayAt(11),
                externalId: 'ext-dentist',
                hasRecurrence: false,
                id: 'ek-dentist',
                isAllDay: false,
                isDetached: false,
                startUtc: todayAt(10),
                status: 'confirmed',
                timeZone: 'UTC',
                title: 'Dentist',
                updatedAt: 1,
              },
            },
          ],
        },
      },
    });
    cdp = await app.openSettings('mirrors');
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });
  // Whatever a test left open or held must not reach its retry.
  afterEach(async () => {
    app.holdEventKitWrites(false);
    await cdp.waitUntil(($) => {
      if ($.has('[role="dialog"], [data-testid="mirror-editor"]')) {
        $.all<HTMLButtonElement>('[role="dialog"] button, [data-testid="mirror-editor"] button')
          .findLast((button) => button.textContent === 'Cancel')
          ?.click();
        return false;
      }
      return true;
    });
  });

  /** Presses a row's Edit, as a click would: nothing happens while it is off. */
  const edit = (id: string) =>
    cdp.evaluate(($, row: string) => {
      $.all<HTMLButtonElement>(`[data-testid="mirror-row-${row}"] button`)
        .find((button) => button.textContent === 'Edit')
        ?.click();
    }, id);
  const name = () => cdp.evaluate(($) => $.value('[data-testid="mirror-name"]'));
  const setName = (value: string) =>
    cdp.evaluate(($, text: string) => $.setValue('[data-testid="mirror-name"]', text), value);
  const status = (id: string, line: string) =>
    cdp.waitUntil(
      ($, row: string, shown: string) =>
        $.text(`[data-testid="mirror-status-${row}"]`).includes(shown),
      id,
      line,
    );
  const switchOff = async (id: string) => {
    await cdp.clickTestId(`mirror-enabled-${id}`);
    await status(id, 'Off on this device');
  };
  /** Saves Relatives into the other of two calendars and holds the removal of its old copies. */
  const moveRelatives = async (): Promise<string> => {
    // Switched off and on, it forgets how often it wrote its copy: a third
    // time within a day, as these moves and a retry make it, pauses it.
    if (
      !(await cdp.evaluate(($) =>
        $.text('[data-testid="mirror-status-relatives"]').includes('Off'),
      ))
    ) {
      await switchOff('relatives');
    }
    await cdp.clickTestId('mirror-enabled-relatives');
    await status('relatives', 'Up to date — 1 event');
    await edit('relatives');
    await cdp.waitUntil(($) => $.value('[data-testid="mirror-name"]') === 'Relatives');
    const to = (await cdp.evaluate(($) => $.value('[data-testid="mirror-destination"]'))).endsWith(
      'Family',
    )
      ? 'Club'
      : 'Family';
    await cdp.evaluate(
      ($, key: string) => $.setValue('[data-testid="mirror-destination"]', key),
      `apple|iCloud|${to}`,
    );
    app.holdEventKitWrites(true);
    await cdp.clickTestId('mirror-save');
    await cdp.waitUntil(($) => $.el('[data-testid="mirror-save"]')?.matches(':disabled') === true);
    return to;
  };
  const movedTo = (title: string) =>
    cdp.waitUntil(
      ($, shown: string) => $.text('[data-testid="mirror-row-relatives"]').includes(`→ ${shown} ·`),
      title,
    );

  it('keeps what was typed after a New calendar dialog was left, once its calendar is made', async () => {
    await cdp.clickTestId('mirror-add');
    await setName('Neighbours');
    await cdp.clickTestId('mirror-new-calendar');
    const made = `Made ${String(Date.now())}`;
    await cdp.evaluate(
      ($, title: string) => $.setValue('[data-testid="mirror-new-calendar-title"]', title),
      made,
    );
    app.holdEventKitWrites(true);
    await cdp.clickTestId('mirror-new-calendar-create');
    await cdp.pressEscape();
    await cdp.waitUntil(($) => !$.has('[role="dialog"]'));
    await setName('Neighbours and friends');

    app.holdEventKitWrites(false);
    // The calendar is there to pick; its answer came with that.
    await cdp.waitUntil(
      ($, title: string) => $.text('[data-testid="mirror-destination"]').includes(title),
      made,
    );
    // A second one goes through the same handler after it.
    await cdp.clickTestId('mirror-new-calendar');
    await cdp.evaluate(
      ($, title: string) => $.setValue('[data-testid="mirror-new-calendar-title"]', title),
      `${made} again`,
    );
    await cdp.clickTestId('mirror-new-calendar-create');
    await cdp.waitUntil(
      ($, key: string) => $.value('[data-testid="mirror-destination"]') === key,
      `apple|iCloud|${made} again`,
    );
    expect(await name()).toBe('Neighbours and friends');
  });

  it('takes no changes while a save is out, which would close over them', async () => {
    const to = await moveRelatives();
    expect(
      await cdp.evaluate(($) => $.el('[data-testid="mirror-name"]')?.matches(':disabled')),
    ).toBe(true);
    app.holdEventKitWrites(false);
    await cdp.waitUntil(($) => !$.has('[data-testid="mirror-editor"]'));
    await movedTo(to);
  });

  it("leaves the next mirror's editor open when the last one's save answers", async () => {
    const to = await moveRelatives();
    await cdp.evaluate(($) =>
      $.all<HTMLButtonElement>('[data-testid="mirror-editor"] button')
        .find((button) => button.textContent === 'Cancel')
        ?.click(),
    );
    await cdp.waitUntil(($) => !$.has('[data-testid="mirror-editor"]'));
    await edit('trainers');
    await cdp.waitUntil(($) => $.value('[data-testid="mirror-name"]') === 'Trainers');
    await setName('Trainers and players');

    app.holdEventKitWrites(false);
    await movedTo(to);
    // Asked after the save, so its answer is behind the save's.
    await switchOff('relatives');
    expect(await name()).toBe('Trainers and players');
  });

  it("keeps an open editor's changes when another mirror's Edit is pressed", async () => {
    await edit('trainers');
    await cdp.waitUntil(($) => $.value('[data-testid="mirror-name"]') === 'Trainers');
    await setName('Trainers and players');
    await edit('relatives');
    expect(await name()).toBe('Trainers and players');
  });

  it('takes a new number of months after the old one was erased', async () => {
    await edit('trainers');
    await cdp.clickTestId('mirror-advanced');
    await cdp.clickTestId('mirror-months');
    await cdp.pressDelete();
    await cdp.send('Input.insertText', { text: '6' });
    expect(await cdp.evaluate(($) => $.value('[data-testid="mirror-months"]'))).toBe('6');
    expect(await cdp.evaluate(($) => $.text('[data-testid="mirror-editor"]'))).toContain(
      'the next 6 months',
    );
    // Erased and left, the field shows the number that counts.
    await cdp.pressDelete();
    expect(await cdp.evaluate(($) => $.value('[data-testid="mirror-months"]'))).toBe('');
    await cdp.pressTab();
    await cdp.waitUntil(($) => $.value('[data-testid="mirror-months"]') === '6');
  });

  // Last, and on a mirror of its own: a retry finds it deleted.
  it('closes the editor of a mirror that is deleted', async () => {
    const doomed = await cdp.evaluate(($) => $.has('[data-testid="mirror-row-trainers"]'));
    expect(doomed).toBe(true);
    await edit('trainers');
    await cdp.waitUntil(($) => $.has('[data-testid="mirror-editor"]'));
    await cdp.clickTestId('mirror-delete-trainers');
    await cdp.clickTestId('mirror-delete-confirm');
    await cdp.waitUntil(($) => !$.has('[data-testid="mirror-row-trainers"]'));
    await cdp.waitUntil(($) => !$.has('[data-testid="mirror-editor"]'));
  });
});
