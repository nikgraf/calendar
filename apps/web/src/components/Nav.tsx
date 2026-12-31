import lockupDark from '../../../../brand/logos/lockup-horizontal-dark.svg?url';
import lockupLight from '../../../../brand/logos/lockup-horizontal-light.svg?url';
import { GlobeIcon } from './icons.tsx';
import { ThemePicture } from './ThemePicture.tsx';
import { type Language, pages } from '../links.ts';

const items = [
  { de: 'Lokale KI', en: 'On-device AI', href: '#ai' },
  { de: 'Funktionen', en: 'Features', href: '#features' },
  { de: 'Datenschutz', en: 'Privacy', href: '#privacy' },
  { de: 'Ausblick', en: 'Roadmap', href: '#roadmap' },
];

export function Nav({ lang, paths }: { lang: Language; paths: Record<Language, string> }) {
  const home = pages.home[lang];
  const other = lang === 'de' ? 'en' : 'de';
  return (
    <header className="border-b border-hairline">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4 text-sm font-medium sm:px-8">
        <a
          aria-label={lang === 'de' ? 'Maytide Startseite' : 'Maytide home'}
          className="mr-auto inline-flex items-center"
          href={home}
        >
          <ThemePicture
            alt=""
            className="block h-[30px] w-auto"
            dark={lockupDark}
            height={30}
            light={lockupLight}
            width={128}
          />
        </a>
        <nav
          aria-label={lang === 'de' ? 'Hauptnavigation' : 'Primary'}
          className="flex flex-wrap items-center gap-x-6 gap-y-2"
        >
          {items.map((item) => (
            <a
              className="py-2 no-underline hover:text-ink-secondary"
              href={home + item.href}
              key={item.href}
            >
              {item[lang]}
            </a>
          ))}
        </nav>
        <a
          className="inline-flex items-center gap-1.5 py-2 no-underline hover:text-ink-secondary"
          href={paths[other]}
          hrefLang={other}
          lang={other}
        >
          <GlobeIcon size={16} />
          {other === 'de' ? 'Deutsch' : 'English'}
        </a>
        <a
          className="rounded-control bg-primary px-3.5 py-2 text-on-primary no-underline hover:bg-primary-hover"
          href={home + '#download'}
        >
          Download
        </a>
      </div>
    </header>
  );
}
