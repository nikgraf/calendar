import { StyleSheet } from 'react-native';
import { groupedGround, type ThemeColors, useStyles } from './theme.ts';

/** Long titles wrap on screen, but pasted paragraphs still make a single title. */
export const singleLineTitle = (text: string) => text.replaceAll(/[\r\n\u2028\u2029]+/gu, ' ');

/**
 * The editor models store wall-clock strings (YYYY-MM-DD / HH:MM) shared
 * with desktop; the native pickers speak JS Date. Reminders, tasks and
 * the birthday time are floating wall clock in the device zone, so
 * local-time Dates round-trip exactly here. Events are wall clock in the
 * primary zone instead: they go through pickerDates.ts. Degenerate
 * strings fall back to today 09:00 — a picker must never receive an
 * Invalid Date.
 */
export const dateFromParts = (date: string, time?: string): Date => {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = (time ?? '09:00').split(':').map(Number);
  if (!year || !month || !day) {
    return new Date();
  }
  const parsed = new Date(year, month - 1, day, hour ?? 9, minute ?? 0);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const pad2 = (value: number) => String(value).padStart(2, '0');

export const toDateString = (value: Date): string =>
  `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;

export const toTimeString = (value: Date): string =>
  `${pad2(value.getHours())}:${pad2(value.getMinutes())}`;

// Option tables: REPEAT_OPTIONS, REPEAT_ENDS_OPTIONS, SCOPE_OPTIONS, RSVP_OPTIONS in
// @calendar/app-state (editorOptions); the chips render their `short` text.

/**
 * The editor's shell and the pieces of its forms that are not grouped-list
 * rows (`GroupedList.tsx` draws the rows and cards): the Cancel · title ·
 * Save row, the notes above the form, the controls over the cards.
 */
const makeSheetStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    /** A number field at a row's end: the repeat interval, the occurrence count. */
    accessoryField: {
      color: colors.text,
      fontSize: 17,
      minWidth: 64,
      paddingVertical: 14,
      textAlign: 'right',
    },
    /** Save and Delete while a save or delete is running (a press does nothing then). */
    busy: {
      opacity: 0.4,
    },
    /**
     * A sheet's Cancel and Save: capsules a thumb finds, 44 pt high, not
     * words in a bar. Its fill is one of the three below; none has a
     * border (a hairline in `border` vanished on the plain white sheet).
     */
    capsule: {
      alignItems: 'center',
      borderRadius: 22,
      justifyContent: 'center',
      minHeight: 44,
      minWidth: 86,
      paddingHorizontal: 16,
    },
    capsuleLabel: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '500',
    },
    /** A secondary capsule on the grouped ground: white on its grey. */
    capsuleOnGrouped: {
      backgroundColor: colors.surface,
    },
    /** A secondary capsule on a plain sheet: grey on its white. */
    capsuleOnPlain: {
      backgroundColor: colors.fill,
    },
    capsulePrimary: {
      backgroundColor: colors.primary,
    },
    capsulePrimaryLabel: {
      color: colors['on-primary'],
      fontWeight: '600',
    },
    /** The header's sides are as wide as each other, so the title sits centred. */
    capsuleSide: {
      minWidth: 86,
    },
    container: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
    /**
     * The form's scroll content: the cards carry their own insets. Room
     * below the last control (Delete): on a phone the form can end
     * exactly at the home indicator, where a tap never lands (CI runs
     * 35591082639 and 35594605564 tapped Delete's cut-off edge).
     */
    content: {
      paddingBottom: 48,
      paddingTop: 4,
    },
    dateLabel: {
      color: colors.text,
      fontSize: 17,
    },
    // Let the two pickers move below the label before they squeeze it out.
    dateRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      justifyContent: 'space-between',
    },
    /** The editor's header row: Cancel · title · Save, the capsules a little apart from the title. */
    editorHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      paddingBottom: 8,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    /** What floats over the form's bottom edge (the step pill, the Assistant pill) needs room under the last row. */
    floatingRoom: {
      paddingBottom: 112,
    },
    /** A failure above the form, in the cards' text inset. */
    formError: {
      color: colors.danger,
      fontSize: 13,
      lineHeight: 18,
      marginHorizontal: 32,
      marginTop: 12,
    },
    /** A note above the form (a read-only calendar or list). */
    formNote: {
      color: colors['text-secondary'],
      fontSize: 13,
      lineHeight: 18,
      marginHorizontal: 32,
      marginTop: 12,
    },
    hint: {
      color: colors['text-secondary'],
      fontSize: 13,
      lineHeight: 18,
    },
    joinButton: {
      alignItems: 'center',
      backgroundColor: colors.success,
      borderRadius: 14,
      marginHorizontal: 16,
      marginTop: 12,
      paddingVertical: 12,
    },
    joinLabel: {
      color: colors['on-success'],
      fontSize: 15,
      fontWeight: '700',
    },
    // A row, so the kind control's own `flex: 1` (grow) stays horizontal.
    modeFlash: {
      flex: 1,
      flexDirection: 'row',
    },
    /** Behind the form's floating pills, across its bottom edge: a fade into the ground. */
    pillFade: {
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
    },
    /** A date picker and its time picker, side by side at a row's end. */
    pickerPair: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
      maxWidth: '100%',
    },
    readOnly: {
      opacity: 0.6,
    },
    /** The editor's route, and each of its two views: what stays put, then what takes the rest. */
    route: {
      flex: 1,
    },
    sheetHeader: {
      backgroundColor: groupedGround(colors),
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 17,
      fontWeight: '600',
      textAlign: 'center',
    },
    /** A title grows with its lines, without the space reserved for longer notes. */
    titleField: { minHeight: 52 },
    /** The kind control, in the cards' inset. */
    topControl: {
      flexDirection: 'row',
      marginHorizontal: 16,
      marginTop: 12,
    },
  });

/** The edit sheets' shared styles, in the current appearance. */
export const useSheetStyles = () => useStyles(makeSheetStyles);
