import { ScrollView, StyleSheet, Text } from 'react-native';
import type { StartupFailureText } from '../startupFailureText.ts';
import { type ThemeColors, useStyles } from './theme.ts';

/**
 * The calendar's place when the backend did not start: why, and what to
 * do about it. No button: the runtime keeps a failed start, so trying
 * again takes a new launch, as the text says. The text is selectable, so
 * it can be copied into a report.
 */
export function StartupFailure({ failure }: { readonly failure: StartupFailureText }) {
  const styles = useStyles(makeStyles);
  return (
    <ScrollView contentContainerStyle={styles.content} testID="startup-failure">
      <Text accessibilityRole="header" style={styles.heading}>
        {failure.message}
      </Text>
      <Text selectable style={styles.detail}>
        {failure.detail}
      </Text>
    </ScrollView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: {
      flexGrow: 1,
      gap: 12,
      justifyContent: 'center',
      paddingHorizontal: 32,
      paddingVertical: 24,
    },
    detail: {
      color: colors['text-secondary'],
      fontSize: 15,
      lineHeight: 21,
      textAlign: 'center',
    },
    heading: {
      color: colors.text,
      fontSize: 20,
      fontWeight: '600',
      textAlign: 'center',
    },
  });
