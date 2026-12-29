import { describe, expect, it } from 'vite-plus/test';
import {
  AUTOMATIC,
  automaticLocale,
  languageOptions,
  listenedLocale,
  OFF,
  readLanguage,
  readSecondLanguage,
  secondAfter,
  secondLanguageNow,
} from './dictationLanguages.ts';

const names: Record<string, string> = {
  'de-AT': 'German (Austria)',
  'de-DE': 'German (Germany)',
  'en-GB': 'English (United Kingdom)',
  'en-US': 'English (United States)',
  'fr-FR': 'French (France)',
};
const nameOf = (id: string) => names[id] ?? id;

describe('readLanguage', () => {
  it('keeps a language id and reads anything else as automatic', () => {
    expect(readLanguage('de-AT')).toBe('de-AT');
    expect(readLanguage('fr')).toBe('fr');
    expect(readLanguage(undefined)).toBe(AUTOMATIC);
    expect(readLanguage('')).toBe(AUTOMATIC);
    expect(readLanguage('de_AT; rm')).toBe(AUTOMATIC);
    expect(readLanguage(OFF)).toBe('off');
  });

  it('lets only the second language be off', () => {
    expect(readSecondLanguage(OFF)).toBe(OFF);
    expect(readSecondLanguage('en-US')).toBe('en-US');
    expect(readSecondLanguage(3)).toBe(AUTOMATIC);
  });
});

describe('listenedLocale', () => {
  it('is the device’s language until one is picked', () => {
    expect(listenedLocale(AUTOMATIC, 'en-US')).toBe('en-US');
    expect(listenedLocale('de-AT', 'en-US')).toBe('de-AT');
  });
});

describe('automaticLocale', () => {
  // What Apple's recogniser listed on macOS 27.2: no Swedish, Dutch or Hungarian.
  const recogniser =
    'bn-IN de-AT de-CH de-DE en-AU en-CA en-GB en-IE en-IN en-NZ en-SG en-US en-ZA es-CL es-ES es-MX es-US fr-BE fr-CA fr-CH fr-FR gu-IN hi-IN it-CH it-IT ja-JP kn-IN ko-KR ks-IN mai-IN ml-IN mr-IN mul-IN ne-IN or-IN pa-IN pt-BR pt-PT ta-IN te-IN ur-IN yue-CN zh-CN zh-HK zh-TW'.split(
      ' ',
    );

  it('is the device’s first language, as the device names it, when the recogniser has it', () => {
    // A German iPhone, where the app itself runs in English ("en-DE").
    expect(automaticLocale(['de-DE'], recogniser, 'en-DE')).toBe('de-DE');
    expect(automaticLocale(['de'], recogniser, 'en-DE')).toBe('de');
    // A region the recogniser lacks: the native side finds its variant.
    expect(automaticLocale(['de-LI', 'en-LI'], recogniser, 'en-LI')).toBe('de-LI');
    expect(automaticLocale(['zh-Hant-TW'], recogniser, 'en-TW')).toBe('zh-Hant-TW');
  });

  it('stays English for an English iPhone in Austria, German second or not', () => {
    expect(automaticLocale(['en-AT'], recogniser, 'en-AT')).toBe('en-AT');
    expect(automaticLocale(['en-AT', 'de-AT'], recogniser, 'en-AT')).toBe('en-AT');
  });

  it('takes the next of the device’s languages when the recogniser lacks the first', () => {
    expect(automaticLocale(['sv-SE', 'de-DE', 'en-SE'], recogniser, 'en-SE')).toBe('de-DE');
    expect(automaticLocale(['hu-HU', 'en-GB'], recogniser, 'en-HU')).toBe('en-GB');
  });

  it('is the language the app runs in when the recogniser has none of them', () => {
    expect(automaticLocale(['sv-SE'], recogniser, 'en-SE')).toBe('en-SE');
    expect(automaticLocale(['sv-SE', 'nl-NL'], recogniser, 'en-SE')).toBe('en-SE');
    expect(automaticLocale([], recogniser, 'en-US')).toBe('en-US');
  });

  it('is the language the app runs in where the recogniser lists nothing (a simulator)', () => {
    expect(automaticLocale(['de-DE'], [], 'en-DE')).toBe('en-DE');
  });

  it('tells languages apart by their whole language part, in any case', () => {
    // "de" is not the start of a longer code, and "DE-at" is German.
    expect(automaticLocale(['den-CA', 'DE-at'], recogniser, 'en-CA')).toBe('DE-at');
    expect(automaticLocale(['yue-Hant-HK'], recogniser, 'en-HK')).toBe('yue-Hant-HK');
  });
});

describe('languageOptions', () => {
  it('lists the languages by name', () => {
    expect(
      languageOptions(['fr-FR', 'en-US', 'de-AT'], AUTOMATIC, nameOf).map((o) => o.id),
    ).toEqual(['en-US', 'fr-FR', 'de-AT'].sort((a, b) => nameOf(a).localeCompare(nameOf(b))));
  });

  it('keeps the one picked when the recogniser no longer lists it', () => {
    expect(languageOptions(['en-US'], 'de-AT', nameOf).map((o) => o.id)).toEqual([
      'en-US',
      'de-AT',
    ]);
  });

  it('keeps a second picked in the language listened in, so it shows as picked', () => {
    expect(
      languageOptions(['de-AT', 'de-DE', 'en-US'], 'de-AT', nameOf, 'de-DE').map((o) => o.id),
    ).toEqual(['en-US', 'de-AT']);
  });

  it('leaves the language listened in out of the second language’s list', () => {
    expect(
      languageOptions(['en-US', 'en-GB', 'de-AT', 'de-DE'], AUTOMATIC, nameOf, 'en-US').map(
        (o) => o.id,
      ),
    ).toEqual(['de-AT', 'de-DE']);
  });
});

describe('secondLanguageNow', () => {
  it('is automatic’s language, the one picked, or none', () => {
    expect(secondLanguageNow(AUTOMATIC, 'de-AT', 'en-US')).toBe('de-AT');
    expect(secondLanguageNow(AUTOMATIC, undefined, 'en-US')).toBeUndefined();
    expect(secondLanguageNow('fr-FR', 'de-AT', 'en-US')).toBe('fr-FR');
    expect(secondLanguageNow(OFF, 'de-AT', 'en-US')).toBeUndefined();
  });

  it('is none when the one picked is the language listened in', () => {
    expect(secondLanguageNow('en-GB', 'de-AT', 'en-US')).toBeUndefined();
  });
});

describe('secondAfter', () => {
  it('turns a second in the new language back to Automatic, and leaves any other', () => {
    expect(secondAfter('de-AT', 'de-DE')).toBe(AUTOMATIC);
    expect(secondAfter('de-AT', 'en-US')).toBe('de-AT');
    expect(secondAfter(OFF, 'de-DE')).toBe(OFF);
    expect(secondAfter('de-AT', AUTOMATIC)).toBe('de-AT');
  });
});
