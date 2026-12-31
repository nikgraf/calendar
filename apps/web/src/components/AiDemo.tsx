import { MicIcon, SparkleIcon } from './icons.tsx';
import type { Language } from '../links.ts';

/**
 * The Mac editor as a quick-add turn fills it, then a second phrase adds
 * an alert, on a 16 s loop drawn by the `ai-*` keyframes in site.css. Under
 * `prefers-reduced-motion` nothing moves and the finished form shows.
 */
export function AiDemo({ lang }: { lang: Language }) {
  const de = lang === 'de';
  return (
    <div
      aria-label={
        de
          ? 'Im Mac-Editor füllt „Abendessen mit Jane morgen um 19 Uhr im Nobu, lade jane@example.com ein“ Titel, Datum, Uhrzeit, Ort und Gast aus. „Erinnere mich 30 Minuten vorher“ fügt eine Erinnerung hinzu.'
          : 'The Mac editor: “Dinner with Jane tomorrow at 7 at Nobu, invite jane@example.com” is typed into the Describe it field, and the title, date, time, place and guest fill in. Then “Remind me 30 minutes before” adds an alert.'
      }
      className="ai flex w-full max-w-[440px] flex-col gap-3.5 rounded-[14px] border border-hairline bg-surface p-4 text-[13px]"
      role="img"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{de ? 'Neuer Termin' : 'New event'}</span>
        <span className="text-ink-secondary">Esc</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-xs text-ink-secondary">
          <SparkleIcon className="text-ink" />
          {de ? 'Termin beschreiben' : 'Describe it'}
        </span>
        <div className="flex flex-wrap items-start justify-end gap-2 rounded-control border border-hairline-strong px-2.5 py-2">
          <span className="relative min-w-0 flex-[1_1_130px] leading-[1.4] wrap-anywhere">
            <span className="ai-placeholder text-ink-secondary">
              {de ? 'Morgen um 13 Uhr mit Sarah essen' : 'Lunch with Sarah tomorrow at 1'}
            </span>
            {/* Phrases appear chunk by chunk; inline chunks wrap like the text would at any width. */}
            <span className="ai-p1 block">
              <span className="ai-c1">{de ? 'Abendessen mit Jane ' : 'Dinner with Jane '}</span>
              <span className="ai-c2">{de ? 'morgen um 19 Uhr ' : 'tomorrow at 7 '}</span>
              <span className="ai-c3">{de ? 'im Nobu, ' : 'at Nobu, '}</span>
              <span className="ai-c4">
                {de ? 'lade jane@example.com ein' : 'invite jane@example.com'}
              </span>
            </span>
            <span className="ai-p2 block">
              <span className="ai-c5">{de ? 'Erinnere mich ' : 'Remind me '}</span>
              <span className="ai-c6">{de ? '30 Minuten vorher' : '30 minutes before'}</span>
            </span>
          </span>
          <MicIcon className="mt-0.5 flex-none text-ink-secondary" size={16} />
          <span className="ai-apply rounded-[6px] bg-primary px-2 py-1 text-xs font-medium text-on-primary">
            {de ? 'Übernehmen' : 'Apply'}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-hairline pt-3.5">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{de ? 'Titel' : 'Title'}</span>
          <span className="ai-f rounded-[6px] px-2.5 py-2">
            {de ? 'Abendessen mit Jane' : 'Dinner with Jane'}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{de ? 'Datum' : 'Date'}</span>
          <span className="ai-f ai-f2 rounded-[6px] px-2.5 py-2">
            {de ? 'Fr., 30. Okt. 2026' : 'Fri, Oct 30, 2026'}
          </span>
        </div>
        <div className="flex gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-ink-secondary">Start</span>
            <span className="ai-f ai-f3 rounded-[6px] px-2.5 py-2">{de ? '19:00' : '7:00 PM'}</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-ink-secondary">{de ? 'Ende' : 'End'}</span>
            <span className="ai-f ai-f3 rounded-[6px] px-2.5 py-2">{de ? '20:00' : '8:00 PM'}</span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{de ? 'Ort' : 'Location'}</span>
          <span className="ai-f ai-f4 rounded-[6px] px-2.5 py-2">Nobu</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{de ? 'Gäste' : 'Guests'}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="ai-f ai-f5 rounded-full px-2.5 py-1 font-medium">
              jane@example.com
            </span>
            <span className="px-0.5 py-1 text-ink-secondary">
              {de ? 'Gast hinzufügen' : 'Add someone'}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-secondary">{de ? 'Erinnerung' : 'Alert'}</span>
          <span className="ai-f ai-f6 rounded-[6px] px-2.5 py-2">
            {de ? '30 Minuten vorher' : '30 minutes before'}
          </span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="ai-reading text-xs text-ink-secondary">{de ? 'Lese…' : 'Reading…'}</span>
        <div className="flex gap-2">
          <span className="rounded-control border border-hairline-strong px-3.5 py-2 font-medium">
            {de ? 'Abbrechen' : 'Cancel'}
          </span>
          <span className="rounded-control bg-primary px-3.5 py-2 font-medium text-on-primary">
            {de ? 'Speichern' : 'Save'}
          </span>
        </div>
      </div>
    </div>
  );
}
