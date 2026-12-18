import { type CaptureState, serverAnswers } from '@calendar/app-state';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAssistant } from '../assistantRuntime.ts';
import { AssistantModelNotice } from './assistant/AssistantModelNotice.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { announce, NOTICE_GAP } from './Toast.tsx';

/** What the card says above the notice, and once the model answers. */
const leadOf = (served: boolean, ready: boolean): string =>
  served
    ? ready
      ? 'The model server answers now. Share the text or image again to find its events.'
      : 'Events are found in a share by the model server, which does not answer.'
    : ready
      ? 'The Assistant’s model is on this iPhone now. Share the text or image again to find its events.'
      : 'Events are found in a share by the Assistant’s model, which is not on this iPhone.';

/**
 * Progress and errors of a capture, as a banner rather than a sheet: a
 * single extracted event opens the editor directly, and a sheet swapped
 * for another sheet mid-way would present nothing on iOS. Tapping an error
 * dismisses it; tapping progress stops the capture, since a long text or
 * a schedule is read a piece at a time and takes a while.
 *
 * It sits at the top of the screen, under the status bar. The editor host
 * draws it over every tab and cannot tell whether a tab bar is showing: at
 * the bottom it lay in the tab bar's band, over the tabs, "+" and the
 * Search circle — an error until it was tapped away. Up here it also stays
 * clear of the notices a screen stacks above its bottom edge. VoiceOver
 * hears each step as it comes.
 */
export function CaptureBanner({
  onDismiss,
  state,
}: {
  onDismiss: () => void;
  state: CaptureState;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const message =
    state.kind === 'idle' || state.kind === 'review' || state.kind === 'unavailable'
      ? null
      : state.kind === 'reading'
        ? 'Reading the image…'
        : state.kind === 'extracting'
          ? 'Looking for events…'
          : state.message;
  const error = state.kind === 'error';
  const action = error ? 'Tap to dismiss' : 'Tap to stop';
  useEffect(() => {
    if (message !== null) {
      announce(`${message} ${action}.`);
    }
  }, [action, message]);
  if (state.kind === 'unavailable') {
    return <ModelCard onDismiss={onDismiss} top={insets.top + NOTICE_GAP} />;
  }
  if (message === null) {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onDismiss}
      style={[styles.toast, { top: insets.top + NOTICE_GAP }, error ? styles.error : styles.info]}
      testID="capture-banner"
    >
      <Text style={[styles.text, error ? styles.onError : styles.onInfo]}>{message}</Text>
      <Text style={[styles.detail, error ? styles.onError : styles.onInfo]}>{action}</Text>
    </Pressable>
  );
}

/**
 * The Assistant's model cannot answer: its notice, as Ask your calendar
 * shows it (the download, its progress, a retry; or the server that does
 * not answer), under a line saying why, with Close. The share is not
 * kept: once the model answers the line says so and asks for it again.
 */
function ModelCard({ onDismiss, top }: { readonly onDismiss: () => void; readonly top: number }) {
  const styles = useStyles(makeStyles);
  const assistant = useAssistant();
  const ready = assistant.status === 'ready';
  const lead = leadOf(serverAnswers(assistant), ready);
  useEffect(() => {
    announce(lead);
  }, [lead]);
  return (
    <View style={[styles.card, { top }]} testID="capture-model-notice">
      <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.cardLead}>
        {lead}
      </Text>
      {ready ? null : <AssistantModelNotice assistant={assistant} />}
      <Pressable
        accessibilityRole="button"
        onPress={onDismiss}
        style={styles.close}
        testID="capture-model-close"
      >
        <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.closeLabel}>
          Close
        </Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // The notice's own card sits inside this one, on the canvas: one raised
    // sheet at the top. In light mode the two are the same white, so the
    // lead and Close take the notice's inset (8 + 16) and line up with its text.
    card: {
      alignSelf: 'center',
      backgroundColor: colors.canvas,
      borderRadius: 16,
      elevation: 4,
      gap: 4,
      maxWidth: 420,
      padding: 8,
      position: 'absolute',
      shadowColor: '#000000',
      shadowOffset: { height: 2, width: 0 },
      shadowOpacity: 0.25,
      shadowRadius: 8,
      width: '92%',
      zIndex: 40,
    },
    cardLead: {
      color: colors.text,
      fontSize: 15,
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    close: {
      alignItems: 'center',
      alignSelf: 'flex-end',
      borderRadius: 22,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 16,
    },
    closeLabel: {
      color: colors.primary,
      fontSize: 17,
      fontWeight: '600',
    },
    detail: {
      fontSize: 11,
      marginTop: 2,
      textAlign: 'center',
    },
    error: {
      backgroundColor: colors.danger,
    },
    // Inverted against the canvas, like the other notices.
    info: {
      backgroundColor: colors.text,
    },
    onError: {
      color: colors['on-danger'],
    },
    onInfo: {
      color: colors.canvas,
    },
    text: {
      fontSize: 13,
      textAlign: 'center',
    },
    toast: {
      alignSelf: 'center',
      borderRadius: 10,
      elevation: 4,
      maxWidth: '90%',
      paddingHorizontal: 16,
      paddingVertical: 8,
      position: 'absolute',
      shadowColor: '#000000',
      shadowOffset: { height: 2, width: 0 },
      shadowOpacity: 0.25,
      shadowRadius: 6,
      zIndex: 40,
    },
  });
