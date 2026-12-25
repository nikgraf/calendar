import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Account, CalendarInfo } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, localIsoDaysAgo, localIsoOf, readEvents } from './harness.ts';
import type { PageKit } from './page.ts';

// Capture: a paste on the calendar (or into the ⌘K bar) becomes drafts to
// review — one thread in the editor, a hatched block per event on the
// grid. The model is the deterministic fixture answering the Assistant's
// capture prompt, so the "email" is written in its grammar — `Title | +N |
// HH:MM-HH:MM | Location`, days relative to today, a stretch as `+N..+M` —
// and nothing here depends on the date or on a model's download. Without
// the Assistant's model a paste ends in its notice (the last describe).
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
      timeZone: 'Europe/Vienna',
    }),
  ],
  events: [],
};

const TITLE = 'input[placeholder="Title"]';
const NOTES = '[data-testid="editor-notes"]';
// Only a capture's progress and error states show a dialog now.
const captureState = ($: PageKit) => $.el('[data-capture-state]')?.dataset.captureState ?? '';
const position = ($: PageKit) => $.text('[data-testid="draft-position"]');
const blocks = ($: PageKit) => $.count('[data-testid="draft-block"]');
const titleIs = ($: PageKit, title: string, want: string) => $.value(title) === want;
const notesAre = ($: PageKit, notes: string, want: string) => $.value(notes) === want;

/**
 * A paste as the OS would deliver it, dispatched where `target` says: the
 * text as text/plain, or the bytes as a PNG file. Synthetic events run no
 * default action, so a single line "pasted" into the ⌘K input changes
 * nothing there — which is exactly the assertion for it.
 */
const paste = (
  $: PageKit,
  content: { readonly imageBytes: string } | { readonly text: string },
  target?: string,
) => {
  const data = new DataTransfer();
  if ('text' in content) {
    data.setData('text/plain', content.text);
  } else {
    data.items.add(
      new window.File([new window.TextEncoder().encode(content.imageBytes)], 'poster.png', {
        type: 'image/png',
      }),
    );
  }
  const into = target === undefined ? window : $.el(target)!;
  into.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
  );
};

// Both on today: a "+1" event on the week's last day sits in next week,
// which the editor shows when it focuses it, taking Standup off the grid.
const MAIL = [
  'Hi all,',
  'Standup | +0 | 09:00-09:30 | Room 4',
  'Planning | +0 | 14:00-15:00',
  'Thanks!',
].join('\n');

