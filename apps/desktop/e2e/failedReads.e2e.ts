import { APPLE_CALENDAR_ACCOUNT_ID } from '@calendar/core';
import { encodeSettingsCode } from '@calendar/core/settingsCode';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp, readAccounts } from './harness.ts';
import { pageExpression, type PageKit } from './page.ts';

/**
 * What a window shows when something it reads as it opens fails: the five
 * Settings sections that load their own state (`useLoaded`), and the setup
 * dialog's Apple step, which reads the same permissions.
 *
 * The reads fail in the page, at the bridge every one of them goes
 * through. That the main process lets a silent helper through as a failure
 * is `electron/permissionStatus.test.ts`.
 */

const READS = [
  'appleCalendarStatus',
  'contactsStatus',
  'modelProviderGet',
  'remindersStatus',
  'settingsFileStatus',
];
const REASON = 'The helper stopped.';

/**
 * Runs before the page's own scripts: from then on the bridge's `reads`
 * answer as the root element's `data-reads` says. "fail" rejects them,
 * another value is what they give, and without one they are the app's own.
 */
const answerReads = (_: PageKit, reads: ReadonlyArray<string>, answer: string, reason: string) => {
  const define = Object.defineProperty;
  Object.defineProperty = <T>(target: T, key: PropertyKey, descriptor: PropertyDescriptor): T => {
    if (key !== 'calendarBridge') {
      return define(target, key, descriptor);
    }
    Object.defineProperty = define;
    document.documentElement.dataset['reads'] = answer;
    const bridge = { ...(descriptor.value as Record<string, () => Promise<unknown>>) };
    for (const name of reads) {
      const read = bridge[name]!;
      bridge[name] = () => {
        const now = document.documentElement.dataset['reads'];
        return now === undefined
          ? read()
          : now === 'fail'
            ? Promise.reject(new Error(reason))
            : Promise.resolve(now);
      };
    }
    return define(target, key, { ...descriptor, value: Object.freeze(bridge) });
  };
};

/** Loads the window again with `reads` answering `answer`; a later load starts clean. */
const reloadAnswering = async (cdp: App['cdp'], reads: ReadonlyArray<string>, answer: string) => {
  const script = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: pageExpression(answerReads, [reads, answer, REASON]),
  })) as { identifier: string };
  await cdp.send('Page.reload', {});
  await cdp.waitUntil(
    (_, given: string) => document.documentElement.dataset['reads'] === given,
    answer,
  );
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', script);
};

/** From here on the window's reads give `answer`; without one, what the app's own do. */
const answerFromNow = (cdp: App['cdp'], answer: string | null) =>
  cdp.evaluate((_, given: string | null) => {
    if (given === null) {
      delete document.documentElement.dataset['reads'];
    } else {
      document.documentElement.dataset['reads'] = given;
    }
  }, answer);

const setupStep = (cdp: App['cdp'], name: string) =>
  cdp.waitUntil(
    ($, shown: string) => $.el('[data-testid="setup-dialog"]')?.dataset.step === shown,
    name,
  );

/** Through the setup's first steps to Apple Calendar, with Google left out. */
const openAppleCalendarStep = async (cdp: App['cdp']) => {
  await setupStep(cdp, 'welcome');
  await cdp.clickTestId('setup-start');
  await setupStep(cdp, 'sources');
  await cdp.clickTestId('setup-source-googleCalendar');
  await cdp.clickTestId('setup-source-googleTasks');
  // No Google sign-in left: Google Contacts has nothing to ride on.
  await cdp.waitUntil(($) => {
    const contacts = $.el<HTMLInputElement>('[data-testid="setup-source-googleContacts"]');
    return contacts?.disabled === true && !contacts.checked;
  });
  await cdp.clickTestId('setup-continue');
  await setupStep(cdp, 'appleCalendar');
};

const setupNote = (cdp: App['cdp'], text: string) =>
  cdp.waitUntil(($, shown: string) => $.text('[data-testid="setup-apple-note"]') === shown, text);

