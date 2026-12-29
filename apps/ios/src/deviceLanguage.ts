import { Settings } from 'react-native';
import { deviceLocale } from './deviceLocale.ts';

/** The first language of a list as iOS keeps it (`AppleLanguages`), or the fallback. */
export const firstLanguage = (languages: unknown, fallback: string): string => {
  if (!Array.isArray(languages)) {
    return fallback;
  }
  const first: unknown = languages[0];
  return typeof first === 'string' && first !== '' ? first : fallback;
};

/**
 * The language the iPhone is set to (the Settings app, General › Language
 * & Region): the first of its preferred languages. `deviceLocale` is not
 * that: it is the language the app runs in, which is English on an iPhone
 * set to a language the app has no translation for ("en-SE" on a Swedish
 * one). The speech model offered goes by this one.
 */
export const deviceLanguage = (): string =>
  firstLanguage(Settings.get('AppleLanguages'), deviceLocale());
