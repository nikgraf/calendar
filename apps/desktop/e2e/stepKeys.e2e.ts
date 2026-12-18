import { Account, CalendarInfo, EventRecord, Temporal } from '@calendar/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, type Cdp, launchApp } from './harness.ts';
import type { PageKit } from './page.ts';

// ⌘Z and ⇧⌘Z go back and forward through the editor's steps, as the
// footer's arrows do, from either view — but a field typed into since it
// took the focus keeps them for that typing, until ⌘Z took it all back.
// The Edit menu's stock Undo and Redo hold the same keys,
// and on the Mac a key the page stopped never reaches the menu, so the
// spec watches whether the page stopped each one. The menu itself is not
// there under CDP: each ⌘Z carries the editing command the menu would
// run (`commands`), which the page runs only when it left the key alone.
// The model is the deterministic fixture (`Title | +N | HH:MM-HH:MM`, an
// empty part meaning "unchanged").
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
const at = (hour: number): number =>
  today.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour), timeZone: TZ }).toInstant()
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
      colorHex: '#16a34a',
      id: 'cal-e2e',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Personal',
      timeZone: TZ,
    }),
  ],
  events: [
    // A single stored event: an update cannot give it a rule, so "repeat weekly" is refused.
    EventRecord.make({
      accountId: 'acc-e2e',
      calendarId: 'cal-e2e',
      endUtc: at(16),
      etag: '"1"',
      id: 'evt-review',
      isAllDay: false,
      startTimeZone: TZ,
      startUtc: at(15),
      status: 'confirmed',
      syncedAt: 1,
      syncStatus: 'synced',
      title: 'Design review',
      updatedAt: 1,
    }),
  ],
};

// CDP key events don't carry macOS meta reliably: dispatch ⌘N to the app's own window listener.
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};
const INPUT = '[data-testid="quick-add-input"]';
const TITLE = 'input[placeholder="Title"]';
const START = 'input[aria-label="Start time"]';
const stepPosition = ($: PageKit) => $.text('[data-testid="step-position"]');
const cardTime = ($: PageKit) => $.text('[data-testid="assistant-card-time"]');
const previewing = ($: PageKit) => $.has('[data-testid="step-preview"]');
const valueOf = ($: PageKit, selector: string) => $.el<HTMLInputElement>(selector)?.value ?? null;
const valueIs = ($: PageKit, selector: string, value: string | null) =>
  $.el<HTMLInputElement>(selector)?.value === value;
const locked = ($: PageKit, selector: string) => $.el(selector)?.matches(':disabled') === true;
const saveIsOff = ($: PageKit) => $.button('Save')?.disabled === true;
const focus = ($: PageKit, selector: string) => $.el(selector)!.focus();
const focused = ($: PageKit, selector: string) => document.activeElement === $.el(selector);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page's window as the key watch keeps it: every Z pressed since the watch began. */
type Watched = typeof window & { __keys?: Array<KeyboardEvent> };
/**
 * Watches ⌘Z and ⇧⌘Z from now on (one listener for the app's life, the
 * list new per call). It keeps each key's event, and `stopped` reads
 * whether the page stopped it once its dispatch is over, every listener
 * heard, the editor's included, whichever was added first. No timer: a
 * window at the back may run one late.
 */
const watchKeys = () => {
  const watched = window as Watched;
  if (watched.__keys === undefined) {
    window.addEventListener('keydown', (key) => {
      if (key.key.toLowerCase() === 'z') {
        watched.__keys?.push(key);
      }
    });
  }
  watched.__keys = [];
};
const stopped = () => ((window as Watched).__keys ?? []).map((key) => key.defaultPrevented);

/** Backspace, as the key, to whatever has the focus, with the editing command it runs. */
const pressBackspace = async (cdp: Cdp) => {
  await cdp.send('Input.dispatchKeyEvent', {
    code: 'Backspace',
    commands: ['deleteBackward'],
    key: 'Backspace',
    type: 'rawKeyDown',
    windowsVirtualKeyCode: 8,
  });
  await cdp.send('Input.dispatchKeyEvent', {
    code: 'Backspace',
    key: 'Backspace',
    type: 'keyUp',
    windowsVirtualKeyCode: 8,
  });
};

