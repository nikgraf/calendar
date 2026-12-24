import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { formatSettingsDocument, type SettingsDocument } from '@calendar/core';
import { encodeSettingsCode } from '@calendar/core/settingsCode';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readAccounts } from './harness.ts';
import { pageExpression, type PageKit } from './page.ts';

/**
 * The setup dialog's copy door when things overlap: a sign-in that waits
 * in the browser while macOS is asked for something else, a file sheet
 * open over the code reader, an error from the try before. The plain walk
 * through it is `settingsCode.e2e.ts`.
 */

const documentFor = (...emails: ReadonlyArray<string>): SettingsDocument => ({
  accounts: [
    ...emails.map((email) => ({ calendars: [], email, kind: 'google' as const })),
    { calendars: [], kind: 'apple-calendar' as const },
  ],
  version: 1,
});
const CODE = encodeSettingsCode(documentFor('one@example.com', 'two@example.com'));
const FILE = formatSettingsDocument(documentFor('file@example.com'));

/**
 * Runs before the page's own scripts: the open panel is the test's. What
 * `answerFile` sends is what the person chose in it.
 */
const holdFilePanel = () => {
  const define = Object.defineProperty;
  Object.defineProperty = <T>(target: T, key: PropertyKey, descriptor: PropertyDescriptor): T => {
    if (key !== 'calendarBridge') {
      return define(target, key, descriptor);
    }
    Object.defineProperty = define;
    const settingsFileOpen = () =>
      new Promise((resolve) => {
        window.addEventListener(
          'file-panel',
          (event) => resolve((event as CustomEvent<unknown>).detail),
          { once: true },
        );
      });
    const bridge = Object.freeze({ ...(descriptor.value as object), settingsFileOpen });
    return define(target, key, { ...descriptor, value: bridge });
  };
};

/** The open panel closes: on a file with this text, or cancelled. */
const answerFile = (_: PageKit, text: string | null) => {
  window.dispatchEvent(
    new CustomEvent('file-panel', {
      detail: text === null ? { canceled: true } : { path: '/tmp/settings.json', text },
    }),
  );
};

const paste = ($: PageKit, text: string) => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  $.el('[data-testid="code-paste"]')!.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
  );
};

const hasPreview = ($: PageKit) => $.has('[data-testid="setup-import-preview"]');

