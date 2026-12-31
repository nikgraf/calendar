// Keep the rolling release reachable without JavaScript. Versioned ZIPs expire.
export const releases: { readonly iphone?: string; readonly mac?: string } = {
  mac: 'https://github.com/nikgraf/calendar/releases/tag/beta',
};

export type Language = 'de' | 'en';

export const pages = {
  accounts: { de: '/de/outlook-exchange-caldav', en: '/outlook-exchange-caldav' },
  home: { de: '/de', en: '/' },
  imprint: { de: '/de/impressum', en: '/imprint' },
  privacy: { de: '/de/datenschutz', en: '/privacy' },
  terms: { de: '/de/nutzungsbedingungen', en: '/terms' },
} as const;
