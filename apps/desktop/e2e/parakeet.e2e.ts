import { Account, CalendarInfo } from '@calendar/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { type App, launchApp } from './harness.ts';

/**
 * The speech model on the Mac under `parakeet: 'fixture'`
 * (CALENDAR_PARAKEET=fixture): its state in main's memory, a download that
 * is done at once and nothing loaded, Cohere the one offered. What
 * dictation reads with it is the helper's (ParakeetBridge.swift); here,
 * what Settings › Dictation and the Create lesson offer and do.
 */

/** An account already there: no setup, the Getting started card at once. */
const seed = {
  accounts: [
    Account.make({
      contactsEnabled: false,
      createdAt: 1,
      email: 'parakeet@example.com',
      id: 'acc-parakeet',
      provider: 'google',
      status: 'ok',
      tasksEnabled: false,
    }),
  ],
  calendars: [
    CalendarInfo.make({
      accessRole: 'owner',
      accountId: 'acc-parakeet',
      colorHex: '#16a34a',
      id: 'cal-parakeet',
      isPrimary: true,
      isVisible: true,
      provider: 'google',
      summary: 'Personal',
      timeZone: 'Europe/Vienna',
    }),
  ],
  events: [],
};

/** The Assistant's model not asked for yet; its host refuses once it is. */
const manifest = JSON.stringify({
  bytes: 10,
  file: 'e2e.gguf',
  sha256: '0'.repeat(64),
  url: 'http://127.0.0.1:9/e2e.gguf',
  version: 'e2e-1',
});

describe('Settings › Dictation › Speech Model', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, { parakeet: 'fixture' });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('is on from the start, offers the download, and deletes the files keeping the switch as it was', async () => {
    const settings = await app.openSettings('dictation');
    await settings.waitUntil(($) => $.has('[data-testid="dictation-parakeet"]'));
    expect(
      await settings.evaluate(
        ($) => $.el<HTMLInputElement>('[data-testid="read-with-parakeet"]')!.checked,
      ),
    ).toBe(true);
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-status"]'))).toBe(
      'Not on this Mac yet. It is a one-time download.',
    );
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-action"]'))).toBe(
      'Download Speech Model (609 MB)',
    );

    await settings.clickTestId('parakeet-action');
    await settings.waitUntil(
      ($) => $.text('[data-testid="parakeet-status"]') === 'On this Mac · 609 MB',
    );
    expect(await settings.evaluate(($) => $.has('[data-testid="parakeet-action"]'))).toBe(false);

    // Off: the files stay.
    await settings.clickTestId('read-with-parakeet');
    await settings.waitUntil(
      ($) => !$.el<HTMLInputElement>('[data-testid="read-with-parakeet"]')!.checked,
    );
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-status"]'))).toBe(
      'On this Mac · 609 MB',
    );

    // Deleted while off: the download is offered again, and the switch stays off.
    // A double click only deletes, though the download comes up under its second click.
    const remove = await settings.locate('[data-testid="parakeet-delete"]');
    await settings.click(remove.x, remove.y);
    await settings.waitUntil(
      ($) => $.text('[data-testid="parakeet-action"]') === 'Download Speech Model (609 MB)',
    );
    await settings.mouse('mousePressed', remove.x, remove.y, 2);
    await settings.mouse('mouseReleased', remove.x, remove.y, 2);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-status"]'))).toBe(
      'Not on this Mac yet. It is a one-time download.',
    );
    expect(
      await settings.evaluate(
        ($) => $.el<HTMLInputElement>('[data-testid="read-with-parakeet"]')!.checked,
      ),
    ).toBe(false);
  });
});

describe('Settings › Dictation › Model', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, { parakeet: 'fixture' });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('reads with Cohere until Parakeet is picked, lists both models’ languages, and keeps each one’s files', async () => {
    const settings = await app.openSettings('dictation');
    const model = '[data-testid="speech-model-select"]';
    const reads = () =>
      settings.evaluate(($) =>
        $.el('[data-testid="read-with-parakeet"]')?.getAttribute('aria-label'),
      );
    await settings.waitUntil(($, select: string) => $.value(select) === 'cohere', model);
    expect(await reads()).toBe('Read with Cohere');
    expect(
      await settings.evaluate(
        ($, select: string) => $.all(`${select} option`).map((option) => option.textContent),
        model,
      ),
    ).toEqual(['Cohere — 14 languages, 609 MB', 'Parakeet — 25 languages, 712 MB']);
    expect(
      await settings.evaluate(($) => $.text('[data-testid="speech-model-languages-cohere"]')),
    ).toBe(
      'Cohere: Arabic, Chinese, Dutch, English, French, German, Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish, Vietnamese.',
    );
    expect(
      await settings.evaluate(($) => $.text('[data-testid="speech-model-languages-parakeet"]')),
    ).toBe(
      'Parakeet: Bulgarian, Croatian, Czech, Danish, Dutch, English, Estonian, Finnish, French, German, Greek, Hungarian, Italian, Latvian, Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish, Ukrainian.',
    );
    // English is listened in, and both know it.
    expect(await settings.evaluate(($) => $.has('[data-testid="speech-model-gap"]'))).toBe(false);

    // Swedish is picked to listen in (in the calendar window: the fixture's
    // recogniser does not list it), and nobody chose a model: Parakeet, which
    // alone knows it, is the one offered, and Cohere again without it.
    await app.cdp.evaluate(() => localStorage.setItem('dictation.language', 'sv-SE'));
    await settings.waitUntil(($, select: string) => $.value(select) === 'parakeet', model);
    expect(await reads()).toBe('Read with Parakeet');
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-action"]'))).toBe(
      'Download Speech Model (712 MB)',
    );
    expect(await settings.evaluate(($) => $.has('[data-testid="speech-model-gap"]'))).toBe(false);
    await app.cdp.evaluate(() => localStorage.removeItem('dictation.language'));
    await settings.waitUntil(($, select: string) => $.value(select) === 'cohere', model);

    await settings.clickTestId('parakeet-action');
    await settings.waitUntil(
      ($) => $.text('[data-testid="parakeet-status"]') === 'On this Mac · 609 MB',
    );

    // Downloaded, so chosen: Swedish no longer moves it. Cohere does not
    // know it, and the page says who does.
    await app.cdp.evaluate(() => localStorage.setItem('dictation.language', 'sv-SE'));
    await settings.waitUntil(
      ($) =>
        $.text('[data-testid="speech-model-gap"]') ===
        'Cohere does not know Swedish: Apple’s words go as they are. Parakeet knows it.',
    );
    expect(await settings.evaluate(($, select: string) => $.value(select), model)).toBe('cohere');
    await app.cdp.evaluate(() => localStorage.removeItem('dictation.language'));
    await settings.waitUntil(($) => !$.has('[data-testid="speech-model-gap"]'));

    // Parakeet is its own download: offered, not started.
    await settings.evaluate(($, select: string) => $.setValue(select, 'parakeet'), model);
    await settings.waitUntil(
      ($) => $.text('[data-testid="parakeet-action"]') === 'Download Speech Model (712 MB)',
    );
    expect(await reads()).toBe('Read with Parakeet');
    expect(await settings.evaluate(($) => $.text('[data-testid="parakeet-status"]'))).toBe(
      'Not on this Mac yet. It is a one-time download.',
    );

    // Back: Cohere's files never left.
    await settings.evaluate(($, select: string) => $.setValue(select, 'cohere'), model);
    await settings.waitUntil(
      ($) => $.text('[data-testid="parakeet-status"]') === 'On this Mac · 609 MB',
    );
    expect(await reads()).toBe('Read with Cohere');
  });
});

