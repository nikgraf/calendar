import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

/**
 * The app's update of itself under `updater: { offer }`
 * (CALENDAR_UPDATER=fixture): the check at launch finds the offered
 * version downloaded, and a card in the sidebar's foot offers the
 * restart. What Squirrel does with a real feed is in
 * docs/platform-notes.md (probed on a signed app); here, what the person
 * sees and that Restart asks main to install.
 */
describe('Update ready, Restart', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(undefined, { updater: { offer: '9.9.9' } });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('shows the card once a new version is here, and Restart installs it', async () => {
    await app.cdp.waitUntil(($) => $.has('[data-testid="update-card"]'));
    expect(await app.cdp.evaluate(($) => $.text('[data-testid="update-card"]'))).toBe(
      'Update readyVersion 9.9.9Restart',
    );
    expect(
      await app.cdp.evaluate(($) => $.el('[data-testid="update-card"]')!.getAttribute('title')),
    ).toBe('Version 9.9.9 installs when the app restarts.');

    const marker = join(app.userDataDir, 'update-restarted');
    expect(existsSync(marker)).toBe(false);
    await app.cdp.clickTestId('update-restart');
    await expect.poll(() => existsSync(marker), { timeout: 5000 }).toBe(true);
  });
});
