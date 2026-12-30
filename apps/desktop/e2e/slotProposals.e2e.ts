import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// Slot proposals in the create thread: a phrase that asks for free time
// goes to the finder, the draft lands in the best free slot and the others
// are offered as chips in the panel and fainter candidate blocks on the
// grid; a chip or a candidate moves the draft; the next turn drops the
// proposals and Undo brings them back. The model is the deterministic
// fixture, so the finder phrase is in its grammar — `find … | Title`, the
// length, the day and the hours read from the words themselves — and the
// device zone is pinned (TZ) so the seeded morning is tomorrow's morning
// on every host.
const TZ = 'Europe/Vienna';
const tomorrow = Temporal.Now.plainDateISO(TZ).add({ days: 1 });
const at = (hour: number, minute: number): number =>
  tomorrow
    .toZonedDateTime({ plainTime: new Temporal.PlainTime(hour, minute), timeZone: TZ })
    .toInstant().epochMilliseconds;

const busy = (id: string, title: string, start: number, end: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endUtc: end,
    etag: '"1"',
    id,
    isAllDay: false,
    startUtc: start,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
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
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Work',
      timeZone: TZ,
    }),
  ],
  // Tomorrow's morning (08:00–12:00) in three gaps: 08:00–08:45,
  // 09:15–10:15 and 10:45–12:00.
  events: [
    busy('evt-standup', 'Standup', at(8, 45), at(9, 15)),
    busy('evt-sync', 'Sync', at(10, 15), at(10, 45)),
  ],
};

const TITLE = 'input[placeholder="Title"]';
const START = 'input[aria-label="Start time"]';
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};
const blocks = ($: PageKit) => $.count('[data-testid="draft-block"]');
const candidates = ($: PageKit) => $.count('[data-testid="slot-candidate"]');
const blockAt = ($: PageKit, start: string) =>
  $.has(`[data-testid="draft-block"][data-draft-start="${start}"]`);
const candidateAt = ($: PageKit, start: string) =>
  $.has(`[data-testid="slot-candidate"][data-draft-start="${start}"]`);
const chips = ($: PageKit) => $.count('[data-testid^="draft-slot-"]');
const pressedChip = ($: PageKit) =>
  $.all('[data-testid^="draft-slot-"]').findIndex(
    (chip) => chip.getAttribute('aria-pressed') === 'true',
  );
// The hours on the Assistant's newest card, and where the footer's steps stand.
const cardTime = ($: PageKit) => $.text('[data-testid="assistant-card-time"]');
const stepPosition = ($: PageKit) => $.text('[data-testid="step-position"]');
const titleIs = ($: PageKit, field: string, title: string) => $.value(field) === title;

