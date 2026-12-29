import { describe, expect, it, vi } from 'vite-plus/test';
import { deviceLanguage, firstLanguage } from './deviceLanguage.ts';

const settings = vi.hoisted(() => ({ languages: undefined as unknown }));

vi.mock('react-native', () => ({
  Settings: { get: (key: string) => (key === 'AppleLanguages' ? settings.languages : undefined) },
}));
vi.mock('./deviceLocale.ts', () => ({ deviceLocale: () => 'en-SE' }));

describe('the language the iPhone is set to', () => {
  it('is the first of its preferred languages, not the language the app runs in', () => {
    settings.languages = ['sv-SE', 'en-SE'];
    expect(deviceLanguage()).toBe('sv-SE');
  });

  it('falls back to the app’s locale when iOS names none', () => {
    for (const languages of [undefined, [], [''], [7], 'sv-SE']) {
      settings.languages = languages;
      expect(deviceLanguage()).toBe('en-SE');
    }
  });

  it('reads a list with one entry', () => {
    expect(firstLanguage(['sv'], 'en-US')).toBe('sv');
  });
});
