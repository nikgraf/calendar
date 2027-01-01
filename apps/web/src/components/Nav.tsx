import { translator } from '../i18n.ts';
import lockupDark from '../../../../brand/logos/lockup-horizontal-dark.svg?url';
import lockupLight from '../../../../brand/logos/lockup-horizontal-light.svg?url';
import { CheckIcon } from './icons.tsx';
import { ThemePicture } from './ThemePicture.tsx';
import { type Language, pages } from '../links.ts';

const sections = ['ai', 'features', 'privacy', 'roadmap'] as const;
const languageRow = 'flex min-h-10 items-center justify-between rounded-control px-3';

export function Nav({ lang, paths }: { lang: Language; paths: Record<Language, string> }) {
  const t = translator(lang);
  const home = pages.home[lang];
  return (
    <header className="border-b border-hairline">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4 text-sm font-medium sm:px-8">
        <a aria-label={t('nav.home')} className="mr-auto inline-flex items-center" href={home}>
          <ThemePicture
            alt=""
            className="block h-[30px] w-auto"
            dark={lockupDark}
            height={30}
            light={lockupLight}
            width={128}
          />
        </a>
        <nav aria-label={t('nav.primary')} className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {sections.map((section) => (
            <a
              className="py-2 no-underline hover:text-ink-secondary"
              href={home + '#' + section}
              key={section}
            >
              {t(`nav.${section}`)}
            </a>
          ))}
        </nav>
        <button
          aria-label={t('nav.languageMenu')}
          className="-mx-2 -my-0.5 inline-flex h-10 min-w-12 cursor-pointer items-center justify-center gap-1.5 rounded-control text-[13px] tracking-wide text-ink-secondary hover:bg-weekend hover:text-ink"
          popoverTarget="site-language"
          type="button"
        >
          {lang.toUpperCase()}
        </button>
        <div
          className="m-auto w-36 rounded-xl border border-hairline bg-surface-raised p-1 text-[13px] text-ink shadow-md"
          id="site-language"
          popover="auto"
        >
          {(['en', 'de'] as const).map((code) =>
            code === lang ? (
              <span aria-current="true" className={languageRow} key={code}>
                {t('nav.language')}
                <CheckIcon className="text-ink-secondary" size={16} />
              </span>
            ) : (
              <a
                className={`${languageRow} no-underline hover:bg-weekend`}
                href={paths[code]}
                hrefLang={code}
                key={code}
                lang={code}
              >
                {translator(code)('nav.language')}
              </a>
            ),
          )}
        </div>
        <a
          className="rounded-control bg-primary px-3.5 py-2 text-on-primary no-underline hover:bg-primary-hover"
          href={home + '#download'}
        >
          {t('nav.download')}
        </a>
      </div>
    </header>
  );
}