describe('the setup’s copy door, when things overlap', () => {
  let app: App;

  beforeEach(async () => {
    app = await launchApp(undefined, {
      appleCalendar: { fixture: { calendars: [] } },
      google: {
        fixture: { accounts: [], signIn: { email: 'one@example.com', waits: true } },
      },
      onboarding: 'on',
    });
    const { cdp } = app;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: pageExpression(holdFilePanel, []),
    });
    await cdp.send('Page.reload', {});
    await cdp.waitUntil(($) => $.el('[data-testid="setup-dialog"]')?.dataset.step === 'welcome');
    await cdp.clickTestId('setup-copy');
    await cdp.waitUntil(($) => $.has('[data-testid="code-paste"]'));
  });

  afterEach(async () => {
    await app?.stop();
  });

  const signInButtons = () =>
    app.cdp.evaluate(($) =>
      $.all<HTMLButtonElement>('[data-testid^="setup-copied-sign-in-"]').map(
        (button) => `${button.textContent}${button.disabled ? ' (off)' : ''}`,
      ),
    );

  it('keeps a sign-in waiting while Apple Calendar is allowed, until Cancel', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, CODE);
    await cdp.waitUntil(hasPreview);
    await cdp.clickTestId('setup-import-confirm');
    await cdp.waitUntil(($) => $.el('[data-testid="setup-dialog"]')?.dataset.step === 'copied');
    await expect.poll(signInButtons).toEqual(['Sign in', 'Sign in']);
    expect(await cdp.evaluate(($) => $.has('[data-testid="setup-copied-cancel-google"]'))).toBe(
      false,
    );
    const one = (await readAccounts(app.userDataDir)).find(
      (account) => account.email === 'one@example.com',
    );
    await cdp.clickTestId(`setup-copied-sign-in-${one!.id}`);
    await expect.poll(signInButtons).toEqual(['Waiting… (off)', 'Waiting… (off)']);

    // Its row goes once macOS said yes; the browser tab is still open.
    await cdp.clickTestId('setup-copied-allow-calendar');
    await cdp.waitUntil(($) => !$.has('[data-testid="setup-copied-allow-calendar"]'));
    expect(await signInButtons()).toEqual(['Waiting… (off)', 'Waiting… (off)']);

    // The tab was closed: Cancel gives both buttons back, and is no failure.
    await cdp.clickTestId('setup-copied-cancel-google');
    await expect.poll(signInButtons).toEqual(['Sign in', 'Sign in']);
    expect(await cdp.evaluate(($) => $.has('[data-testid="setup-copied-error"]'))).toBe(false);
    expect(await cdp.evaluate(($) => $.has('[data-testid="setup-copied-cancel-google"]'))).toBe(
      false,
    );
  });

  it('drops a broken file’s error once a code was read', async () => {
    const { cdp } = app;
    await cdp.clickTestId('setup-import-file');
    await cdp.evaluate(answerFile, 'not settings');
    await cdp.waitUntil(($) => $.has('[data-testid="setup-copy-notice"]'));
    await cdp.evaluate(paste, CODE);
    await cdp.waitUntil(hasPreview);
    expect(await cdp.evaluate(($) => $.has('[data-testid="setup-copy-notice"]'))).toBe(false);
  });

  it('keeps a code read behind the file panel when the panel is cancelled', async () => {
    const { cdp } = app;
    await cdp.clickTestId('setup-import-file');
    await cdp.evaluate(paste, CODE);
    await cdp.waitUntil(hasPreview);
    // Off while the panel is open; back on once its answer is in.
    const confirmOff = ($: PageKit) =>
      $.el<HTMLButtonElement>('[data-testid="setup-import-confirm"]')?.disabled === true;
    expect(await cdp.evaluate(confirmOff)).toBe(true);
    await cdp.evaluate(answerFile, null);
    await cdp.waitUntil(
      ($) =>
        $.el<HTMLButtonElement>('[data-testid="setup-import-confirm"]')?.disabled === false ||
        $.has('[data-testid="code-paste"]'),
    );
    expect(await cdp.evaluate(hasPreview)).toBe(true);
  });

  it('keeps the chosen file when a code’s read ends just after it', async () => {
    const { cdp } = app;
    await cdp.clickTestId('setup-import-file');
    // The file's path is read once its preview is answered, a moment before
    // it shows: a code pasted right then is always answered after it.
    await cdp.evaluate(
      ($, code: string, text: string) => {
        const data = new DataTransfer();
        data.setData('text/plain', code);
        const detail = {
          get path() {
            document.documentElement.dataset['pasted'] = 'yes';
            $.el('[data-testid="code-paste"]')!.dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
            );
            return '/tmp/settings.json';
          },
          text,
        };
        window.dispatchEvent(new CustomEvent('file-panel', { detail }));
      },
      CODE,
      FILE,
    );
    await cdp.waitUntil(hasPreview);
    expect(await cdp.evaluate(() => document.documentElement.dataset['pasted'])).toBe('yes');
    // Nothing on screen says the late answer came: give it time to do harm.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await cdp.evaluate(($) => $.text('[data-testid="setup-import-preview"]'))).toContain(
      'file@example.com',
    );
  });

  it('keeps the preview when the import fails, so it can be tried again', async () => {
    const { cdp } = app;
    await cdp.evaluate(paste, CODE);
    await cdp.waitUntil(hasPreview);
    const db = new DatabaseSync(join(app.userDataDir, 'calendar.db'));
    try {
      db.exec(
        "CREATE TRIGGER refuse BEFORE INSERT ON accounts BEGIN SELECT RAISE(ABORT, 'refused'); END",
      );
      await cdp.clickTestId('setup-import-confirm');
      await cdp.waitUntil(($) => $.has('[data-testid="setup-copy-notice"]'));
      expect(await cdp.evaluate(hasPreview)).toBe(true);
      db.exec('DROP TRIGGER refuse');
    } finally {
      db.close();
    }
    await cdp.clickTestId('setup-import-confirm');
    await cdp.waitUntil(($) => $.el('[data-testid="setup-dialog"]')?.dataset.step === 'copied');
  });
});
