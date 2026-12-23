import { Account, CalendarInfo, EventRecord, googleInstanceId, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';

// A new start for all events drops the occurrences changed on their own
// (Google cancels them with the PATCH, and the app follows): the editor
// asks before that save. The device zone is pinned so the seeded hours
// are the ones the grid shows on every host.
const TZ = 'Europe/Vienna';
const HOUR_MS = 3_600_000;
const today = Temporal.Now.plainDateISO(TZ);
const at = (daysFromToday: number, hour: number): number =>
  today
    .add({ days: daysFromToday })
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ })
    .toInstant().epochMilliseconds;

const series = EventRecord.make({
  accountId: 'acc-e2e',
  calendarId: 'cal-e2e',
  endUtc: at(-7, 11),
  etag: '"1"',
  id: 'evt-daily',
  isAllDay: false,
  recurrence: ['RRULE:FREQ=DAILY;COUNT=21'],
  startTimeZone: TZ,
  startUtc: at(-7, 10),
  status: 'confirmed',
  syncedAt: 1,
  syncStatus: 'synced',
  title: 'Daily sync',
  updatedAt: 1,
});
// Today's occurrence, moved to the afternoon and renamed on its own.
const moved = EventRecord.make({
  ...series,
  endUtc: at(0, 15),
  etag: '"2"',
  id: googleInstanceId(series.id, at(0, 10), false),
  originalStartUtc: at(0, 10),
  recurrence: undefined,
  recurringEventId: series.id,
  startUtc: at(0, 14),
  title: 'Daily sync with Ada',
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
      colorHex: '#4285f4',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: TZ,
    }),
  ],
  events: [series, moved],
};

const START = '[data-testid="editor"] input[aria-label="Start time"]';
const END = '[data-testid="editor"] input[aria-label="End time"]';
const QUESTION = '[data-testid="move-confirm"]';

describe('The question before a save for all events drops changed occurrences', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  /** Opens the series from a plain occurrence and gives all events a start an hour later. */
  const retimeAllEvents = async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Daily sync"]:not([title^="Daily sync with Ada"])');
    await cdp.clickButtonWithText('All events');
    // The end first: a start at the old end is refused as it is typed.
    await cdp.evaluate(($, end: string) => $.setValue(end, '12:00'), END);
    await cdp.evaluate(($, start: string) => $.setValue(start, '11:00'), START);
    await cdp.clickButtonWithText('Save');
  };

  it('asks nothing when the save keeps every occurrence', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Daily sync"]:not([title^="Daily sync with Ada"])');
    await cdp.clickButtonWithText('All events');
    await cdp.evaluate(
      ($, value: string) => $.setValue('input[placeholder="Location (optional)"]', value),
      'Room 1',
    );
    await cdp.clickButtonWithText('Save');
    // No question: the editor closes, and the changed occurrence is still its own.
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === series.id)?.location).toBe('Room 1');
    expect(events.find((event) => event.id === moved.id)?.title).toBe('Daily sync with Ada');
  });

  it('names what goes, and "Keep editing" writes nothing', async () => {
    const { cdp } = app;
    await retimeAllEvents();
    expect(await cdp.waitForValue(($, question: string) => $.text(question), QUESTION)).toContain(
      'Saving this for all events undoes the changes you made to 1 single occurrence.',
    );
    await cdp.clickTestId('move-confirm-no');
    await cdp.waitUntil(($, question: string) => !$.has(question), QUESTION);
    // Still on the form, with the new time in it.
    expect(await cdp.evaluate(($, start: string) => $.value(start), START)).toBe('11:00');
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === series.id)?.startUtc).toBe(series.startUtc);
    expect(events.find((event) => event.id === moved.id)?.title).toBe('Daily sync with Ada');
  });

  it('"Save anyway" moves the series and takes the changed occurrence along', async () => {
    const { cdp } = app;
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await cdp.waitUntil(($) => !$.has('[title^="Daily sync with Ada"]'));
    const events = await readEvents(app.userDataDir);
    expect(events.find((event) => event.id === series.id)?.startUtc).toBe(
      series.startUtc + HOUR_MS,
    );
    expect(events.filter((event) => event.recurringEventId === series.id)).toEqual([]);
  });
});

// Someone else's series on the user's calendar: its times can be changed
// here, but only its organizer can move it to another calendar.
const invited = EventRecord.make({
  ...series,
  endUtc: at(-7, 17),
  id: 'evt-invited',
  organizerEmail: 'ada@example.com',
  startUtc: at(-7, 16),
  title: 'Team call',
});
const moveSeed = {
  ...seed,
  calendars: [
    ...seed.calendars,
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-e2e',
      colorHex: '#0b8043',
      id: 'cal-other',
      isPrimary: false,
      isVisible: true,
      provider: 'google',
      summary: 'Other',
      timeZone: TZ,
    }),
  ],
  events: [...seed.events, invited],
};