describe('Settings › AI Model explains the Assistant', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, { parakeet: 'fixture' });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('says it runs on this Mac only, shows the steps, and downloads the speech model from its row', async () => {
    const settings = await app.openSettings('model');
    await settings.waitUntil(($) => $.has('[data-testid="assistant-model-section"]'));
    expect(await settings.evaluate(($) => $.text('[data-testid="assistant-promise"]'))).toBe(
      'The Assistant reads what you say only with models on this Mac, never with an AI in the cloud.',
    );
    expect(
      await settings.evaluate(($) => $.all('[data-testid^="assistant-flow-step-"]').length),
    ).toBe(4);
    // The speech row appears once main answered with Parakeet's state.
    await settings.waitUntil(
      ($) => $.text('[data-testid="assistant-model-speech-status"]') === 'Not on this Mac yet.',
    );

    await settings.clickTestId('assistant-model-speech-action');
    await settings.waitUntil(
      ($) => $.text('[data-testid="assistant-model-speech-status"]') === 'On this Mac · 609 MB',
    );
    expect(
      await settings.evaluate(($) => $.has('[data-testid="assistant-model-speech-action"]')),
    ).toBe(false);
  });
});

describe('the Create lesson offers Parakeet beside the Assistant’s model', () => {
  let app: App;

  beforeAll(async () => {
    app = await launchApp(seed, {
      // A stand-in for llama-server, which CI's build has none of: never
      // started, since the download fails before there is a model to run.
      assistantModel: { llamaServer: '/usr/bin/true', manifest },
      onboarding: 'on',
      parakeet: 'fixture',
    });
  });

  afterAll(async () => {
    await app?.stop();
  });

  it('offers both models in one button, explains the flow, and the phrases model alone switches Parakeet off', async () => {
    const { cdp } = app;
    await cdp.clickTestId('getting-started-row-create');
    await cdp.waitUntil(($) => $.el('[data-testid="lesson-banner"]')?.dataset.lesson === 'create');
    await cdp.waitUntil(($) => $.text('[data-testid="lesson-model-action"]') === 'Download Models');
    expect(await cdp.evaluate(($) => $.text('[data-testid="lesson-banner-note"]'))).toBe(
      'The Assistant reads what you say only with models on this Mac, never with an AI in the cloud. They are a one-time download of 1.4 GB. Until then, try the demo below.',
    );
    expect(await cdp.evaluate(($) => $.text('[data-testid="lesson-model-decline"]'))).toBe(
      'Download Only Phrases Model',
    );

    // How it works: closed until asked, then the four steps.
    expect(await cdp.evaluate(($) => $.has('[data-testid="lesson-explain"]'))).toBe(false);
    await cdp.clickTestId('lesson-explain-toggle');
    await cdp.waitUntil(($) => $.has('[data-testid="lesson-explain"]'));
    expect(
      await cdp.evaluate(
        ($) => $.all('[data-testid="lesson-explain"] [data-testid^="assistant-flow-step-"]').length,
      ),
    ).toBe(4);

    await cdp.clickTestId('lesson-model-decline');
    // The Assistant's download was asked for (this host refuses it), and
    // Parakeet is no longer offered: it is off.
    await cdp.waitUntil(
      { timeoutMs: 10_000 },
      ($) => $.text('[data-testid="lesson-model-action"]') === 'Try Again',
    );
    expect(await cdp.evaluate(($) => $.has('[data-testid="lesson-model-decline"]'))).toBe(false);
    const settings = await app.openSettings('dictation');
    await settings.waitUntil(
      ($) => $.el<HTMLInputElement>('[data-testid="read-with-parakeet"]')?.checked === false,
    );
  });
});
