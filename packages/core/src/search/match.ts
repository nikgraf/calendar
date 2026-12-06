/**
 * Text as search compares it: decomposed (NFD) with the combining marks
 * dropped, so "é" reads as "e", then lowercased without a locale — "Café",
 * "CAFE" and "cafe" fold to the same text on every device.
 */
export const foldSearchText = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase();