describe('A save answered or pressed again later writes what the form shows', () => {
  // An app of its own for each test: a retry starts from the seed.
  let app: App;
  beforeEach(async () => {
    app = await launchApp(moveSeed, { env: { TZ } });
  }, 60_000);
  afterEach(async () => {
    await app.stop();
  });

  /** Picks a scope in the form's own "Apply to": the Assistant's view, hidden here, has one too. */
  const pickScope = async (label: string) => {
    const { cdp } = app;
    const radios = '[data-testid="editor"] [aria-label="Apply to"] [role="radio"]';
    await cdp.evaluate(
      ($, selector: string, wanted: string) =>
        $.all<HTMLButtonElement>(selector)
          .find((radio) => radio.textContent?.trim() === wanted)
          ?.click(),
      radios,
      label,
    );
    await cdp.waitUntil(
      ($, selector: string, wanted: string) =>
        $.text(`${selector}[aria-checked="true"]`)?.trim() === wanted,
      radios,
      label,
    );
  };

  /** Opens a series and gives all its events the start and end. */
  const retime = async (block: string, start: string, end: string) => {
    const { cdp } = app;
    await cdp.openEditor(block);
    await pickScope('All events');
    // The end first: a start at the old end is refused as it is typed.
    await cdp.evaluate(
      ($, selector: string, value: string) => $.setValue(selector, value),
      END,
      end,
    );
    await cdp.evaluate(
      ($, selector: string, value: string) => $.setValue(selector, value),
      START,
      start,
    );
  };
  const stored = async (id: string) =>
    (await readEvents(app.userDataDir)).find((event) => event.id === id);

  it('a title changed under the question is saved with it', async () => {
    const { cdp } = app;
    await retime('[title^="Daily sync"]:not([title^="Daily sync with Ada"])', '11:00', '12:00');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await cdp.evaluate(($) => $.setValue('input[placeholder="Title"]', 'Planning'));
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const saved = await stored(series.id);
    expect(saved?.title).toBe('Planning');
    expect(saved?.startUtc).toBe(series.startUtc + HOUR_MS);
  });

  it('"This event" picked under the question leaves the series alone', async () => {
    const { cdp } = app;
    await retime('[title^="Daily sync"]:not([title^="Daily sync with Ada"])', '11:00', '12:00');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($, question: string) => $.has(question), QUESTION);
    await pickScope('This event');
    await cdp.clickTestId('move-confirm-yes');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    expect((await stored(series.id))?.startUtc).toBe(series.startUtc);
    expect((await stored(moved.id))?.title).toBe('Daily sync with Ada');
  });

  it('Save again after a refused move shifts the series once', async () => {
    const { cdp } = app;
    await retime('[title^="Team call"]', '17:00', '18:00');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-other'));
    await cdp.clickButtonWithText('Save');
    expect(await cdp.waitForValue(($) => $.text('[data-testid="form-error"]'))).toContain(
      'Only the organizer can move',
    );
    // Back to its own calendar, which nothing refuses.
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-e2e'));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    expect((await stored(invited.id))?.startUtc).toBe(invited.startUtc + HOUR_MS);
  });

  it('what is set back after a refused move is written back', async () => {
    const { cdp } = app;
    const title = (value: string) =>
      cdp.evaluate(($, text: string) => $.setValue('input[placeholder="Title"]', text), value);
    await retime('[title^="Team call"]', '17:00', '18:00');
    await title('Team sync');
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-other'));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => $.has('[data-testid="form-error"]'));
    const refused = await stored(invited.id);
    expect(refused?.title).toBe('Team sync');
    expect(refused?.startUtc).toBe(invited.startUtc + HOUR_MS);
    await cdp.evaluate(($) => $.setValue('select[aria-label="Calendar"]', 'acc-e2e:cal-e2e'));
    await title('Team call');
    await cdp.evaluate(($, selector: string) => $.setValue(selector, '16:00'), START);
    await cdp.evaluate(($, selector: string) => $.setValue(selector, '17:00'), END);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const saved = await stored(invited.id);
    expect(saved?.title).toBe('Team call');
    expect(saved?.startUtc).toBe(invited.startUtc);
    expect(saved?.endUtc).toBe(invited.endUtc);
  });
});