describe('Capture from a paste', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { model: 'fixture' });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  afterEach(async () => {
    // A failure above must not strand a dialog or an editor for the next test.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (
        !(await app.cdp.evaluate(
          ($) => $.has('[role="dialog"]') || $.has('[data-testid="editor"]'),
        ))
      ) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });

  it('opens the events in a pasted mail as drafts of one thread; a save writes the focused one and keeps the rest', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, { text: MAIL });
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 2);
    expect(await cdp.evaluate(captureState)).toBe('');
    await cdp.waitUntil(titleIs, TITLE, 'Standup');

    await cdp.clickButtonWithText('Save');
    // The next draft takes the form; the thread is down to it.
    await cdp.waitUntil(titleIs, TITLE, 'Planning');
    expect(await cdp.evaluate(position)).toBe('');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 1);
    await expect
      .poll(async () => {
        const events = await readEvents(app.userDataDir);
        return events.find((event) => event.title === 'Standup');
      })
      .toMatchObject({
        calendarId: 'cal-e2e',
        // The mail it was read from, saved with it.
        description: MAIL,
        isAllDay: false,
        location: 'Room 4',
      });
    const saved = (await readEvents(app.userDataDir)).find((event) => event.title === 'Standup')!;
    // `+0` in the fixture grammar is today in the app's zone: the local
    // date of the stored instant (its UTC date is yesterday's more than
    // nine hours ahead of UTC).
    expect(localIsoOf(saved.startUtc)).toBe(localIsoDaysAgo(0));
    // The other draft is unsaved: Cancel asks first.
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    expect((await readEvents(app.userDataDir)).some((event) => event.title === 'Planning')).toBe(
      false,
    );
    // On the grid, too, as a stored event now. Back to today first: the
    // second draft's day was revealed, which on a Sunday is next week.
    await cdp.clickButtonWithText('Today');
    await cdp.locate('[title^="Standup ·"]');
  });

  it('opens the events pasted over an unsaved event once that one is saved', async () => {
    const { cdp } = app;
    await cdp.clickTestId('new-event');
    await cdp.waitUntil(($) => $.has('[data-testid="editor"]'));
    await cdp.showEditorView('form');
    await cdp.evaluate(($, title: string) => $.setValue(title, 'Typed before'), TITLE);
    await cdp.evaluate(paste, { text: 'Checkup | +0 | 16:00-17:00' });
    // Read, and held: the editor asks about what was typed.
    await cdp.waitUntil(($) => $.has('[data-testid="discard-confirm"]'));
    expect(await cdp.evaluate(($, title: string) => $.value(title), TITLE)).toBe('Typed before');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(titleIs, TITLE, 'Checkup');
    await expect
      .poll(async () => (await readEvents(app.userDataDir)).map((event) => event.title))
      .toContain('Typed before');
    await cdp.discardEditor();
  });

  it('opens the editor directly for a single event, as a thread of one', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, { text: 'Dentist | +3 | 14:30' });
    await cdp.waitUntil(titleIs, TITLE, 'Dentist');
    expect(await cdp.evaluate(captureState)).toBe('');
    expect(await cdp.evaluate(position)).toBe('');
    await cdp.waitUntil(($) => $.count('[data-testid="draft-block"]') === 1);
    // A capture's draft is unsaved, untouched as it is: Cancel asks first.
    await cdp.clickButtonWithText('Cancel');
    await cdp.answerDiscard(true);
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    expect((await readEvents(app.userDataDir)).some((event) => event.title === 'Dentist')).toBe(
      false,
    );
  });

  it('opens a stretch of days as one all-day draft with its last day', async () => {
    const { cdp } = app;
    const field = ($: PageKit, label: string) => $.value(`input[aria-label="${label}"]`);
    await cdp.evaluate(paste, { text: 'Team offsite | +1..+3 | | Hotel Post\nSee you there' });
    await cdp.waitUntil(titleIs, TITLE, 'Team offsite');
    expect(await cdp.evaluate(position)).toBe('');
    expect(await cdp.evaluate(field, 'Date')).toBe(localIsoDaysAgo(-1));
    expect(await cdp.evaluate(field, 'End date')).toBe(localIsoDaysAgo(-3));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    // Stored as Google holds a span: its end is the day after the last.
    await expect
      .poll(async () => {
        const saved = (await readEvents(app.userDataDir)).find(
          (event) => event.title === 'Team offsite',
        );
        return saved === undefined
          ? undefined
          : {
              endDate: saved.endDate,
              isAllDay: saved.isAllDay,
              location: saved.location,
              startDate: saved.startDate,
            };
      })
      .toEqual({
        endDate: localIsoDaysAgo(-4),
        isAllDay: true,
        location: 'Hotel Post',
        startDate: localIsoDaysAgo(-1),
      });
  });

  it('reads a pasted image through text recognition', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, {
      imageBytes: 'Keynote | +2 | 10:00-11:00 | Hall A\nWorkshop | +2 | 13:00-16:00',
    });
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Keynote');
    // What text recognition read is the draft's notes.
    await cdp.waitUntil(
      notesAre,
      NOTES,
      'Keynote | +2 | 10:00-11:00 | Hall A\nWorkshop | +2 | 13:00-16:00',
    );
    await cdp.discardEditor();
  });

  it("keeps the pasted text as each draft's notes, there to change before a save", async () => {
    const { cdp } = app;
    // As a mail client copies it: Windows line ends, blank runs, a space at a line's end.
    await cdp.evaluate(paste, {
      text: 'Hello team, \r\n\r\n\r\n\r\nRetro | +0 | 10:00-11:00 | Room 7\r\nDemo | +0 | 15:00-16:00\r\n',
    });
    const tidied = 'Hello team,\n\nRetro | +0 | 10:00-11:00 | Room 7\nDemo | +0 | 15:00-16:00';
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Retro');
    // In the form's notes field from the start, and on the Assistant's card.
    await cdp.waitUntil(notesAre, NOTES, tidied);
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-notes"]').includes('Retro |'));
    await cdp.clickButtonWithText('Save');
    // The second draft holds the same text; here it is deleted by hand.
    await cdp.waitUntil(titleIs, TITLE, 'Demo');
    await cdp.waitUntil(notesAre, NOTES, tidied);
    await cdp.evaluate(($, notes: string) => $.setValue(notes, ''), NOTES);
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect
      .poll(async () => {
        const events = await readEvents(app.userDataDir);
        return ['Retro', 'Demo'].map(
          (title) => events.find((event) => event.title === title)?.description ?? null,
        );
      })
      .toEqual([tidied, null]);
  });

  it("keeps a long text to two lines on the Assistant's card", async () => {
    const { cdp } = app;
    const CARD_NOTES = '[data-testid="assistant-card-notes"]';
    await cdp.evaluate(paste, {
      text: [
        'Review | +0 | 10:00-11:00',
        ...Array.from({ length: 30 }, (_, index) => `Point ${index + 1} of the agenda, to prepare`),
      ].join('\n'),
    });
    await cdp.waitUntil(titleIs, TITLE, 'Review');
    await cdp.waitUntil(($, notes: string) => $.text(notes).includes('Point 30 of'), CARD_NOTES);
    const lines = await cdp.evaluate(($, notes: string) => {
      const line = $.el(notes)!;
      return (
        line.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(line).lineHeight)
      );
    }, CARD_NOTES);
    expect(lines).toBeGreaterThan(1.5);
    expect(lines).toBeLessThan(2.5);
    // A note said after it goes under the text, and the card of that step
    // reads the note: two lines from the text's start would never reach it.
    await cdp.say('note: bring the slides');
    await cdp.waitUntil(
      ($, notes: string) => $.all(notes).at(-1)?.textContent === '… bring the slides',
      CARD_NOTES,
    );
    await cdp.waitUntil(
      ($, notes: string) =>
        $.value(notes).endsWith('Point 30 of the agenda, to prepare\nbring the slides'),
      NOTES,
    );
    await cdp.discardEditor();
  });

  it('leaves a single-line paste to the ⌘K input and takes a multi-line one from it', async () => {
    const { cdp } = app;
    // CDP key events don't carry macOS meta reliably: dispatch ⌘K to the
    // app's own window listener.
    const commandK = () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    };
    const INPUT = '[data-testid="quick-add-input"]';
    await cdp.evaluate(commandK);
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), INPUT);
    // Escape leaves the field; ⌘K takes it back.
    await cdp.pressEscape();
    await cdp.waitUntil(($, input: string) => document.activeElement !== $.el(input), INPUT);
    await cdp.evaluate(commandK);
    await cdp.waitUntil(($, input: string) => document.activeElement === $.el(input), INPUT);
    // The new event's form is drawn as a draft of its own until a phrase makes one.
    await cdp.waitUntil(($) => $.has('[data-testid="draft-block"][data-draft="form"]'));
    await cdp.evaluate(paste, { text: 'Lunch | +1 | 12:00' }, INPUT);
    // Nothing happened: no capture, no draft but the form's, the field keeps focus.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await cdp.evaluate(captureState)).toBe('');
    expect(await cdp.evaluate(blocks)).toBe(1);
    expect(await cdp.evaluate(($) => $.has('[data-testid="draft-block"][data-draft="form"]'))).toBe(
      true,
    );
    expect(
      await cdp.evaluate(($, input: string) => document.activeElement === $.el(input), INPUT),
    ).toBe(true);

    await cdp.evaluate(paste, { text: MAIL }, INPUT);
    // The field handed the paste to capture, which reopened the editor on the thread.
    await cdp.waitUntil(($) => $.text('[data-testid="draft-position"]') === '1 of 2');
    await cdp.waitUntil(titleIs, TITLE, 'Standup');
    await cdp.discardEditor();
  });
});

