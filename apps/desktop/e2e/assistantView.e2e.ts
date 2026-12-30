import {
  Account,
  Attendee,
  CalendarInfo,
  EventRecord,
  EventReminders,
  GoogleContact,
  ReminderOverride,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readEvents, readPendingOps, readTasks } from './harness.ts';
import type { PageKit } from './page.ts';

// The editor's two views of one draft. Assistant is a conversation: what
// was said, and the item as a card with what the step changed marked;
// Form is the fields. Under both, one history of steps — a phrase, an
// edit by hand, a choice picked — which the footer goes back and forward
// through: an older step is looked at (the form locked, Save off) until
// "Use this" keeps it and lets the later ones go. A saved item's steps
// start from "As saved", and Save sends only what differs from it. The
// model is the deterministic fixture (`Title | +N | HH:MM-HH:MM | Place`,
// an empty part meaning "unchanged", `invite …` at the end), the places
// come from the geo fixture, and the device zone is pinned so the seeded
// hours are the ones the form shows on every host.
const TZ = 'Europe/Vienna';
const today = Temporal.Now.plainDateISO(TZ);
const at = (hour: number, minute = 0, day = today): number =>
  day.toZonedDateTime({ plainTime: new Temporal.PlainTime(hour, minute), timeZone: TZ }).toInstant()
    .epochMilliseconds;

const stored = (
  id: string,
  title: string,
  startUtc: number,
  endUtc: number,
  extra: Partial<EventRecord> = {},
) =>
  EventRecord.make({
    accountId: 'acc-e2e',
    calendarId: 'cal-e2e',
    endUtc,
    etag: '"1"',
    id,
    isAllDay: false,
    startTimeZone: TZ,
    startUtc,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'synced',
    title,
    updatedAt: 1,
    ...extra,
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
      tasksEnabled: true,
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
  contacts: [
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Sarah Keller',
      email: 'sarah@example.com',
      isOther: false,
      resourceName: 'people/c1',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Tom Brandt',
      email: 'tom.brandt@example.com',
      isOther: false,
      resourceName: 'people/c2',
    }),
    GoogleContact.make({
      accountId: 'acc-e2e',
      displayName: 'Tom Weiss',
      email: 'tom.weiss@example.com',
      isOther: true,
      resourceName: 'otherContacts/o1',
    }),
  ],
  events: [
    // A stored event with everything a careless Save would re-send: its
    // own notification, a guest list, a place and notes.
    stored('evt-review', 'Design review', at(15), at(16), {
      attendees: [
        Attendee.make({ email: 'e2e@example.com', isOrganizer: true, responseStatus: 'accepted' }),
        Attendee.make({ email: 'bob@example.com', responseStatus: 'needsAction' }),
      ],
      description: 'Bring the slides',
      location: 'Room 4',
      reminders: EventReminders.make({
        overrides: [ReminderOverride.make({ method: 'popup', minutes: 45 })],
        useDefault: false,
      }),
    }),
    // A series, opened at one occurrence.
    stored(
      'evt-daily',
      'Daily sync',
      at(9, 0, today.subtract({ days: 2 })),
      at(9, 30, today.subtract({ days: 2 })),
      {
        recurrence: ['RRULE:FREQ=DAILY;COUNT=14'],
      },
    ),
  ],
  taskLists: [
    TaskListInfo.make({
      accountId: 'acc-e2e',
      id: 'list-e2e',
      isVisible: true,
      provider: 'google',
      title: 'My Tasks',
    }),
  ],
  tasks: [
    // No due day (an inbox to-do): drawn on today until it is done.
    TaskRecord.make({
      accountId: 'acc-e2e',
      id: 'task-loose',
      listId: 'list-e2e',
      provider: 'google',
      status: 'needsAction',
      title: 'Loose end',
      updatedAt: 1,
    }),
  ],
};
const geo = {
  fixture: {
    places: [
      {
        lat: 48.209,
        lng: 16.375,
        name: 'Figlmüller',
        subtitle: 'Wollzeile 5, 1010 Wien',
        title: 'Figlmüller',
      },
      {
        lat: 48.212,
        lng: 16.379,
        name: 'Figlmüller',
        subtitle: 'Bäckerstraße 6, 1010 Wien',
        title: 'Figlmüller Bäckerstrasse',
      },
    ],
  },
};