/** The failure under `testId` once it is there, button included. */
const failure = async (cdp: App['cdp'], testId: string) => {
  await cdp.waitUntil(($, id: string) => $.has(`[data-testid="${id}"]`), testId);
  return cdp.evaluate(
    ($, id: string) => ({
      alert: $.text(`[data-testid="${id}"] [role="alert"]`),
      button: $.text(`[data-testid="${id}"] button`),
    }),
    testId,
  );
};

const tryAgain = async (cdp: App['cdp'], testId: string) => {
  await cdp.evaluate(
    ($, id: string) => $.el<HTMLButtonElement>(`[data-testid="${id}"] button`)!.click(),
    testId,
  );
  await cdp.waitUntil(($, id: string) => !$.has(`[data-testid="${id}"]`), testId);
};

describe('a read that fails as a window opens', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(undefined, {
      appleCalendar: { fixture: { calendars: [] } },
      contacts: { fixture: {} },
      onboarding: 'on',
      reminders: { fixture: {} },
    });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });
  afterAll(async () => {
    await app?.stop();
  });

  it('says why in each Settings section, and shows the section once trying again works', async () => {
    const settings = await app.openSettings('accounts');
    await reloadAnswering(settings, READS, 'fail');
    const sections = [
      { pane: 'accounts', shows: 'Access granted.', testId: 'apple-calendar-status-failed' },
      { pane: 'accounts', shows: 'Access granted.', testId: 'reminders-status-failed' },
      { pane: 'accounts', shows: 'Access granted —', testId: 'contacts-status-failed' },
      { pane: 'model', shows: 'On this Mac', testId: 'model-failed' },
      { pane: 'file', shows: 'No file yet at', testId: 'settings-file-failed' },
    ] as const;
    for (const { pane, testId } of sections) {
      await app.openSettings(pane);
      expect(await failure(settings, testId), testId).toEqual({
        alert: REASON,
        button: 'Try again',
      });
    }
    const shown = () =>
      settings.evaluate(($) => ({
        accounts: $.text('[data-testid="settings-pane-accounts"]'),
        file: $.text('[data-testid="settings-pane-file"]'),
        model: $.text('[data-testid="settings-pane-model"]'),
      }));
    const before = await shown();
    expect(before.accounts).not.toContain('Access granted');
    expect(before.accounts).not.toContain('Unavailable in this build.');

    await answerFromNow(settings, null);
    for (const { pane, shows, testId } of sections) {
      await app.openSettings(pane);
      await tryAgain(settings, testId);
      expect((await shown())[pane], testId).toContain(shows);
    }
    expect((await shown()).accounts.split('Access granted')).toHaveLength(4);
  });

  it('leaves the setup able to ask for Apple Calendar', async () => {
    const { cdp } = app;
    await reloadAnswering(cdp, READS, 'fail');
    await openAppleCalendarStep(cdp);
    await setupNote(cdp, REASON);
    await cdp.clickTestId('setup-allow-calendar');
    await cdp.waitUntil(($) => !$.has('[data-testid="setup-dialog"]'));
  });
});

describe('access refused before the setup', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(undefined, {
      appleCalendar: { fixture: { calendars: [] } },
      onboarding: 'on',
    });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });
  afterAll(async () => {
    await app?.stop();
  });

  it('connects Apple Calendar once System Settings allows it, as the step says to', async () => {
    const { cdp } = app;
    // The step has read a refusal. macOS allows access by the time it is asked again.
    await reloadAnswering(cdp, ['appleCalendarStatus'], 'denied');
    await openAppleCalendarStep(cdp);
    await setupNote(
      cdp,
      'Calendar: Access denied — allow Maytide under System Settings › Privacy & Security › Calendars.',
    );
    await cdp.waitUntil(($) => $.text('[data-testid="setup-allow-calendar"]') === 'Try again');
    await cdp.clickTestId('setup-allow-calendar');
    await cdp.waitUntil(($) => !$.has('[data-testid="setup-dialog"]'));
    expect((await readAccounts(app.userDataDir)).map((account) => account.id)).toEqual([
      APPLE_CALENDAR_ACCOUNT_ID,
    ]);
  });
});

/** Another device's settings, with both Apple accounts still to allow here. */
const APPLE_CODE = encodeSettingsCode({
  accounts: [
    { calendars: [], kind: 'apple-calendar' },
    { kind: 'apple-reminders', taskLists: [] },
  ],
  version: 1,
});

