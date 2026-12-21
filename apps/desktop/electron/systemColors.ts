import { nativeTheme, systemPreferences } from 'electron';
import type { SystemColors } from '../hostRpcs.ts';
import { changes, type Handlers } from './host.ts';

type FocusRing = SystemColors['focusRing'];

/**
 * AppKit's keyboard focus color (`keyboardFocusIndicatorColor`) for each
 * accent System Settings › Appearance offers, in the light and the dark
 * appearance: a shade of the accent at half opacity, brighter in the
 * dark. Measured on macOS 27.2. Electron reports one of the two and not
 * which: with the app set to dark it still answered with the light one
 * (Electron 45 probe), so the other comes from here.
 */
const FOCUS_RINGS: ReadonlyArray<FocusRing> = [
  // Blue, and Multicolor in an app with no accent of its own.
  { dark: '#1AA9FF7F', light: '#0067F47F' },
  // Purple
  { dark: '#DC78DE7F', light: '#8426857F' },
  // Pink
  { dark: '#FF77D47F', light: '#EC398D7F' },
  // Red
  { dark: '#FF7A807F', light: '#D321277F' },
  // Orange
  { dark: '#FFB33A7F', light: '#EC70027F' },
  // Yellow
  { dark: '#FFFF1A7F', light: '#F4B90E7F' },
  // Green
  { dark: '#8DF56C7F', light: '#4EAB307F' },
  // Graphite
  { dark: '#C3C3C37F', light: '#8787877F' },
];

/**
 * The focus color in both appearances, from the one Electron reported. A
 * color the list does not know (an accent a later macOS adds) is drawn
 * as reported in both.
 */
export const focusRingPair = (reported: string): FocusRing => {
  const color = reported.toUpperCase();
  return (
    FOCUS_RINGS.find((ring) => ring.dark === color || ring.light === color) ?? {
      dark: reported,
      light: reported,
    }
  );
};

/**
 * The accent color chosen in System Settings › Appearance and the focus
 * ring AppKit draws with it. A page cannot read either one: its own
 * `AccentColor` and focus ring are the engine's fixed blue and orange on
 * the Mac (docs/platform-notes.md → Electron).
 */
const read = (): SystemColors => ({
  accent: `#${systemPreferences.getAccentColor()}`,
  focusRing: focusRingPair(systemPreferences.getColor('keyboard-focus-indicator')),
});

/**
 * The colors now, then again whenever `nativeTheme` reports a change, as
 * it does for a new accent color.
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