describe('Slot proposals in the create thread', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ }, model: 'fixture' });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  it('puts the draft in the slot nearest the morning’s middle, offers the rest, moves on a chip or a candidate, drops them on a change and writes on Save', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('find 30 min tomorrow morning | Focus');
    // 09:15–10:15 holds a slot centred on 10:00; the other gaps rank after it.
    await cdp.waitUntil(blockAt, '09:45');
    expect(await cdp.evaluate(blocks)).toBe(1);
    expect(await cdp.evaluate(titleIs, TITLE, 'Focus')).toBe(true);
    await cdp.waitUntil(($) => $.count('[data-testid^="draft-slot-"]') === 3);
    expect(await cdp.evaluate(pressedChip)).toBe(0);
    expect(await cdp.evaluate(candidates)).toBe(2);
    expect(await cdp.evaluate(candidateAt, '10:45')).toBe(true);
    expect(await cdp.evaluate(candidateAt, '08:15')).toBe(true);
    expect(await cdp.evaluate(cardTime)).toBe('09:45–10:15');

    // A chip moves the draft and shows its day: with the view weeks back
    // (past the pan buffer), the draft leaves the grid until the chip
    // brings it back. The slot it left becomes a candidate.
    for (let week = 0; week < 3; week += 1) {
      await cdp.clickTestId('nav-prev');
    }
    await cdp.waitUntil(
      ($) =>
        $.count('[data-testid="draft-block"]') === 0 &&
        $.count('[data-testid="slot-candidate"]') === 0,
    );
    await cdp.clickTestId('draft-slot-1');
    await cdp.waitUntil(blockAt, '10:45');
    await cdp.waitUntil(($, start: string) => $.value(start) === '10:45', START);
    expect(await cdp.evaluate(pressedChip)).toBe(1);
    await cdp.waitUntil(candidateAt, '09:45');
    expect(await cdp.evaluate(candidates)).toBe(2);
    // A slot picked is a step: the card marks the hours, the ones before struck through.
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-card-time"]') === '10:45–11:1509:45–10:15',
    );
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');

    // A press that slides off a candidate is given up: no new event, no move.
    const early = await cdp.locate('[data-testid="slot-candidate"][data-draft-start="08:15"]');
    await cdp.mouse('mousePressed', early.x, early.y);
    await cdp.mouse('mouseMoved', early.x, early.y - 48);
    await cdp.mouse('mouseReleased', early.x, early.y - 48);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await cdp.evaluate(($) => $.has('[data-testid="discard-confirm"]'))).toBe(false);
    expect(await cdp.evaluate(blockAt, '10:45')).toBe(true);

    // A candidate block moves it too.
    await cdp.click(early.x, early.y);
    await cdp.waitUntil(blockAt, '08:15');
    expect(await cdp.evaluate(pressedChip)).toBe(2);
    expect(await cdp.evaluate(blocks)).toBe(1);

    // A change in words: the proposals were for the finder phrase, so
    // they go; the step before, shown again and kept, brings them back.
    await cdp.say('| | 13:00-13:30');
    await cdp.waitUntil(blockAt, '13:00');
    await cdp.waitUntil(($) => !$.has('[data-testid="draft-slots"]'));
    expect(await cdp.evaluate(candidates)).toBe(0);
    await cdp.clickTestId('assistant-undo');
    await cdp.waitUntil(blockAt, '08:15');
    expect(await cdp.evaluate(stepPosition)).toBe('3 of 4');
    await cdp.clickTestId('step-use');
    await cdp.waitUntil(($) => $.count('[data-testid^="draft-slot-"]') === 3);
    expect(await cdp.evaluate(stepPosition)).toBe('3 of 3');
    expect(await cdp.evaluate(candidates)).toBe(2);

    // Save writes the draft where it sits; no candidate is left behind.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(
      ($) =>
        $.count('[data-testid="draft-block"]') === 0 &&
        $.count('[data-testid="slot-candidate"]') === 0,
    );
    await expect
      .poll(async () =>
        (await readEvents(app.userDataDir)).find((event) => event.title === 'Focus'),
      )
      .toMatchObject({
        calendarId: 'cal-e2e',
        endUtc: at(8, 45),
        isAllDay: false,
        startUtc: at(8, 15),
      });
  });

  it('a finder phrase as a later turn moves the draft into a slot, its title kept', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('Review | +1 | 14:00-15:00');
    await cdp.waitUntil(blockAt, '14:00');
    expect(await cdp.evaluate(chips)).toBe(0);

    // The draft's own length (an hour) is searched for: two morning gaps
    // hold it, 09:15–10:15 nearer the morning's middle than 10:45–11:45.
    await cdp.say('find a slot tomorrow morning');
    await cdp.waitUntil(blockAt, '09:15');
    await cdp.waitUntil(($, start: string) => $.value(start) === '09:15', START);
    expect(await cdp.evaluate(titleIs, TITLE, 'Review')).toBe(true);
    await cdp.waitUntil(($) => $.count('[data-testid^="draft-slot-"]') === 2);
    expect(await cdp.evaluate(candidateAt, '10:45')).toBe(true);
    expect(await cdp.evaluate(cardTime)).toBe('09:15–10:1514:00–15:00');
  });
});
