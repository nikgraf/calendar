import { Account, Attendee, CalendarInfo, EventRecord, GoogleContact } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, localDayAt, readPendingOps } from './harness.ts';

// Contact suggestions come from Google People rows seeded straight into
// SQLite, and from the guests of the seeded events: the harness launches
// with CALENDAR_CONTACTS=off, so the device address book is never read and
// no TCC prompt can fire. This covers the combobox — typeahead, the person
// met most first, keyboard selection, free-typed addresses, chips — and
// that saving sends the attendee list through the queue.
const HOUR_MS = 60 * 60 * 1000;
/** Today at the given local hour. */
const todayAt = (hour: number): number => localDayAt(0, hour);

/** A past meeting with Dana, whom no address book holds. */
const metDana = (id: string, daysAgo: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    attendees: [
      Attendee.make({ email: 'e2e@example.com', isOrganizer: true, responseStatus: 'accepted' }),
      Attendee.make({
        displayName: 'Dana Guest',
        email: 'dana@example.com',
        responseStatus: 'accepted',
      }),
    ],
    calendarId: 'cal-work',
    endUtc: localDayAt(-daysAgo, 10) + HOUR_MS,
    etag: `"${id}"`,
    id,
    isAllDay: false,
    startTimeZone: 'UTC',
    startUtc: localDayAt(-daysAgo, 10),
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: `Review ${id}`,
    updatedAt: 1,
  });

/** Eight guests named Kerry: as many as the typeahead shows at once. */
const KERRYS = ['Bo', 'Cy', 'Eli', 'Flo', 'Gus', 'Hal', 'Ivo', 'Jo'].map((first) => ({
  displayName: `Kerry ${first}`,
  email: `kerry.${first.toLowerCase()}@example.com`,
}));

/** The team's sync, with all eight Kerrys on it. */
const teamSync = (id: string, startUtc: number) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    attendees: [
      Attendee.make({ email: 'e2e@example.com', isOrganizer: true, responseStatus: 'accepted' }),
      ...KERRYS.map((kerry) => Attendee.make({ ...kerry, responseStatus: 'accepted' })),
    ],
    calendarId: 'cal-work',
    endUtc: startUtc + HOUR_MS,
    etag: `"${id}"`,
    id,
    isAllDay: false,
    startTimeZone: 'UTC',
    startUtc,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title: 'Team sync',
    updatedAt: 1,
  });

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
  contacts: [
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Alice Example',
      email: 'alice@example.com',
      isOther: false,
      resourceName: 'people/c1',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Alistair Other',
      email: 'alistair@example.com',
      isOther: true,
      resourceName: 'otherContacts/o1',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      email: 'carol@example.com',
      isOther: false,
      resourceName: 'people/c2',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Dan Saved',
      email: 'dan@example.com',
      isOther: false,
      resourceName: 'people/c3',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Kevin Saved',
      email: 'kevin@example.com',
      isOther: false,
      resourceName: 'people/c4',
    }),
  ],
  events: [
    EventRecord.make({
      accountId: 'acc-e2e',
      attendees: [
        Attendee.make({ email: 'e2e@example.com', isOrganizer: true, responseStatus: 'accepted' }),
      ],
      calendarId: 'cal-work',
      endUtc: todayAt(13) + HOUR_MS,
      etag: '"r-1"',
      id: 'evt-planning',
      isAllDay: false,
      startTimeZone: 'UTC',
      startUtc: todayAt(13),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Planning session',
      updatedAt: 1,
    }),
    metDana('met-1', 2),
    metDana('met-2', 9),
    teamSync('sync-past', localDayAt(-3, 9)),
    teamSync('sync-today', todayAt(15)),
  ],
};

const INPUT = 'input[aria-label="Invitees"]';

