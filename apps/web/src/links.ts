// Keep the rolling release reachable without JavaScript. Versioned ZIPs expire.
export const releases: { readonly iphone?: string; readonly mac?: string } = {
  mac: 'https://github.com/nikgraf/calendar/releases/tag/beta',
};

export const links = {
  download: '/#download',
  imprint: '/imprint',
  privacy: '/privacy',
} as const;
