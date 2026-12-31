import { demoTime, translator } from '../i18n.ts';
import { CakeIcon, PeopleIcon } from './icons.tsx';
import type { Language } from '../links.ts';

// One reminder per day. Both schedules already cover the birthday and the day before.
const extraDays = Array.from({ length: 8 * 7 - 1 }, (_, index) => index + 2);

function SharedReminders({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <>
      <li>
        <span>{t('birthday.onDay')}</span>
        <time dateTime="09:00">{demoTime(lang, 9)}</time>
      </li>
      <li>
        <span>{t('birthday.days', { count: 1 })}</span>
        <time dateTime="18:00">{demoTime(lang, 18)}</time>
      </li>
    </>
  );
}

export function BirthdayDemo({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <div aria-label={t('birthday.description')} className="birthday-demo" role="group">
      <div className="birthday-card">
        <h3>
          <span className="bg-event-mint text-on-event-mint">
            <PeopleIcon size={22} />
          </span>
          {t('birthday.everyone')}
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
          {t('birthday.mom')}
        </h3>
        <ul>
          <SharedReminders lang={lang} />
          <li id="mom-extra">
            <select aria-label={t('birthday.extra')} defaultValue={10}>
              {extraDays.map((days) => (
                <option key={days} value={days}>
                  {days % 7 === 0
                    ? t('birthday.weeks', { count: days / 7 })
                    : t('birthday.days', { count: days })}
                </option>
              ))}
            </select>
            <time dateTime="18:00">{demoTime(lang, 18)}</time>
          </li>
        </ul>
        <p hidden>{t('birthday.same')}</p>
        <button
          aria-controls="mom-extra"
          aria-expanded="true"
          data-add={t('birthday.add')}
          hidden
          type="button"
        >
          {t('birthday.reset')}
        </button>
      </div>
    </div>
  );
}
