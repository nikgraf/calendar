import { expect, it } from 'vite-plus/test';
import { translator } from './i18n.ts';
import de from './locales/de.json';
import en from './locales/en.json';

function placeholders(catalog: typeof en) {
  return Object.fromEntries(
    Object.entries(catalog).flatMap(([group, entries]) =>
      Object.entries(entries).map(([key, text]) => [
        `${group}.${key}`,
        text.match(/{{[^}]+}}/g)?.sort() ?? [],
      ]),
    ),
  );
}

it('keeps translation keys and placeholders in sync', () => {
  expect(placeholders(de)).toEqual(placeholders(en));
});

it('keeps plural forms bound to each page when rendering both languages together', () => {
  const english = translator('en');
  const german = translator('de');
  expect(english('birthday.weeks', { count: 1 })).toBe('1 week before');
  expect(german('birthday.weeks', { count: 2 })).toBe('2 Wochen vorher');
  expect(english('birthday.weeks', { count: 2 })).toBe('2 weeks before');
  expect(german('birthday.weeks', { count: 1 })).toBe('1 Woche vorher');
});
