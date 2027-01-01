import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { DownloadActions } from './components/DownloadActions.tsx';

const articleOf = (page: string) => page.match(/<article\b[^>]*>(.*?)<\/article>/s)?.[1] ?? '';

const policyLinks = (page: string) => articleOf(page).match(/href="(?:https:|mailto:)[^"]+"/g);

describe('built website', () => {
  let dist: string;
  let home: string;
  let imprint: string;
  let notFound: string;
  let privacy: string;
  let deHome: string;
  let deImprint: string;
  let deNotFound: string;
  let dePrivacy: string;
  let terms: string;
  let deTerms: string;
  let accounts: string;
  let deAccounts: string;

  beforeAll(async () => {
    dist = await mkdtemp(join(tmpdir(), 'maytide-web-'));
    await promisify(execFile)('pnpm', ['exec', 'astro', 'build', '--outDir', dist], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    });
    [
      home,
      imprint,
      notFound,
      privacy,
      deHome,
      deImprint,
      deNotFound,
      dePrivacy,
      terms,
      deTerms,
      accounts,
      deAccounts,
    ] = await Promise.all([
      readFile(join(dist, 'index.html'), 'utf8'),
      readFile(join(dist, 'imprint.html'), 'utf8'),
      readFile(join(dist, '404.html'), 'utf8'),
      readFile(join(dist, 'privacy.html'), 'utf8'),
      readFile(join(dist, 'de.html'), 'utf8'),
      readFile(join(dist, 'de/impressum.html'), 'utf8'),
      readFile(join(dist, 'de/404.html'), 'utf8'),
      readFile(join(dist, 'de/datenschutz.html'), 'utf8'),
      readFile(join(dist, 'terms.html'), 'utf8'),
      readFile(join(dist, 'de/nutzungsbedingungen.html'), 'utf8'),
      readFile(join(dist, 'outlook-exchange-caldav.html'), 'utf8'),
      readFile(join(dist, 'de/outlook-exchange-caldav.html'), 'utf8'),
    ]);
  }, 60_000);

  afterAll(async () => {
    if (dist) {
      await rm(dist, { force: true, recursive: true });
    }
  });

  it('links each language to the same page in the other language without a script', () => {
    for (const [english, german, enPath, dePath] of [
      [home, deHome, '/', '/de'],
      [imprint, deImprint, '/imprint', '/de/impressum'],
      [privacy, dePrivacy, '/privacy', '/de/datenschutz'],
      [terms, deTerms, '/terms', '/de/nutzungsbedingungen'],
      [accounts, deAccounts, '/outlook-exchange-caldav', '/de/outlook-exchange-caldav'],
    ] as const) {
      for (const html of [english, german]) {
        expect(html).toContain(
          `rel="canonical" href="https://maytide.app${html === english ? enPath : dePath}"`,
        );
        expect(html).toContain(`hreflang="en" href="https://maytide.app${enPath}"`);
        expect(html).toContain(`hreflang="de" href="https://maytide.app${dePath}"`);
        expect(html).toContain(`hreflang="x-default" href="https://maytide.app${enPath}"`);
      }
      expect(english).toContain(`href="${dePath}" hrefLang="de" lang="de"`);
      expect(german).toContain(`href="${enPath}" hrefLang="en" lang="en"`);
    }
  });

  it('shows the current language code and keeps full names in the native language picker', () => {
    for (const [html, code, label, current, other] of [
      [home, 'EN', 'Language, English', 'English', 'Deutsch'],
      [deHome, 'DE', 'Sprache, Deutsch', 'Deutsch', 'English'],
    ] as const) {
      const header = html.match(/<header[^>]*>(.*?)<\/header>/s)?.[1] ?? '';
      expect(header).toContain(`aria-label="${label}"`);
      expect(header).toContain(`popoverTarget="site-language" type="button">${code}</button>`);
      expect(header).toContain('id="site-language" popover="auto"');
      expect(header).toContain('aria-current="true"');
      expect(header).toContain(`>${current}<`);
      expect(header).toContain(`>${other}</a>`);
    }
  });

  it('keeps German navigation, legal links and error recovery in German', () => {
    for (const html of [deHome, deImprint, deNotFound, dePrivacy, deTerms, deAccounts]) {
      expect(html).toContain('<html lang="de">');
      expect(html).toContain('Zum Inhalt');
      expect(html).toContain('aria-label="Hauptnavigation"');
      for (const section of ['ai', 'features', 'privacy', 'roadmap', 'download']) {
        expect(html).toContain(`href="/de#${section}"`);
        expect(deHome).toContain(`id="${section}"`);
      }
      expect(html).toContain('href="/de/datenschutz">Datenschutzerklärung</a>');
      expect(html).toContain('href="/de/impressum">Impressum</a>');
      expect(html).toContain('href="/de/nutzungsbedingungen">Nutzungsbedingungen</a>');
      expect(html).toContain('aria-label="Farbschema"');
      expect(html).not.toMatch(/href="\/(?:#|privacy#|imprint#)/);
    }
    expect(deNotFound).toContain('Seite nicht gefunden');
    expect(deNotFound).toContain('href="/de">Zur Startseite</a>');
    expect(deImprint).toContain('ATU77917747');
    expect(deImprint).toContain('FN 575621 b');
    expect(dePrivacy).toContain('href="#die-website"');
    expect(dePrivacy).toContain('id="die-website"');
    expect(dePrivacy).toContain('Naisho GmbH, Zollergasse 2/18');
    expect(policyLinks(dePrivacy)).toEqual(policyLinks(privacy));
    expect(dePrivacy.match(/<h2 /g)).toHaveLength(privacy.match(/<h2 /g)?.length ?? 0);
  });

  it('keeps the German privacy notice on the same revision date as the English original', () => {
    const updated = privacy.match(/Last updated: ([^<]+)<\/em>/)?.[1];
    expect(updated).toBeDefined();
    const date = new Date(`${updated} UTC`);
    const german = new Intl.DateTimeFormat('de', { dateStyle: 'long', timeZone: 'UTC' });
    expect(dePrivacy).toContain(`Stand ${german.format(date)}</em>`);
  });

  it('identifies the app interface language beside both German downloads', () => {
    for (const section of [deHome.split('id="ai"')[0], deHome.split('id="download"')[1]]) {
      expect(section).toContain('Die App-Oberfläche ist auf Englisch.');
    }
  });

  it('localizes pricing, demos and the entire Assistant directory', () => {
    expect(deHome).toContain('<title>Maytide – ein moderner Kalender mit integrierter KI</title>');
    expect(deHome).toContain('aria-label="Animation wiederholen"');
    expect(deHome).toContain('data-play="Abspielen"');
    expect(deHome).toContain('data-pause="Pause"');
    expect(deHome).toContain('Abendessen mit Jane');
    expect(deHome).toContain('>09:00</time>');
    expect(deHome).toContain('1 Woche vorher');
    expect(deHome).toContain('8 Wochen vorher');
    expect(deHome).toContain('data-add="Erinnerung hinzufügen"');
    expect(deHome).toContain('href="/de#download">Infos zum iPhone</a>');
    expect(deHome.match(/In der Beta kostenlos/g)).toHaveLength(2);
    expect(deHome.match(/40\s€ für den Mac und 20\s€ fürs iPhone, inkl\. MwSt\./g)).toHaveLength(2);
    expect(deHome).toContain(
      'href="https://github.com/nikgraf/calendar/releases/tag/beta">Mac-Beta laden</a>',
    );
    const names = [...deHome.matchAll(/<li [^>]*data-language="([^"]+)">([^<]+)<\/li>/g)];
    expect(names).toHaveLength(201);
    const labels = names.map((match) => match[2] ?? '');
    expect(labels).toEqual([...new Set(labels)].toSorted((a, b) => a.localeCompare(b, 'de')));
    expect(labels).toEqual(
      expect.arrayContaining(['Afrikaans', 'Deutsch', 'Englisch', 'Französisch', 'Kantonesisch']),
    );
    expect(deHome).toContain('data-language="German">Deutsch</li>');
    expect(deHome).toContain('aria-label="Sprachen suchen"');
    expect(deHome).toContain('data-empty="Keine Treffer.');
  });

  it('uses the German language name as the subject so adjectives keep their listed ending', () => {
    const other = deHome.match(/id="language-others">([^]*?)<\/p>/)?.[1];
    expect(other).toContain(
      'Für Terminbeschreibungen sollte <span>jede der anderen hier aufgeführten Sprachen</span> gut funktionieren.',
    );
    const egyptian = deHome.match(/data-language="Egyptian Arabic">([^<]+)<\/li>/)?.[1];
    expect(other?.replace(/<span>[^<]+<\/span>/, String(egyptian))).toContain(
      'Für Terminbeschreibungen sollte Ägyptisches Arabisch gut funktionieren.',
    );
  });

  it('inlines the theme script everywhere and the demos and beta download only on the homepage', () => {
    const english = [home, imprint, notFound, privacy, terms, accounts];
    const german = [deHome, deImprint, deNotFound, dePrivacy, deTerms, deAccounts];
    for (const html of [...english, ...german]) {
      expect(html).toMatch(
        german.includes(html)
          ? /^<!doctype html><html lang="de">/i
          : /^<!doctype html><html lang="en">/i,
      );
      expect(html).not.toMatch(/{{|i18next|<astro-island/);
      expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/[^"]+\.css">/);
      expect(html).toContain('name="viewport"');
      expect(html.match(/<script/g)).toHaveLength(html === home || html === deHome ? 5 : 1);
      expect(html).not.toMatch(/<script[^>]*\ssrc=/);
      const script = html.indexOf('maytide-theme');
      expect(script).toBeGreaterThan(-1);
      expect(script).toBeLessThan(html.indexOf('<body'));
      expect(html).toContain('<meta name="color-scheme" content="light dark">');
      // The first link on the page skips the nav.
      expect(html.match(/<a [^>]*>/)?.[0]).toContain('href="#main"');
      expect(html).toContain('id="main"');
    }
  });

  it('preloads the same subset font that the page actually uses', async () => {
    for (const html of [home, imprint, notFound, privacy, terms, accounts]) {
      const font = html.match(/<link rel="preload" as="font"[^>]+href="([^"]+\.woff2)"/)?.[1];
      expect(font).toMatch(/^\/assets\/InterVariable-[\da-f]{8}\.woff2$/);
      expect(html).toContain(`url(${font})`);
      const { size } = await stat(join(dist, font ?? ''));
      expect(size).toBeGreaterThan(0);
      const full = await stat(new URL('../../../brand/fonts/InterVariable.woff2', import.meta.url));
      expect(size).toBeLessThan(full.size);
    }
  });

  it('puts the home sections and the calls to action on the front page', () => {
    for (const id of ['ai', 'features', 'privacy', 'roadmap', 'download']) {
      expect(home).toContain(`id="${id}"`);
    }
    expect(home).toContain('Download Mac beta');
    expect(home).toContain('href="/privacy"');
    expect(home).toContain('<link rel="canonical" href="https://maytide.app/">');
  });

  it('keeps language support beside the Assistant demo and puts the details behind the link', () => {
    const ai = home.split('id="ai"')[1]?.split('</section>')[0] ?? '';
    const note = ai.split('id="languages"')[1]?.split('</button>')[0] ?? '';
    expect(note.replaceAll(/<[^>]+>/g, '')).toContain('Works best in English and German.');
    expect(note).toMatch(/popovertarget="language-guide"/i);
    expect(note).toContain('What about other languages?');
    expect(note).not.toMatch(/201|Qwen|dictation/i);
    expect(home).not.toContain('id="languages-title"');
  });

  it('ships a browsable directory with the full language list even without scripts', async () => {
    const guide = home.split('id="language-guide"')[1]?.split('</section>')[0] ?? '';
    expect(guide).toContain('popover="auto"');
    expect(guide).toContain('Search languages');
    expect(guide).toContain('First-class support');
    expect(guide).toMatch(/describing events[^.]*should work well/i);
    expect(guide).toMatch(/use English or German[^.]*schedule[^.]*find a time/i);
    expect(guide).toContain('Settings › Dictation › Language');
    expect(guide).toMatch(/speech models[^.]*don’t add languages/i);
    expect(guide).toMatch(/macOS 27\.2[^.]*9 of the 30 languages/);
    const names = [...guide.matchAll(/<li[^>]*>([^<]+)<\/li>/g)].map((match) => match[1] ?? '');
    expect(names).toHaveLength(201);
    expect(names).toEqual([...new Set(names)].toSorted((a, b) => a.localeCompare(b, 'en')));
    expect(names).toEqual(
      expect.arrayContaining([
        'Afrikaans',
        'Hindi',
        'Norwegian Nynorsk',
        'Cantonese',
        'Ta’izzi-Adeni Arabic',
        'Zulu',
      ]),
    );

    // Keep the static site independent of workspace packages.
    const source = await readFile(
      new URL('../../../packages/ai/src/parakeetModel.ts', import.meta.url),
      'utf8',
    );
    const declaration =
      source.split('export const SPEECH_MODEL_LANGUAGES:')[1]?.split('};')[0] ?? '';
    const codes = new Set(
      [...declaration.matchAll(/'[a-z]{2}'/g)].map((match) => match[0].slice(1, -1)),
    );
    const english = new Intl.DisplayNames(['en'], { type: 'language' });
    const speech = [...codes].map((code) => english.of(code)).toSorted();
    expect(speech).toHaveLength(30);
    expect(guide).toContain(`>${speech.join(', ')}</p>`);
    const languages = names.map((name) => name.replace(/^.+ (Arabic|Chinese)$/, '$1'));
    expect(languages).toEqual(expect.arrayContaining(speech));
  });

  it('offers every platform its own download group', () => {
    for (const platform of ['mac', 'ios', 'windows', 'linux', 'android']) {
      expect(home).toContain(`data-for="${platform}"`);
    }
    // Platforms the apps are not on yet point at the roadmap.
    expect(home).toContain('Linux is <a');
    expect(home.match(/ is <a [^>]*href="\/#roadmap"/g)).toHaveLength(6);
  });

  it('limits the homepage privacy promise to direct sync in both languages', () => {
    for (const [page, heading, scope] of [
      [
        home,
        /syncs directly with your accounts/i,
        /during sync[^.]*never pass through a Naisho server/i,
      ],
      [
        deHome,
        /synchronisiert direkt mit deinen Konten/i,
        /beim Abgleich[^.]*nicht über einen Server von Naisho/i,
      ],
    ] as const) {
      const section = page.slice(page.indexOf('id="privacy"'), page.indexOf('id="roadmap"'));
      expect(section.match(/<h2\b[^>]*>(.*?)<\/h2>/s)?.[1]).toMatch(heading);
      expect(section.match(/<p\b[^>]*>(.*?)<\/p>/s)?.[1]).toMatch(scope);
    }
  });

  it('explains on-device processing and the optional model server in the privacy section', () => {
    const section = home.slice(home.indexOf('id="privacy"'), home.indexOf('id="roadmap"'));
    const ai = section.match(/<li\b[^>]*>.*?<\/li>/gs)?.find((item) => /quick add/i.test(item));
    const processing = ai?.replaceAll(/<[^>]+>/g, ' ').split(/[.;]/)[0];
    for (const term of [/find a time/i, /capture/i, /Ask your calendar/i, /iPhone/, /\bMac\b/]) {
      expect(processing).toMatch(term);
    }
    expect(processing).toMatch(/run on (?:a model of their own|an on-device model)/i);
    expect(ai).toMatch(/dictation[^.]*Apple[^.]*on-device/i);
    expect(ai).toMatch(/unless[^.]*model server/i);
  });

  it('explains on the front page that Outlook, Exchange and CalDAV work through Apple Calendar', () => {
    for (const [html, path] of [
      [home, '/outlook-exchange-caldav'],
      [deHome, '/de/outlook-exchange-caldav'],
    ] as const) {
      // The hero's list, the feature card, the section and the footer lead to the page.
      expect(html.match(new RegExp(`href="${path}"`, 'g'))).toHaveLength(4);
    }
    const section = home.slice(home.indexOf('id="accounts"'), home.indexOf('id="birthdays"'));
    expect(section).toContain('Connect through Apple Calendar.');
    expect(section).toContain('Outlook, Microsoft 365, Exchange, iCloud, CalDAV');
    expect(section).toContain('Accept or decline invitations.');
    // Six feature cards: the three account sources, then three more.
    const features = home.slice(home.indexOf('id="features"'), home.indexOf('id="accounts"'));
    expect(features.match(/<li /g)).toHaveLength(6);
  });

  it('counts the rows of the accounts table in the summary above it', () => {
    for (const [html, labels] of [
      [accounts, ['Works', 'With limits', 'In Apple Calendar', 'Not possible']],
      [deAccounts, ['Geht', 'Eingeschränkt', 'In Apple Kalender', 'Geht nicht']],
    ] as const) {
      const summary = html
        .slice(html.indexOf('id="summary"'), html.indexOf('id="table"'))
        // React's marks between two pieces of text.
        .replaceAll('<!-- -->', '');
      const table = html.slice(html.indexOf('id="table"'), html.indexOf('id="invitations"'));
      const answers = [...table.matchAll(/<tr\b.*?<\/tr>/gs)]
        .map((row) => [...row[0].matchAll(/<span class="font-medium">([^<]+)<\/span>/g)])
        .filter((cells) => cells.length === 2)
        .map((cells) => cells[1]?.[1]);
      expect(summary).toContain(` ${answers.length} `);
      for (const label of labels) {
        const count = answers.filter((answer) => answer === label).length;
        expect(count).toBeGreaterThan(0);
        expect(summary).toContain(`>${count}</strong> ${label}<`);
      }
    }
  });

  it('says where invitations are answered, in the words on the buttons', () => {
    for (const html of [accounts, deAccounts]) {
      const section = html.slice(html.indexOf('id="invitations"'), html.indexOf('id="compare"'));
      expect(section).toContain('Answer in Calendar');
      expect(section).toContain('Respond…');
    }
  });

  it('leads from the accounts page to the roadmap', () => {
    for (const [html, href] of [
      [accounts, '/#roadmap'],
      [deAccounts, '/de#roadmap'],
    ] as const) {
      // Past the header, which has the same link on every page.
      const next = html.slice(html.indexOf('id="next"'), html.indexOf('</main>'));
      expect(next).toContain(`href="${href}"`);
    }
  });

  it('says which details a move between Google and Apple drops without a warning', () => {
    const table = accounts.slice(accounts.indexOf('id="moving"'), accounts.indexOf('id="setup"'));
    const silent = [...table.matchAll(/<tr\b.*?<\/tr>/gs)]
      .filter((row) => row[0].includes('without a warning'))
      .map((row) => row[0].match(/scope="row">([^<]+)</)?.[1]);
    expect(silent).toEqual([
      'Booked rooms',
      'Attachments',
      'Changes to single dates of a repeating event',
      'Email reminders',
      'Alerts at a fixed time or after the event starts',
      'The “Private” mark',
      'A color set for just this event',
    ]);
  });

  it('shows both birthday schedules without JavaScript and lets Mom’s extra reminder go up to 8 weeks ahead', () => {
    const start = home.indexOf('id="birthdays"');
    const features = home.slice(home.indexOf('id="features"'), start);
    expect(features).toContain('href="#birthdays"');
    expect(features).toContain('8 weeks');
    const demo = home.slice(start, home.indexOf('id="privacy"'));
    expect(demo).toContain('Exceptions');
    const [everyone, mom = ''] = demo
      .slice(demo.indexOf('Everyone</h3>'))
      .split('Mom’s birthday</h3>');
    expect(everyone).toContain('Everyone');
    for (const schedule of [everyone, mom]) {
      expect(schedule).toContain('On the day');
      expect(schedule).toContain('1 day before');
    }
    expect(everyone).not.toContain('<select');
    expect(mom).toContain('aria-label="Extra reminder for Mom’s birthday"');
    expect(mom).toMatch(/<option [^>]*selected[^>]*>10 days before<\/option>/);
    const choices = [...mom.matchAll(/<option [^>]*>(\d+) (week|weeks|days) before<\/option>/g)];
    expect(choices.map(([, count, unit]) => Number(count) * (unit === 'days' ? 1 : 7))).toEqual(
      Array.from({ length: 55 }, (_, index) => index + 2),
    );
    expect(mom).toContain('1 week before');
    expect(mom).toContain('8 weeks before');
    expect(mom).toContain('Use defaults');
  });

  it('lists the roadmap: native Outlook and JMAP, then Android, Windows and Linux', () => {
    const nav = home.slice(home.indexOf('<header'), home.indexOf('</header>'));
    expect(nav).toContain('href="/#roadmap"');
    const roadmap = home.slice(home.indexOf('id="roadmap"'), home.indexOf('id="download"'));
    const items = [...roadmap.matchAll(/<strong[^>]*>([^<]+)<\/strong>/g)].map((match) => match[1]);
    expect(items).toEqual([
      'Native Microsoft Outlook',
      'Native JMAP',
      'Android',
      'Windows',
      'Linux',
    ]);
  });

  it('swaps the screenshots and lockups by color scheme', () => {
    const sources = home.match(/<source [^>]*data-theme-source="dark"[^>]*>/g) ?? [];
    // Both lockups, the two stills and the saved dinner on the Mac.
    expect(sources).toHaveLength(5);
    for (const source of sources) {
      expect(source).toContain('media="(prefers-color-scheme: dark)"');
      // React writes the attribute as `srcSet`; HTML attribute names are case-insensitive.
      expect(source).toMatch(/srcset="[^"]+"/i);
    }
    expect(home).toMatch(/fetchpriority="high"/i);
  });

  it('keeps both movies out of the initial download and ships the matching media and controls', async () => {
    const video = home.match(/<video [^>]+>/)?.[0] ?? '';
    expect(video).toMatch(/muted/i);
    expect(video).toMatch(/playsinline/i);
    expect(video).toContain('preload="none"');
    expect(video).not.toMatch(/\ssrc=/);
    for (const theme of ['dark', 'light']) {
      const path = video.match(new RegExp(`data-${theme}="([^"]+)"`))?.[1] ?? '';
      expect(path).toContain(`/assets/add-event-${theme}.`);
      expect((await stat(join(dist, path))).size).toBeGreaterThan(0);
    }
    expect(home).toContain('aria-label="Replay animation"');
    expect(home).toContain('class="hero-controls" hidden');
    // Both glyphs reach (20, 21). A smaller viewBox crops the second pause bar.
    expect(home).toMatch(/<button [^>]*data-play[^>]*><svg [^>]*viewBox="0 0 24 24"/);
    expect(home).toContain('Dinner with Jamie');
  });

  it('has a scheme switch in the footer on every page', () => {
    for (const html of [home, imprint, notFound, privacy, terms, accounts]) {
      for (const choice of ['auto', 'light', 'dark']) {
        expect(html).toContain(`data-set-theme="${choice}"`);
      }
      expect(html).toContain('aria-pressed="true"');
    }
  });

  it('shows the free beta and the planned one-time prices beside both downloads', () => {
    const hero = home.slice(home.indexOf('<main'), home.indexOf('id="ai"'));
    const download = home.split('id="download"')[1]?.split('</section>')[0] ?? '';
    for (const section of [hero, download]) {
      const steps = section.match(/<ol\b[^>]*>(.*?)<\/ol>/s)?.[1] ?? '';
      const [beta, launch] = steps.split('</li>');
      expect(beta).toContain('Free during beta');
      expect(beta).toContain('Download Mac beta');
      expect(launch).toContain('Pay once per app after beta');
      expect(launch).toContain('About €40 for Mac and €20 for iPhone, including VAT.');
    }
  });

  it('links the hero and download section to the rolling Mac beta on every platform', () => {
    const hero = home.slice(home.indexOf('<main'), home.indexOf('id="ai"'));
    const band = home.slice(home.indexOf('id="download"'));
    const section = band.slice(0, band.indexOf('</section>'));
    for (const area of [hero, section]) {
      const groups = area.split('data-for="').slice(1);
      expect(groups).toHaveLength(5);
      for (const group of groups) {
        expect(group).toContain('href="https://github.com/nikgraf/calendar/releases/tag/beta"');
        expect(group).toContain('Download Mac beta');
      }
    }
    expect(hero).toContain('href="/#download">iPhone details</a>');
    expect(section).toContain('Apple silicon');
    expect(section).toContain('macOS 27');
    expect(section).toMatch(/Google sign-in[^.]*100 accounts/i);
    expect(section).toContain('unverified app');
    expect(section).toContain('iPhone app is in private testing');
    expect(section).not.toContain('href="/#download"');
  });

  it('gives an app without a public link no button in the download band once the other has one', () => {
    const mac = 'https://example.com/Maytide.zip';
    const band = renderToStaticMarkup(
      <DownloadActions lang="en" releases={{ mac }} tone="inverted" />,
    );
    expect(band).toContain(`href="${mac}"`);
    expect(band).not.toContain('href="/#download"');
    expect(band).not.toContain('Get it for iPhone');
    // Android's group falls back to the Mac as its one button, under the note.
    const android = band.slice(band.indexOf('data-for="android"'));
    expect(android).toContain('Android is <a');
    expect(android).toContain('Download Mac beta');
    expect(band).toContain('text-on-primary/70');
    // The roadmap link in the band's note stays light on the ink.
    expect(android).toMatch(/<a class="text-on-primary underline[^"]*" href="\/#roadmap"/);
    expect(band).not.toContain('text-ink-secondary');

    // Above the band, the iPhone button still leads down to it.
    const hero = renderToStaticMarkup(<DownloadActions lang="en" releases={{ mac }} />);
    expect(hero).toContain('href="/#download"');
    expect(hero).toContain('iPhone details');
  });

  it('leads from a page that does not exist back to the front page', () => {
    expect(notFound).toContain('<title>Page not found — Maytide</title>');
    const main = notFound.slice(notFound.indexOf('id="main"'), notFound.indexOf('</main>'));
    expect(main).toContain('<a href="/">');
  });

  it('names the company in the footer of every page and links its imprint', () => {
    for (const html of [home, imprint, notFound, privacy, terms, accounts]) {
      const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
      expect(footer).toContain('href="/terms">Terms of use</a>');
      expect(footer).toContain('href="/privacy">Privacy policy</a>');
      expect(footer).toContain('a project of Naisho GmbH');
      expect(footer).toMatch(/<a [^>]*href="\/imprint"[^>]*>Imprint<\/a>/);
    }
  });

  it('identifies the operator and gives the same contact and trade details in both imprints', () => {
    expect(imprint).toContain('<title>Imprint — Maytide</title>');
    expect(imprint).toContain('<link rel="canonical" href="https://maytide.app/imprint">');
    expect(imprint).toContain('media owner');
    expect(deImprint).toContain('Medieninhaberin');
    for (const html of [imprint, deImprint]) {
      const article = articleOf(html);
      for (const detail of [
        'Naisho GmbH',
        'Zollergasse 2/18',
        'ATU77917747',
        'FN 575621 b',
        'Handelsgericht Wien',
        'href="mailto:maytide@naisho.org"',
        'href="https://www.naisho.org/"',
        'Wirtschaftskammer Wien',
        'Magistratisches Bezirksamt',
        'Gesetzesnummer=10007517',
      ]) {
        expect(article).toContain(detail);
      }
    }
  });

  it('links the beta terms at both download locations in each language', () => {
    for (const [page, route] of [
      [home, '/terms'],
      [deHome, '/de/nutzungsbedingungen'],
    ] as const) {
      const lists = [...page.matchAll(/<ol\b[^>]*download-steps[^>]*>(.*?)<\/ol>/gs)];
      expect(lists).toHaveLength(2);
      for (const list of lists) {
        expect(list[1]?.split('</li>')[0]).toContain(`href="${route}"`);
      }
    }
  });

  it('distinguishes official betas from source builds in both languages', async () => {
    const revision = terms.match(/Version (\d+) · (\d+ \w+ \d{4})<\/em>/);
    if (!revision) {
      throw new Error('Missing beta terms version or date');
    }
    const germanDate = new Intl.DateTimeFormat('de', { dateStyle: 'long', timeZone: 'UTC' });
    expect(deTerms).toContain(
      `Version ${revision[1]} · ${germanDate.format(new Date(`${revision[2]} UTC`))}</em>`,
    );
    const source = await readFile(new URL('../../../TERMS.md', import.meta.url), 'utf8');
    const headings = [...source.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings.length).toBeGreaterThan(0);
    expect([...terms.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((match) => match[1])).toEqual(
      headings,
    );
    expect(deTerms.match(/<h2 /g)).toHaveLength(headings.length);
    for (const [page, duration, link] of [
      [terms, 'less than 32', 'https://maytide.app/privacy'],
      [deTerms, 'weniger als 32', '/de/datenschutz'],
    ] as const) {
      const article = articleOf(page);
      expect(article).toContain('PolyForm Free Trial');
      expect(article).toContain(duration);
      expect(article).toContain('mailto:maytide@naisho.org');
      expect(article).toContain('TestFlight');
      expect(article).toContain(`href="${link}"`);
    }
  });

  it('explains support, legal bases and the right to complain in both languages', () => {
    for (const article of [articleOf(privacy), articleOf(dePrivacy)]) {
      expect(article).toContain('https://dsb.gv.at/eingabe-an-die-dsb/beschwerde');
      expect(article).toContain('maytide-theme');
      expect(article).toContain('TestFlight');
      expect(article).toContain('6(1)(f)');
    }
    expect(privacy).not.toContain('We do not collect, sell, share or transfer');
    expect(dePrivacy).not.toContain('Wir erheben und verkaufen');
  });

  it('explains who receives a request for the Mac beta in the website privacy notice', () => {
    const website = privacy.split('id="the-website"')[1]?.split('<h2')[0];
    expect(website).toMatch(/Mac beta[^.]*GitHub[^.]*IP address/i);
  });

  it('renders the privacy policy from its Markdown', async () => {
    expect(privacy).toContain('<title>Privacy Policy — Maytide</title>');
    expect(privacy).toContain('<h1 id="privacy-policy">Privacy Policy</h1>');
    const policy = await readFile(new URL('../../../PRIVACY.md', import.meta.url), 'utf8');
    const headings = [...policy.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings.length).toBeGreaterThan(0);
    expect([...privacy.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((match) => match[1])).toEqual(
      headings,
    );
    expect(privacy).toContain('<link rel="canonical" href="https://maytide.app/privacy">');
    // The policy itself, not only the footer, says who "we" is.
    const contact = privacy.slice(privacy.indexOf('id="contact"'), privacy.indexOf('</article>'));
    expect(contact).toContain('Naisho GmbH, Zollergasse 2/18');
  });
});
