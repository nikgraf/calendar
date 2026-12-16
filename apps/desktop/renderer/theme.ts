import type { ThemeScheme } from '@calendar/core';
import { useSyncExternalStore } from 'react';

// Electron mirrors the OS appearance (nativeTheme) onto this media query,
// so no IPC is needed: the renderer reads it like any web page would.
const query = () => window.matchMedia('(prefers-color-scheme: dark)');

export const readScheme = (): ThemeScheme => (query().matches ? 'dark' : 'light');

const subscribeScheme = (onChange: () => void): (() => void) => {
  const media = query();
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};

/** The scheme the window is drawn in; re-renders when the OS appearance flips. */
export const useColorScheme = (): ThemeScheme => useSyncExternalStore(subscribeScheme, readScheme);

const applyScheme = () => {
  document.documentElement.dataset.theme = readScheme();
};

/**
 * Keeps `data-theme` on <html> in step with the OS appearance. tokens.css
 * switches its variables on that attribute, and brand/tokens/tailwind.css
 * (imported by App.css) maps them to the Tailwind utilities, so this one
 * attribute re-themes the whole window.
 */
export const applyThemeAttribute = (): void => {
  applyScheme();
  subscribeScheme(applyScheme);
};

/**
 * Keeps the custom properties App.css draws focus rings and checkboxes
 * with in step with System Settings › Appearance. Unlike the appearance
 * these do need main (electron/systemColors.ts): until it has answered,
 * App.css falls back to the brand's grey ring. Both appearances' rings
 * are kept, and `data-theme` picks one in App.css, so a flip of the
 * appearance changes the ring in the same frame as everything else.
 */
export const followSystemColors = (): void => {
  window.calendarBridge.onSystemColors(({ accent, focusRing }) => {
    const { style } = document.documentElement;
    style.setProperty('--system-accent', accent);
    style.setProperty('--focus-ring-dark', focusRing.dark);
    style.setProperty('--focus-ring-light', focusRing.light);
  });
};
