import { useAwaitingReply } from '@calendar/app-state';
import {
  type EventRecord,
  eventTint,
  type EventTint,
  isDeclinedBySelf,
  mixHex,
  THEMES,
  type ThemeColors,
  type ThemeScheme,
} from '@calendar/core';
import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

export { contrastingTextColor as chipTextColor } from '@calendar/core';
export type { ThemeColors };

/**
 * The brand tokens for the appearance the phone is in. Static layout stays
 * in `StyleSheet.create`; colors come from here at render time so a flip
 * of the system appearance re-themes every screen.
 */
export const useTheme = (): { colors: ThemeColors; scheme: ThemeScheme } => {
  const scheme: ThemeScheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { colors: THEMES[scheme], scheme };
};

/**
 * A style sheet built from the theme: `const styles = useStyles(makeStyles)`
 * with a module-level `makeStyles = (colors: ThemeColors) => StyleSheet.create(…)`.
 * The sheet is rebuilt only when the appearance flips (`THEMES[scheme]` is
 * one object per scheme), so the component keeps stable style references.
 */
export const useStyles = <T>(make: (colors: ThemeColors) => T): T => {
  const { colors } = useTheme();
  return useMemo(() => make(colors), [colors, make]);
};

/** The fill, text and edge colors a calendar-colored item takes in the current appearance. */
export const useEventTint = (hex: string): EventTint => eventTint(hex, useTheme().scheme);

/**
 * The ground under grouped lists (Settings): iOS draws white rows on a
 * tinted background in light mode and lighter rows on the canvas in dark,
 * so light takes `fill` and dark stays on `canvas`. `THEMES[scheme]` is
 * one object per scheme, which is what lets this tell them apart.
 */
export const groupedGround = (colors: ThemeColors): string =>
  colors === THEMES.dark ? colors.canvas : colors.fill;

/**
 * Each zone's text color by its place in the list, primary first: the same
 * in the hour gutter, its city header, the detail sheet and the editor, so
 * a shade says which zone a time belongs to (the desktop's `zoneInk`).
 * Only drawn while there is more than one zone.
 */
export const zoneColor = (colors: ThemeColors, index: number): string =>
  index === 0 ? colors.text : index === 1 ? colors['text-secondary'] : colors['text-tertiary'];

/**
 * Text that acts — Save, Undo, Open in Maps, an action row: `primary` in
 * semibold, spread first into a style (`{ ...actionText(colors), fontSize }`).
 * `primary` is the text's own charcoal, so the weight is what sets an action
 * apart from the words beside it. Cancel and Close take secondary text
 * instead, as the editor's Cancel does.
 */
export const actionText = (colors: ThemeColors): { color: string; fontWeight: '600' } => ({
  color: colors.primary,
  fontWeight: '600',
});

/**
 * The largest Dynamic Type scale for text whose box cannot grow — passed as
 * `maxFontSizeMultiplier`: event and task blocks on the grid, all-day chips
 * and "+N more", the hour gutter, the day numbers in their circles (the
 * week strip, the timeline's header, the month), glyphs in fixed buttons
 * ("+", the dictation mic, an avatar's initial), and the bars along the
 * top — the calendar's header and the sheets' Cancel · title · Save rows,
 * where the system's own bars do not grow with the text size at all. 1.35
 * is xxxLarge, the largest standard size: the five accessibility sizes
 * above it pushed that text out of its box, and Save off the screen.
 * Everything else — sheet content, forms, lists, Settings, the agenda,
 * the notices — scales fully, growing its box instead.
 */
export const BOX_FONT_SCALE = 1.35;

/** What an event is drawn with: its calendar's tint, as its reply changes it. */
export interface EventColors extends EventTint {
  readonly awaiting: boolean;
  readonly declined: boolean;
  /**
   * The fill of a line without words (a stripe). A declined one has no
   * title to strike through, and the pale fill alone is lost on the
   * canvas: it is the calendar's edge color made paler.
   */
  readonly line: string;
  /** The style a declined event's title takes on top of its color; nothing otherwise. */
  readonly struck: typeof STRUCK | null;
}

const STRUCK = { textDecorationLine: 'line-through' } as const;
/** How much of its own color a paler fill keeps; the rest is the canvas. */
const PALE = 0.45;

/**
 * `useEventTint` for one event. An invitation awaiting the user's reply
 * (`useAwaitingReply`) is its calendar's fill made paler toward the
 * canvas, its text at full strength: it asks for attention. One the user
 * declined has the same pale fill and its words in secondary text, the
 * title struck through: it is still there, and no longer theirs to go to.
 * Colors of their own, not an opacity, so nothing under the block shows
 * through.
 */
export const useEventColors = (
  event: Pick<EventRecord, 'accountId' | 'attendees' | 'calendarId' | 'organizerEmail' | 'status'>,
  hex: string,
): EventColors => {
  const { colors, scheme } = useTheme();
  const tint = eventTint(hex, scheme);
  const awaiting = useAwaitingReply()(event);
  const declined = isDeclinedBySelf(event, undefined);
  if (!awaiting && !declined) {
    return { ...tint, awaiting, declined, line: tint.fill, struck: null };
  }
  const fill = mixHex(tint.fill, colors.canvas, PALE);
  return declined
    ? {
        ...tint,
        awaiting: false,
        declined,
        fill,
        line: mixHex(tint.edge, colors.canvas, PALE),
        struck: STRUCK,
        text: colors['text-secondary'],
      }
    : { ...tint, awaiting, declined, fill, line: fill, struck: null };
};

/** An event's title as a block shows it: with an envelope before it while it awaits a reply. */
export const blockTitle = (title: string, awaiting: boolean): string =>
  awaiting ? `\u2709\uFE0E ${title}` : title;
