/** The iPhone's own language: what dictation listens in unless Settings › Dictation picks another. */
export const deviceLocale = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  } catch {
    return 'en-US';
  }
};
