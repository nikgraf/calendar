import { demoTime, translator } from '../i18n.ts';
import { MicIcon, SparkleIcon } from './icons.tsx';
import type { Language } from '../links.ts';

/**
 * The Mac editor as a quick-add turn fills it, then a second phrase adds
 * an alert, on a 16 s loop drawn by the `ai-*` keyframes in site.css. Under
 * `prefers-reduced-motion` nothing moves and the finished form shows.
 */
export function AiDemo({ lang }: { lang: Language }) {
  const t = translator(lang);
  const dinner = Date.UTC(2026, 9, 30);
  const date = new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    weekday: 'short',
    year: 'numeric',
  });
  return (
    <div
      aria-label={t('editor.description')}
      className="ai flex w-full max-w-[440px] flex-col gap-3.5 rounded-[14px] border border-hairline bg-surface p-4 text-[13px]"
      role="img"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{t('editor.newEvent')}</span>
        <span className="text-ink-secondary">{t('editor.escape')}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-xs text-ink-secondary">
          <SparkleIcon className="text-ink" />
          {t('editor.describe')}
        </span>
        <div className="flex flex-wrap items-start justify-end gap-2 rounded-control border border-hairline-strong px-2.5 py-2">
          <span className="relative min-w-0 flex-[1_1_130px] leading-[1.4] wrap-anywhere">
            <span className="ai-placeholder text-ink-secondary">{t('editor.placeholder')}</span>
            {/* Phrases appear chunk by chunk; inline chunks wrap like the text would at any width. */}
            <span className="ai-p1 block">
              <span className="ai-c1">{t('editor.dinner')} </span>
              <span className="ai-c2">{t('editor.when')}</span>
              <span className="ai-c3">{t('editor.where')}</span>
              <span className="ai-c4">{t('editor.invite')}</span>
            </span>
            <span className="ai-p2 block">
              <span className="ai-c5">{t('editor.remind')}</span>
              <span className="ai-c6">{t('editor.alertTime')}</span>
            </span>
          </span>
          <MicIcon className="mt-0.5 flex-none text-ink-secondary" size={16} />
          <span className="ai-apply rounded-[6px] bg-primary px-2 py-1 text-xs font-medium text-on-primary">
            {t('editor.apply')}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-hairline pt-3.5">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{t('editor.title')}</span>
          <span className="ai-f rounded-[6px] px-2.5 py-2">{t('editor.dinner')}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{t('editor.date')}</span>
          <span className="ai-f ai-f2 rounded-[6px] px-2.5 py-2">{date.format(dinner)}</span>
        </div>
        <div className="flex gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-ink-secondary">{t('editor.start')}</span>
            <span className="ai-f ai-f3 rounded-[6px] px-2.5 py-2">{demoTime(lang, 19)}</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-ink-secondary">{t('editor.end')}</span>
            <span className="ai-f ai-f3 rounded-[6px] px-2.5 py-2">{demoTime(lang, 20)}</span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{t('editor.location')}</span>
          <span className="ai-f ai-f4 rounded-[6px] px-2.5 py-2">Nobu</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{t('editor.guests')}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="ai-f ai-f5 rounded-full px-2.5 py-1 font-medium">
              jane@example.com
            </span>
            <span className="px-0.5 py-1 text-ink-secondary">{t('editor.addGuest')}</span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{t('editor.alert')}</span>
          <span className="ai-f ai-f6 rounded-[6px] px-2.5 py-2">{t('editor.alertTime')}</span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="ai-reading text-xs text-ink-secondary">{t('editor.reading')}</span>
        <div className="flex gap-2">
          <span className="rounded-control border border-hairline-strong px-3.5 py-2 font-medium">
            {t('editor.cancel')}
          </span>
          <span className="rounded-control bg-primary px-3.5 py-2 font-medium text-on-primary">
            {t('editor.save')}
          </span>
        </div>
      </div>
    </div>
  );
}
