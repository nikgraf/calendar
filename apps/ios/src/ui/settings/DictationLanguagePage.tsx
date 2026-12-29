import { AUTOMATIC, languageOptions, listenedLocale, OFF, secondAfter } from '@calendar/ai';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { loadSpeechModule } from '../../../modules/maytide-speech/index.ts';
import { automaticLanguage } from '../../automaticLanguage.ts';
import { dictationLanguage, secondLanguage } from '../../dictationLanguages.ts';
import { CheckRow, Section, SettingsPage } from '../GroupedList.tsx';

/** What the recogniser has, for the language listened in. */
interface SpeechLanguages {
  /** The second language Automatic comes to; none when the iPhone knows one language only. */
  readonly automatic?: string | undefined;
  readonly available: ReadonlyArray<string>;
}

/**
 * The languages dictation may listen in, and the second language
 * Automatic comes to for `locale`, as the native module answers; nothing
 * until it has, and nothing on a binary built before it could. `locale`
 * undefined: the language listened in is not known yet, and nothing is
 * asked.
 */
export const useSpeechLanguages = (
  locale: string | undefined,
): (SpeechLanguages & { readonly settled: boolean }) | undefined => {
  const [answer, setAnswer] = useState<
    { readonly languages: SpeechLanguages; readonly locale: string } | undefined
  >();
  useEffect(() => {
    if (locale === undefined) {
      return undefined;
    }
    let gone = false;
    loadSpeechModule()
      ?.languages?.(locale)
      .then((languages) => {
        if (!gone) {
          setAnswer({ languages, locale });
        }
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [locale]);
  if (answer === undefined) {
    return undefined;
  }
  // The list is the recogniser's whatever the language; Automatic's second
  // is known only for the language it was asked about.
  return answer.locale === locale
    ? { ...answer.languages, settled: true }
    : { available: answer.languages.available, settled: false };
};

/** A language as the app names it: "German (Austria)". */
export const languageLabel = (locale: string): string =>
  loadSpeechModule()?.languageName?.(locale) ?? locale;

/**
 * What Automatic listens in: the first of the iPhone's languages the
 * recogniser has (`automaticLanguage`). Nothing until the recogniser's
 * languages are known, a moment after the first page that asks.
 */
const useAutomaticLanguage = (): string | undefined =>
  useSyncExternalStore(automaticLanguage.subscribe, automaticLanguage.get);

/**
 * The language dictation listens in, Settings › Dictation's choice made
 * reactive; nothing while it is Automatic and that is not known yet. It
 * is worked out from the values the subscriptions give: the React
 * Compiler keeps the first answer of a function without arguments.
 */
export const useDictationLocale = (): string | undefined => {
  const chosen = useSyncExternalStore(dictationLanguage.subscribe, dictationLanguage.get);
  const automatic = useAutomaticLanguage();
  return chosen === AUTOMATIC ? automatic : chosen;
};

/**
 * Settings › Dictation's second language as it counts. One picked in the
 * language listened in would only repeat the first reading, so it counts
 * as Automatic, as dictation takes it (`languagesFor`): Automatic may
 * have come to listen in that language since it was picked. As picked
 * while the language listened in is not known yet.
 */
export const useSecondLanguage = (): string => {
  const chosen = useSyncExternalStore(secondLanguage.subscribe, secondLanguage.get);
  const listened = useDictationLocale();
  return secondAfter(chosen, listened ?? AUTOMATIC);
};

/**
 * Picks the language listened in; a second picked in that language goes
 * back to Automatic. Automatic picked before it is known leaves the
 * second as it is: `secondAfter` changes nothing for `AUTOMATIC`.
 */
const pickLanguage = (language: string) => {
  dictationLanguage.set(language);
  secondLanguage.set(
    secondAfter(
      secondLanguage.get(),
      listenedLocale(language, automaticLanguage.get() ?? AUTOMATIC),
    ),
  );
};

/**
 * Settings › Dictation › Language: Automatic (the first of the iPhone's
 * own languages the recogniser has, named under it) or one the
 * recogniser has. A language is downloaded the first time dictation is
 * used in it.
 */
export function DictationLanguagePage() {
  const chosen = useSyncExternalStore(dictationLanguage.subscribe, dictationLanguage.get);
  const automatic = useAutomaticLanguage();
  const languages = useSpeechLanguages(useDictationLocale());
  const options = languageOptions(languages?.available ?? [], chosen, languageLabel);
  return (
    <SettingsPage testID="settings-page-dictation-language">
      <Section footer="Automatic listens in the first of this iPhone’s languages that dictation has, and in English when it has none of them. Change them in the Settings app, under General › Language & Region. Another language is downloaded the first time you dictate in it.">
        <CheckRow
          checked={chosen === AUTOMATIC}
          onPress={() => pickLanguage(AUTOMATIC)}
          subtitle={automatic === undefined ? undefined : languageLabel(automatic)}
          testID={`dictation-language-automatic${chosen === AUTOMATIC ? '-on' : ''}`}
          title="Automatic"
        />
      </Section>
      {options.length > 0 ? (
        <Section header="Languages">
          {options.map((option) => (
            <CheckRow
              checked={chosen === option.id}
              key={option.id}
              onPress={() => pickLanguage(option.id)}
              testID={`dictation-language-${option.id}${chosen === option.id ? '-on' : ''}`}
              title={option.name}
            />
          ))}
        </Section>
      ) : null}
    </SettingsPage>
  );
}

/**
 * Settings › Dictation › Second Language: each phrase is read in it too,
 * and the place names it hears are searched (`Heard.other`). Automatic,
 * the native side's rule (one of the iPhone's other languages, its
 * keyboards, its region's language); Off; or one picked. The language
 * listened in is not offered: a second reading in it would repeat the
 * first.
 */
export function SecondLanguagePage() {
  const chosen = useSecondLanguage();
  const listened = useDictationLocale();
  const languages = useSpeechLanguages(listened);
  const options = languageOptions(languages?.available ?? [], chosen, languageLabel, listened);
  const automatic = languages?.automatic;
  return (
    <SettingsPage testID="settings-page-dictation-second-language">
      <Section footer="Each phrase is read in this language too, and the place names it hears are searched: a German place in an English sentence is found. Automatic takes another of this iPhone’s languages or keyboards, or its region’s language.">
        <CheckRow
          checked={chosen === AUTOMATIC}
          onPress={() => secondLanguage.set(AUTOMATIC)}
          subtitle={
            languages?.settled !== true
              ? undefined
              : automatic === undefined
                ? 'None on this iPhone'
                : languageLabel(automatic)
          }
          testID={`dictation-second-language-automatic${chosen === AUTOMATIC ? '-on' : ''}`}
          title="Automatic"
        />
        <CheckRow
          checked={chosen === OFF}
          onPress={() => secondLanguage.set(OFF)}
          testID={`dictation-second-language-off${chosen === OFF ? '-on' : ''}`}
          title="Off"
        />
      </Section>
      {options.length > 0 ? (
        <Section header="Languages">
          {options.map((option) => (
            <CheckRow
              checked={chosen === option.id}
              key={option.id}
              onPress={() => secondLanguage.set(option.id)}
              testID={`dictation-second-language-${option.id}${chosen === option.id ? '-on' : ''}`}
              title={option.name}
            />
          ))}
        </Section>
      ) : null}
    </SettingsPage>
  );
}
