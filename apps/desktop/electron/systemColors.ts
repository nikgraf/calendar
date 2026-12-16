import { nativeTheme, systemPreferences } from 'electron';
import type { SystemColors } from '../hostRpcs.ts';
import { changes, type Handlers } from './host.ts';

/**
 * The accent color chosen in System Settings › Appearance, and the focus
 * ring AppKit draws with it (a shade of it at half opacity). A page cannot
 * read either one: its own `AccentColor` and focus ring are the engine's
 * fixed blue and orange on the Mac (docs/platform-notes.md → Electron).
 */
const read = (): SystemColors => ({
  accent: `#${systemPreferences.getAccentColor()}`,
  focusRing: systemPreferences.getColor('keyboard-focus-indicator'),
});

/**
 * The colors now, then again whenever `nativeTheme` reports a change: it
 * does for a new accent color as for a new appearance, which is where a
 * system color may resolve to another value.
 */
export const registerSystemColors = () =>
  ({
    onSystemColors: () =>
      changes<SystemColors>((emit) => {
        const update = () => {
          emit(read());
        };
        nativeTheme.on('updated', update);
        return () => {
          nativeTheme.off('updated', update);
        };
      }, read),
  }) satisfies Handlers;
