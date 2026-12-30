/**
 * The language the app runs in, with the iPhone's region: English while
 * the app has no translations ("en-DE" on a German iPhone). It is not the
 * language the iPhone is set to, which `automaticLanguage` reads; it is
 * what dictation falls back to.
 */
export const deviceLocale = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  } catch {
    return 'en-US';
  }
};