describe('Capture before the Assistant’s model is here', () => {
  let app: App;
  // The model not asked for yet: a manifest nothing fetches unless
  // Download is pressed (not here), with a stand-in for llama-server,
  // which CI's build has none of.
  const manifest = JSON.stringify({
    bytes: 10,
    file: 'e2e.gguf',
    sha256: '0'.repeat(64),
    url: 'http://127.0.0.1:9/e2e.gguf',
    version: 'e2e-1',
  });
  beforeAll(async () => {
    app = await launchApp(seed, { assistantModel: { llamaServer: '/usr/bin/true', manifest } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it('shows the model’s notice with its download, opens no editor and writes nothing', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, { text: MAIL });
    await cdp.waitUntil(
      ($) => $.el('[data-capture-state]')?.dataset.captureState === 'unavailable',
    );
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-model-notice"]'));
    expect(await cdp.evaluate(($) => $.text('[data-testid="assistant-model-download"]'))).toBe(
      'Download (834 MB)',
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="editor"]'))).toBe(false);
    await cdp.clickButtonWithText('Close');
    await cdp.waitUntil(($) => !$.has('[role="dialog"]'));
    expect(await readEvents(app.userDataDir)).toEqual([]);
  });
});

describe('Capture’s notice once the model’s download lands', () => {
  let app: App;
  let server: Server;
  // A stand-in for the model: the download checks only its size and SHA-256.
  const file = Buffer.from('solunivo e2e model');
  beforeAll(async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-length': String(file.length) });
      response.end(file);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const manifest = JSON.stringify({
      bytes: file.length,
      file: 'e2e.gguf',
      sha256: createHash('sha256').update(file).digest('hex'),
      url: `http://127.0.0.1:${String(port)}/e2e.gguf`,
      version: 'e2e-1',
    });
    app = await launchApp(seed, { assistantModel: { llamaServer: '/usr/bin/true', manifest } });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
    server.close();
  });

  it('says the model is here and takes the paste it asks for, the download offered no more', async () => {
    // Review: the line said "not on this Mac" after the download had landed.
    const { cdp } = app;
    await cdp.evaluate(paste, { text: MAIL });
    await cdp.waitUntil(($) => $.has('[data-testid="assistant-model-download"]'));
    await cdp.clickTestId('assistant-model-download');
    await cdp.waitUntil(($) =>
      $.text('[data-testid="capture-model-lead"]').includes('on this Mac now'),
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="assistant-model-notice"]'))).toBe(false);
    // Review round 2: the line asks for the paste again, and the notice
    // takes it (the calendar's paste stood back behind any dialog). The
    // stand-in model answers nothing, so the read ends in its error.
    await cdp.evaluate(paste, { text: MAIL });
    await cdp.waitUntil(($) => {
      const state = $.el('[data-capture-state]')?.dataset.captureState;
      return state !== undefined && state !== 'unavailable';
    });
    await cdp.clickButtonWithText('Close');
    await cdp.waitUntil(($) => !$.has('[role="dialog"]'));
    expect(await readEvents(app.userDataDir)).toEqual([]);
  });
});
