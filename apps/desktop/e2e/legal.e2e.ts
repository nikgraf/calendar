import { expect, it } from 'vite-plus/test';
import { launchApp } from './harness.ts';

it('offers the three public notices in Advanced without navigating the settings window', async () => {
  const app = await launchApp(undefined, { model: 'fixture' });
  try {
    const settings = await app.openSettings('advanced');
    const links = await settings.evaluate(($) =>
      [...$.all('[data-testid="settings-legal"] a')].map((link) => [
        link.textContent,
        link.getAttribute('href'),
        link.getAttribute('target'),
        link.getAttribute('rel'),
      ]),
    );
    expect(links).toEqual([
      ['Privacy Policy', 'https://maytide.app/privacy', '_blank', 'noreferrer'],
      ['Terms of Use', 'https://maytide.app/terms', '_blank', 'noreferrer'],
      ['Imprint', 'https://maytide.app/imprint', '_blank', 'noreferrer'],
    ]);
  } finally {
    await app.stop();
  }
}, 60_000);
