import { translator } from '../i18n.ts';
import { GlobeIcon } from './icons.tsx';
import { aliases, examples, languages, speechLanguages } from '../assistantLanguages.ts';
import type { Language } from '../links.ts';

const control = 'size-11 shrink-0 cursor-pointer rounded-full bg-fill text-ink hover:bg-selection';

export function LanguageList({ lang }: { lang: Language }) {
  const t = translator(lang);
  const entries = languages(lang);
  const search = t('languages.search');
  return (
    <div
      className="flex items-center gap-3 border-t border-hairline pt-5 text-[15px] text-ink-secondary"
      id="languages"
    >
      <GlobeIcon className="shrink-0" size={20} />
      <div>
        {t('languages.worksBest')}
        <strong className="font-medium text-ink">{t('languages.primary')}</strong>
        {t('languages.and')}
        <strong className="font-medium text-ink">{t('languages.secondary')}</strong>.
        <br />
        <button
          className="inline-flex cursor-pointer items-center gap-1.5 py-1 text-left font-medium text-ink underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
          popoverTarget="language-guide"
          type="button"
        >
          {t('languages.more')}
          <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
            <path
              d="M4 12 12 4M4 4h8v8"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
          </svg>
        </button>
      </div>
      <div
        aria-labelledby="language-title"
        className="m-auto rounded-window border border-hairline bg-surface text-ink shadow-xl"
        id="language-guide"
        popover="auto"
        role="dialog"
      >
        <div className="flex items-center gap-3 py-4">
          <button
            aria-label={t('languages.back')}
            className={control}
            hidden
            id="language-back"
            type="button"
          >
            ←
          </button>
          <h3 className="flex-1 text-lg font-semibold tracking-tight" id="language-title">
            {t('languages.title')}
          </h3>
          <button
            aria-label={t('languages.close')}
            className={control}
            popoverTarget="language-guide"
            popoverTargetAction="hide"
            type="button"
          >
            <svg
              aria-hidden="true"
              className="mx-auto"
              fill="none"
              height="18"
              viewBox="0 0 24 24"
              width="18"
            >
              <path
                d="m6 6 12 12M18 6 6 18"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="2"
              />
            </svg>
          </button>
        </div>
        <div id="language-index">
          <label className="relative mb-4 block" hidden>
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute top-3.5 left-4 text-ink-secondary"
              fill="none"
              height="20"
              viewBox="0 0 24 24"
              width="20"
            >
              <circle cx="10.5" cy="10.5" r="7.5" stroke="currentColor" strokeWidth="1.6" />
              <path d="m16 16 5 5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
            </svg>
            <input
              aria-label={search}
              autoComplete="off"
              className="w-full rounded-control bg-fill py-3 pr-4 pl-12 text-base placeholder:text-ink-secondary"
              placeholder={search}
              type="search"
            />
          </label>
          <p
            className="mb-3 text-sm text-ink-secondary"
            data-empty={t('languages.empty')}
            data-many={t('languages.match', { count: 2 })}
            data-one={t('languages.match', { count: 1 })}
            role="status"
          >
            {t('languages.total', { count: entries.length })}
          </p>
          <ul className="grid content-start gap-x-6 text-sm sm:grid-cols-3">
            {entries.map(({ label, name }) => (
              <li data-alias={aliases[name]} data-language={name} key={name}>
                {label}
              </li>
            ))}
          </ul>
        </div>
        <div className="pb-6" id="language-info">
          <h4 className="mb-3 text-2xl font-semibold tracking-tight">
            {t('languages.expectations')}
          </h4>
          <p className="mb-3 text-ink-secondary" id="language-first">
            <strong className="font-medium text-ink">{t('languages.firstTitle')}</strong>
            {t('languages.firstBody')}
          </p>
          <p className="mb-3 text-ink-secondary" id="language-others">
            {t('languages.otherStart')}
            <span>{t('languages.otherLanguages')}</span>
            {t('languages.otherEnd')}
          </p>
          {Object.entries(examples).map(([name, [code, phrase]]) => (
            <blockquote
              className="my-4 w-fit rounded-r-control border-l-4 border-event-mint-edge bg-event-mint px-4 py-3 text-base text-on-event-mint"
              data-language={name}
              hidden
              key={name}
              lang={code}
            >
              {phrase}
            </blockquote>
          ))}
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer py-3 font-medium">
              {t('languages.dictation')}
            </summary>
            <p className="mb-3 text-ink-secondary">{t('languages.dictationBody')}</p>
            <p className="mb-2 font-medium">{t('languages.dictationExample')}</p>
            <p className="text-ink-secondary">{speechLanguages(lang)}</p>
          </details>
        </div>
      </div>
    </div>
  );
}
