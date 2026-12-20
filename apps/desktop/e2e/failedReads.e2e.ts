import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';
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

/** Loads the window again with `reads` answering `answer`. */
const reloadAnswering = async (cdp: App['cdp'], reads: ReadonlyArray<string>, answer: string) => {
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: pageExpression(answerReads, [reads, answer, REASON]),
  });
  await cdp.send('Page.reload', {});
  await cdp.waitUntil(
    (_, given: string) => document.documentElement.dataset['reads'] === given,
    answer,
  );
};

const letReadsWork = (cdp: App['cdp']) =>
  cdp.evaluate(() => {
    delete document.documentElement.dataset['reads'];
  });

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

    await letReadsWork(settings);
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
    const step = (name: string) =>
      cdp.waitUntil(
        ($, shown: string) => $.el('[data-testid="setup-dialog"]')?.dataset.step === shown,
        name,
      );
    await step('welcome');
    await cdp.clickTestId('setup-start');
    await step('sources');
    await cdp.clickTestId('setup-source-googleCalendar');
    await cdp.clickTestId('setup-source-googleTasks');
    await cdp.clickTestId('setup-continue');
    await step('appleCalendar');
    await cdp.waitUntil(
      ($, reason: string) => $.text('[data-testid="setup-apple-note"]') === reason,
      REASON,
    );
    await cdp.clickTestId('setup-allow-calendar');
    await cdp.waitUntil(($) => !$.has('[data-testid="setup-dialog"]'));
  });
});

describe('a request for Contacts access that fails', () => {
  let app: App;

  beforeAll(async () => {
    // No Contacts bridge, so the request fails; the window is told it can ask.
    app = await launchApp();
  }, 60_000);
  afterAll(async () => {
    await app?.stop();
  });

  it('says why beside the button, which can be pressed again', async () => {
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
});
