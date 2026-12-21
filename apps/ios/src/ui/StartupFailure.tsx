import { useLoaded } from '@calendar/app-state';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { startSync } from '../backend.ts';
import type { StartupFailureText } from '../startupFailureText.ts';
import { OwnSafeAreaView } from './OwnSafeAreaView.ts';
import { type ThemeColors, useStyles } from './theme.ts';

/**
 * The tabs, or why the backend did not start (a database another build
 * migrated). Every tab's reads fail then: the calendar's orb would turn
 * for good and Tasks would say "Nothing to do.". Reading the answer
 * starts the backend; `startSync` never rejects, so there is no read
 * error to show and nothing to try again in this launch.
 */
export function StartupGate({ children }: { readonly children: ReactNode }) {
  const { value: failure } = useLoaded(startSync);
  return failure === null ? children : <StartupFailure failure={failure} />;
}

/**
 * Why the backend did not start, and what to do about it. No button: the
 * runtime keeps a failed start, so trying again takes a new launch, as
 * the text says. The text is selectable, so it can be copied into a
 * report.
 */
function StartupFailure({ failure }: { readonly failure: StartupFailureText }) {
  const styles = useStyles(makeStyles);
  return (
    <OwnSafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} testID="startup-failure">
        <Text accessibilityRole="header" style={styles.heading}>
          {failure.message}
        </Text>
        <Text selectable style={styles.detail}>
          {failure.detail}
        </Text>
      </ScrollView>
    </OwnSafeAreaView>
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
    screen: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
  });