/**
 * ⌘Z, or ⇧⌘Z, as the key, to whatever has the focus, carrying the
 * command the Edit menu's Undo or Redo would run.
 */
const pressUndo = async (cdp: Cdp, redo = false) => {
  await cdp.send('Input.dispatchKeyEvent', {
    code: 'KeyZ',
    commands: [redo ? 'redo' : 'undo'],
    key: 'z',
    modifiers: redo ? 4 | 8 : 4,
    type: 'rawKeyDown',
    windowsVirtualKeyCode: 90,
  });
  await cdp.send('Input.dispatchKeyEvent', {
    code: 'KeyZ',
    key: 'z',
    modifiers: redo ? 4 | 8 : 4,
    type: 'keyUp',
    windowsVirtualKeyCode: 90,
  });
};

describe('⌘Z and ⇧⌘Z through the editor’s steps', () => {
  let app: App;
  beforeAll(async () => {
    app = await launchApp(seed, { env: { TZ }, model: 'fixture' });
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });
  beforeEach(async () => {
    // An earlier test's `+1` moved the view on.
    await app.cdp.clickTestId('today');
  }, 20_000);
  afterEach(async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await app.cdp.evaluate(($) => $.has('[data-testid="editor"]')))) {
        return;
      }
      await app.cdp.escapeOrDiscard();
      await sleep(150);
    }
  });

  /** A new event from two phrases: Version 2 on show, at 12:30. */
  const twoSteps = async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.say('Lunch with Sarah | +1 | 13:00-14:00');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    await cdp.say('| | 12:30-13:30');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    await cdp.evaluate(watchKeys);
  };

  it('steps from the Assistant’s field once its phrase is sent, and leaves words typed there to the field’s own undo', async () => {
    const { cdp } = app;
    await twoSteps();
    expect(await cdp.evaluate(cardTime)).toContain('12:30');
    // The field keeps the focus after a phrase, empty: nothing typed to undo.
    expect(await cdp.evaluate(focused, INPUT)).toBe(true);

    // ⌘Z: one step back, as the footer's arrow and the card's Undo go.
    await pressUndo(cdp);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 2');
    expect(await cdp.evaluate(previewing)).toBe(true);
    expect(await cdp.evaluate(cardTime)).toContain('13:00');
    await pressUndo(cdp);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === 'Start');
    // Nothing before the start: the key does nothing, and goes no further.
    await pressUndo(cdp);
    await sleep(300);
    expect(await cdp.evaluate(stepPosition)).toBe('Start');

    // ⇧⌘Z: forward again, to the newest, and no further.
    await pressUndo(cdp, true);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 2');
    await pressUndo(cdp, true);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    expect(await cdp.evaluate(previewing)).toBe(false);
    expect(await cdp.evaluate(cardTime)).toContain('12:30');
    await pressUndo(cdp, true);
    await sleep(300);
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    // Every one of them was the editor's: none reached the Edit menu.
    expect(await cdp.evaluate(stopped)).toEqual([true, true, true, true, true, true]);

    // Words typed into the field: ⌘Z and ⇧⌘Z are the field's, through
    // the menu, and undo and redo the typing; the steps stay.
    await cdp.type(INPUT, 'at 3');
    await cdp.waitUntil(valueIs, INPUT, 'at 3');
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, INPUT, '');
    await pressUndo(cdp, true);
    await cdp.waitUntil(valueIs, INPUT, 'at 3');
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, INPUT, '');
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    expect((await cdp.evaluate(stopped)).slice(-3)).toEqual([false, false, false]);
    // Typed again, selected and deleted by hand: empty as the typing
    // began, but the deletion is the field's to undo, and then the typing.
    await cdp.type(INPUT, 'at 3');
    await cdp.waitUntil(valueIs, INPUT, 'at 3');
    await cdp.evaluate(($, field: string) => $.el<HTMLInputElement>(field)!.select(), INPUT);
    await pressBackspace(cdp);
    await cdp.waitUntil(valueIs, INPUT, '');
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, INPUT, 'at 3');
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, INPUT, '');
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    expect((await cdp.evaluate(stopped)).slice(-2)).toEqual([false, false]);
    // Its typing all taken back, the field hands ⌘Z to the steps.
    await pressUndo(cdp);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 2');
    expect((await cdp.evaluate(stopped)).at(-1)).toBe(true);
  });

  it('steps from the Form but from a field typed in: the older step locks the form until ⇧⌘Z brings the newest back', async () => {
    const { cdp } = app;
    await twoSteps();
    await cdp.showEditorView('form');

    // The title holds words the phrase put there, none typed: ⌘Z steps from it.
    await cdp.evaluate(focus, TITLE);
    expect(await cdp.evaluate(valueOf, TITLE)).toBe('Lunch with Sarah');
    await pressUndo(cdp);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 2');
    // The older step is looked at, not edited.
    await cdp.waitUntil(valueIs, START, '13:00');
    expect(await cdp.evaluate(locked, TITLE)).toBe(true);
    expect(await cdp.evaluate(saveIsOff)).toBe(true);

    // From nowhere in particular (the title it was in is locked now): forward again.
    await cdp.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await pressUndo(cdp, true);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    await cdp.waitUntil(valueIs, START, '12:30');
    expect(await cdp.evaluate(locked, TITLE)).toBe(false);
    expect(await cdp.evaluate(saveIsOff)).toBe(false);

    // Typed into, the title keeps both keys for its typing, until ⌘Z took it all back.
    await cdp.type(TITLE, ' at noon');
    await cdp.waitUntil(
      ($, title: string) => $.el<HTMLInputElement>(title)?.value.includes('at noon') === true,
      TITLE,
    );
    const typed = await cdp.evaluate(valueOf, TITLE);
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, TITLE, 'Lunch with Sarah');
    await pressUndo(cdp, true);
    await cdp.waitUntil(valueIs, TITLE, typed);
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, TITLE, 'Lunch with Sarah');
    expect(await cdp.evaluate(previewing)).toBe(false);
    await pressUndo(cdp);
    await cdp.waitUntil(previewing);
    expect(await cdp.evaluate(stopped)).toEqual([true, true, false, false, false, true]);

    // A time field takes no typing of its own: the keys step from it.
    await cdp.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await pressUndo(cdp, true);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    await cdp.evaluate(focus, START);
    await pressUndo(cdp);
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 2');
    expect((await cdp.evaluate(stopped)).at(-1)).toBe(true);
  });
  it('steps from the Assistant’s field after a key that deleted nothing, and after a phrase it refused', async () => {
    const { cdp } = app;
    await cdp.openEditor('[title^="Design review"]');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Design review');
    await cdp.say('| | 10:00-11:00');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    await cdp.evaluate(watchKeys);

    // Backspace in the emptied field deletes nothing: nothing typed, so
    // ⇧⌘Z stays the editor's, at the newest step, and the menu's Redo
    // never brings back typing from elsewhere.
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('');
    await pressBackspace(cdp);
    await pressUndo(cdp, true);
    await sleep(300);
    expect(await cdp.evaluate(stopped)).toEqual([true]);
    expect(await cdp.evaluate(stepPosition)).toBe('1 of 1');

    // Refused, the phrase's words come back into the field, put there by
    // the app as it was read: nothing typed is left for the field's undo.
    await cdp.say('repeat weekly');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'How this event repeats can’t be changed here.',
    );
    expect(await cdp.evaluate(valueOf, INPUT)).toBe('repeat weekly');
    await pressUndo(cdp);
    await cdp.waitUntil(previewing);
    expect((await cdp.evaluate(stopped)).at(-1)).toBe(true);
  });
  it('leaves the keys to the Edit menu in an editor with no steps: a new event made in the Form', async () => {
    const { cdp } = app;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.showEditorView('form');
    await cdp.evaluate(watchKeys);
    // Nothing said: edits by hand make no steps.
    await cdp.type(TITLE, 'Standup');
    await cdp.waitUntil(valueIs, TITLE, 'Standup');
    expect(await cdp.evaluate(($) => $.has('[data-testid="step-control"]'))).toBe(false);
    // Away to another field and back: the title's typing is not the
    // field's own any more, but there are no steps to take the keys.
    await cdp.evaluate(focus, START);
    await cdp.evaluate(focus, TITLE);
    await pressUndo(cdp);
    await cdp.waitUntil(valueIs, TITLE, '');
    await pressUndo(cdp, true);
    await cdp.waitUntil(valueIs, TITLE, 'Standup');
    expect(await cdp.evaluate(stopped)).toEqual([false, false]);
  });
});
