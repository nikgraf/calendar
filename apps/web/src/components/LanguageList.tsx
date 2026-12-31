import { GlobeIcon } from './icons.tsx';
import { aliases, examples, languages, speechLanguages } from '../assistantLanguages.ts';
import type { Language } from '../links.ts';

const control = 'size-11 shrink-0 cursor-pointer rounded-full bg-fill text-ink hover:bg-selection';

export function LanguageList({ lang }: { lang: Language }) {
  const de = lang === 'de';
  const entries = languages(lang);
  const search = de ? 'Sprachen suchen' : 'Search languages';
  return (
    <div
      className="flex items-center gap-3 border-t border-hairline pt-5 text-[15px] text-ink-secondary"
      id="languages"
    >
      <GlobeIcon className="shrink-0" size={20} />
      <div>
        {de ? 'Funktioniert am besten auf ' : 'Works best in '}
        <strong className="font-medium text-ink">{de ? 'Deutsch' : 'English'}</strong>
        {de ? ' und ' : ' and '}
        <strong className="font-medium text-ink">{de ? 'Englisch' : 'German'}</strong>.
        <br />
        <button
          className="inline-flex cursor-pointer items-center gap-1.5 py-1 text-left font-medium text-ink underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
          popoverTarget="language-guide"
          type="button"
        >
          {de ? 'Welche Sprachen gibt es noch?' : 'What about other languages?'}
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
            aria-label={de ? 'Zurück zur Sprachliste' : 'Back to languages'}
            className={control}
            hidden
            id="language-back"
            type="button"
          >
            ←
          </button>
          <h3 className="flex-1 text-lg font-semibold tracking-tight" id="language-title">
            {de ? 'Sprachen des Assistenten' : 'Assistant languages'}
          </h3>
          <button
            aria-label={de ? 'Sprachliste schließen' : 'Close languages'}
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
            data-empty={
              de
                ? 'Keine Treffer. Versuche eine andere Schreibweise oder den englischen Namen.'
                : 'No match. Try another spelling or the English name.'
            }
            data-many={de ? 'Treffer' : 'matches'}
            data-one={de ? 'Treffer' : 'match'}
            role="status"
          >
            {de
              ? `${entries.length} Sprachen und Dialekte für Terminbeschreibungen`
              : `${entries.length} languages and dialects for describing events`}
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
            {de ? 'Was du erwarten kannst' : 'What to expect'}
          </h4>
          <p className="mb-3 text-ink-secondary" id="language-first">
            <strong className="font-medium text-ink">
              {de ? 'Volle Unterstützung.' : 'First-class support.'}
            </strong>
            {de
              ? ' Wir trainieren und testen Maytide gezielt auf Deutsch und Englisch. Du kannst Termine beschreiben, Fragen zu deinem Kalender stellen und einen gemeinsamen Termin finden.'
              : ' We fine-tune and test Maytide in English and German. You can describe events, ask about your schedule and find a time to meet.'}
          </p>
          <p className="mb-3 text-ink-secondary" id="language-others">
            {de ? 'Terminbeschreibungen auf ' : 'Describing events in '}
            <span>
              {de ? 'den anderen hier aufgeführten Sprachen' : 'the other languages listed here'}
            </span>
            {de
              ? ' sollten gut funktionieren. Für Fragen zu deinem Kalender und die Suche nach einem gemeinsamen Termin verwende Deutsch oder Englisch.'
              : ' should work well. Use English or German to ask about your schedule or find a time to meet.'}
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
              {de ? 'In welchen Sprachen kann ich diktieren?' : 'What about dictation?'}
            </summary>
            <p className="mb-3 text-ink-secondary">
              {de
                ? 'Schau in Maytide unter „Settings › Dictation › Language“ nach. Apples Spracherkennung bestimmt, in welchen Sprachen du auf deinem Gerät diktieren kannst. Optionale Sprachmodelle können das Diktat überprüfen, fügen aber keine Sprachen hinzu.'
                : 'Check Settings › Dictation › Language in Maytide. Apple’s speech recognition determines what you can dictate on your device. Optional speech models can double-check phrases, but they don’t add languages.'}
            </p>
            <p className="mb-2 font-medium">
              {de
                ? 'Unter macOS 27.2 kannst du zum Beispiel nur in 9 der 30 Sprachen diktieren, die diese Modelle unterstützen.'
                : 'On macOS 27.2, for example, you can dictate in only 9 of the 30 languages these models cover.'}
            </p>
            <p className="text-ink-secondary">{speechLanguages(lang)}</p>
          </details>
        </div>
      </div>
    </div>
  );
}
