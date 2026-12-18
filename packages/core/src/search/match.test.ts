import { describe, expect, it } from 'vite-plus/test';
import { foldSearchText } from './match.ts';

describe('foldSearchText', () => {
  it('drops case and accents, composed or decomposed, without a locale', () => {
    expect(foldSearchText('Café CRÈME')).toBe('cafe creme');
    // "e" + U+0301 (combining acute), the decomposed spelling of "é".
    expect(foldSearchText('Cafe\u0301')).toBe('cafe');
    expect(foldSearchText('Ångström São Paulo Zürich')).toBe('angstrom sao paulo zurich');
    // Turkish dotted capital I folds to a plain "i", whatever the locale.
    expect(foldSearchText('İstanbul')).toBe('istanbul');
  });
});
