import { translator } from '../i18n.ts';
import { type Language, pages } from '../links.ts';

const sources = [
  { dot: 'bg-event-mint-edge', key: 'google' },
  { dot: 'bg-event-blue-edge', key: 'tasks' },
  { dot: 'bg-event-lilac-edge', key: 'apple' },
  { dot: 'bg-event-blush-edge', key: 'reminders' },
  { dot: 'border-[1.5px] border-event-lilac-edge', key: 'other' },
] as const;

/**
 * The sources the app reads and writes, as a dotted list; the hollow dot
 * is the accounts that arrive through Apple Calendar, and links to the
 * page on what works with them.
 */
export function Sources({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-sm text-ink-secondary">
      {sources.map((source) => (
        <li className="inline-flex items-center gap-2" key={source.key}>
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${source.dot}`} />
          {source.key === 'other' ? (
            <a
              className="underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
              href={pages.accounts[lang]}
            >
              {t('sources.other')}
            </a>
          ) : (
            t(`sources.${source.key}`)
          )}
        </li>
      ))}
    </ul>
  );
}