// CDP key events don't carry macOS meta reliably: dispatch ⌘N to the app's own window listener.
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};
const TITLE = 'input[placeholder="Title"]';
const START = 'input[aria-label="Start time"]';
const exists = ($: PageKit, testId: string) => $.has(`[data-testid="${testId}"]`);
const textOf = ($: PageKit, testId: string) => $.text(`[data-testid="${testId}"]`);
const headingIs = ($: PageKit, text: string) => $.text('[data-testid="editor-title"]') === text;
const view = ($: PageKit) => $.el('[data-testid="editor"]')?.dataset.view;
const card = ($: PageKit, part: string) => $.text(`[data-testid="assistant-card-${part}"]`);
const changed = ($: PageKit) => $.text('[data-testid="assistant-changed"]');
const stepPosition = ($: PageKit) => $.text('[data-testid="step-position"]');
const said = ($: PageKit) => $.count('[data-testid="assistant-said"]');
const versions = ($: PageKit) => $.count('[data-testid="assistant-version"]');
const valueOf = ($: PageKit, selector: string) => $.value(selector);
const marked = ($: PageKit, selector: string) => $.el(selector)?.dataset.marked === '';
const locked = ($: PageKit, title: string) => $.el(title)?.matches(':disabled') === true;
const saveIsOff = ($: PageKit) => $.button('Save')?.disabled === true;
const guests = ($: PageKit) =>
  $.all('[data-invitee]').map((chip) => chip.getAttribute('data-invitee'));
// On the grid: the draft's hatched block, and the outline where a step moved it from.
const blockAt = ($: PageKit, start: string) =>
  $.has(`[data-testid="draft-block"][data-draft-start="${start}"]`);
const wasAt = ($: PageKit, start: string) =>
  $.has(`[data-testid="draft-was"][data-draft-start="${start}"]`);
const traces = ($: PageKit) => $.count('[data-testid="draft-was"]');
/** A stored event's block on the grid, by what it says: its title and start. */
const blockTitle = ($: PageKit, id: string) =>
  $.el(`[data-testid="timed-event-${id}"]`)?.getAttribute('title') ?? null;
/** A stored to-do's chip in the all-day lane, by where it stands: its day's column. */
/**
 * The day a to-do's lane chip stands on, counted from today's header in
 * day columns: the week widens as the panel slides shut, so its pixels
 * move while its day does not.
 */
