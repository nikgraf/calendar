import { Account, CalendarInfo } from '@calendar/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';
import type { PageKit } from './page.ts';

// Keyboard focus is drawn as the Mac draws it, on every control: 3 px in
// the color AppKit derives from the accent chosen in System Settings,
// which main sends to the page (electron/systemColors.ts), one for each
// appearance. A control with no ring of its own (a segment of the
// editor's switches) used to show the engine's: `auto`, in an orange
// nobody chose. The spec reads the colors the page was sent, whatever
// this Mac's accent is, and compares what is drawn with them.
const TZ = 'Europe/Vienna';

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
  events: [],
};

// CDP key events don't carry macOS meta reliably: dispatch ⌘N to the app's own window listener.
const commandN = () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true }));
};

/** The colors main sent, as the page keeps them: '' until they arrive. */
const sentColors = () => {
  const { style } = document.documentElement;
  const accent = style.getPropertyValue('--system-accent');
  const dark = style.getPropertyValue('--focus-ring-dark');
  const light = style.getPropertyValue('--focus-ring-light');
  return accent === '' || dark === '' || light === '' ? null : { accent, dark, light };
};

/** A color the page was sent, as the engine writes a computed color. */
const computedColor = (_: PageKit, property: string) => {
  const probe = document.createElement('i');
  probe.style.color = `var(${property})`;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
};

/** What is drawn around the control that has the focus. */
const focusedOutline = () => {
  const style = getComputedStyle(document.activeElement ?? document.body);
  return {
    color: style.outlineColor,
    offset: style.outlineOffset,
    style: style.outlineStyle,
    width: style.outlineWidth,
  };
};

const focusedRole = () => document.activeElement?.getAttribute('role') ?? null;
const focusedTag = () => document.activeElement?.tagName ?? null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('keyboard focus', () => {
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
      await sleep(150);
    }
  });

  /** A new event's form, once the page has the Mac's colors. */
  const openForm = async () => {
    const { cdp } = app;
    const sent = await cdp.waitForValue(sentColors);
    await cdp.evaluate(commandN);
    await cdp.waitUntil(($) => $.text('[data-testid="editor-title"]') === 'New event');
    await cdp.showEditorView('form');
    return sent;
  };

  it('is drawn in the Mac’s focus color, on a control with no ring of its own and on a field', async () => {
    const { cdp } = app;
    const appearance = async (scheme: 'dark' | 'light') => {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      await cdp.waitUntilRendered(
        (_, wanted: string) => document.documentElement.dataset['theme'] === wanted,
        scheme,
      );
      // The switch changes the ring's color on every control, and one with
      // a color transition fades to it: read once that has ended.
      await cdp.waitUntil(() =>
        document
          .getAnimations()
          .every(
            (animation) =>
              !('transitionProperty' in animation) ||
              animation.transitionProperty !== 'outline-color',
          ),
      );
    };
    const sent = await openForm();
    // AppKit's focus color carries its own strength; the accent is solid.
    expect(sent.light).toMatch(/^#[0-9a-f]{8}$/i);
    expect(sent.dark).toMatch(/^#[0-9a-f]{8}$/i);
    expect(sent.accent).toMatch(/^#[0-9a-f]{6}ff$/i);
    try {
      // Whatever appearance this Mac is in: the light one first.
      await appearance('light');
      const ring = await cdp.evaluate(computedColor, '--focus-ring-light');

      // Tab from the title to the next field, then back up to the nearest
      // switch above it: a switch's segments are plain buttons.
      await cdp.evaluate(($) => $.el('input[placeholder="Title"]')!.focus());
      await cdp.pressTab();
      await cdp.waitUntil(($) => document.activeElement !== $.el('input[placeholder="Title"]'));
      for (let step = 0; step < 8 && (await cdp.evaluate(focusedRole)) !== 'radio'; step += 1) {
        await cdp.pressTab(true);
      }
      expect(await cdp.evaluate(focusedRole)).toBe('radio');
      // Read at once: the ring is there in full, not fading in with the
      // segment's own color transition.
      const drawn = { color: ring, offset: '0px', style: 'solid', width: '3px' };
      expect(await cdp.evaluate(focusedOutline)).toEqual(drawn);

      // A text field: the same ring, where the form drew its own grey one.
      for (let step = 0; step < 8 && (await cdp.evaluate(focusedTag)) !== 'INPUT'; step += 1) {
        await cdp.pressTab();
      }
      expect(await cdp.evaluate(focusedTag)).toBe('INPUT');
      expect(await cdp.evaluate(focusedOutline)).toEqual(drawn);

      // The dark appearance: the ring is the one AppKit draws there. Back
      // on the segment first, whose color transition covers the ring's.
      for (let step = 0; step < 8 && (await cdp.evaluate(focusedRole)) !== 'radio'; step += 1) {
        await cdp.pressTab(true);
      }
      expect(await cdp.evaluate(focusedRole)).toBe('radio');
      await appearance('dark');
      const dark = { ...drawn, color: await cdp.evaluate(computedColor, '--focus-ring-dark') };
      expect(await cdp.evaluate(focusedOutline)).toEqual(dark);
      for (let step = 0; step < 8 && (await cdp.evaluate(focusedTag)) !== 'INPUT'; step += 1) {
        await cdp.pressTab();
      }
      expect(await cdp.evaluate(focusedOutline)).toEqual(dark);
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    }
  }, 60_000);

  it('gives checkboxes the Mac’s accent color', async () => {
    const { cdp } = app;
    await openForm();
    const accent = await cdp.evaluate(computedColor, '--system-accent');
    const box = await cdp.waitForValue(($) => {
      const checkbox = $.el('[data-testid="editor"] input[type="checkbox"]');
      return checkbox ? getComputedStyle(checkbox).accentColor : null;
    });
    expect(box).toBe(accent);
  }, 30_000);
});
