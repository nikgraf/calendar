import { createInstance } from 'i18next';
import type { Language } from './links.ts';
import de from './locales/de.json';
import en from './locales/en.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
    strictKeyChecks: true;
  }
}

const resources = {
  de: { translation: de },
  en: { translation: en },
} satisfies Record<Language, { translation: typeof en }>;

// Astro can render pages concurrently. Bind each translator to its own language.
const i18n = createInstance();
await i18n.init({
  fallbackLng: false,
  // React and Astro escape interpolated text when rendering HTML.
  interpolation: { escapeValue: false },
  lng: 'en',
  resources,
});

export function translator(lang: Language) {
  return i18n.getFixedT(lang);
}

// Demo times are wall-clock examples, independent of the build machine's time zone.
export function demoTime(lang: Language, hour: number) {
  return new Intl.DateTimeFormat(lang, {
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(Date.UTC(2026, 9, 30, hour));
}
