import { CakeIcon, PeopleIcon } from './icons.tsx';
import type { Language } from '../links.ts';

// One reminder per day. Both schedules already cover the birthday and the day before.
const extraDays = Array.from({ length: 8 * 7 - 1 }, (_, index) => index + 2);

function reminderLabel(days: number, lang: Language) {
  if (days % 7 === 0) {
    if (lang === 'de') {
      return days === 7 ? '1 Woche vorher' : `${days / 7} Wochen vorher`;
    }
    return days === 7 ? '1 week before' : `${days / 7} weeks before`;
  }
  return lang === 'de' ? `${days} Tage vorher` : `${days} days before`;
}

function SharedReminders({ lang }: { lang: Language }) {
  const de = lang === 'de';
  return (
    <>
      <li>
        <span>{de ? 'Am Geburtstag' : 'On the day'}</span>
        <time dateTime="09:00">{de ? '09:00' : '9:00 AM'}</time>
      </li>
      <li>
        <span>{de ? '1 Tag vorher' : '1 day before'}</span>
        <time dateTime="18:00">{de ? '18:00' : '6:00 PM'}</time>
      </li>
    </>
  );
}

export function BirthdayDemo({ lang }: { lang: Language }) {
  const de = lang === 'de';
  return (
    <div
      aria-label={de ? 'Beispiel für Geburtstagserinnerungen' : 'Example birthday reminders'}
      className="birthday-demo"
      role="group"
    >
      <div className="birthday-card">
        <h3>
          <span className="bg-event-mint text-on-event-mint">
            <PeopleIcon size={22} />
          </span>
          {de ? 'Alle' : 'Everyone'}
        </h3>
        <ul>
          <SharedReminders lang={lang} />
        </ul>
      </div>
      <div className="birthday-card">
        <h3>
          <span className="bg-event-blush text-on-event-blush">
            <CakeIcon size={22} />
          </span>
          {de ? 'Mamas Geburtstag' : 'Mom’s birthday'}
        </h3>
        <ul>
          <SharedReminders lang={lang} />
          <li id="mom-extra">
            <select
              aria-label={
                de
                  ? 'Zusätzliche Erinnerung an Mamas Geburtstag'
                  : 'Extra reminder for Mom’s birthday'
              }
              defaultValue={10}
            >
              {extraDays.map((days) => (
                <option key={days} value={days}>
                  {reminderLabel(days, lang)}
                </option>
              ))}
            </select>
            <time dateTime="18:00">{de ? '18:00' : '6:00 PM'}</time>
          </li>
        </ul>
        <p hidden>{de ? 'Wie bei allen' : 'Same as everyone'}</p>
        <button
          aria-controls="mom-extra"
          aria-expanded="true"
          data-add={de ? 'Erinnerung hinzufügen' : 'Add reminder'}
          hidden
          type="button"
        >
          {de ? 'Standard verwenden' : 'Use defaults'}
        </button>
      </div>
    </div>
  );
}
