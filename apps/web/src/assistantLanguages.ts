import { translator } from './i18n.ts';
import type { Language } from './links.ts';

// Qwen3.5, “Multilingual Support” at https://qwen.ai/blog?id=qwen3.5.
// One entry per variety, including the 12 under Arabic and 3 under Chinese.
// Keep the English name as the key for search aliases, examples and support levels.
export function languages(lang: Language) {
  const t = translator(lang);
  return Object.entries(t('languageNames', { returnObjects: true }))
    .map(([name, label]) => ({ label, name }))
    .toSorted((a, b) => a.label.localeCompare(b.label, lang));
}

// Together the two optional speech models cover a subset of the list above.
// The website test compares this with packages/ai/src/parakeetModel.ts.
const speechCodes =
  'ar bg cs da de el en es et fi fr hr hu it ja ko lt lv mt nl pl pt ro ru sk sl sv uk vi zh'.split(
    ' ',
  );

export function speechLanguages(lang: Language) {
  const names = new Intl.DisplayNames(lang, { type: 'language' });
  return speechCodes
    .map((code) => names.of(code) ?? code)
    .toSorted((a, b) => a.localeCompare(b, lang))
    .join(', ');
}

export const aliases: Readonly<Record<string, string>> = {
  Basque: 'Euskara',
  Bengali: 'Bangla বাংলা',
  Cantonese: '粵語 粤语 Chinese Chinesisch 中文 廣東話',
  Catalan: 'Català',
  Croatian: 'Hrvatski',
  Czech: 'Čeština',
  Danish: 'Dansk',
  Dutch: 'Nederlands',
  Finnish: 'Suomi',
  French: 'Français',
  German: 'Deutsch',
  Greek: 'ελληνικά',
  'Halh Mongolian': 'Mongolian Монгол',
  Hebrew: 'עברית',
  Hindi: 'हिन्दी हिंदी',
  Hungarian: 'Magyar',
  Italian: 'Italiano',
  Japanese: '日本語',
  Korean: '한국어',
  Maltese: 'Malti',
  Meitei: 'Manipuri',
  'Norwegian Bokmål': 'Norsk Bokmål',
  'Norwegian Nynorsk': 'Norsk Nynorsk',
  Oriya: 'Odia ଓଡ଼ିଆ',
  Persian: 'Farsi فارسی',
  Polish: 'Polski',
  Portuguese: 'Português',
  Romanian: 'Română',
  Russian: 'Русский',
  'Simplified Chinese': '普通话 中文 简体中文 Mandarin',
  Spanish: 'Español Castellano',
  'Standard Arabic': 'العربية',
  Swedish: 'Svenska',
  Tagalog: 'Filipino',
  Thai: 'ไทย',
  'Tosk Albanian': 'Shqip',
  'Traditional Chinese': '國語 中文 繁體中文 Mandarin',
  Turkish: 'Türkçe',
  Ukrainian: 'Українська',
  Vietnamese: 'Tiếng Việt',
  Welsh: 'Cymraeg',
};

export const examples: Readonly<Record<string, readonly [string, string]>> = {
  Dutch: ['nl', 'Vrijdag om 15 uur koffie met Anna'],
  English: ['en', 'Coffee with Anna on Friday at 3 pm'],
  French: ['fr', 'Café avec Anna vendredi à 15 h'],
  German: ['de', 'Freitag um 15 Uhr Kaffee mit Anna'],
  Italian: ['it', 'Caffè con Anna venerdì alle 15'],
  Japanese: ['ja', '金曜日の午後3時にアンナとコーヒー'],
  Korean: ['ko', '금요일 오후 3시에 안나와 커피'],
  Polish: ['pl', 'Kawa z Anną w piątek o 15:00'],
  Portuguese: ['pt', 'Café com a Anna na sexta-feira às 15h'],
  'Simplified Chinese': ['zh-Hans', '周五下午三点和安娜喝咖啡'],
  Spanish: ['es', 'Café con Anna el viernes a las tres de la tarde'],
  Swedish: ['sv', 'Fika med Anna på fredag klockan 15'],
  'Traditional Chinese': ['zh-Hant', '週五下午三點和安娜喝咖啡'],
};
