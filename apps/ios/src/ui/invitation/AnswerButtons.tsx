import { RSVP_OPTIONS } from '@calendar/app-state';
import type { RsvpResponse } from '@calendar/core';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from '../theme.ts';

/**
 * Accept, Maybe and Decline side by side, as large capsules: Accept the
 * one ink-filled action, the others on `ground` (the card's or the
 * sheet's surface decides which reads as a button).
 */
export function AnswerButtons({
  disabled = false,
  ground,
  onAnswer,
  size = 'large',
  testIDPrefix,
}: {
  disabled?: boolean;
  /** What the quiet buttons are drawn on: a `fill` card takes `canvas` buttons. */
  ground: 'canvas' | 'fill';
  onAnswer: (response: RsvpResponse) => void;
  /** Large: 44 pt, the sheet's; compact: 34 pt, a card's. */
  size?: 'compact' | 'large';
  testIDPrefix: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      {RSVP_OPTIONS.map((option) => {
        const primary = option.value === 'accepted';
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            key={option.value}
            onPress={() => onAnswer(option.value)}
            style={({ pressed }) => [
              styles.button,
              size === 'compact' && styles.compact,
              primary ? styles.primary : ground === 'fill' ? styles.onFill : styles.onCanvas,
              (pressed || disabled) && styles.dimmed,
            ]}
            testID={`${testIDPrefix}-${option.value}`}
          >
            <Text
              maxFontSizeMultiplier={BOX_FONT_SCALE}
              numberOfLines={1}
              style={[styles.label, primary && styles.primaryLabel]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The one answer an invitation on an Apple calendar offers: Apple's own
 * view of it (`showAppleEvent`), whose buttons send the reply, since
 * EventKit cannot write it.
 */
export function RespondButton({
  disabled = false,
  onPress,
  size = 'large',
  testID,
}: {
  disabled?: boolean;
  onPress: () => void;
  /** Large: 44 pt, the sheet's; compact: 34 pt, a card's. */
  size?: 'compact' | 'large';
  testID: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityHint="Opens the invitation to accept, decline or answer maybe"
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        size === 'compact' && styles.compact,
        styles.primary,
        (pressed || disabled) && styles.dimmed,
      ]}
      testID={testID}
    >
      <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={[styles.label, styles.primaryLabel]}>
        Respond…
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    button: {
      alignItems: 'center',
      borderRadius: 22,
      flex: 1,
      height: 44,
      justifyContent: 'center',
      paddingHorizontal: 8,
    },
    compact: {
      borderRadius: 17,
      height: 34,
    },
    dimmed: {
      opacity: 0.6,
    },
    label: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '600',
    },
    onCanvas: {
      backgroundColor: colors.fill,
    },
    onFill: {
      backgroundColor: colors.canvas,
    },
    primary: {
      backgroundColor: colors.primary,
    },
    primaryLabel: {
      color: colors['on-primary'],
    },
    row: {
      flexDirection: 'row',
      gap: 8,
    },
  });