const chipDay = ($: PageKit, id: string) => {
  const chip = $.el(`[data-testid="all-day-task-${id}"]`)?.getBoundingClientRect();
  const today = $.el('[data-testid="today-header"]')!.getBoundingClientRect();
  return chip === undefined ? null : Math.round((chip.left - today.left) / today.width);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The top of the title a pane's switch is anchored on (`data-switch-anchor`). */
const topOf = ($: PageKit, pane: string) =>
  $.el(`[data-testid="${pane}"] [data-switch-anchor]`)!.getBoundingClientRect().top;
/** The page's window as the switch watch keeps it: what each switch did, as it started. */
type Watched = typeof window & {
  __switches: Array<{
    clipped: boolean;
    leaving: Array<string | undefined>;
    start: string | null;
    switching: boolean;
  }>;
};

describe('The editor’s Assistant and Form views', () => {
  let app: App | undefined;
  beforeEach(async () => {
    // A failed attempt may already have saved an event or dated a task.
    // Give every test and retry its own seeded profile, at CI's width.
    app = await launchApp(seed, {
      env: { TZ },
      geo,
      model: 'fixture',
      window: { height: 768, width: 1024 },
    });
  }, 60_000);
  afterEach(async (context) => {
    const attempt = app;
    app = undefined;
    let captureTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (attempt && context.task.result?.state === 'fail') {
        // Leave time to stop Electron even when its renderer cannot answer CDP.
        await Promise.race([
          attempt.dump(`retry-${String(context.task.result.retryCount ?? 0)}-${context.task.name}`),
          new Promise<void>((resolve) => {
            captureTimer = setTimeout(resolve, 2000);
          }),
        ]);
      }
    } finally {
      clearTimeout(captureTimer);
      await attempt?.stop();
    }
  });

  /** The updates queued for one stored event. */
  const updatesOf = async (eventId: string) =>
    (await readPendingOps(app!.userDataDir)).filter(
      (op) => op.kind === 'update' && op.eventId === eventId,
    );

  it('answers each phrase with the item as a card, marks what changed and asks what it must; steps back through it all, and saves the step kept with "Use this"', async () => {
    const { cdp } = app!;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    // A new item opens on the Assistant, its field ready; nothing to step through yet.
    expect(await cdp.evaluate(view)).toBe('assistant');
    await cdp.waitUntil(($) => document.activeElement === $.el('[data-testid="quick-add-input"]'));
    expect(await cdp.evaluate(exists, 'step-control')).toBe(false);

    await cdp.say('Lunch with Sarah | +1 | 13:00-14:00 | Figlmüller | invite Sarah Keller');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="assistant-card-title"]') === 'Lunch with Sarah',
    );
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await cdp.evaluate(card, 'time')).toBe('13:00–14:00');
    expect(await cdp.evaluate(card, 'location')).toBe('Figlmüller, Wollzeile 5, 1010 Wien');
    expect(await cdp.evaluate(card, 'guests')).toBe('Sarah Keller (sarah@example.com)');
    // The step made the item: all of it is new, nothing "changed" — and
    // on the grid a block, with nowhere it was before.
    expect(await cdp.evaluate(changed)).toBe('');
    await cdp.waitUntil(blockAt, '13:00');
    expect(await cdp.evaluate(traces)).toBe(0);

    // A change: the hours marked, the ones before struck through after
    // them — and a question, since two contacts are called Tom.
    await cdp.say('| | 12:30-13:30 | | invite Tom');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    expect(await cdp.evaluate(card, 'time')).toBe('12:30–13:3013:00–14:00');
    expect(await cdp.evaluate(changed)).toBe('Changed: time');
    // The grid: the block where it is now, a dashed outline where it was.
    await cdp.waitUntil(blockAt, '12:30');
    await cdp.waitUntil(wasAt, '13:00');
    // Two questions, asked one at a time: the place the first phrase left
    // open (two Figlmüllers), then which Tom.
    await cdp.waitUntil(
      ($) => $.text('[data-testid="draft-question-count"]') === 'Question 1 of 2',
    );
    expect(await cdp.evaluate(textOf, 'draft-question')).toContain('Which place for “Figlmüller”?');
    // One phrase is one step: the form taking the draft in adds none.
    await sleep(500);
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    expect(await cdp.evaluate(said)).toBe(2);
    expect(await cdp.evaluate(versions)).toBe(1);
    // Skipped, the place stays as taken, and the next question is up.
    await cdp.clickTestId('draft-question-skip');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="draft-question-count"]') === 'Question 2 of 2',
    );
    expect(await cdp.evaluate(textOf, 'draft-invitee-choice-0')).toContain('Which Tom?');
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');

    // The answer is a step of its own: the guest who joined is the one marked.
    await cdp.clickTestId('draft-invitee-pick-0-0');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '3 of 3');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="assistant-card-guests"]') ===
        'Sarah Keller (sarah@example.com), Tom Brandt (tom.brandt@example.com)',
    );
    expect(await cdp.evaluate(changed)).toBe('Changed: guests');
    // Nothing left to ask.
    expect(await cdp.evaluate(exists, 'draft-question')).toBe(false);
    // This step moved nothing: the outline is the step's, and goes with it.
    await cdp.waitUntil(($) => $.count('[data-testid="draft-was"]') === 0);

    // The form: the same draft, the same step's mark.
    await cdp.clickTestId('assistant-edit');
    await cdp.waitUntil(($) => $.el('[data-testid="editor"]')?.dataset.view === 'form');
    expect(await cdp.evaluate(valueOf, TITLE)).toBe('Lunch with Sarah');
    expect(await cdp.evaluate(valueOf, START)).toBe('12:30');
    expect(await cdp.evaluate(guests)).toEqual(['sarah@example.com', 'tom.brandt@example.com']);
    expect(await cdp.evaluate(marked, '[data-testid="event-invitees"]')).toBe(true);
    expect(await cdp.evaluate(marked, START)).toBe(false);

    // Three steps, the form on show, free to edit.
    expect(await cdp.evaluate(stepPosition)).toBe('3 of 3');
    expect(await cdp.evaluate(locked, TITLE)).toBe(false);

    // One back: before Tom was picked. Looked at, not edited.
    await cdp.clickTestId('step-back');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 3');
    await cdp.waitUntil(exists, 'step-preview');
    expect(await cdp.evaluate(textOf, 'step-name')).toBe('“| | 12:30-13:30 | | invite Tom”');
    expect(await cdp.evaluate(guests)).toEqual(['sarah@example.com']);
    expect(await cdp.evaluate(locked, TITLE)).toBe(true);
    expect(await cdp.evaluate(saveIsOff)).toBe(true);
    // What that step changed is what is marked now, on the grid too.
    await cdp.waitUntil(wasAt, '13:00');
    expect(await cdp.evaluate(marked, START)).toBe(true);
    expect(await cdp.evaluate(marked, '[data-testid="event-invitees"]')).toBe(false);

    // Further back, and forward again: nothing is lost by looking.
    await cdp.clickTestId('step-back');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 3');
    expect(await cdp.evaluate(valueOf, START)).toBe('13:00');
    await cdp.clickTestId('step-forward');
    await cdp.clickTestId('step-forward');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '3 of 3');
    await cdp.waitUntil(($) => !$.has('[data-testid="step-preview"]'));
    expect(await cdp.evaluate(locked, TITLE)).toBe(false);
    expect(await cdp.evaluate(saveIsOff)).toBe(false);
    expect(await cdp.evaluate(guests)).toEqual(['sarah@example.com', 'tom.brandt@example.com']);

    // The conversation shows the same: Restore on a row puts that version
    // on show, the later ones dimmed, the field and the microphone off.
    await cdp.showEditorView('assistant');
    await cdp.clickTestId('assistant-restore');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 3');
    expect(await cdp.evaluate(card, 'time')).toBe('13:00–14:00');
    expect(
      await cdp.evaluate(
        ($) => $.el<HTMLInputElement>('[data-testid="quick-add-input"]')!.disabled,
      ),
    ).toBe(true);
    await cdp.clickTestId('step-forward');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 3');

    // "Use this": the step is kept, the pick after it gone — and asked
    // again, still the second of the two.
    await cdp.clickTestId('step-use');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="draft-question-count"]') === 'Question 2 of 2',
    );
    expect(await cdp.evaluate(textOf, 'draft-invitee-choice-0')).toContain('Which Tom?');
    expect(await cdp.evaluate(exists, 'step-preview')).toBe(false);
    expect(await cdp.evaluate(card, 'guests')).toBe('Sarah Keller (sarah@example.com)');

    // Save writes what is shown: 12:30, Sarah alone.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const tomorrow = today.add({ days: 1 });
    await expect
      .poll(async () => {
        const lunch = (await readEvents(app!.userDataDir)).find(
          (event) => event.title === 'Lunch with Sarah',
        );
        return lunch
          ? {
              attendees: lunch.attendees?.map((attendee) => attendee.email),
              location: lunch.location,
              startUtc: lunch.startUtc,
            }
          : undefined;
      })
      .toEqual({
        attendees: ['sarah@example.com'],
        location: 'Figlmüller, Wollzeile 5, 1010 Wien',
        startUtc: at(12, 30, tomorrow),
      });
  });

  it('raises the form out of the card and folds it back, the pane leaving out of reach until it ends', async () => {
    const { cdp } = app!;
    // What each switch did, read as it starts: the form pane's first frame.
    const watch = () => {
      (window as Watched).__switches = [];
      const editor = document.querySelector('[data-testid="editor"]')!;
      new MutationObserver(() => {
        const [first] = document
          .querySelector('[data-testid="editor-form"]')!
          .getAnimations()
          .map((animation) => (animation.effect as KeyframeEffect).getKeyframes()[0]);
        const frame = document.querySelector('[data-testid="editor-form"]')!.parentElement!;
        (window as Watched).__switches.push({
          clipped: getComputedStyle(frame).overflowY === 'hidden',
          leaving: [...document.querySelectorAll<HTMLElement>('[inert]')].map(
            (pane) => pane.dataset.testid,
          ),
          start: (first?.transform as string | undefined) ?? null,
          switching: editor.hasAttribute('data-switching'),
        });
      }).observe(editor, { attributeFilter: ['data-switching'], attributes: true });
    };
    const switches = () => (window as Watched).__switches;
    const settled = ($: PageKit) => !$.el('[data-testid="editor"]')!.hasAttribute('data-switching');

    try {
      // The machine's own setting may ask for reduced motion (CI's macOS
      // runner does): the motion is asked for here, as in flows.e2e.ts.
      await cdp.reducedMotion('no-preference');
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      await cdp.say('Coffee | +1 | 10:00-11:00');
      await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Coffee');
      await cdp.evaluate(watch);
      const cardTop = await cdp.evaluate(topOf, 'editor-assistant');

      // To the form: its title starts on the card's, well below its own
      // place, and the conversation stays drawn under it, out of reach,
      // until the motion ends; the form rides inside the panes' frame,
      // never over the footer.
      await cdp.clickTestId('editor-view-form');
      await cdp.waitUntil(settled);
      const [start, end] = await cdp.evaluate(switches);
      expect(start).toMatchObject({
        clipped: true,
        leaving: ['editor-assistant'],
        switching: true,
      });
      const offset = Number(/translateY\((-?[\d.]+)px\)/.exec(start?.start ?? '')?.[1]);
      expect(end).toMatchObject({ clipped: false, leaving: [], switching: false });
      // Its first frame put the form's title on the card's.
      const formTop = await cdp.evaluate(topOf, 'editor-form');
      expect(cardTop).toBeGreaterThan(formTop);
      expect(Math.abs(offset - (cardTop - formTop))).toBeLessThan(1);
      expect(await cdp.evaluate(view)).toBe('form');
      expect(
        await cdp.evaluate(
          ($) =>
            $.has('[data-testid="editor-assistant"]') &&
            $.el('[data-testid="editor-assistant"]')!.classList.contains('hidden'),
        ),
      ).toBe(true);

      // Back: the form leaves, out of reach, folding down.
      await cdp.evaluate(() => {
        (window as Watched).__switches = [];
      });
      await cdp.clickTestId('editor-view-assistant');
      await cdp.waitUntil(settled);
      expect((await cdp.evaluate(switches))[0]?.leaving).toEqual(['editor-form']);
      expect(await cdp.evaluate(view)).toBe('assistant');

      // Under Reduce Motion nothing moves: a crossfade.
      await cdp.reducedMotion('reduce');
      await cdp.evaluate(() => {
        (window as Watched).__switches = [];
      });
      await cdp.clickTestId('editor-view-form');
      await cdp.waitUntil(settled);
      expect((await cdp.evaluate(switches))[0]?.start).toBe('translateY(0px)');
    } finally {
      // Release the media override before this attempt's app is closed.
      await cdp.reducedMotion();
    }
  });

  it('turned round mid-way, the switch goes on from where it is and never shows both views in full', async () => {
    const { cdp } = app!;
    // One switch in one task, the panes' own animations as the clock: to
    // the form, `at` ms in back to the Assistant, then to the motion's end.
    // Read there before React hides the form: what that frame would draw.
    const turnedAt = async (_: PageKit, at: number) => {
      const click = async (view: string) => {
        document.querySelector<HTMLButtonElement>(`[data-testid="editor-view-${view}"]`)!.click();
        // React renders a click in a microtask.
        await Promise.resolve();
      };
      const panes = ['editor-assistant', 'editor-form'].map((id) =>
        document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!,
      );
      const opacities = () => panes.map((pane) => Number(getComputedStyle(pane).opacity));
      await click('form');
      const motions = panes.flatMap((pane) => pane.getAnimations());
      for (const motion of motions) {
        motion.currentTime = at;
      }
      const before = opacities();
      await click('assistant');
      const turned = opacities();
      for (const motion of motions) {
        motion.finish();
      }
      return { before, end: opacities(), motions: motions.length, turned };
    };
    const settled = ($: PageKit) => !$.el('[data-testid="editor"]')!.hasAttribute('data-switching');

    try {
      await cdp.reducedMotion('no-preference');
      await cdp.evaluate(commandN);
      await cdp.waitUntil(headingIs, 'New event');
      // Half-way, and before the first frame of the motion.
      for (const at of [140, 0]) {
        const seen = await cdp.evaluate(turnedAt, at);
        expect(seen.motions).toBe(2);
        expect(seen.turned).toEqual(seen.before);
        expect(seen.end).toEqual([1, 0]);
        await cdp.waitUntil(settled);
        expect(await cdp.evaluate(view)).toBe('assistant');
      }
    } finally {
      await cdp.reducedMotion();
    }
  });

  it('says in the Assistant why a save did nothing; in the form the form says it', async () => {
    const { cdp } = app!;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    expect(await cdp.evaluate(view)).toBe('assistant');
    // Nothing said yet: there is no title to save. The form that would say
    // so is behind the Assistant, so the footer does.
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(
      ($) => $.text('[data-testid="editor-error"]') === 'A title and calendar are required.',
    );
    expect(await cdp.evaluate(exists, 'editor')).toBe(true);
    await cdp.showEditorView('form');
    expect(await cdp.evaluate(exists, 'editor-error')).toBe(false);
    expect(
      await cdp.evaluate(($) =>
        $.el('[data-testid="editor-form"]')!.textContent.includes(
          'A title and calendar are required.',
        ),
      ),
    ).toBe(true);
    // The draft is unsaved: leaving asks first.
    await cdp.discardEditor();
  });

  it('counts an edit by hand as a step, further typing in the same field as the same one', async () => {
    const { cdp } = app!;
    await cdp.evaluate(commandN);
    await cdp.waitUntil(headingIs, 'New event');
    await cdp.say('Call | +1 | 10:00-10:30');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');

    await cdp.showEditorView('form');
    await cdp.type(TITLE, ' the bank');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 2');
    await cdp.type(TITLE, ' today');
    await sleep(400);
    expect(await cdp.evaluate(stepPosition)).toBe('2 of 2');
    // Another field is another step.
    await cdp.type('[data-testid="editor-notes"]', 'IBAN ready');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '3 of 3');

    // Back over the notes: the title as typed stays, the notes are gone — and named.
    await cdp.clickTestId('step-back');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '2 of 3');
    expect(await cdp.evaluate(valueOf, '[data-testid="editor-notes"]')).toBe('');
    expect(await cdp.evaluate(valueOf, TITLE)).toContain('the bank');
    expect(await cdp.evaluate(textOf, 'step-preview')).toContain('By hand');
    expect(await cdp.evaluate(textOf, 'step-name')).toBe('Title');
    // The conversation lists the edits among its versions.
    await cdp.showEditorView('assistant');
    expect(await cdp.evaluate(said)).toBe(1);
    expect(
      await cdp.evaluate(($) => $.all('[data-testid="assistant-version"]').at(-1)!.textContent),
    ).toContain('by hand');
    await cdp.discardEditor();
  });

  it('changes a saved event by phrase and sends only what differs; back at "As saved", Save sends nothing', async () => {
    const { cdp } = app!;
    await cdp.openEditor('[title^="Design review"]');
    // A saved item opens on its form, with the Assistant a tab away.
    expect(await cdp.evaluate(view)).toBe('form');
    await cdp.showEditorView('assistant');
    // Its thread starts as the item itself.
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Design review');
    expect(await cdp.evaluate(textOf, 'assistant-card')).toContain('As saved');
    expect(await cdp.evaluate(card, 'time')).toBe('15:00–16:00');
    expect(await cdp.evaluate(exists, 'step-control')).toBe(false);

    await cdp.say('| | 16:00-17:00');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await cdp.evaluate(card, 'time')).toBe('16:00–17:0015:00–16:00');
    expect(await cdp.evaluate(changed)).toBe('Changed: time');
    // "As saved" is the row to go back to.
    expect(await cdp.evaluate(textOf, 'assistant-version')).toContain('As saved');
    // On the grid the draft is where it would go; the event's own block
    // shows where it was, so no outline is drawn over it.
    await cdp.waitUntil(blockAt, '16:00');
    expect(await cdp.evaluate(traces)).toBe(0);

    // The editor goes once the grid holds the write: from the moment it is
    // gone the event stands where it was saved, never a frame back where it
    // was without its draft (CI's runner was slow enough for the next
    // click to land on that empty slot and open a new event's form).
    const asSaved = await cdp.evaluate(blockTitle, 'evt-review');
    const atClose = await cdp.noteWhen(
      ($, _id: string) => !$.has('[data-testid="editor"]'),
      blockTitle,
      'evt-review',
    );
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const shown = await atClose();
    expect(shown).not.toBe(asSaved);
    expect(await cdp.evaluate(blockTitle, 'evt-review')).toBe(shown);
    // The times, and nothing the event already had: its own
    // notification, its guests, its place and notes are as they were, and
    // no flag asks for them to be written again.
    await expect.poll(() => updatesOf('evt-review')).toHaveLength(1);
    const [update] = await updatesOf('evt-review');
    const { beforePayload: before, payload: after } = update!;
    expect(after).toMatchObject({ endUtc: at(17), startUtc: at(16), title: 'Design review' });
    expect(before).toMatchObject({ endUtc: at(16), startUtc: at(15) });
    expect(after?.reminders).toEqual(before?.reminders);
    expect(after?.reminders?.overrides.map((override) => override.minutes)).toEqual([45]);
    expect(after?.attendees).toEqual(before?.attendees);
    expect([after?.location, after?.description, after?.recurrence]).toEqual([
      'Room 4',
      'Bring the slides',
      undefined,
    ]);
    expect([
      update!.attendeesChanged,
      update!.remindersChanged,
      update!.recurrenceCleared,
      update!.geoCleared,
    ]).toEqual([undefined, undefined, undefined, undefined]);

    // Again, and back to the start: kept, there is nothing to send.
    await cdp.openEditor('[title^="Design review"]');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-time"]') === '16:00–17:00');
    // The form holds each step from the moment the step control shows it,
    // a turn's and an Undo's alike: never a step behind, however briefly —
    // nor the steps still locked, which dropped an Undo clicked at once.
    const atTurn = await cdp.noteWhen(
      ($) => $.text('[data-testid="step-position"]') === '1 of 1',
      ($, title: string): [string, boolean] => [
        $.value(title),
        $.el<HTMLButtonElement>('[data-testid="assistant-undo"]')?.disabled === true,
      ],
      TITLE,
    );
    await cdp.say('Design review (moved) | | 18:00-19:00');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await atTurn()).toEqual(['Design review (moved)', false]);
    const atStart = await cdp.noteWhen(
      ($) => $.text('[data-testid="step-position"]') === 'Start',
      ($, title: string) => $.value(title),
      TITLE,
    );
    await cdp.clickTestId('assistant-undo');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === 'Start');
    expect(await cdp.evaluate(textOf, 'step-name')).toBe('As saved');
    expect(await atStart()).toBe('Design review');
    expect(await cdp.evaluate(valueOf, TITLE)).toBe('Design review');
    await cdp.clickTestId('step-use');
    await cdp.waitUntil(($) => !$.has('[data-testid="step-control"]'));
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await sleep(300);
    // The queued change is the one from before, untouched: a Save that
    // re-sent what the event already had would have folded into it, the
    // same payload under other flags.
    const again = await updatesOf('evt-review');
    expect(again).toHaveLength(1);
    expect(again[0]).toEqual(update);
  });

  it('gives a saved to-do without a due day the day the words say, and refuses a time its list cannot keep', async () => {
    const { cdp } = app!;
    const dueDate = async () =>
      (await readTasks(app!.userDataDir)).find((task) => task.id === 'task-loose')?.dueDate;
    const openLoose = async () => {
      await cdp.clickTaskChip('[data-testid="all-day-task-task-loose"]');
      await cdp.waitUntil(headingIs, 'Edit task');
    };
    await openLoose();
    await cdp.waitUntil(exists, 'task-no-due-date');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Loose end');

    // A time: a Google task has a due day only, and Save would send none.
    // Said so, and nothing lands.
    await cdp.say('| | 15:00-16:00');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'This list keeps a due day only — a time can’t be saved here.',
    );
    expect(await cdp.evaluate(exists, 'step-control')).toBe(false);

    // Today: the day the to-do is shown on, and the placeholder its form
    // holds. The words state it (`+0` in the fixture's grammar), so it is
    // dated — though the day reads as it did.
    await cdp.evaluate(($) => $.el<HTMLInputElement>('[data-testid="quick-add-input"]')!.select());
    await cdp.say('due +0');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    // The row to go back to names the to-do as it was saved: without a day.
    expect(await cdp.evaluate(textOf, 'assistant-version')).toContain('No due date');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect.poll(dueDate).toBe(today.toString());

    // Without a day again, by hand.
    await openLoose();
    await cdp.clickTestId('task-due-none');
    await cdp.waitUntil(exists, 'task-no-due-date');
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    await expect.poll(dueDate).toBeUndefined();

    // Tomorrow. The form held the to-do undated, its stored day a
    // placeholder: the day the words gave is none, and the form must not
    // let go of it again as it takes the step in.
    await openLoose();
    await cdp.waitUntil(exists, 'task-no-due-date');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Loose end');
    const undatedAtStep = await cdp.noteWhen(
      ($) => $.text('[data-testid="step-position"]') === '1 of 1',
      ($) => $.has('[data-testid="task-no-due-date"]'),
    );
    await cdp.say('| +1');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await undatedAtStep()).toBe(false);
    expect(await cdp.evaluate(exists, 'task-no-due-date')).toBe(false);
    // The editor goes once the grid holds a to-do's write as well: from the
    // moment it is gone the chip stands on its new day, where it stays
    // (closing at once, it stood on its old day for a frame or two first).
    const atClose = await cdp.noteWhen(
      ($, _id: string) => !$.has('[data-testid="editor"]'),
      chipDay,
      'task-loose',
    );
    await cdp.clickButtonWithText('Save');
    await cdp.waitUntil(($) => !$.has('[data-testid="editor"]'));
    const shown = await atClose();
    expect(shown).toBe(1);
    await sleep(300);
    expect(await cdp.evaluate(chipDay, 'task-loose')).toBe(shown);
    await expect.poll(dueDate).toBe(today.add({ days: 1 }).toString());
  });

  it('refuses in the conversation what a saved event cannot hold, and lands nothing', async () => {
    const { cdp } = app!;
    // A single stored event cannot be given a rule by an update.
    await cdp.openEditor('[title^="Design review"]');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Design review');
    await cdp.say('repeat weekly');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'How this event repeats can’t be changed here.',
    );
    // Nothing landed, and the words are still there to change.
    expect(await cdp.evaluate(exists, 'step-control')).toBe(false);
    expect(
      await cdp.evaluate(($) => $.el<HTMLInputElement>('[data-testid="quick-add-input"]')!.value),
    ).toBe('repeat weekly');
    // The words are still in the field, unsent: leaving asks first.
    await cdp.discardEditor();

    // One occurrence of a series: the rule is the series', which "This event" cannot change.
    await cdp.openEditor('[title^="Daily sync"]');
    await cdp.showEditorView('assistant');
    await cdp.waitUntil(($) => $.text('[data-testid="assistant-card-title"]') === 'Daily sync');
    // The scope a phrase applies at is asked under the card.
    expect(await cdp.evaluate(exists, 'draft-scope')).toBe(true);
    await cdp.say('repeat weekly');
    await cdp.waitUntil(
      ($) =>
        $.text('[data-testid="quick-add-status"]') ===
        'Choose the entire series or this and following events to change how it repeats.',
    );
    expect(await cdp.evaluate(exists, 'step-control')).toBe(false);
    // What it can hold lands: this occurrence, half an hour later.
    await cdp.evaluate(($) => $.el<HTMLInputElement>('[data-testid="quick-add-input"]')!.select());
    await cdp.say('| | 09:30-10:00');
    await cdp.waitUntil(($) => $.text('[data-testid="step-position"]') === '1 of 1');
    expect(await cdp.evaluate(card, 'time')).toBe('09:30–10:0009:00–09:30');
  });
});