describe('invitee combobox', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed);
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  const typeInvitee = async (text: string) => {
    await app.cdp.evaluate(
      ($, input: string, value: string) => $.setValue(input, value),
      INPUT,
      text,
    );
  };
  const pressKey = (key: string) =>
    app.cdp.evaluate(
      ($, input: string, pressed: string) =>
        $.el(input)!.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: pressed }),
        ),
      INPUT,
      key,
    );
  const chips = () =>
    app.cdp.evaluate(($) => $.all('[data-invitee]').map((el) => el.getAttribute('data-invitee')));

  it('suggests seeded contacts, ranks saved above other, and adds by keyboard', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Planning session"]');
    await cdp.waitUntil(() => document.body.textContent.includes('Invitees'));
    // The organizer is already a chip and cannot be removed.
    expect(await chips()).toEqual(['e2e@example.com']);
    expect(await cdp.evaluate(($) => $.has('[aria-label="Remove e2e@example.com"]'))).toBe(false);

    await cdp.evaluate(($, input: string) => {
      $.el(input)!.focus();
    }, INPUT);
    await typeInvitee('ali');
    await cdp.waitUntil(($) => $.count('[role="option"]') === 2);
    const options = await cdp.evaluate(($) => $.all('[role="option"]').map((el) => el.textContent));
    expect(options[0]).toContain('Alice Example');
    expect(options[1]).toContain('Alistair Other');

    // ArrowDown moves the highlight to the second row; Enter takes it.
    await pressKey('ArrowDown');
    await pressKey('Enter');
    await cdp.waitUntil(($) => $.count('[data-invitee]') === 2);
    expect(await chips()).toEqual(['e2e@example.com', 'alistair@example.com']);
    // Chosen guests drop out of the suggestions.
    await typeInvitee('ali');
    await cdp.waitUntil(($) => $.count('[role="option"]') === 1);
    await typeInvitee('');
  });

  it('leaves Enter the first guest when the list opens under a resting mouse', async () => {
    const { cdp } = app;
    await typeInvitee('da');
    await cdp.waitUntil(($) => $.count('[role="option"]') === 2);
    const second = await cdp.locate('[role="option"]', { index: 1 });
    await typeInvitee('');
    await cdp.waitUntil(($) => !$.has('[role="option"]'));
    // No button held, unlike `cdp.mouse`: Chromium looks under a resting mouse only then.
    await cdp.send('Input.dispatchMouseEvent', {
      button: 'none',
      buttons: 0,
      type: 'mouseMoved',
      x: second.x,
      y: second.y,
    });
    // Marked two frames after a row came under it, when React has drawn what that did.
    await cdp.evaluate(() => {
      const slid = (event: MouseEvent) => {
        if ((event.target as Element).closest('[role="option"]')) {
          document.removeEventListener('mouseover', slid);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              document.body.dataset.slid = 'true';
            }),
          );
        }
      };
      document.addEventListener('mouseover', slid);
    });
    await typeInvitee('da');
    await cdp.waitUntil(() => document.body.dataset.slid === 'true');
    const tinted = await cdp.evaluate(($) =>
      $.all('[role="option"]').map((el) => el.getAttribute('aria-selected')),
    );
    await cdp.evaluate(() => {
      delete document.body.dataset.slid;
    });
    await typeInvitee('');
    expect(tinted).toEqual(['true', 'false']);
  });

  it('suggests a guest of past events whom no address book holds, the one met most first', async () => {
    const { cdp } = app;
    // "Dan Saved" sorts first by name and is a saved contact; Dana was on two meetings.
    await typeInvitee('da');
    await cdp.waitUntil(($) => $.count('[role="option"]') === 2);
    const options = await cdp.evaluate(($) => $.all('[role="option"]').map((el) => el.textContent));
    expect(options[0]).toContain('Dana Guest');
    expect(options[0]).toContain('dana@example.com');
    // A guest is in no address book, so it carries no source.
    expect(options[0]).not.toContain('Google');
    expect(options[1]).toContain('Dan Saved');
    expect(options[1]).toContain('Google');
    await typeInvitee('');
  });

  it('accepts a free-typed address on Enter and removes chips', async () => {
    const { cdp } = app;
    await typeInvitee('bob@example.com');
    await cdp.waitUntil(() =>
      document.body.textContent.includes('Press Enter to invite this address'),
    );
    await pressKey('Enter');
    await cdp.waitUntil(($) => $.count('[data-invitee]') === 3);
    expect(await chips()).toContain('bob@example.com');
    await cdp.evaluate(($) => {
      $.el('[aria-label="Remove alistair@example.com"]')!.click();
    });
    await cdp.waitUntil(($) => $.count('[data-invitee]') === 2);
    expect(await chips()).toEqual(['e2e@example.com', 'bob@example.com']);
  });

  it('tints the row Enter takes: none beside a whole address, until the arrows pick one', async () => {
    const { cdp } = app;
    const tinted = () =>
      cdp.evaluate(($) =>
        $.all('[role="option"][aria-selected="true"]').map((el) => el.textContent),
      );
    // A whole address that is also the start of a contact's.
    await typeInvitee('dan@example.co');
    await cdp.waitUntil(($) => $.has('[role="option"]:not([data-stale])'));
    expect(await tinted()).toEqual([]);
    await pressKey('Enter');
    await cdp.waitUntil(($) => $.has('[data-invitee="dan@example.co"]'));

    await typeInvitee('kevin@example.co');
    await cdp.waitUntil(($) => $.has('[role="option"]:not([data-stale])'));
    await pressKey('ArrowDown');
    await cdp.waitUntil(($) => $.has('[role="option"][aria-selected="true"]'));
    expect(await tinted()).toEqual([expect.stringContaining('Kevin Saved')]);
    await pressKey('Enter');
    await cdp.waitUntil(($) => $.has('[data-invitee="kevin@example.com"]'));
    expect(await chips()).toEqual([
      'e2e@example.com',
      'bob@example.com',
      'dan@example.co',
      'kevin@example.com',
    ]);
    for (const email of ['dan@example.co', 'kevin@example.com']) {
      await cdp.evaluate(($, label: string) => {
        $.el(`[aria-label="${label}"]`)!.click();
      }, `Remove ${email}`);
      await cdp.waitUntil(($, chip: string) => !$.has(`[data-invitee="${chip}"]`), email);
    }
  });

  // No retry: after a failed attempt the second one has no guest left to lose.
  it('keeps the guests when a held Delete has emptied the field', { retry: 0 }, async () => {
    const { cdp } = app;
    const before = await chips();
    await cdp.type(INPUT, 'jo');
    const press = (autoRepeat: boolean) =>
      cdp.send('Input.dispatchKeyEvent', {
        autoRepeat,
        code: 'Backspace',
        commands: ['deleteBackward'],
        key: 'Backspace',
        type: 'rawKeyDown',
        windowsVirtualKeyCode: 8,
      });
    await press(false);
    for (let repeat = 0; repeat < 6; repeat += 1) {
      await press(true);
    }
    expect(await cdp.evaluate(($, input: string) => $.value(input), INPUT)).toBe('');
    expect(await chips()).toEqual(before);
    // Pressed anew in the empty field, it takes the last guest.
    await press(false);
    await cdp.waitUntil(($) => $.count('[data-invitee]') === 1);
    await typeInvitee('bob@example.com');
    await pressKey('Enter');
    await cdp.waitUntil(($) => $.count('[data-invitee]') === 2);
  });

  it('leaves Return and Escape to an input method that is composing', async () => {
    const { cdp } = app;
    const before = await chips();
    await typeInvitee('');
    await cdp.evaluate(($, input: string) => $.el(input)!.focus(), INPUT);
    await cdp.send('Input.imeSetComposition', { selectionEnd: 2, selectionStart: 2, text: 'ke' });
    await cdp.waitUntil(($) => $.has('[role="option"][aria-selected="true"]'));
    await cdp.pressEnter();
    await cdp.pressEscape();
    expect(await chips()).toEqual(before);
    expect(await cdp.evaluate(($) => $.has('[role="option"]'))).toBe(true);
    // Composed, Return takes the tinted guest.
    await cdp.send('Input.insertText', { text: 'ke' });
    await cdp.waitUntil(($) => $.has('[role="option"][aria-selected="true"]'));
    await cdp.pressEnter();
    await cdp.waitUntil(
      ($, count: number) => $.count('[data-invitee]') === count,
      before.length + 1,
    );
    await cdp.evaluate(($) => {
      $.all('[data-invitee] button').at(-1)!.click();
    });
    await cdp.waitUntil(($, count: number) => $.count('[data-invitee]') === count, before.length);
  });

  it('saves the guest list as an update op, a typed address with it and the organizer intact', async () => {
    const { cdp } = app;
    // Typed and never confirmed: the click below is dispatched, so the
    // field keeps the focus, as it does under the iPhone's Save button.
    await typeInvitee('late@example.com');
    expect(await chips()).toEqual(['e2e@example.com', 'bob@example.com']);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(() => !document.body.textContent.includes('Invitees'));
    await expect
      .poll(async () => {
        const ops = await readPendingOps(app.userDataDir);
        return ops.find((op) => op.kind === 'update' && op.eventId === 'evt-planning')?.payload
          ?.attendees;
      })
      .toEqual([
        expect.objectContaining({
          email: 'e2e@example.com',
          isOrganizer: true,
          responseStatus: 'accepted',
        }),
        expect.objectContaining({ email: 'bob@example.com', responseStatus: 'needsAction' }),
        expect.objectContaining({ email: 'late@example.com', responseStatus: 'needsAction' }),
      ]);
  });

  it('still suggests others when the people met most are guests already', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Team sync"]');
    await cdp.waitUntil(
      ($, chips: number) => $.count('[data-invitee]') === chips,
      1 + KERRYS.length,
    );
    await cdp.evaluate(($, input: string) => {
      $.el(input)!.focus();
    }, INPUT);
    // The Kerrys, met more often, rank above Kevin and fill a page of
    // suggestions, but are on the list already.
    await typeInvitee('ke');
    await cdp.waitUntil(($) => $.count('[role="option"]') === 1);
    const options = await cdp.evaluate(($) => $.all('[role="option"]').map((el) => el.textContent));
    expect(options[0]).toContain('Kevin Saved');
    await typeInvitee('');
  });
});
