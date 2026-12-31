import type { Language } from '../links.ts';

const sources = [
  { de: 'Google Kalender', dot: 'bg-event-mint-edge', en: 'Google Calendar' },
  { de: 'Google Tasks', dot: 'bg-event-blue-edge', en: 'Google Tasks' },
  { de: 'Apple Kalender', dot: 'bg-event-lilac-edge', en: 'Apple Calendar' },
  { de: 'Apple Erinnerungen', dot: 'bg-event-blush-edge', en: 'Apple Reminders' },
  {
    de: 'Outlook und CalDAV über Apple Kalender',
    dot: 'border-[1.5px] border-event-lilac-edge',
    en: 'Outlook and CalDAV via Apple Calendar',
  },
];

/**
 * The sources the app reads and writes, as a dotted list; the hollow dot
 * is the accounts that arrive through Apple Calendar.
 */
export function Sources({ lang }: { lang: Language }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-sm text-ink-secondary">
      {sources.map((source) => (
        <li className="inline-flex items-center gap-2" key={source.en}>
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${source.dot}`} />
          {source[lang]}
        </li>
      ))}
    </ul>
  );
}
