import { Pressable, type StyleProp, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { noticeCopy, serverNoticeCopy, serverStandInCopy } from '@calendar/ai';
import type { Assistant } from '@calendar/app-state';
import { assistantDownload, runAssistantModelAction } from '../../assistantRuntime.ts';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from '../theme.ts';

/** The notice's words, progress and one action, for the model the Assistant asks. */
const copyOf = (
  assistant: Assistant,
): {
  readonly action?: { readonly kind: 'download' | 'mobile' | 'retry'; readonly label: string };
  readonly lines: ReadonlyArray<string>;
  readonly progress?: number;
} => {
  if (assistant.kind === 'served') {
    return {
      lines: serverNoticeCopy(
        {
          baseUrl: assistant.server.baseUrl,
          model: assistant.server.model,
          problem: assistant.problem,
        },
        'Settings › Assistant',
      ),
    };
  }
  if (assistant.state === undefined) {
    return { lines: [] };
  }
  const download = assistantDownload();
  return noticeCopy(assistant.state, {
    device: 'iPhone',
    network: download.network(),
    size: download.size(),
  });
};

/**
 * The note beside the Assistant while its own model answers in the chosen
 * server's place (`standIn`): why the server cannot, and that the answers
 * come from this iPhone meanwhile. Nothing otherwise.
 */
export function ServerStandInNote({
  assistant,
  style,
}: {
  readonly assistant: Assistant;
  /** Room around the line where it sits. */
  readonly style?: StyleProp<TextStyle>;
}) {
  const styles = useStyles(makeStyles);
  if (assistant.kind !== 'served' || !assistant.standIn) {
    return null;
  }
  const { server } = assistant;
  return (
    <Text
      maxFontSizeMultiplier={BOX_FONT_SCALE}
      style={[styles.standIn, style]}
      testID="assistant-stand-in"
    >
      {serverStandInCopy(
        { baseUrl: server.baseUrl, model: server.model, problem: assistant.problem },
        'iPhone',
      )}
    </Text>
  );
}

/**
 * What stands in the Assistant's place while its model cannot answer.
 * Its own model not on this iPhone yet: the download's progress and that
 * the Assistant will be available soon, or what the person can do —
 * download it (the size said), let it use mobile data, try again. A model
 * server chosen instead: why it does not answer, and where to change it.
 * The form works meanwhile. The same words as the Mac's.
 */
export function AssistantModelNotice({ assistant }: { readonly assistant: Assistant }) {
  const styles = useStyles(makeStyles);
  const copy = copyOf(assistant);
  if (copy.lines.length === 0) {
    return null;
  }
  return (
    <View style={styles.notice} testID="assistant-model-notice">
      {copy.lines.map((line, index) => (
        <Text
          key={line}
          maxFontSizeMultiplier={BOX_FONT_SCALE}
          style={index === 0 ? styles.lead : styles.text}
          testID={index === 0 ? 'assistant-model-notice-text' : undefined}
        >
          {line}
        </Text>
      ))}
      {copy.progress === undefined ? null : (
        <View
          accessibilityLabel={`${String(copy.progress)} percent downloaded`}
          accessibilityRole="progressbar"
          accessibilityValue={{ max: 100, min: 0, now: copy.progress }}
          style={styles.track}
        >
          <View style={[styles.bar, { width: `${String(copy.progress)}%` }]} />
        </View>
      )}
      {copy.action === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (copy.action) {
              runAssistantModelAction(copy.action.kind);
            }
          }}
          style={styles.button}
          testID={`assistant-model-${copy.action.kind}`}
        >
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.buttonLabel}>
            {copy.action.label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      backgroundColor: colors.primary,
      borderRadius: 3,
      height: 6,
    },
    button: {
      alignSelf: 'flex-start',
      backgroundColor: colors.fill,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    buttonLabel: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '600',
    },
    lead: {
      color: colors.text,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
    },
    // A card on the thread's ground, where the conversation would start.
    notice: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      gap: 10,
      padding: 16,
    },
    standIn: {
      color: colors['text-secondary'],
      fontSize: 13,
    },
    text: {
      color: colors['text-secondary'],
      fontSize: 14,
    },
    track: {
      backgroundColor: colors.fill,
      borderRadius: 3,
      height: 6,
      overflow: 'hidden',
    },
  });