describe('a request for access that fails', () => {
  let app: App;

  beforeAll(async () => {
    // No Apple bridges, so every request fails; the windows' reads say it can be made.
    app = await launchApp(undefined, { onboarding: 'on' });
  }, 60_000);
  afterEach(async (context) => {
    if (context.task.result?.state === 'fail') {
      await app.dump(context.task.name);
    }
  });
  afterAll(async () => {
    await app?.stop();
  });

  it('for Contacts in Settings says why beside the button, which can be pressed again', async () => {
    const settings = await app.openSettings('accounts');
    await reloadAnswering(settings, ['contactsStatus'], 'notDetermined');
    await settings.waitUntil(($) => $.has('[data-testid="contacts-allow"]'));
    expect(await settings.evaluate(($) => $.has('[data-testid="contacts-error"]'))).toBe(false);
    await settings.clickTestId('contacts-allow');
    await settings.waitUntil(($) => $.text('[data-testid="contacts-error"]') !== '');
    await settings.waitUntil(
      ($) => $.el<HTMLButtonElement>('[data-testid="contacts-allow"]')?.disabled === false,
    );
  });

  it('in the setup says why, can be made again, and keeps the focus in the dialog', async () => {
    const { cdp } = app;
    await reloadAnswering(cdp, READS, 'notDetermined');
    await openAppleCalendarStep(cdp);
    const note = () => cdp.evaluate(($) => $.text('[data-testid="setup-apple-note"]'));
    await expect.poll(note).toContain('macOS asks once.');
    await cdp.clickTestId('setup-allow-calendar');
    await expect.poll(note).toContain('CALENDAR_APPLE_CALENDAR=off');
    // The read after the request fails as well: it is the last thing known.
    await answerFromNow(cdp, 'fail');
    await cdp.clickTestId('setup-allow-calendar');
    await setupNote(cdp, REASON);
    // Settled, with why the request failed: it can still be tried again.
    // The button that asked is off meanwhile: focus stays in the dialog, not on the page.
    await answerFromNow(cdp, 'denied');
    const ask = async () => {
      await cdp.evaluate(($) => {
        const button = $.el('[data-testid="setup-allow-calendar"]')!;
        button.focus();
        button.click();
      });
      await cdp.waitUntil(
        ($) =>
          $.text('[data-testid="setup-allow-calendar"]') === 'Try again' &&
          document.activeElement?.getAttribute('role') === 'dialog',
      );
    };
    await ask();
    expect(await note()).toMatch(
      /CALENDAR_APPLE_CALENDAR=off.*\nCalendar: Access denied — allow Maytide under System Settings › Privacy & Security › Calendars\.$/u,
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="setup-continue"]'))).toBe(true);
    await ask();
  });

  it('after copied settings leaves each permission that could not be read, and says so', async () => {
    const { cdp } = app;
    await reloadAnswering(cdp, READS, 'fail');
    await setupStep(cdp, 'welcome');
    await cdp.clickTestId('setup-copy');
    await cdp.waitUntil(($) => $.has('[data-testid="code-paste"]'));
    await cdp.evaluate(($, code: string) => {
      const data = new DataTransfer();
      data.setData('text/plain', code);
      $.el('[data-testid="code-paste"]')!.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    }, APPLE_CODE);
    await cdp.waitUntil(($) => $.has('[data-testid="setup-import-preview"]'));
    await cdp.clickTestId('setup-import-confirm');
    await setupStep(cdp, 'copied');
    const rows = () =>
      cdp.evaluate(($) =>
        $.all('[data-testid^="setup-copied-allow-"]').map(
          (button) => button.parentElement?.textContent,
        ),
      );
    await expect
      .poll(rows)
      .toEqual([`Calendar${REASON}Allow`, `Reminders${REASON}Allow`, `Contacts${REASON}Allow`]);
    await answerFromNow(cdp, 'denied');
    await cdp.clickTestId('setup-copied-allow-contacts');
    // Contacts is refused now: nothing is left to allow there.
    await expect.poll(rows).toEqual([`Calendar${REASON}Allow`, `Reminders${REASON}Allow`]);
  });
});
